"""Direct serial HTTP clients for `127.0.0.1:19292` (`qwen3-embedding-4b` & `d3-nano` `/v1/systemone`) with full response & failover hardening."""

from __future__ import annotations

import json
import math
import operator
import os
import re
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any, Sequence


class InferenceServiceError(RuntimeError):
    """Raised when a local inference endpoint fails, returns invalid schema, or is unreachable."""

    def __init__(self, message: str, *, status_code: int | None = None, unreachable: bool = False):
        super().__init__(message)
        self.status_code = status_code
        self.unreachable = unreachable


def redact_url(url: str) -> str:
    """Strip any user:pass credentials or query secrets from an endpoint URL before logging/reporting."""
    try:
        p = urllib.parse.urlsplit(url)
        host = p.hostname or ""
        if ":" in host and not host.startswith("["):
            host = f"[{host}]"
        netloc = f"{host}:{p.port}" if p.port else host
        return urllib.parse.urlunsplit((p.scheme, netloc, p.path, "", ""))
    except Exception:
        return "<endpoint>"


def validate_finite_vector(vec: Sequence[float]) -> list[float]:
    if not vec:
        raise ValueError("Empty embedding vector")
    out: list[float] = []
    for x in vec:
        xf = float(x)
        if not math.isfinite(xf):
            raise ValueError("Non-finite float in embedding vector")
        out.append(xf)
    return out


def l2_normalize(vec: Sequence[float]) -> list[float]:
    """Validate finite floats and L2-normalize so cosine similarity equals exact dot product."""
    clean = validate_finite_vector(vec)
    sq_sum = sum(x * x for x in clean)
    norm = math.sqrt(sq_sum)
    if norm <= 1e-12 or not math.isfinite(norm):
        raise ValueError("Zero or invalid embedding vector norm")
    inv = 1.0 / norm
    return [x * inv for x in clean]


def pack_f32(vec: Sequence[float]) -> bytes:
    clean = validate_finite_vector(vec)
    return struct.pack(f"<{len(clean)}f", *clean)


def unpack_f32(blob: bytes, dim: int | None = None) -> tuple[float, ...]:
    n = dim if dim is not None else (len(blob) // 4)
    if n <= 0 or len(blob) != n * 4:
        raise ValueError(f"Embedding BLOB size {len(blob)} does not match {n} float32 values")
    vals = struct.unpack(f"<{n}f", blob)
    for v in vals:
        if not math.isfinite(v):
            raise ValueError("Corrupt non-finite float32 in stored embedding BLOB")
    return vals


def dot_f32(query_vec: Sequence[float], blob: bytes, dim: int) -> float | None:
    """Validated C-dispatched exact dot product over L2-normalized FP32 BLOB (returns None if BLOB is corrupt)."""
    if dim <= 0 or len(blob) != dim * 4 or len(query_vec) != dim:
        return None
    doc_vec = struct.unpack(f"<{dim}f", blob)
    sim = float(sum(map(operator.mul, query_vec, doc_vec)))
    if not math.isfinite(sim):
        return None
    return sim


class _NoInferenceRedirect(urllib.request.HTTPRedirectHandler):
    """Do not forward authorization or knowledge to a second endpoint."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoInferenceRedirect())
_REMOTE_OPENER = urllib.request.build_opener(_NoInferenceRedirect())
_LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def _is_loopback(url: str) -> bool:
    try:
        return (urllib.parse.urlparse(url).hostname or "").lower() in _LOOPBACK_HOSTS
    except Exception:
        return False


def _open_url(req: urllib.request.Request, url: str, timeout_s: float):
    """Bypass system HTTP(S)_PROXY environment variables unconditionally on loopback inference requests!"""
    if _is_loopback(url):
        return _NO_PROXY_OPENER.open(req, timeout=timeout_s)
    return _REMOTE_OPENER.open(req, timeout=timeout_s)


def resolve_inference_api_key(
    sec_cfg: dict[str, Any] | None,
    primary_env: str = "XPKM_API_KEY",
    env: dict[str, str] | None = None,
) -> str:
    """
    Resolve secret API key (`sk-...`) from:
    1) `sec_cfg['api_key']` (stored strictly in machine-local `@local/config.yaml`)
    2) Env var named by `sec_cfg['api_key_env']`
    3) Fallback env chain: `primary_env` -> `XPKM_API_KEY` -> `OPENAI_API_KEY`
    """
    environ = os.environ if env is None else env
    cfg_obj = sec_cfg if isinstance(sec_cfg, dict) else {}
    direct = str(cfg_obj.get("api_key") or "").strip()
    if direct:
        return direct
    configured_env = str(cfg_obj.get("api_key_env") or "").strip()
    if cfg_obj.get("api_key_env_only"):
        return environ.get(configured_env, "").strip()
    candidates = [configured_env, primary_env, "XPKM_API_KEY", "OPENAI_API_KEY"]
    for name in candidates:
        if name and environ.get(name, "").strip():
            return environ[name].strip()
    return ""


def build_v1_endpoint_url(base_url: str, v1_subpath: str) -> str:
    """Normalize `base_url` whether configured as `http://127.0.0.1:19292` or `https://api.example.com/v1`."""
    b = base_url.strip().rstrip("/")
    sub = "/" + v1_subpath.strip().lstrip("/")
    if b.lower().endswith("/v1") and sub.lower().startswith("/v1/"):
        return b + sub[3:]
    return b + sub


def _format_auth_header(api_key: str) -> str:
    token = api_key.strip()
    if not token:
        return ""
    if token.lower().startswith("bearer "):
        return token
    return f"Bearer {token}"


def _http_json(
    url: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
    timeout_s: float = 30.0,
    api_key: str = "",
) -> dict[str, Any]:
    safe_url = redact_url(url)
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
    headers = {"Accept": "application/json", "User-Agent": "xpkm-client/1.0"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    auth_val = _format_auth_header(api_key)
    if auth_val:
        headers["Authorization"] = auth_val
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with _open_url(req, url, timeout_s=timeout_s) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            parsed = json.loads(raw) if raw.strip() else {}
            if not isinstance(parsed, dict):
                raise InferenceServiceError(f"Non-object JSON response from {safe_url}")
            return parsed
    except urllib.error.HTTPError as exc:
        # Avoid echoing back arbitrary request content that an error page might reflect; report status + error type only
        err_type = ""
        try:
            err_json = json.loads(exc.read().decode("utf-8", errors="replace")[:400])
            if isinstance(err_json, dict) and isinstance(err_json.get("error"), dict):
                err_type = str(err_json["error"].get("type") or err_json["error"].get("code") or "")[:64]
        except Exception:
            pass
        suffix = f" ({err_type})" if err_type else ""
        raise InferenceServiceError(
            f"HTTP {exc.code} from {safe_url}{suffix}",
            status_code=exc.code,
            unreachable=False,
        ) from exc
    except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as exc:
        raise InferenceServiceError(
            f"Endpoint {safe_url} unreachable or timed out ({type(exc).__name__})",
            status_code=None,
            unreachable=True,
        ) from exc
    except json.JSONDecodeError as exc:
        raise InferenceServiceError(f"Invalid JSON from {safe_url}") from exc


def probe_models_endpoint(base_url: str, timeout_s: float = 3.0, *, api_key: str = "") -> dict[str, Any]:
    """Probe `{base_url}/v1/models` returning `{'ok': bool, 'latency_ms': float, 'models': [...], 'error': ...}`."""
    url = build_v1_endpoint_url(base_url, "/v1/models")
    t0 = time.perf_counter()
    try:
        res = _http_json(url, method="GET", timeout_s=timeout_s, api_key=api_key)
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        data_list = res.get("data")
        models = [str(m.get("id", "")) for m in data_list if isinstance(m, dict) and m.get("id")] if isinstance(data_list, list) else []
        return {"ok": True, "latency_ms": elapsed_ms, "models": models, "base_url": redact_url(base_url)}
    except InferenceServiceError as exc:
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return {"ok": False, "latency_ms": elapsed_ms, "models": [], "base_url": redact_url(base_url), "error": str(exc)}


def unload_llama_swap_model(base_url: str, model_id: str | None = None, timeout_s: float = 5.0) -> bool:
    """Best-effort `POST /api/models/unload/<model-id>` on llama-swap."""
    suffix = f"/api/models/unload/{model_id}" if model_id else "/api/models/unload"
    url = base_url.rstrip("/") + suffix
    req = urllib.request.Request(url, data=b"", method="POST")
    try:
        with _open_url(req, url, timeout_s=timeout_s):
            return True
    except Exception:
        return False


def plan_dynamic_batches(
    texts: Sequence[str],
    *,
    max_batch_items: int = 8,
    max_batch_chars: int = 3200,
) -> list[list[str]]:
    """
    Pack texts into dynamic token-budget batches respecting both item cap (`8`) and character cap (`3200`),
    capping any single item exceeding `max_batch_chars` so a solitary oversized string cannot blow `-ub 4096`.
    """
    cap_items = max(1, int(max_batch_items))
    cap_chars = max(256, int(max_batch_chars))
    batches: list[list[str]] = []
    cur: list[str] = []
    cur_chars = 0
    for raw_t in texts:
        t = raw_t[:cap_chars] if len(raw_t) > cap_chars else raw_t
        t_len = len(t)
        if cur and (len(cur) >= cap_items or cur_chars + t_len > cap_chars):
            batches.append(cur)
            cur = [t]
            cur_chars = t_len
        else:
            cur.append(t)
            cur_chars += t_len
    if cur:
        batches.append(cur)
    return batches


class EmbeddingClient:
    """Serial client for `qwen3-embedding-4b` with dynamic token batching, binary-split retry, and L2 normalization."""

    def __init__(self, cfg: dict[str, Any]):
        emb_cfg = cfg.get("embedding", cfg)
        self.enabled: bool = bool(emb_cfg.get("enabled", True))
        self.base_url: str = str(emb_cfg.get("base_url", "http://127.0.0.1:19292")).rstrip("/")
        self.model: str = str(emb_cfg.get("model", "qwen3-embedding-4b"))
        self.api_key: str = resolve_inference_api_key(emb_cfg, "XPKM_EMBEDDING_API_KEY")
        self.dimensions: int = int(emb_cfg.get("dimensions", 2560))
        self.normalize: bool = bool(emb_cfg.get("normalize", True))
        self.max_batch_items: int = max(1, int(emb_cfg.get("max_batch_items", 8)))
        self.max_batch_chars: int = max(256, int(emb_cfg.get("max_batch_chars", 3200)))
        self.timeout_s: float = float(emb_cfg.get("timeout_s", 120))
        self.unload_after_index: bool = bool(emb_cfg.get("unload_after_index", False))
        self.query_instruction: str = str(
            emb_cfg.get(
                "query_instruction",
                "Given a technical personal wiki query, retrieve relevant markdown sections that directly answer the query",
            )
        ).strip()

    def is_available(self, timeout_s: float = 2.5) -> bool:
        if not self.enabled:
            return False
        info = probe_models_endpoint(self.base_url, timeout_s=timeout_s, api_key=self.api_key)
        return bool(info["ok"] and (not info["models"] or self.model in info["models"] or bool(self.api_key)))

    def format_query_input(self, query: str) -> str:
        """Qwen3-Embedding adds `Instruct: ...\\nQuery: ...` ONLY on queries, never on documents."""
        q_bounded = query[: self.max_batch_chars]
        if self.query_instruction:
            return f"Instruct: {self.query_instruction}\nQuery: {q_bounded}"[: self.max_batch_chars]
        return q_bounded

    def _post_batch_raw(self, batch: list[str]) -> list[list[float]]:
        if not self.enabled:
            raise InferenceServiceError("Embedding is disabled.")
        url = build_v1_endpoint_url(self.base_url, "/v1/embeddings")
        res = _http_json(
            url,
            method="POST",
            payload={"model": self.model, "input": batch},
            timeout_s=self.timeout_s,
            api_key=self.api_key,
        )
        items = res.get("data")
        if not isinstance(items, list) or len(items) != len(batch):
            raise InferenceServiceError(f"Unexpected embeddings response count from {redact_url(url)}")

        by_idx: dict[int, list[float]] = {}
        for item in items:
            if not isinstance(item, dict) or "index" not in item:
                raise InferenceServiceError("Malformed embedding item (missing 'index')")
            try:
                idx = int(item["index"])
            except (TypeError, ValueError) as exc:
                raise InferenceServiceError("Invalid non-integer 'index' in embeddings response") from exc
            if idx < 0 or idx >= len(batch) or idx in by_idx:
                raise InferenceServiceError(f"Duplicate or out-of-range embedding index {idx}")
            vec = item.get("embedding")
            if not isinstance(vec, list) or len(vec) != self.dimensions:
                got_dim = len(vec) if isinstance(vec, list) else -1
                raise InferenceServiceError(f"Embedding dimension mismatch: expected {self.dimensions}, got {got_dim}")
            try:
                by_idx[idx] = l2_normalize(vec) if self.normalize else validate_finite_vector(vec)
            except (TypeError, ValueError) as exc:
                raise InferenceServiceError(f"Invalid float values in embedding vector: {exc}") from exc

        return [by_idx[i] for i in range(len(batch))]

    def _embed_with_binary_split(self, batch: list[str]) -> list[list[float]]:
        """
        Execute a single batch serially; on HTTP 400/500 (e.g. llama-server `-ub 4096` overflow),
        recursively binary-split down to `batch=1` (and conservatively trim oversized single item).
        """
        try:
            return self._post_batch_raw(batch)
        except InferenceServiceError as exc:
            if exc.status_code in (400, 413, 422, 500):
                if len(batch) > 1:
                    mid = len(batch) // 2
                    left = self._embed_with_binary_split(batch[:mid])
                    right = self._embed_with_binary_split(batch[mid:])
                    return left + right
                single = batch[0]
                for trim_cap in (1200, 600):
                    if len(single) > trim_cap:
                        try:
                            return self._post_batch_raw([single[:trim_cap]])
                        except InferenceServiceError as sub_exc:
                            if sub_exc.status_code not in (400, 413, 422, 500):
                                raise
                            continue
            raise

    def embed_documents(self, texts: Sequence[str]) -> list[bytes]:
        """Embed document chunks serially without `Instruct:` and return L2-normalized FP32 BLOBs."""
        if not texts:
            return []
        batches = plan_dynamic_batches(
            texts,
            max_batch_items=self.max_batch_items,
            max_batch_chars=self.max_batch_chars,
        )
        blobs: list[bytes] = []
        for batch in batches:
            vecs = self._embed_with_binary_split(batch)
            for v in vecs:
                blobs.append(pack_f32(v))
        return blobs

    def embed_query(self, query: str) -> list[float]:
        """Embed a user query with `Instruct:` prefix and return L2-normalized float list."""
        formatted = self.format_query_input(query)
        vecs = self._embed_with_binary_split([formatted])
        return vecs[0]

    def unload(self) -> bool:
        if not self.enabled or not _is_loopback(self.base_url):
            return False
        return unload_llama_swap_model(self.base_url, self.model)


@dataclass
class JudgeDecision:
    chunk_id: str
    raw_noul: float
    raw_score: float
    raw_combined: float


class JudgeClient:
    """Serial `/v1/systemone` client for `d3-nano` with `"criteria"` array, per-item fallback failover, and ratio fallback."""

    def __init__(self, cfg: dict[str, Any]):
        j_cfg = cfg.get("judge", cfg)
        self.enabled: bool = bool(j_cfg.get("enabled", True))
        self.base_url: str = str(j_cfg.get("base_url", "http://127.0.0.1:19292")).rstrip("/")
        self.model: str = str(j_cfg.get("model", "d3-nano"))
        self.protocol: str = str(j_cfg.get("protocol", "auto") or "auto").strip().lower()
        self.api_key: str = resolve_inference_api_key(j_cfg, "XPKM_JUDGE_API_KEY")
        raw_fallbacks = j_cfg.get("fallback_urls") or []
        self.fallback_urls: list[str] = [str(u).rstrip("/") for u in raw_fallbacks if str(u).strip()]
        self.timeout_s: float = float(j_cfg.get("timeout_s", 60))
        self.max_state_chars: int = max(300, int(j_cfg.get("max_state_chars", 1800)))
        self.min_success_ratio: float = float(j_cfg.get("min_success_ratio", 0.5))
        self.unload_after_query: bool = bool(j_cfg.get("unload_after_query", False))

    def endpoints(self) -> list[str]:
        urls = [self.base_url]
        for fb in self.fallback_urls:
            if fb not in urls:
                urls.append(fb)
        return urls

    def _prepare_passage(
        self,
        query: str,
        contextual_text: str,
        budget_chars: int,
        alias_hints: Sequence[str] = (),
    ) -> str:
        """
        Fit `contextual_text` within `llama-server`'s 512-token physical ubatch budget while ALWAYS
        preserving the Contextual Header `[File: ... | Section: ...]` and query/alias-matching rows.
        """
        lines = contextual_text.splitlines()
        if not lines:
            return ""
        header = lines[0] if lines[0].startswith("[File:") else ""
        body_lines = lines[1:] if header else lines

        compacted: list[str] = []
        for ln in body_lines:
            s = ln.strip()
            if s.startswith("|") and set(s.replace("|", "").replace(":", "").replace(" ", "")) == {"-"}:
                continue
            compacted.append(ln)

        full_body = "\n".join(compacted)
        header_overhead = len(header) + 1 if header else 0
        body_budget = max(120, budget_chars - header_overhead)
        if len(full_body) <= body_budget:
            return f"{header}\n{full_body}".strip() if header else full_body

        q_low = query.lower()
        ascii_toks = list(dict.fromkeys(re.findall(r"[a-z0-9][a-z0-9._:/\-]+", q_low)))
        hint_toks = [h.lower() for h in alias_hints if h.strip()]
        scored_lines: list[tuple[int, int, str]] = []
        for idx, ln in enumerate(compacted):
            ln_low = ln.lower()
            hits = sum(15 for tok in ascii_toks if tok in ln_low)
            hits += sum(8 for htok in hint_toks if htok in ln_low)
            hits += sum(
                1 for ch in query if "\u4e00" <= ch <= "\u9fff" and ch not in "的了吗是和在有与什么怎么哪个哪些" and ch in ln
            )
            if idx == 0 and ln.lstrip().startswith("#"):
                hits += 20
            elif ln.lstrip().startswith("|") and idx <= 1:
                hits += 12
            scored_lines.append((hits, idx, ln))

        ranked = sorted(scored_lines, key=lambda x: (-x[0], x[1]))
        chosen_indices: list[int] = []
        used = 0
        for _, idx, ln in ranked:
            need = len(ln) + 1
            if used + need > body_budget and chosen_indices:
                continue
            chosen_indices.append(idx)
            used += need
            if used >= body_budget:
                break

        chosen_indices.sort()
        excerpt = "\n".join(compacted[i] for i in chosen_indices)[:body_budget]
        return f"{header}\n{excerpt}".strip() if header else excerpt

    def _post_systemone(self, base: str, query: str, passage: str) -> dict[str, Any]:
        payload = {
            "model": self.model,
            "state": f"用户问题：{query[:400]}\n\n候选知识块：\n{passage}",
            "questions": {
                "rel": {
                    "type": "noul",
                    "question": (
                        "该候选知识块的主体（设备、服务或场景）是否与用户问题完全一致（无张冠李戴），"
                        "并且直接给出了问题询问的具体参数、路径、时间或步骤（而不仅是指向其他文档的目录跳转行）？"
                    ),
                },
                "fit": {
                    "type": "score",
                    "question": "评估该候选知识块直接回答用户问题的完整度与匹配度。",
                    "criteria": [
                        "无关内容，或描述的是另一台设备/另一个同名服务（主体不匹配）。",
                        "仅提供概述导航或“详见某文档”的跳转链接，缺少问题所问的具体数值/路径/配置答案。",
                        "主体完全匹配，且直接包含问题所问的具体参数、路径、命令或操作步骤。",
                    ],
                },
            },
        }
        return _http_json(
            build_v1_endpoint_url(base, "/v1/systemone"),
            method="POST",
            payload=payload,
            timeout_s=self.timeout_s,
            api_key=self.api_key,
        )

    def _post_standard_rerank(self, base: str, query: str, passage: str) -> JudgeDecision:
        res = _http_json(
            build_v1_endpoint_url(base, "/v1/rerank"),
            method="POST",
            payload={"model": self.model, "query": query[:400], "documents": [passage]},
            timeout_s=self.timeout_s,
            api_key=self.api_key,
        )
        results = res.get("results") or res.get("data") or []
        if not isinstance(results, list) or not results or not isinstance(results[0], dict):
            raise InferenceServiceError("Malformed /v1/rerank response", unreachable=False)
        raw_rel = float(
            results[0].get("relevance_score", results[0].get("score", 0.0))
        )
        if not math.isfinite(raw_rel):
            raise InferenceServiceError("Non-finite relevance_score from /v1/rerank", unreachable=False)
        norm_rel = 1.0 / (1.0 + math.exp(-raw_rel)) if (raw_rel < 0.0 or raw_rel > 1.0) else raw_rel
        norm_rel = max(0.0, min(1.0, norm_rel))
        return JudgeDecision(
            chunk_id="",
            raw_noul=norm_rel,
            raw_score=norm_rel * 2.0,
            raw_combined=norm_rel,
        )

    def judge_one(
        self,
        query: str,
        chunk_id: str,
        contextual_text: str,
        *,
        endpoint: str | None = None,
        alias_hints: Sequence[str] = (),
    ) -> tuple[JudgeDecision, str]:
        """Return `(JudgeDecision, succeeded_endpoint_url)` trying `endpoint` (or all configured endpoints in failover order)."""
        if not self.enabled:
            raise InferenceServiceError("Judge is disabled.")
        initial_budget = min(self.max_state_chars, 780)
        budgets = [initial_budget, 460, 260]

        urls = [endpoint] if endpoint else self.endpoints()
        last_exc: Exception | None = None
        all_unreachable = True

        use_rerank = self.protocol == "rerank" or (
            self.protocol == "auto" and "rerank" in self.model.lower()
        )
        for base in urls:
            if not base:
                continue
            for b_idx, budget in enumerate(budgets):
                passage = self._prepare_passage(query, contextual_text, budget, alias_hints=alias_hints)
                try:
                    if use_rerank:
                        dec = self._post_standard_rerank(base, query, passage)
                        return (
                            JudgeDecision(
                                chunk_id=chunk_id,
                                raw_noul=dec.raw_noul,
                                raw_score=dec.raw_score,
                                raw_combined=dec.raw_combined,
                            ),
                            base,
                        )
                    res = self._post_systemone(base, query, passage)
                    answers = res.get("answers") or {}
                    noul = float(answers["rel"]["noul"])
                    score = float(answers["fit"]["score"])
                    if not (math.isfinite(noul) and math.isfinite(score)):
                        raise InferenceServiceError("Non-finite noul/score from d3-nano", unreachable=False)
                    noul = max(0.0, min(1.0, noul))
                    score = max(0.0, min(2.0, score))
                    combined = 0.6 * noul + 0.4 * (score / 2.0)
                    return (
                        JudgeDecision(
                            chunk_id=chunk_id,
                            raw_noul=noul,
                            raw_score=score,
                            raw_combined=combined,
                        ),
                        base,
                    )
                except InferenceServiceError as exc:
                    last_exc = exc
                    if exc.unreachable:
                        break
                    all_unreachable = False
                    if exc.status_code in (400, 413, 422, 500) and b_idx + 1 < len(budgets):
                        continue
                    break
                except (KeyError, TypeError, ValueError) as exc:
                    last_exc = exc
                    all_unreachable = False
                    break

        raise InferenceServiceError(f"Judge failed for {chunk_id}: {last_exc}", unreachable=all_unreachable)

    def judge_batch(
        self,
        query: str,
        candidates: Sequence[tuple[str, str]],
        *,
        alias_hints: Sequence[str] = (),
    ) -> tuple[dict[str, JudgeDecision] | None, dict[str, Any]]:
        """
        Serially evaluate `(chunk_id, contextual_text)` candidates on `d3-nano`:
        - Fast-fails immediately if the first candidate finds ALL configured endpoints unreachable.
        - Dynamically fails over to remaining `fallback_urls` if an endpoint drops mid-batch.
        - Falls back (`returns None`) when `success_ratio < min_success_ratio (0.5)`.
        """
        meta: dict[str, Any] = {"attempted": len(candidates), "succeeded": 0, "endpoint": None, "fallback_reason": None}
        if not self.enabled or not candidates:
            meta["fallback_reason"] = "disabled_or_empty"
            return (None, meta)

        all_eps = self.endpoints()
        active_ep: str | None = None
        decisions: dict[str, JudgeDecision] = {}

        first_cid, first_text = candidates[0]
        try:
            d0, used_ep = self.judge_one(query, first_cid, first_text, endpoint=None, alias_hints=alias_hints)
            decisions[first_cid] = d0
            active_ep = used_ep
        except InferenceServiceError as exc:
            if exc.unreachable:
                meta["fallback_reason"] = "all_endpoints_unreachable"
                return (None, meta)
            active_ep = all_eps[0] if all_eps else None

        meta["endpoint"] = active_ep
        for cid, ctext in candidates[1:]:
            # Try active endpoint first; on failure, try remaining fallback endpoints!
            tried_active = False
            if active_ep:
                tried_active = True
                try:
                    dec, _ = self.judge_one(query, cid, ctext, endpoint=active_ep, alias_hints=alias_hints)
                    decisions[cid] = dec
                    continue
                except InferenceServiceError:
                    pass
            # Failover across any alternative endpoints
            for alt_ep in all_eps:
                if tried_active and alt_ep == active_ep:
                    continue
                try:
                    dec, used_ep = self.judge_one(query, cid, ctext, endpoint=alt_ep, alias_hints=alias_hints)
                    decisions[cid] = dec
                    active_ep = used_ep
                    meta["endpoint"] = active_ep
                    break
                except InferenceServiceError:
                    continue

        meta["succeeded"] = len(decisions)
        ratio = len(decisions) / float(len(candidates))
        meta["success_ratio"] = round(ratio, 3)
        if ratio < self.min_success_ratio:
            meta["fallback_reason"] = f"success_ratio_{ratio:.2f}_below_{self.min_success_ratio}"
            return (None, meta)

        if self.unload_after_query and active_ep:
            unload_llama_swap_model(active_ep, self.model)

        return (decisions, meta)
