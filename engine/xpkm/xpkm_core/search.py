"""Hybrid search with explicit 1-hop links and separate, query-scored Topic/Domain suggestions."""

from __future__ import annotations

import datetime
import json
import re
import sqlite3
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Container, Iterable, Sequence

from .chunker import chunk_parsed_page
from .clients import EmbeddingClient, InferenceServiceError, JudgeClient, JudgeDecision, dot_f32
from .config import XpkmContext
from .navigation import Navigation, trace_indexes
from .parser import derive_hierarchy, expects_fresh_updates, parse_markdown_page
from .safety import (
    BlockedPathError,
    ConfigOrArgError,
    LockOrDependencyError,
    build_excluded_root_realpaths,
    is_excluded_root_target,
    is_reparse_or_symlink,
    is_rel_path_blocked,
    is_vault_target_blocked,
    read_text_with_eol,
    walk_vault_files,
)
from .store import WikiStore, connect_sqlite, ensure_sqlite_fts5_support, is_missing_fts5_error, validate_readonly_db_snapshot


_CJK_RUN_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+")
_NON_CJK_TEXT_RE = re.compile(r"[^\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+")
_UNICODE_WORD_RE = re.compile(r"[^\W]+", re.UNICODE)
_IDENTIFIER_RE = re.compile(
    r"(?:"
    r"\b[A-Za-z0-9_\-]+(?:/[A-Za-z0-9._\-]+)+\.md\b"  # vault page_id path like home-lab/devices/nas.md
    r"|\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{2,5})?\b"  # IPv4[:port]
    r"|(?<!\w):\d{2,5}\b"  # :port
    r"|(?<!\w)--[A-Za-z][A-Za-z0-9\-]*(?:\s+\d+)?"  # --cli-flag [num]
    r"|(?<!\w)-[A-Za-z]{1,4}\s+\d+\b"  # -ub 4096
    r"|\b[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+\b"  # domain / filename.md
    r"|\b[A-Za-z]+[-_][A-Za-z0-9\-_]+\b"  # hyphenated IDs like d3-nano, llama-swap
    r")"
)
_ZH_STOP_CHARS = set("的了吗呢吧啊哦呀是在有和与或及把被给对从向到于上中下里内个位台条篇项种怎么如何什么哪个哪些为什么是否多少")
_MAX_FTS_OR_CLAUSES = 32
_HYBRID_MIN_COSINE = 0.38
_RELATED_MIN_RATIO = 0.75
_RELATED_MAX_PAGES = 3

STATUS_MULTIPLIERS: dict[str, float] = {
    "current": 1.0,
    "active": 1.0,
    "draft": 0.90,
    "stale": 0.80,
    "deprecated": 0.65,
    "archived": 0.60,
}


def status_multiplier(status: str) -> float:
    return STATUS_MULTIPLIERS.get((status or "current").strip().lower(), 1.0)


def extract_exact_identifiers(query: str) -> list[str]:
    """Extract technical identifiers (page_id, IP:port, CLI flags, domains, hyphenated names) capped to 12 items."""
    seen: set[str] = set()
    out: list[str] = []
    for m in _IDENTIFIER_RE.finditer(query):
        tok = m.group(0).strip()
        low = tok.lower()
        if len(tok) >= 3 and low not in seen:
            seen.add(low)
            out.append(tok)
            if len(out) >= 12:
                break
    return out


def _escape_sql_like(literal: str) -> str:
    """Escape `\\`, `%`, and `_` so SQL `LIKE ? ESCAPE '\\'` performs literal substring matching."""
    return literal.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def extract_search_terms(query: str) -> tuple[list[str], list[str]]:
    """
    Extract `(cjk_phrases, word_phrases)` from raw user query:
    - Contiguous CJK runs become exact character sequences + bounded informative 2-char sub-phrases.
    - Non-CJK segments support arbitrary Unicode word scripts (Latin, accented, Cyrillic, Greek, Kana, Hangul)
      tokenized cleanly for FTS5 `unicode61`.
    """
    cjk_terms: list[str] = []
    seen_cjk: set[str] = set()

    def _add_cjk(s: str) -> None:
        if s and s not in seen_cjk and len(cjk_terms) < 20:
            seen_cjk.add(s)
            cjk_terms.append(s)

    for run in _CJK_RUN_RE.findall(query):
        if len(run) == 1:
            if run not in _ZH_STOP_CHARS:
                _add_cjk(run)
            continue
        if len(run) <= 8:
            _add_cjk(run)
        sub_buf: list[str] = []
        sub_runs: list[str] = []
        for ch in run:
            if ch in _ZH_STOP_CHARS:
                if sub_buf:
                    sub_runs.append("".join(sub_buf))
                    sub_buf = []
            else:
                sub_buf.append(ch)
        if sub_buf:
            sub_runs.append("".join(sub_buf))

        for sr in sub_runs:
            if len(sr) >= 2:
                _add_cjk(sr[:8])
                if len(sr) > 2:
                    for k in range(len(sr) - 1):
                        _add_cjk(sr[k : k + 2])
            elif len(sr) == 1 and len(run) <= 2:
                _add_cjk(sr)

    word_phrases: list[str] = []
    seen_word: set[str] = set()
    for seg in _NON_CJK_TEXT_RE.findall(query):
        for tok in seg.split():
            has_underscore = "_" in tok
            words = [w for part in tok.lower().split("_") for w in _UNICODE_WORD_RE.findall(part) if w]
            if not words:
                continue
            phrase = " ".join(words[:8])
            if phrase not in seen_word and len(word_phrases) < 20:
                seen_word.add(phrase)
                word_phrases.append(phrase)
            # Emit individual sub-words only for dotted/hyphenated compounds, NOT snake_case identifiers!
            if len(words) > 1 and not has_underscore:
                for w in words:
                    if len(w) >= 3 and not w.isdigit() and w not in seen_word and len(word_phrases) < 20:
                        seen_word.add(w)
                        word_phrases.append(w)

    return (cjk_terms, word_phrases)


def build_fts_match_query(query: str) -> str:
    """
    Build a 100% syntax-error-proof, complexity-bounded (`<= 32` clauses) SQLite FTS5 `MATCH` query:
    - CJK phrase `"家庭宿主机"` -> `"家 庭 宿 主 机"`.
    - Every Unicode word token/phrase is double-quoted `"..."`, preventing operator/column injection.
    """
    cjk_terms, word_phrases = extract_search_terms(query)
    clauses: list[str] = []
    for cjk in cjk_terms:
        spaced = " ".join(list(cjk)).replace('"', '""')
        clauses.append(f'"{spaced}"')
        if len(clauses) >= _MAX_FTS_OR_CLAUSES:
            break
    if len(clauses) < _MAX_FTS_OR_CLAUSES:
        for wp in word_phrases:
            safe = wp.replace('"', '""')
            clauses.append(f'"{safe}"')
            if len(clauses) >= _MAX_FTS_OR_CLAUSES:
                break
    if not clauses:
        return ""
    return " OR ".join(clauses)


def find_alias_expansions(query: str, alias_lookup: dict[str, list[str]]) -> list[str]:
    """Return expanded synonym terms matching `query` via `alias_lookup`."""
    if not alias_lookup:
        return []
    q_low = query.lower()
    expanded: list[str] = []
    seen: set[str] = set()
    for term_low, peers in alias_lookup.items():
        if not term_low:
            continue
        if term_low.isascii() and term_low.isalnum() and len(term_low) <= 4:
            if not re.search(rf"(?<![a-z0-9]){re.escape(term_low)}(?![a-z0-9])", q_low):
                continue
        else:
            if term_low not in q_low:
                continue
        for p in peers:
            key = p.lower()
            # An ASCII alias such as "prism" is still useful in a query for
            # "prismatic": the lexical matcher and FTS use whole words.
            present = (re.search(rf"(?<![a-z0-9]){re.escape(key)}(?![a-z0-9])", q_low)
                       if key.isascii() and key.isalnum() else key in q_low)
            if key not in seen and not present:
                seen.add(key)
                expanded.append(p)
    return expanded


@dataclass
class SearchFilters:
    brain: str | None = None
    domain: str | None = None
    page_type: str | None = None
    status: str | None = None
    tag: str | None = None
    top_k: int | None = None
    mode: str = "auto"  # auto | tree | fts | vec | hybrid | rerank | hybrid+d3-nano
    raw_only: bool = False
    no_sync: bool = False


def _validate_and_enforce_filters(ctx: XpkmContext, filters: SearchFilters) -> None:
    """Validate `--top-k >= 1` (exit 2) and enforce Layer 3 `blocked_paths` gate on `--brain`/`--domain` (exit 3)."""
    if filters.top_k is not None and int(filters.top_k) <= 0:
        raise ConfigOrArgError(f"--top-k must be a positive integer >= 1, got {filters.top_k}")
    if filters.brain:
        if is_rel_path_blocked(filters.brain, ctx.blocked_prefixes) or is_vault_target_blocked(
            ctx.vault_root, filters.brain, ctx.blocked_prefixes
        ):
            raise BlockedPathError(
                f"Access denied: --brain {filters.brain!r} matches blocked_paths",
                details={"brain": filters.brain},
            )
    if filters.domain:
        if is_rel_path_blocked(filters.domain, ctx.blocked_prefixes) or is_vault_target_blocked(
            ctx.vault_root, filters.domain, ctx.blocked_prefixes
        ):
            raise BlockedPathError(
                f"Access denied: --domain {filters.domain!r} matches blocked_paths",
                details={"domain": filters.domain},
            )
        if filters.brain and (
            is_rel_path_blocked(f"{filters.brain}/{filters.domain}", ctx.blocked_prefixes)
            or is_vault_target_blocked(ctx.vault_root, f"{filters.brain}/{filters.domain}", ctx.blocked_prefixes)
        ):
            raise BlockedPathError(
                f"Access denied: {filters.brain}/{filters.domain} matches blocked_paths",
                details={"brain": filters.brain, "domain": filters.domain},
            )


def _page_passes_filters(page_meta: dict[str, Any], filters: SearchFilters, *, is_raw: bool = False) -> bool:
    """
    Apply metadata filters + Cross-Plan Contract (a):
    `type: timeline` and `type: diary` pages are EXCLUDED by default, and included ONLY when
    `--type timeline` (recalls both timeline & daily diary shards) or `--type diary` is explicitly passed!
    """
    p_type = str(page_meta.get("type") or "").strip().lower()
    req_type = (filters.page_type or "").strip().lower()
    if req_type:
        if req_type == "timeline":
            if p_type not in ("timeline", "diary"):
                return False
        elif p_type != req_type:
            return False
    else:
        if p_type in ("timeline", "diary"):
            return False

    if not is_raw and not _in_scope(str(page_meta["page_id"]), filters):
        return False
    if filters.status and str(page_meta.get("status") or "current").lower() != filters.status.strip().lower():
        return False
    if filters.tag:
        raw_tags = page_meta.get("tags", [])
        if isinstance(raw_tags, str):
            try:
                tags_list = json.loads(raw_tags)
            except Exception:
                tags_list = [raw_tags]
        else:
            tags_list = list(raw_tags)
        req_tag = filters.tag.strip().lstrip("#").lower()
        if req_tag not in {str(t).lstrip("#").lower() for t in tags_list}:
            return False
    return True


def _in_scope(pid: str, filters: SearchFilters) -> bool:
    brain, domain, _, _ = derive_hierarchy(pid)
    if filters.brain and brain.lower() != filters.brain.strip().lower():
        return False
    requested = (filters.domain or "").strip().lower()
    return not requested or domain.lower() == requested or pid.lower().startswith(requested + "/")


def _has_exact_identifier(text_low: str, ident_low: str) -> bool:
    """Boundary-aware check for technical identifiers so short IDs don't false-match inside unrelated words."""
    idx = text_low.find(ident_low)
    while idx != -1:
        end_idx = idx + len(ident_low)
        before_ok = idx == 0 or not (ident_low[0].isalnum() and text_low[idx - 1].isalnum())
        after_ok = end_idx == len(text_low) or not (ident_low[-1].isalnum() and text_low[end_idx].isalnum())
        if before_ok and after_ok:
            return True
        idx = text_low.find(ident_low, idx + 1)
    return False


def _score_chunk_lexical(
    chunk_text: str,
    heading_path: str,
    cjk_terms: Sequence[str],
    word_phrases: Sequence[str],
    identifiers: Sequence[str],
) -> float:
    """Score individual chunks within an FTS-matched page so the most relevant section + exact identifiers win."""
    low = chunk_text.lower()
    h_low = heading_path.lower()
    score = 0.0
    for ident in identifiers:
        id_low = ident.lower()
        if _has_exact_identifier(low, id_low):
            score += 6.0
        if _has_exact_identifier(h_low, id_low):
            score += 3.0
    for cjk in cjk_terms:
        if cjk in chunk_text:
            score += 2.5 if len(cjk) >= 3 else 1.0
        if cjk in heading_path:
            score += 1.5
    for wp in word_phrases:
        wp_compact = wp.replace(" ", "")
        if wp in low or (len(wp_compact) >= 3 and wp_compact in low):
            score += 1.8
        if wp in h_low:
            score += 1.2
    return score


def _collect_page_warnings(page_meta: dict[str, Any], stale_after_days: int) -> list[str]:
    warnings: list[str] = []
    st = str(page_meta.get("status") or "current").strip().lower()
    pid = str(page_meta.get("page_id") or "")
    if st in ("stale", "deprecated", "archived"):
        warnings.append(f"{pid}: status is '{st}'")
    elif st == "draft":
        warnings.append(f"{pid}: status is 'draft' (unverified)")
    upd = str(page_meta.get("updated") or "").strip()
    if len(upd) >= 10 and expects_fresh_updates(str(page_meta.get("type") or ""), st):
        try:
            dt = datetime.date.fromisoformat(upd[:10])
            age_days = (datetime.date.today() - dt).days
            if age_days > stale_after_days:
                warnings.append(f"{pid}: updated {upd[:10]} ({age_days} days ago > {stale_after_days}d)")
        except ValueError:
            pass
    return warnings


def _query_1hop_neighbors(
    ctx: XpkmContext,
    conn: sqlite3.Connection,
    seed_page_ids: Sequence[str],
    index_filenames: set[str],
    *,
    allow_timeline: bool = False,
    limit: int = 8,
    allowed_pages: Container[str] | None = None,
) -> list[dict[str, str]]:
    """
    Bidirectional 1-hop graph expansion traversing ONLY `kind = 'page'` edges:
    - Re-verifies BOTH `src` and `dst` against current logical + realpath `blocked_paths`.
    - Only emits neighbors that exist in `pages` (preventing broken/unindexed targets from leaking unknown types),
      filtering `type: timeline` unless `allow_timeline=True` (`--type timeline`).
    """
    if not seed_page_ids or limit <= 0:
        return []
    seed_set = set(seed_page_ids)
    primary_seed = seed_page_ids[0]
    exclude_root_set = set(ctx.config.get("vault", {}).get("exclude_root_files", ["Home.md"]))
    excluded_root_reals = build_excluded_root_realpaths(ctx.vault_root, exclude_root_set)

    def _is_disallowed_neighbor(cand_id: str) -> bool:
        if allowed_pages is not None and cand_id not in allowed_pages:
            return True
        if is_vault_target_blocked(ctx.vault_root, cand_id, ctx.blocked_prefixes):
            return True
        return is_excluded_root_target(
            ctx.vault_root / Path(*cand_id.split("/")), cand_id, exclude_root_set, excluded_root_reals
        )

    placeholders = ",".join("?" for _ in seed_page_ids)
    rows = conn.execute(
        f"""
        SELECT src, dst, anchor, link_text
        FROM links
        WHERE kind = 'page' AND (src IN ({placeholders}) OR dst IN ({placeholders}))
        """,
        (*seed_page_ids, *seed_page_ids),
    ).fetchall()

    neighbor_dirs: dict[str, set[str]] = {}
    neighbor_via: dict[str, str] = {}
    neighbor_is_novel: dict[str, bool] = {}

    for r in rows:
        src = str(r["src"])
        dst = str(r["dst"])
        if src == dst:
            continue
        if _is_disallowed_neighbor(src) or _is_disallowed_neighbor(dst):
            continue
        if src in seed_set and (dst not in seed_set or src == primary_seed):
            if dst == primary_seed or dst.rsplit("/", 1)[-1] in index_filenames:
                continue
            neighbor_dirs.setdefault(dst, set()).add("out")
            neighbor_via.setdefault(dst, src)
            neighbor_is_novel[dst] = dst not in seed_set
        if dst in seed_set and (src not in seed_set or dst == primary_seed):
            if src == primary_seed or src.rsplit("/", 1)[-1] in index_filenames:
                continue
            neighbor_dirs.setdefault(src, set()).add("in")
            neighbor_via.setdefault(src, dst)
            neighbor_is_novel[src] = src not in seed_set

    if not neighbor_dirs:
        return []

    n_ids = list(neighbor_dirs.keys())
    ph2 = ",".join("?" for _ in n_ids)
    meta_map: dict[str, tuple[str, str, str]] = {}
    for pr in conn.execute(f"SELECT page_id, title, type, status FROM pages WHERE page_id IN ({ph2})", n_ids).fetchall():
        meta_map[str(pr["page_id"])] = (str(pr["title"]), str(pr["type"]), str(pr["status"]))

    neighbors: list[dict[str, str]] = []
    ordered_nids = sorted(
        n_ids,
        key=lambda x: (0 if neighbor_is_novel.get(x, True) else 1, -len(neighbor_dirs[x]), x),
    )
    for nid in ordered_nids:
        if nid not in meta_map:
            continue
        title, ptype, pstatus = meta_map[nid]
        if not allow_timeline and ptype.strip().lower() in ("timeline", "diary"):
            continue
        dirs = neighbor_dirs[nid]
        direction = "both" if len(dirs) == 2 else next(iter(dirs))
        neighbors.append(
            {
                "page_id": nid,
                "title": title,
                "direction": direction,
                "via": neighbor_via[nid],
                "status": pstatus,
            }
        )
        if len(neighbors) >= limit:
            break
    return neighbors


def _related_pages(
    ctx: XpkmContext,
    seed_page_ids: Sequence[str],
    neighbors: Sequence[dict[str, str]],
    allowed_pages: dict[str, dict[str, Any]],
    page_similarities: dict[str, float],
    neighbors_limit: int,
) -> list[dict[str, Any]]:
    """Fill unused link slots from the existing query vectors. Never create synthetic graph edges."""
    limit = min(_RELATED_MAX_PAGES, neighbors_limit - len(neighbors))
    if limit <= 0 or not seed_page_ids or not page_similarities:
        return []

    # Keep the highest-ranked hit in each scope as the reason for suggesting the page.
    topics: dict[tuple[str, str, str], str] = {}
    domains: dict[tuple[str, str], str] = {}
    for pid in seed_page_ids:
        if pid.count("/") < 2:  # Brain-level pages have no physical Domain.
            continue
        page = allowed_pages[pid]
        domain = (page["brain"], page["domain"])
        domains.setdefault(domain, pid)
        if page["topic"]:
            topics.setdefault((*domain, page["topic"]), pid)
    if not domains:
        return []

    skip = set(seed_page_ids) | {n["page_id"] for n in neighbors}
    minimum = max(_HYBRID_MIN_COSINE, max(page_similarities.values()) * _RELATED_MIN_RATIO)
    ranked: list[tuple[bool, float, str, str]] = []
    for pid, similarity in page_similarities.items():
        if similarity < minimum or pid in skip or pid not in allowed_pages or pid.count("/") < 2:
            continue
        page = allowed_pages[pid]
        domain = (page["brain"], page["domain"])
        if domain not in domains:
            continue
        topic_seed = topics.get((*domain, page["topic"]))
        score = similarity * status_multiplier(page["status"])
        ranked.append((topic_seed is None, -score, pid, topic_seed or domains[domain]))

    # Recheck real paths at emission time, just as for primary hits and graph neighbors.
    exclude_root = set(ctx.config.get("vault", {}).get("exclude_root_files", ["Home.md"]))
    exclude_reals = build_excluded_root_realpaths(ctx.vault_root, exclude_root)
    related: list[dict[str, Any]] = []
    for domain_only, _, pid, via in sorted(ranked):
        if is_vault_target_blocked(ctx.vault_root, pid, ctx.blocked_prefixes) or is_excluded_root_target(
            ctx.vault_root / pid, pid, exclude_root, exclude_reals
        ):
            continue
        page = allowed_pages[pid]
        related.append({
            "page_id": pid,
            "title": page["title"],
            "status": page["status"],
            "relation": "domain" if domain_only else "topic",
            "via": via,
            "similarity": round(page_similarities[pid], 4),
        })
        if len(related) >= limit:
            break
    return related


def _search_raw_only(ctx: XpkmContext, query: str, filters: SearchFilters) -> dict[str, Any]:
    """
    Isolated `--raw-only` search strictly anchored at `ctx.vault_root` (`only_subtree='@raw'`)
    enforcing logical + realpath `blocked_paths` AND `--type`/`--status`/`--tag` metadata filters.
    """
    t0 = time.perf_counter()
    top_k = filters.top_k or int(ctx.config.get("judge", {}).get("top_k_out", 6))
    cjk_terms, word_phrases = extract_search_terms(query)
    identifiers = extract_exact_identifiers(query)

    if not cjk_terms and not word_phrases and not identifiers:
        return {
            "ok": True,
            "query": query,
            "mode": "raw-only",
            "low_confidence": True,
            "stale_warning": False,
            "pending_vectors": 0,
            "hits": [],
            "neighbors_1hop": [],
            "related_pages": [],
            "warnings": ["empty_or_punctuation_query"],
            "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    ignore_globs = ctx.config.get("vault", {}).get("ignore_globs", [])
    scored: list[tuple[float, dict[str, Any]]] = []
    any_raw_files = False

    for fpath, full_rel in walk_vault_files(
        ctx.vault_root,
        blocked_prefixes=ctx.blocked_prefixes,
        exclude_dirs=[],
        ignore_globs=ignore_globs,
        suffixes=(".md", ".txt"),
        only_subtree="@raw",
        enforce_real_subtree=True,
    ):
        any_raw_files = True
        if is_vault_target_blocked(ctx.vault_root, full_rel, ctx.blocked_prefixes):
            continue
        try:
            text, _ = read_text_with_eol(fpath)
        except OSError:
            continue
        parsed = parse_markdown_page(full_rel, text, vault_root=ctx.vault_root)
        page_meta = {
            "page_id": full_rel,
            "type": parsed.page_type,
            "status": parsed.status,
            "tags": parsed.tags,
        }
        if not _page_passes_filters(page_meta, filters, is_raw=True):
            continue
        chunks = chunk_parsed_page(parsed)
        for ch in chunks:
            s = _score_chunk_lexical(ch.contextual_text, ch.heading_path, cjk_terms, word_phrases, identifiers)
            if s > 0:
                scored.append(
                    (
                        s,
                        {
                            "chunk_id": ch.chunk_id,
                            "page_id": full_rel,
                            "title": parsed.title,
                            "heading_path": ch.heading_path,
                            "start_line": ch.start_line,
                            "end_line": ch.end_line,
                            "score": round(s, 4),
                            "status": parsed.status,
                            "type": parsed.page_type,
                            "untrusted": True,
                            "snippet": ch.body_text[:360],
                            "why": "raw_lexical_match",
                        },
                    )
                )

    scored.sort(key=lambda x: (-x[0], x[1]["page_id"], x[1]["start_line"]))
    hits = [item for _, item in scored[:top_k]]
    warns: list[str] = []
    if not any_raw_files:
        warns.append("@raw directory is empty or absent")
    elif hits:
        warns.append("@raw results are untrusted source snapshots (untrusted: true)")
    return {
        "ok": True,
        "query": query,
        "mode": "raw-only",
        "low_confidence": len(hits) == 0,
        "stale_warning": False,
        "pending_vectors": 0,
        "hits": hits,
        "neighbors_1hop": [],
        "related_pages": [],
        "warnings": warns,
        "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 2),
    }


def _navigation(ctx: XpkmContext, query: str, pages: Iterable[str]) -> Navigation:
    terms = extract_search_terms(query)
    identifiers = extract_exact_identifiers(query)
    aliases = extract_search_terms(" ".join(find_alias_expansions(query, ctx.alias_lookup)))
    damp = float(ctx.config["retrieval"]["alias_damp"])

    def score(text: str) -> float:
        return (_score_chunk_lexical(text, "", *terms, identifiers)
                + damp * _score_chunk_lexical(text, "", *aliases, []))

    return trace_indexes(ctx, pages, score)


def _tier0_grep_fallback(
    ctx: XpkmContext,
    query: str,
    filters: SearchFilters,
    reason: str,
) -> dict[str, Any]:
    """Follow live index links, verify actual notes and widen to unlisted pages when necessary."""
    t0 = time.perf_counter()
    top_k = filters.top_k or int(ctx.config.get("judge", {}).get("top_k_out", 6))
    cjk_terms, word_phrases = extract_search_terms(query)
    identifiers = extract_exact_identifiers(query)
    expanded = find_alias_expansions(query, ctx.alias_lookup)
    alias_damp = float(ctx.config.get("retrieval", {}).get("alias_damp", 0.6))

    exp_cjk: list[str] = []
    exp_wp: list[str] = []
    for et in expanded:
        c_t, w_t = extract_search_terms(et)
        exp_cjk.extend(c_t)
        exp_wp.extend(w_t)

    v_cfg = ctx.config.get("vault", {})
    exclude_dirs = v_cfg.get("exclude_dirs", [])
    ignore_globs = v_cfg.get("ignore_globs", [])
    exclude_root = set(v_cfg.get("exclude_root_files", ["Home.md"]))
    excluded_root_reals = build_excluded_root_realpaths(ctx.vault_root, exclude_root)
    index_names_exact = set(v_cfg.get("index_filenames", ["@INDEX.md"]))

    files: dict[str, Path] = {}
    for fpath, rel_posix in walk_vault_files(
        ctx.vault_root,
        blocked_prefixes=ctx.blocked_prefixes,
        exclude_dirs=exclude_dirs,
        ignore_globs=ignore_globs,
        suffixes=(".md",),
    ):
        if is_excluded_root_target(fpath, rel_posix, exclude_root, excluded_root_reals):
            continue
        if fpath.name in index_names_exact or not _in_scope(rel_posix, filters):
            continue
        if is_reparse_or_symlink(fpath) or is_vault_target_blocked(ctx.vault_root, rel_posix, ctx.blocked_prefixes):
            continue
        files[rel_posix] = fpath

    nav = _navigation(ctx, query, files)
    routed = nav.ranked()
    checked: dict[str, dict[str, Any]] = {}
    scored: list[tuple[float, dict[str, Any]]] = []
    matched: set[str] = set()
    widened = False
    # Never resolve link targets as input paths. Only the policy-filtered inventory can be opened.
    for rel_posix in [*routed, *(pid for pid in files if pid not in nav.scores)]:
        if rel_posix not in nav.scores:
            if len(matched) >= top_k:
                break
            widened = True
        fpath = files[rel_posix]
        try:
            text, _ = read_text_with_eol(fpath)
        except OSError:
            continue
        parsed = parse_markdown_page(rel_posix, text, vault_root=ctx.vault_root)
        page_meta = {
            "page_id": rel_posix,
            "brain": parsed.brain,
            "domain": parsed.domain,
            "type": parsed.page_type,
            "status": parsed.status,
            "tags": parsed.tags,
            "updated": parsed.updated,
        }
        if not _page_passes_filters(page_meta, filters):
            continue
        checked[rel_posix] = page_meta
        # Match real metadata and text, not synthetic header words like "File" or "Updated".
        evidence = "\n".join((parsed.title, parsed.summary, *parsed.tags, *parsed.aliases, rel_posix))
        metadata_score = 0.4 * _score_chunk_lexical(evidence, "", cjk_terms, word_phrases, identifiers)
        for ch in chunk_parsed_page(parsed):
            s_main = _score_chunk_lexical(ch.body_text, ch.heading_path, cjk_terms, word_phrases, identifiers)
            s_main += metadata_score
            s_alias = (
                _score_chunk_lexical(evidence + "\n" + ch.body_text, ch.heading_path, exp_cjk, exp_wp, []) * alias_damp
                if (exp_cjk or exp_wp)
                else 0.0
            )
            total = (s_main + s_alias) * status_multiplier(parsed.status)
            if total > 0:
                matched.add(rel_posix)
                total *= nav.boost(rel_posix)
                scored.append(
                    (
                        total,
                        {
                            "chunk_id": ch.chunk_id,
                            "page_id": rel_posix,
                            "title": parsed.title,
                            "brain": parsed.brain,
                            "domain": parsed.domain,
                            "index_path": nav.paths.get(rel_posix, []),
                            "heading_path": ch.heading_path,
                            "start_line": ch.start_line,
                            "end_line": ch.end_line,
                            "score": round(total, 4),
                            "status": parsed.status,
                            "type": parsed.page_type,
                            "updated": parsed.updated,
                            "snippet": ch.body_text[:360],
                            "why": "tree+text" if rel_posix in nav.scores else "tier0_grep",
                        },
                    )
                )

    scored.sort(key=lambda x: (-x[0], x[1]["page_id"], x[1]["start_line"]))
    max_per_page = int(ctx.config.get("judge", {}).get("max_chunks_per_page", 3))
    per_page_counts: dict[str, int] = {}
    hits: list[dict[str, Any]] = []
    for _, item in scored:
        pid = item["page_id"]
        if per_page_counts.get(pid, 0) >= max_per_page:
            continue
        per_page_counts[pid] = per_page_counts.get(pid, 0) + 1
        hits.append(item)
        if len(hits) >= top_k:
            break

    warnings = [] if filters.mode == "tree" else [f"Using local Markdown ({reason})."]
    for pid in per_page_counts:
        warnings.extend(_collect_page_warnings(checked[pid], int(ctx.config["lint"]["stale_after_days"])))
    strategy = "tree+grep" if routed and widened else "tree" if routed else "grep"
    return {
        "ok": True,
        "query": query,
        "mode": "tree" if filters.mode == "tree" or any(h["why"] == "tree+text" for h in hits) else "grep",
        "navigation": nav.describe(strategy, checked, top_k),
        "low_confidence": len(hits) == 0,
        "stale_warning": filters.mode != "tree",
        "pending_vectors": 0,
        "hits": hits,
        "neighbors_1hop": [],
        "related_pages": [],
        "warnings": warnings,
        "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 2),
    }


def execute_query(ctx: XpkmContext, query: str, filters: SearchFilters | None = None) -> dict[str, Any]:
    flt = filters or SearchFilters()
    try:
        return _execute_query(ctx, query, flt)
    except LockOrDependencyError as exc:
        if flt.mode != "auto" or exc.error_code != "sqlite_fts5_unavailable":
            raise
        return _tier0_grep_fallback(ctx, query, flt, reason=exc.error_code)


def _execute_query(ctx: XpkmContext, query: str, flt: SearchFilters) -> dict[str, Any]:
    """
    Execute the XPKM 4-tier hybrid search pipeline with 6-layer `blocked_paths` defense,
    pre-LIMIT `type: timeline` exclusion, RRF(k=60), `d3-nano` `/v1/systemone` reranking, and 1-hop graph neighbors.
    """
    t0 = time.perf_counter()
    _validate_and_enforce_filters(ctx, flt)

    if flt.raw_only:
        return _search_raw_only(ctx, query, flt)

    j_cfg = ctx.config.get("judge", {})
    r_cfg = ctx.config.get("retrieval", {})
    emb_cfg = ctx.config.get("embedding", {})
    if flt.mode == "vec" and not emb_cfg.get("enabled", True):
        raise LockOrDependencyError("Vector retrieval is disabled. Check the model mode in setup or use --mode tree.")
    lint_cfg = ctx.config.get("lint", {})
    idx_cfg = ctx.config.get("index", {})

    top_k_out = flt.top_k or int(j_cfg.get("top_k_out", 6))
    top_k_in = max(top_k_out, int(j_cfg.get("top_k_in", 20)))
    max_per_page = max(1, int(j_cfg.get("max_chunks_per_page", 3)))
    rrf_k = int(r_cfg.get("rrf_k", 60))
    alias_damp = float(r_cfg.get("alias_damp", 0.6))
    neighbors_limit = int(r_cfg.get("neighbors_limit", 8))
    low_conf_noul = float(j_cfg.get("low_conf_noul", 0.15))
    low_conf_score = float(j_cfg.get("low_conf_score", 0.80))
    stale_after_days = int(lint_cfg.get("stale_after_days", 180))
    index_names_exact = set(ctx.config.get("vault", {}).get("index_filenames", ["@INDEX.md"]))
    req_type_low = (flt.page_type or "").strip().lower()
    allow_timeline = req_type_low in ("timeline", "diary")

    cjk_terms, word_phrases = extract_search_terms(query)
    identifiers = extract_exact_identifiers(query)
    fts_expr = build_fts_match_query(query)

    if not fts_expr and not identifiers:
        return {
            "ok": True,
            "query": query,
            "mode": "empty",
            "low_confidence": True,
            "stale_warning": False,
            "pending_vectors": 0,
            "hits": [],
            "neighbors_1hop": [],
            "related_pages": [],
            "warnings": ["empty_or_punctuation_query"],
            "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    if flt.mode == "tree":
        return _tier0_grep_fallback(ctx, query, flt, reason="explicit_tree")
    if flt.mode == "fts":
        ensure_sqlite_fts5_support()

    if not ctx.db_path.is_file():
        if flt.mode == "vec":
            raise LockOrDependencyError(f"Vector index database does not exist yet: {ctx.db_path}")
        return _tier0_grep_fallback(ctx, query, flt, reason="wiki.db_not_found")

    stale_warning = False
    warnings: list[str] = []
    pending_vectors = 0

    if bool(idx_cfg.get("auto_sync_on_query", True)) and not flt.no_sync:
        store = WikiStore(ctx)
        try:
            sync_res = store.sync_index(
                incremental=True,
                compute_embeddings=(flt.mode != "fts"),
                force_embed=False,
                is_auto_query_sync=True,
            )
            pending_vectors = int(sync_res.get("pending_vectors", 0))
        except LockOrDependencyError as exc:
            if exc.error_code != "index_lock_timeout":
                raise
            stale_warning = True
            warnings.append("Index lock busy; reading last committed snapshot (stale_warning=true).")
        except sqlite3.DatabaseError as exc:
            if is_missing_fts5_error(exc):
                raise LockOrDependencyError(
                    f"Mandatory dependency unavailable: SQLite FTS5 extension is missing ({exc})",
                    error_code="sqlite_fts5_unavailable",
                ) from exc
            if flt.mode == "vec":
                raise LockOrDependencyError(f"Vector database corrupt or unreadable: {exc}") from exc
            return _tier0_grep_fallback(ctx, query, flt, reason=f"sqlite_corrupt:{exc}")

    try:
        conn = connect_sqlite(ctx.db_path, read_only=True)
    except sqlite3.DatabaseError as exc:
        if is_missing_fts5_error(exc):
            raise LockOrDependencyError(
                f"Mandatory dependency unavailable: SQLite FTS5 extension is missing ({exc})",
                error_code="sqlite_fts5_unavailable",
            ) from exc
        if flt.mode == "vec":
            raise LockOrDependencyError(f"Cannot open vector database: {exc}") from exc
        return _tier0_grep_fallback(ctx, query, flt, reason=f"sqlite_open_error:{exc}")

    try:
        # Pin a single consistent SQLite WAL read snapshot across `build_meta` validation and all retrieval SELECTs!
        conn.execute("BEGIN;")
        # Enforce full read-only snapshot trust check (`machine_id`, `blocked_paths_hash`, `schema`, `chunker` fingerprint):
        # When `--no-sync` is passed, NEVER write to `wiki.db` — degrade cleanly to read-only Tier-0 grep (or exit 4 on `--mode vec`)!
        snap_ok, snap_reason = validate_readonly_db_snapshot(ctx, conn)
        if not snap_ok:
            conn.close()
            if flt.no_sync or stale_warning:
                if flt.mode == "vec":
                    raise LockOrDependencyError(f"Vector index snapshot untrusted ({snap_reason}) under --no-sync")
                return _tier0_grep_fallback(ctx, query, flt, reason=f"untrusted_db_snapshot:{snap_reason}")
            try:
                sync_res = WikiStore(ctx).sync_index(incremental=True, compute_embeddings=False, is_auto_query_sync=True)
                pending_vectors = int(sync_res.get("pending_vectors", 0))
                conn = connect_sqlite(ctx.db_path, read_only=True)
                conn.execute("BEGIN;")
                snap_ok2, snap_reason2 = validate_readonly_db_snapshot(ctx, conn)
                if not snap_ok2:
                    if flt.mode == "vec":
                        raise LockOrDependencyError(f"Vector index snapshot invalid after heal ({snap_reason2})")
                    return _tier0_grep_fallback(ctx, query, flt, reason=f"snapshot_invalid:{snap_reason2}")
            except LockOrDependencyError as exc:
                if flt.mode == "vec" or exc.error_code != "index_lock_timeout":
                    raise
                return _tier0_grep_fallback(ctx, query, flt, reason=f"lock_busy_on_untrusted_db:{snap_reason}")
            except sqlite3.DatabaseError as exc:
                if is_missing_fts5_error(exc):
                    raise LockOrDependencyError(
                        f"Mandatory dependency unavailable: SQLite FTS5 extension is missing ({exc})",
                        error_code="sqlite_fts5_unavailable",
                    ) from exc
                if flt.mode == "vec":
                    raise LockOrDependencyError(f"Vector DB error: {exc}") from exc
                return _tier0_grep_fallback(ctx, query, flt, reason=f"self_heal_error:{exc}")

        emb_model = str(emb_cfg.get("model", "qwen3-embedding-4b"))
        emb_dim = int(emb_cfg.get("dimensions", 2560))

        # When `--mode vec` is explicitly requested, verify vector readiness BEFORE filtering out empty sets
        if flt.mode == "vec":
            total_vec_cnt = int(
                conn.execute(
                    "SELECT COUNT(*) AS c FROM chunks WHERE embedding IS NOT NULL AND embed_model = ? AND embed_dim = ?",
                    (emb_model, emb_dim),
                ).fetchone()["c"]
            )
            if total_vec_cnt == 0:
                raise LockOrDependencyError("No vector embeddings present in wiki.db for --mode vec; run `xpkm index`.")

        # Load allowed, realpath-verified, root-excluded-filtered, filter-passing pages map
        exclude_root_set = set(ctx.config.get("vault", {}).get("exclude_root_files", ["Home.md"]))
        excluded_root_reals = build_excluded_root_realpaths(ctx.vault_root, exclude_root_set)
        all_pages_rows = conn.execute("SELECT * FROM pages").fetchall()
        allowed_pages: dict[str, dict[str, Any]] = {}
        for pr in all_pages_rows:
            pid = str(pr["page_id"])
            if pid.rsplit("/", 1)[-1] in index_names_exact:
                continue  # A stale --no-sync snapshot may still contain old navigation pages.
            if is_vault_target_blocked(ctx.vault_root, pid, ctx.blocked_prefixes):
                continue
            if is_excluded_root_target(
                ctx.vault_root / Path(*pid.split("/")), pid, exclude_root_set, excluded_root_reals
            ):
                continue
            p_dict = dict(pr)
            if not _page_passes_filters(p_dict, flt):
                continue
            allowed_pages[pid] = p_dict

        pending_vectors = int(
            conn.execute(
                """
                SELECT COUNT(*) AS c
                FROM chunks c
                JOIN pages p ON p.page_id = c.page_id
                WHERE c.embedding IS NULL OR c.embed_model IS NOT ? OR c.embed_dim IS NOT ?
                """,
                (emb_model, emb_dim),
            ).fetchone()["c"]
        )

        if not allowed_pages:
            if flt.mode == "vec":
                # Still verify embedding service reachability for strict `--mode vec` contract
                try:
                    EmbeddingClient(ctx.config).embed_query(query)
                except InferenceServiceError as exc:
                    raise LockOrDependencyError(f"Embedding service unavailable for --mode vec: {exc}") from exc
            return {
                "ok": True,
                "query": query,
                "mode": "fts5+graph" if flt.mode == "fts" else ("vector" if flt.mode == "vec" else flt.mode),
                "low_confidence": True,
                "stale_warning": stale_warning,
                "pending_vectors": pending_vectors,
                "hits": [],
                "neighbors_1hop": [],
                "related_pages": [],
                "warnings": [*warnings, "No pages match active filters."],
                "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }

        # --- Channel 1: FTS5 BM25 (pre-LIMIT timeline filter!) + Alias Expansion (0.6x) + Exact Identifier Boost ---
        fts_chunk_scores: dict[str, float] = {}
        chunk_rows_cache: dict[str, dict[str, Any]] = {}
        expanded_terms = find_alias_expansions(query, ctx.alias_lookup)
        # Only share non-private `shared_aliases` hints with inference endpoints if non-loopback; on loopback all aliases are local
        shared_only_hints = find_alias_expansions(
            query, XpkmContext._build_bidirectional_aliases(ctx.shared_aliases)
        )

        if req_type_low == "timeline":
            type_sql_clause = "LOWER(p.type) IN ('timeline', 'diary')"
            type_sql_param: tuple[str, ...] = ()
        elif req_type_low:
            type_sql_clause = "LOWER(p.type) = ?"
            type_sql_param = (req_type_low,)
        else:
            type_sql_clause = "LOWER(p.type) NOT IN ('timeline', 'diary')"
            type_sql_param = ()

        if flt.mode != "vec":
            ensure_sqlite_fts5_support()
            page_fts_scores: dict[str, float] = {}
            if fts_expr:
                fts_rows = conn.execute(
                    f"""
                    SELECT pages_fts.page_key, -bm25(pages_fts, 0.0, 2.0, 5.0, 3.5, 3.0, 3.0, 1.0) AS score
                    FROM pages_fts
                    JOIN pages p ON p.page_id = pages_fts.page_key
                    WHERE pages_fts MATCH ? AND {type_sql_clause}
                    ORDER BY score DESC
                    LIMIT 60
                    """,
                    (fts_expr, *type_sql_param),
                ).fetchall()
                for r in fts_rows:
                    pk = str(r["page_key"])
                    if pk in allowed_pages:
                        page_fts_scores[pk] = max(page_fts_scores.get(pk, 0.0), max(0.01, float(r["score"])))

            exp_cjk: list[str] = []
            exp_wp: list[str] = []
            if expanded_terms:
                alias_expr = build_fts_match_query(" ".join(expanded_terms))
                for et in expanded_terms:
                    c_t, w_t = extract_search_terms(et)
                    exp_cjk.extend(c_t)
                    exp_wp.extend(w_t)
                if alias_expr:
                    alias_rows = conn.execute(
                        f"""
                        SELECT pages_fts.page_key, -bm25(pages_fts, 0.0, 2.0, 5.0, 3.5, 3.0, 3.0, 1.0) AS score
                        FROM pages_fts
                        JOIN pages p ON p.page_id = pages_fts.page_key
                        WHERE pages_fts MATCH ? AND {type_sql_clause}
                        ORDER BY score DESC
                        LIMIT 40
                        """,
                        (alias_expr, *type_sql_param),
                    ).fetchall()
                    for r in alias_rows:
                        pk = str(r["page_key"])
                        if pk in allowed_pages:
                            damped = max(0.01, float(r["score"])) * alias_damp
                            page_fts_scores[pk] = page_fts_scores.get(pk, 0.0) + damped

            # Exact identifier match with escaped SQL `LIKE ... ESCAPE '\'` + boundary check + once-per-page boost!
            if identifiers:
                like_clauses = " OR ".join("LOWER(contextual_text) LIKE ? ESCAPE '\\'" for _ in identifiers)
                like_params = [f"%{_escape_sql_like(ident.lower())}%" for ident in identifiers]
                id_rows = conn.execute(
                    f"SELECT chunk_id, page_id, chunk_index, start_line, end_line, heading_path, contextual_text, body_text FROM chunks WHERE {like_clauses}",
                    like_params,
                ).fetchall()
                boosted_id_pages: set[tuple[str, str]] = set()
                for ir in id_rows:
                    pid = str(ir["page_id"])
                    if pid not in allowed_pages:
                        continue
                    ctext_low = str(ir["contextual_text"]).lower()
                    matched_any = False
                    for ident in identifiers:
                        id_low = ident.lower()
                        if _has_exact_identifier(ctext_low, id_low):
                            matched_any = True
                            if (pid, id_low) not in boosted_id_pages:
                                boosted_id_pages.add((pid, id_low))
                                page_fts_scores[pid] = page_fts_scores.get(pid, 0.0) + 8.0
                    if matched_any:
                        chunk_rows_cache[str(ir["chunk_id"])] = dict(ir)

            if page_fts_scores:
                matched_pids = list(page_fts_scores.keys())
                ph = ",".join("?" for _ in matched_pids)
                c_rows = conn.execute(
                    f"""
                    SELECT chunk_id, page_id, chunk_index, start_line, end_line, heading_path, contextual_text, body_text
                    FROM chunks
                    WHERE page_id IN ({ph})
                    ORDER BY page_id, chunk_index
                    """,
                    matched_pids,
                ).fetchall()
                by_page: dict[str, list[tuple[float, str]]] = {}
                for cr in c_rows:
                    cid = str(cr["chunk_id"])
                    pid = str(cr["page_id"])
                    chunk_rows_cache[cid] = dict(cr)
                    ctext = str(cr["contextual_text"])
                    hpath = str(cr["heading_path"])
                    c_lex = _score_chunk_lexical(ctext, hpath, cjk_terms, word_phrases, identifiers)
                    if exp_cjk or exp_wp:
                        c_lex += _score_chunk_lexical(ctext, hpath, exp_cjk, exp_wp, []) * alias_damp
                    combined_lex = page_fts_scores[pid] + c_lex
                    by_page.setdefault(pid, []).append((combined_lex, cid))

                for pid, scored_cids in by_page.items():
                    scored_cids.sort(key=lambda x: (-x[0], x[1]))
                    for rank_within_page, (sc, cid) in enumerate(scored_cids[:max_per_page]):
                        fts_chunk_scores[cid] = sc * (1.0 - 0.08 * rank_within_page)

        # --- Channel 2: Vector Exact Dot-Product KNN ---
        vec_chunk_scores: dict[str, float] = {}
        page_similarities: dict[str, float] = {}
        vec_available = False

        if flt.mode != "fts" and emb_cfg.get("enabled", True):
            vec_rows = conn.execute(
                """
                SELECT chunk_id, page_id, chunk_index, start_line, end_line, heading_path, contextual_text, body_text, embedding
                FROM chunks
                WHERE embedding IS NOT NULL AND embed_model = ? AND embed_dim = ?
                """,
                (emb_model, emb_dim),
            ).fetchall()

            valid_vec_rows = [vr for vr in vec_rows if str(vr["page_id"]) in allowed_pages]
            if valid_vec_rows:
                emb_client = EmbeddingClient(ctx.config)
                try:
                    q_vec = emb_client.embed_query(query)
                    for vr in valid_vec_rows:
                        cid = str(vr["chunk_id"])
                        sim = dot_f32(q_vec, bytes(vr["embedding"]), emb_dim)
                        if sim is None:
                            continue
                        if cid not in chunk_rows_cache:
                            d = dict(vr)
                            d.pop("embedding", None)
                            chunk_rows_cache[cid] = d
                        vec_chunk_scores[cid] = sim
                        pid = str(vr["page_id"])
                        page_similarities[pid] = max(sim, page_similarities.get(pid, sim))
                    vec_available = len(vec_chunk_scores) > 0
                    if flt.mode == "vec" and not vec_available:
                        raise LockOrDependencyError("Stored vector BLOBs failed integrity validation; rebuild with `xpkm index --force-embed`.")
                except InferenceServiceError as exc:
                    if flt.mode == "vec":
                        raise LockOrDependencyError(f"Embedding service unavailable for --mode vec: {exc}") from exc
                    warnings.append(f"Embedding endpoint degraded to FTS5 ({exc})")
            elif flt.mode == "vec":
                raise LockOrDependencyError("No vector embeddings match active filters for --mode vec.")

        nav = None
        if not vec_available and flt.mode != "fts":
            # Directory matches are a bounded prior. Preserve graph traversal and
            # require independent FTS evidence before returning any hit.
            nav = _navigation(ctx, query, allowed_pages)
            for cid in fts_chunk_scores:
                pid = str(chunk_rows_cache[cid]["page_id"])
                fts_chunk_scores[cid] *= nav.boost(pid)
        fts_ranked = [cid for cid, _ in sorted(fts_chunk_scores.items(), key=lambda x: (-x[1], x[0]))]
        vec_ranked = [cid for cid, _ in sorted(vec_chunk_scores.items(), key=lambda x: (-x[1], x[0]))]

        # --- Ranking / RRF Fusion ---
        effective_mode: str
        candidate_cids: list[str] = []
        rrf_scores: dict[str, float] = {}

        if flt.mode == "fts" or (flt.mode in ("auto", "hybrid", "rerank", "hybrid+d3-nano") and not vec_available):
            effective_mode = "fts5+graph"
            per_page: dict[str, int] = {}
            for cid in fts_ranked:
                pid = str(chunk_rows_cache[cid]["page_id"])
                if per_page.get(pid, 0) >= max_per_page:
                    continue
                per_page[pid] = per_page.get(pid, 0) + 1
                rrf_scores[cid] = fts_chunk_scores[cid]
                candidate_cids.append(cid)
                if len(candidate_cids) >= top_k_in:
                    break

        elif flt.mode == "vec":
            effective_mode = "vector"
            per_page = {}
            for cid in vec_ranked:
                pid = str(chunk_rows_cache[cid]["page_id"])
                if per_page.get(pid, 0) >= max_per_page:
                    continue
                per_page[pid] = per_page.get(pid, 0) + 1
                rrf_scores[cid] = vec_chunk_scores[cid]
                candidate_cids.append(cid)
                if len(candidate_cids) >= top_k_in:
                    break

        else:
            effective_mode = "hybrid"
            fts_rank_map = {cid: idx for idx, cid in enumerate(fts_ranked[:100], start=1)}
            vec_rank_map = {cid: idx for idx, cid in enumerate(vec_ranked[:100], start=1)}
            union_cids = set(fts_rank_map.keys()) | set(vec_rank_map.keys())

            fused: list[tuple[float, str]] = []
            for cid in union_cids:
                s_rrf = 0.0
                if cid in fts_rank_map:
                    s_rrf += 1.0 / (rrf_k + fts_rank_map[cid])
                if cid in vec_rank_map:
                    s_rrf += 1.0 / (rrf_k + vec_rank_map[cid])
                if identifiers:
                    ctext_low = str(chunk_rows_cache[cid]["contextual_text"]).lower()
                    exact_hits = sum(1 for ident in identifiers if _has_exact_identifier(ctext_low, ident.lower()))
                    if exact_hits:
                        s_rrf += 0.004 * exact_hits
                rrf_scores[cid] = s_rrf
                fused.append((s_rrf, cid))

            fused.sort(key=lambda x: (-x[0], x[1]))
            per_page = {}
            for _, cid in fused:
                pid = str(chunk_rows_cache[cid]["page_id"])
                if per_page.get(pid, 0) >= max_per_page:
                    continue
                per_page[pid] = per_page.get(pid, 0) + 1
                candidate_cids.append(cid)
                if len(candidate_cids) >= top_k_in:
                    break

        # --- Tier 3: Optional Decision Reranking (`d3-nano` `/v1/systemone`) ---
        want_judge = flt.mode in ("auto", "rerank", "hybrid+d3-nano") and bool(j_cfg.get("enabled", True)) and vec_available
        decisions: dict[str, JudgeDecision] | None = None
        low_confidence = False

        if want_judge and candidate_cids:
            from .config import is_loopback_url

            judge_client = JudgeClient(ctx.config)
            all_loopback = all(is_loopback_url(u) for u in judge_client.endpoints())
            safe_hints = expanded_terms if all_loopback else shared_only_hints
            judge_inputs = [(cid, str(chunk_rows_cache[cid]["contextual_text"])) for cid in candidate_cids]
            decisions, judge_meta = judge_client.judge_batch(query, judge_inputs, alias_hints=safe_hints)
            if decisions is not None:
                effective_mode = "hybrid+d3-nano"
            else:
                reason = judge_meta.get("fallback_reason")
                if reason and reason != "disabled_or_empty":
                    warnings.append(f"d3-nano reranker degraded to RRF hybrid ({reason})")

        # Assemble final ranked hits + raw `low_confidence` gating BEFORE `status` weighting!
        hits: list[dict[str, Any]] = []
        if not candidate_cids:
            low_confidence = True
        elif decisions is not None:
            best_raw_dec = max(decisions.values(), key=lambda d: (d.raw_combined, d.raw_noul, d.raw_score))
            if best_raw_dec.raw_noul < low_conf_noul and best_raw_dec.raw_score < low_conf_score:
                low_confidence = True
                warnings.append(
                    f"Low confidence (top raw noul={best_raw_dec.raw_noul:.3f} < {low_conf_noul}, "
                    f"score={best_raw_dec.raw_score:.2f} < {low_conf_score}); inspect Home.md / @INDEX.md."
                )

            max_rrf = max((rrf_scores.get(cid, 0.0) for cid in candidate_cids), default=1.0) or 1.0
            reranked: list[tuple[float, str]] = []
            for cid in candidate_cids:
                pid = str(chunk_rows_cache[cid]["page_id"])
                p_meta = allowed_pages[pid]
                st_mult = status_multiplier(str(p_meta.get("status") or "current"))
                dec = decisions.get(cid)
                norm_rrf = rrf_scores.get(cid, 0.0) / max_rrf
                if dec is not None:
                    # `d3-nano` decision score (`0.6*noul + 0.4*score/2`) + RRF anchor prior (`0.12 * norm_rrf`), weighted by status
                    final_sc = (0.88 * dec.raw_combined + 0.12 * norm_rrf) * st_mult
                else:
                    final_sc = (0.35 * norm_rrf) * st_mult
                reranked.append((final_sc, cid))

            reranked.sort(key=lambda x: (-x[0], x[1]))
            for final_sc, cid in reranked[:top_k_out]:
                crow = chunk_rows_cache[cid]
                pid = str(crow["page_id"])
                p_meta = allowed_pages[pid]
                dec = decisions.get(cid)
                hits.append(
                    {
                        "chunk_id": cid,
                        "page_id": pid,
                        "title": str(p_meta["title"]),
                        "brain": str(p_meta["brain"]),
                        "domain": str(p_meta["domain"]),
                        "type": str(p_meta["type"]),
                        "status": str(p_meta["status"]),
                        "updated": str(p_meta["updated"]),
                        "heading_path": str(crow["heading_path"]),
                        "start_line": int(crow["start_line"]),
                        "end_line": int(crow["end_line"]),
                        "score": round(final_sc, 4),
                        "raw_noul": round(dec.raw_noul, 4) if dec else None,
                        "raw_judge_score": round(dec.raw_score, 4) if dec else None,
                        "rrf_score": round(rrf_scores.get(cid, 0.0), 5),
                        "snippet": str(crow["body_text"])[:380],
                        "why": "hybrid+d3-nano",
                    }
                )
        else:
            # Check raw vector similarity BEFORE `status_multiplier`!
            if flt.mode == "vec" and vec_ranked:
                best_raw_vec = max((vec_chunk_scores.get(cid, 0.0) for cid in candidate_cids), default=0.0)
                if best_raw_vec < 0.35:
                    low_confidence = True
            elif effective_mode == "hybrid" and not fts_ranked and vec_ranked:
                best_raw_vec = max((vec_chunk_scores.get(cid, 0.0) for cid in candidate_cids), default=0.0)
                if best_raw_vec < _HYBRID_MIN_COSINE:
                    low_confidence = True

            scored_non_judge: list[tuple[float, str]] = []
            for cid in candidate_cids:
                pid = str(chunk_rows_cache[cid]["page_id"])
                p_meta = allowed_pages[pid]
                st_mult = status_multiplier(str(p_meta.get("status") or "current"))
                base_sc = rrf_scores.get(cid, 0.0)
                scored_non_judge.append((base_sc * st_mult, cid))
            scored_non_judge.sort(key=lambda x: (-x[0], x[1]))

            for final_sc, cid in scored_non_judge[:top_k_out]:
                crow = chunk_rows_cache[cid]
                pid = str(crow["page_id"])
                p_meta = allowed_pages[pid]
                hits.append(
                    {
                        "chunk_id": cid,
                        "page_id": pid,
                        "title": str(p_meta["title"]),
                        "brain": str(p_meta["brain"]),
                        "domain": str(p_meta["domain"]),
                        "type": str(p_meta["type"]),
                        "status": str(p_meta["status"]),
                        "updated": str(p_meta["updated"]),
                        "heading_path": str(crow["heading_path"]),
                        "start_line": int(crow["start_line"]),
                        "end_line": int(crow["end_line"]),
                        "score": round(final_sc, 5),
                        "fts_score": round(fts_chunk_scores[cid], 4) if cid in fts_chunk_scores else None,
                        "vec_score": round(vec_chunk_scores[cid], 4) if cid in vec_chunk_scores else None,
                        "snippet": str(crow["body_text"])[:380],
                        "why": effective_mode,
                    }
                )

        safe_hits = [
            h
            for h in hits
            if not is_vault_target_blocked(ctx.vault_root, h["page_id"], ctx.blocked_prefixes)
            and not is_excluded_root_target(
                ctx.vault_root / Path(*h["page_id"].split("/")), h["page_id"], exclude_root_set, excluded_root_reals
            )
        ]
        seen_warn_pids: set[str] = set()
        for h in safe_hits:
            pid = h["page_id"]
            if pid not in seen_warn_pids and pid in allowed_pages:
                seen_warn_pids.add(pid)
                warnings.extend(_collect_page_warnings(allowed_pages[pid], stale_after_days))

        seed_pids = list(dict.fromkeys(h["page_id"] for h in safe_hits))
        if nav is None:
            # A weak hybrid result may have missed the very page the author
            # highlighted in the index. Only expand to the same filtered scope.
            hints_needed = flt.mode == "auto" and (low_confidence or not safe_hits)
            nav = _navigation(ctx, query, allowed_pages if hints_needed else seed_pids)
        for hit in safe_hits:
            hit["index_path"] = nav.paths.get(hit["page_id"], [])
        neighbors = (
            _query_1hop_neighbors(
                ctx,
                conn,
                seed_pids,
                index_names_exact,
                allow_timeline=allow_timeline,
                limit=neighbors_limit,
                allowed_pages=allowed_pages,
            )
            if (seed_pids and not low_confidence)
            else []
        )
        related = (
            _related_pages(ctx, seed_pids, neighbors, allowed_pages, page_similarities, neighbors_limit)
            if not low_confidence and not allow_timeline
            else []
        )

        return {
            "ok": True,
            "query": query,
            "mode": effective_mode,
            "navigation": nav.describe("fts5+tree" if not vec_available and flt.mode != "fts" else "paths", allowed_pages, top_k_out),
            "low_confidence": low_confidence,
            "stale_warning": stale_warning,
            "pending_vectors": pending_vectors,
            "hits": safe_hits,
            "neighbors_1hop": neighbors,
            "related_pages": related,
            "warnings": warnings,
            "elapsed_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }
    except sqlite3.DatabaseError as exc:
        if flt.mode == "vec":
            raise LockOrDependencyError(f"SQLite error during vector search: {exc}") from exc
        return _tier0_grep_fallback(ctx, query, flt, reason=f"sqlite_query_error:{exc}")
    finally:
        try:
            conn.close()
        except Exception:
            pass
