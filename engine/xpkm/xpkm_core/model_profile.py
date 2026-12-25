"""Machine-local inference selection shared by the setup wizard and the engine."""

from __future__ import annotations

import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from .safety import ConfigOrArgError, is_reparse_or_symlink


def _validate_url(url: object, mode: str) -> None:
    error = ConfigOrArgError(
        "Expected a loopback HTTP(S) base URL for local, or a trusted HTTPS base URL for remote. "
        "Omit credentials, query strings, fragments and endpoint names."
    )
    if not isinstance(url, str) or any(c.isspace() or not c.isprintable() or c in "\\@?#" for c in url):
        raise error
    try:
        parsed = urlsplit(url)
        host, port = parsed.hostname, parsed.port
    except ValueError:
        raise error from None
    if not host or port == 0 or parsed.netloc.endswith(":") or "%" in host:
        raise error
    loopback = host in {"127.0.0.1", "localhost", "::1"}
    if mode == "local" and (not loopback or parsed.scheme not in ("http", "https")):
        raise error
    if mode == "remote" and (loopback or parsed.scheme != "https"):
        raise error
    if parsed.path.rstrip("/").lower().endswith(("/embeddings", "/systemone", "/rerank", "/models")):
        raise error


def apply_model_profile(raw_profile: dict, merged_cfg: dict) -> None:
    """Override inference keys only. Never carry YAML credentials or failover hosts to another service."""
    mode = raw_profile.get("mode") if isinstance(raw_profile, dict) else None
    if mode not in ("config", "offline", "local", "remote"):
        raise ConfigOrArgError("Invalid mode in @local/models.json")
    fields = {"mode"}
    if mode in ("local", "remote"):
        fields.update(("base_url", "embedding_model", "embedding_dim", "judge_model"))
    if set(raw_profile) - fields:
        raise ConfigOrArgError("Unexpected fields in @local/models.json. Keep credentials in the environment.")
    merged_cfg["model_mode"] = mode
    if mode == "config":
        return
    emb = merged_cfg.setdefault("embedding", {})
    judge = merged_cfg.setdefault("judge", {})
    if mode == "offline":
        emb["enabled"] = judge["enabled"] = False
        return

    url = raw_profile.get("base_url")
    _validate_url(url, mode)
    model = raw_profile.get("embedding_model")
    dim = raw_profile.get("embedding_dim")
    ranker = raw_profile.get("judge_model")
    for value in ([model] if ranker is None else [model, ranker]):
        if not isinstance(value, str) or not value.strip() or not value.isprintable() or value != value.strip():
            raise ConfigOrArgError("Expected a non-empty model ID in @local/models.json")
    if type(dim) is not int or dim <= 0:
        raise ConfigOrArgError("embedding_dim must be a positive integer")
    for name, section in (("EMBEDDING", emb), ("JUDGE", judge)):
        section.update(base_url=url.rstrip("/"), allow_remote=mode == "remote",
                       api_key="", api_key_env=f"XPKM_{mode.upper()}_{name}_API_KEY",
                       api_key_env_only=True)
    emb.update(enabled=True, model=model, dimensions=dim, unload_after_index=False)
    if "qwen3-embedding" not in model.lower():
        emb["query_instruction"] = ""
    judge.update(enabled=ranker is not None, model=ranker or "", fallback_urls=[],
                 protocol="auto", unload_after_query=False)


def load_model_profile(vault: Path, config: dict) -> None:
    """The vault's choice also applies when a caller sets a separate DB directory."""
    profile = vault / "@local/models.json"
    config["model_mode"] = "config"
    if not os.path.lexists(profile):
        return
    try:
        if (is_reparse_or_symlink(profile.parent) or is_reparse_or_symlink(profile)
                or not profile.is_file() or profile.stat().st_nlink != 1):
            raise ConfigOrArgError("Expected an unlinked local file at @local/models.json")
        data = json.loads(profile.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as exc:
        raise ConfigOrArgError("Cannot read @local/models.json. Repair via setup --model-mode config.") from exc
    apply_model_profile(data, config)
