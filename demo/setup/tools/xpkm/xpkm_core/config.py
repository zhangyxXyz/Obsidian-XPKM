"""4-step XPKM_ROOT resolution chain, Fail-Closed privacy config merge, endpoint origin trust, and aliases loading."""

from __future__ import annotations

import copy
import os
import urllib.parse
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping, Sequence

from .model_profile import load_model_profile
from .safety import (
    BlockedPathError,
    ConfigOrArgError,
    clean_realpath,
    compute_blocked_paths_hash,
    exact_dir_filenames,
    get_host_machine_id,
    is_path_within,
    is_rel_path_blocked,
    is_reparse_or_symlink,
    normalize_blocked_prefixes,
    normalize_rel_path,
    real_relative_posix,
    resolve_safe_vault_path,
)
from .yaml_lite import YamlParseError, load_yaml_file


RESERVED_INDEX_FILENAMES = ("@INDEX.md", "INDEX.md")

DEFAULT_CONFIG: dict[str, Any] = {
    "schema_version": 1,
    "vault": {
        "root": "",
        "layout_mode": "compat",
        "blocked_paths": [],
        "exclude_dirs": [
            ".obsidian",
            "@raw",
            "@example",
            "@attachments",
            "@templates",
            "@template",
            "@logs",
            "@config",
            "@local",
            "setup/skills",
            "setup/agents",
            "setup/tools",
            "setup/obsidian",
        ],
        "exclude_root_files": ["Home.md"],
        "index_filenames": ["@INDEX.md"],
        "ignore_globs": ["*.sync-conflict*", ".fnos*", ".DS_Store", "Thumbs.db"],
    },
    "home": {
        "exclude_brains": [],
    },
    "index": {
        "db_path": "@local/wiki.db",
        "lock_timeout_s": 5,
        "aliases_file": "@config/aliases.yaml",
        "aliases_local_file": "@local/aliases.yaml",
        "auto_sync_on_query": True,
        "inline_embed_max_pages": 10,
        "settle_seconds": 2,
    },
    "chunking": {
        "target_chars": 600,
        "max_chars": 1400,
        "overlap_chars": 80,
        "repeat_table_header": True,
    },
    "embedding": {
        "enabled": True,
        "base_url": "http://127.0.0.1:19292",
        "model": "qwen3-embedding-4b",
        "api_key": "",
        "api_key_env": "XPKM_EMBEDDING_API_KEY",
        "dimensions": 2560,
        "normalize": True,
        "max_batch_items": 8,
        "max_batch_chars": 3200,
        "timeout_s": 120,
        "unload_after_index": False,
        "allow_remote": False,
        "query_instruction": (
            "Given a technical personal wiki query, retrieve relevant markdown sections that directly answer the query"
        ),
    },
    "judge": {
        "enabled": True,
        "base_url": "http://127.0.0.1:19292",
        "model": "d3-nano",
        "protocol": "auto",
        "api_key": "",
        "api_key_env": "XPKM_JUDGE_API_KEY",
        "fallback_urls": [],
        "timeout_s": 60,
        "max_state_chars": 1800,
        "min_success_ratio": 0.5,
        "top_k_in": 20,
        "top_k_out": 6,
        "max_chunks_per_page": 3,
        "low_conf_noul": 0.15,
        "low_conf_score": 0.80,
        "unload_after_query": False,
        "allow_remote": False,
    },
    "retrieval": {
        "rrf_k": 60,
        "alias_damp": 0.6,
        "neighbors_limit": 8,
    },
    "clip": {
        "max_bytes": 5242880,
        "timeout_s": 20,
    },
    "lint": {
        "stale_after_days": 180,
        "max_slug_length": 40,
    },
    "diary": {
        "enabled": True,
        "dir_name": "diary",
        "split_period": "month",
        "template": "@templates/diary.md",
        "roots": [],
        "only_diary_roots": [],
        "exempt_paths": [],
    },
}

_LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def is_loopback_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url.strip())
        return parsed.scheme in ("http", "https") and (parsed.hostname or "").lower() in _LOOPBACK_HOSTS
    except Exception:
        return False


def deep_merge(base: dict[str, Any], override: Mapping[str, Any]) -> dict[str, Any]:
    """Deep-merge dictionaries field-by-field; lists and scalars in `override` replace `base`."""
    merged = copy.deepcopy(base)
    for k, v in override.items():
        if isinstance(v, Mapping) and isinstance(merged.get(k), dict):
            merged[k] = deep_merge(merged[k], v)
        else:
            merged[k] = copy.deepcopy(v)
    return merged


def _read_desktop_fallback_root(home_dir: Path | None = None) -> tuple[str | None, str | None]:
    """
    Step 3: Platform-specific desktop fallback:
    - Windows (`os.name == 'nt'`): User environment variable `HKCU\\Environment\\XPKM_ROOT`
    - macOS / Linux (or explicit `home_dir` test injection): `~/.config/xpkm/root`
    """
    if os.name == "nt" and home_dir is None:
        try:
            import winreg

            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
                val, _ = winreg.QueryValueEx(key, "XPKM_ROOT")
                if isinstance(val, str) and val.strip():
                    expanded = os.path.expandvars(val.strip())
                    return (expanded, "winreg:HKCU\\Environment\\XPKM_ROOT")
        except OSError:
            pass
        return (None, None)

    base_home = home_dir or Path.home()
    cfg_file = base_home / ".config" / "xpkm" / "root"
    if cfg_file.is_file():
        try:
            for line in cfg_file.read_text(encoding="utf-8").splitlines():
                s = line.strip()
                if s and not s.startswith("#"):
                    return (os.path.expanduser(os.path.expandvars(s)), f"file:{cfg_file}")
        except OSError:
            pass
    return (None, None)


def _discover_vault_upward(script_path: Path) -> tuple[Path | None, str | None]:
    """
    Step 4: Upward discovery from `xpkm.py` location (`<vault>/setup/tools/xpkm/xpkm.py`),
    with a regular `@config/config.yaml`. A fresh sync has no derived
    navigation files. Keep the old marker requirement for arbitrary scripts.
    """
    cur = script_path.resolve()
    if cur.is_file():
        cur = cur.parent
    for candidate in [cur, *cur.parents]:
        names = exact_dir_filenames(candidate)
        installed = cur == candidate / "setup" / "tools" / "xpkm"
        if "@config" in names and (installed or any(
            name in names and (candidate / name).is_file() for name in RESERVED_INDEX_FILENAMES
        )):
            cfg_dir = candidate / "@config"
            if cfg_dir.is_dir() and "config.yaml" in exact_dir_filenames(cfg_dir) and (cfg_dir / "config.yaml").is_file():
                return (candidate, f"upward:{script_path}")
    return (None, None)


def resolve_vault_root(
    *,
    cli_vault: str | Path | None = None,
    env: Mapping[str, str] | None = None,
    script_path: str | Path | None = None,
    allow_desktop_fallback: bool = True,
    home_dir: Path | None = None,
    must_exist: bool = True,
) -> tuple[Path, str]:
    """
    4-step XPKM_ROOT resolution chain (does NOT accept legacy XCONTEXT_ROOT):
    1. CLI `--vault <path>`
    2. Process env `XPKM_ROOT`
    3. Desktop fallback: Windows user env `XPKM_ROOT` (`HKCU\\Environment`) / POSIX `~/.config/xpkm/root`
    4. Script upward discovery (installed engine or legacy navigation + shared config)
    5. Otherwise exit code 2 (`ConfigOrArgError`) without creating an empty vault.
    """
    environ = os.environ if env is None else env
    raw_root: str | None = None
    source: str | None = None

    if cli_vault is not None and str(cli_vault).strip():
        raw_root = str(cli_vault).strip()
        source = "cli:--vault"
    elif environ.get("XPKM_ROOT", "").strip():
        raw_root = environ["XPKM_ROOT"].strip()
        source = "env:XPKM_ROOT"
    elif allow_desktop_fallback:
        raw_root, source = _read_desktop_fallback_root(home_dir=home_dir)

    if raw_root is None:
        anchor = Path(script_path) if script_path is not None else Path(__file__).resolve().parent.parent / "xpkm.py"
        up_root, up_source = _discover_vault_upward(anchor)
        if up_root is not None and up_source is not None:
            return (up_root, up_source)

    if raw_root is None or source is None:
        raise ConfigOrArgError(
            "Unable to locate XPKM vault root. Pass `--vault <path>`, set environment variable `XPKM_ROOT`, "
            "configure `~/.config/xpkm/root`, or place `xpkm.py` under `<vault>/setup/tools/xpkm/`."
        )

    vault_path = Path(os.path.expanduser(os.path.expandvars(raw_root))).resolve()
    if must_exist and not vault_path.is_dir():
        raise ConfigOrArgError(f"Vault root directory does not exist: {vault_path} (from {source})")
    return (vault_path, source)


def _merge_aliases_dict(target: dict[str, list[str]], loaded: Any) -> None:
    if loaded is None:
        return
    if not isinstance(loaded, dict):
        raise ConfigOrArgError("aliases.yaml root must be a YAML mapping")
    table = loaded.get("aliases") if isinstance(loaded.get("aliases"), dict) and len(loaded) == 1 else loaded
    if not isinstance(table, dict):
        return
    for canonical, vals in table.items():
        key = str(canonical).strip()
        if not key:
            continue
        bucket = target.setdefault(key, [])
        seen = {x.lower() for x in bucket}
        items = vals if isinstance(vals, list) else ([vals] if vals is not None else [])
        for item in items:
            s = str(item).strip()
            if s and s.lower() not in seen and s.lower() != key.lower():
                seen.add(s.lower())
                bucket.append(s)


def _load_local_privacy_yaml_strict(local_cfg_file: Path) -> dict[str, Any] | None:
    """
    Fail-Closed loader for `@local/config.yaml`:
    - If path exists as a directory, broken symlink, or unreadable entry (`lexists` but not regular file), raise ConfigOrArgError!
    - If YAML is empty (`None`), non-dict, or has invalid `vault.blocked_paths`, raise ConfigOrArgError!
    """
    if not os.path.lexists(local_cfg_file):
        return None
    if not local_cfg_file.is_file():
        raise ConfigOrArgError(
            f"Fail-Closed: local privacy config {local_cfg_file} exists as a non-regular file or broken symlink"
        )
    try:
        local_data = load_yaml_file(local_cfg_file)
    except (OSError, YamlParseError) as exc:
        raise ConfigOrArgError(
            f"Fail-Closed: local privacy/override config {local_cfg_file} is corrupt or unreadable: {exc}"
        ) from exc
    if local_data is None:
        return {}
    if not isinstance(local_data, dict):
        raise ConfigOrArgError(f"Fail-Closed: {local_cfg_file} root must be a YAML mapping")
    vault_sec = local_data.get("vault")
    if vault_sec is not None:
        if not isinstance(vault_sec, dict):
            raise ConfigOrArgError(f"Fail-Closed: 'vault' section in {local_cfg_file} must be a mapping")
        if "blocked_paths" in vault_sec:
            normalize_blocked_prefixes(vault_sec["blocked_paths"])
    return local_data


def _enforce_inference_endpoint_trust(
    merged_cfg: dict[str, Any],
    local_override: dict[str, Any] | None,
    shared_override: dict[str, Any] | None = None,
) -> None:
    """
    Prevent shared `@config/config.yaml` from:
    1) Storing literal secret `api_key` tokens (must live in machine-local `@local/config.yaml` or env vars).
    2) Redirecting wiki chunks or queries to non-loopback remote servers unless authorized in `@local/config.yaml`.
    """
    for sec_name in ("embedding", "judge"):
        sh_sec = (shared_override or {}).get(sec_name)
        if isinstance(sh_sec, dict) and str(sh_sec.get("api_key") or "").strip():
            raise ConfigOrArgError(
                f"Security refusal: literal {sec_name}.api_key must be stored in machine-local '@local/config.yaml' "
                f"(or via {sec_name}.api_key_env), never in shared '@config/config.yaml'"
            )

    local_emb = (local_override or {}).get("embedding") if isinstance((local_override or {}).get("embedding"), dict) else {}
    local_jdg = (local_override or {}).get("judge") if isinstance((local_override or {}).get("judge"), dict) else {}

    for sec_name, sec_dict in (("embedding", merged_cfg.get("embedding", {})), ("judge", merged_cfg.get("judge", {})), ("local.embedding", local_emb), ("local.judge", local_jdg)):
        if isinstance(sec_dict, dict) and "allow_remote" in sec_dict and not isinstance(sec_dict["allow_remote"], bool):
            raise ConfigOrArgError(f"Fail-Closed: {sec_name}.allow_remote must be a strict YAML boolean (true/false)")

    emb_url = str(merged_cfg.get("embedding", {}).get("base_url", "http://127.0.0.1:19292"))
    emb_allow_remote = (
        (local_emb.get("allow_remote") is True)
        or ("base_url" in local_emb)
        or bool(str(local_emb.get("api_key") or "").strip())
    )
    if not is_loopback_url(emb_url) and not emb_allow_remote:
        raise ConfigOrArgError(
            f"Security refusal: non-loopback embedding.base_url {emb_url!r} in shared config requires local `@local/config.yaml` authorization"
        )

    jdg_url = str(merged_cfg.get("judge", {}).get("base_url", "http://127.0.0.1:19292"))
    jdg_allow_remote = (
        (local_jdg.get("allow_remote") is True)
        or ("base_url" in local_jdg)
        or bool(str(local_jdg.get("api_key") or "").strip())
    )
    if not is_loopback_url(jdg_url) and not jdg_allow_remote:
        raise ConfigOrArgError(
            f"Security refusal: non-loopback judge.base_url {jdg_url!r} in shared config requires local `@local/config.yaml` authorization"
        )

    fb_urls = merged_cfg.get("judge", {}).get("fallback_urls") or []
    if not isinstance(fb_urls, list):
        raise ConfigOrArgError("judge.fallback_urls must be a YAML list")
    local_fb_authorized = jdg_allow_remote or ("fallback_urls" in local_jdg)
    for fb in fb_urls:
        if not is_loopback_url(str(fb)) and not local_fb_authorized:
            raise ConfigOrArgError(
                f"Security refusal: non-loopback judge.fallback_urls entry {fb!r} requires local `@local/config.yaml` authorization"
            )


def _validate_local_dir_boundary(vault_root: Path, local_dir: Path) -> None:
    """
    Ensure `local_dir` is not a symlink/junction and, whenever `local_dir` resides inside `vault_root`,
    that its resolved realpath lies strictly within `<vault_root>/@local` so SQLite files never land in synced folders.
    """
    if os.path.lexists(local_dir) and is_reparse_or_symlink(local_dir):
        raise ConfigOrArgError(f"Security refusal: local_dir {local_dir} cannot be a symlink or junction")
    vault_real = clean_realpath(vault_root)
    local_real = clean_realpath(local_dir)
    if is_path_within(local_real, vault_real):
        rel = real_relative_posix(local_real, vault_real).lower()
        if rel != "@local" and not rel.startswith("@local/"):
            raise ConfigOrArgError(
                f"Security refusal: in-vault local_dir {local_dir} must reside strictly inside '<vault>/@local/' (got {rel or '.'!r})"
            )


def _resolve_and_validate_db_path(vault_root: Path, local_dir: Path, raw_db_setting: Any) -> Path:
    """
    Enforce that `index.db_path` (plus `-wal` and `-shm`) resolves strictly inside `local_dir` (`<vault>/@local/`),
    rejecting `..` traversal, symlinks/junctions, or synced vault directories outside `@local/`.
    """
    _validate_local_dir_boundary(vault_root, local_dir)
    if not isinstance(raw_db_setting, str) or not raw_db_setting.strip():
        raise ConfigOrArgError("Fail-Closed: index.db_path must be a non-empty string inside '@local/'")

    raw_str = raw_db_setting.strip()
    raw_clean = raw_str.replace("\\", "/")
    local_real = clean_realpath(local_dir)

    if os.path.isabs(raw_str) or (len(raw_clean) >= 2 and raw_clean[1] == ":"):
        cand_abs = Path(raw_str)
        cand_real = clean_realpath(cand_abs)
        if not is_path_within(cand_real, local_real) or os.path.normcase(str(cand_real)) == os.path.normcase(str(local_real)):
            raise ConfigOrArgError(
                f"Security refusal: index.db_path {raw_str!r} must resolve strictly inside local_dir {local_dir}"
            )
        sub_rel = real_relative_posix(cand_real, local_real)
    else:
        if ".." in raw_clean.split("/"):
            raise ConfigOrArgError(f"Security refusal: '..' segment in index.db_path {raw_str!r} is forbidden")
        norm_rel = raw_clean.lstrip("/")
        if norm_rel == "@local" or not norm_rel.lower().startswith("@local/"):
            raise ConfigOrArgError(
                f"Security refusal: index.db_path {raw_str!r} must reside strictly inside '@local/' (e.g. '@local/wiki.db')"
            )
        try:
            sub_rel = normalize_rel_path(norm_rel[len("@local/") :])
        except ValueError as exc:
            raise ConfigOrArgError(f"Invalid index.db_path {raw_str!r}: {exc}") from exc

    cur = local_dir
    for part in sub_rel.split("/"):
        cur = cur / part
        if os.path.lexists(cur) and is_reparse_or_symlink(cur):
            raise ConfigOrArgError(f"Security refusal: index.db_path component {cur} cannot be a symlink or junction")
        cur_real = clean_realpath(cur)
        if not is_path_within(cur_real, local_real):
            raise ConfigOrArgError(f"Security refusal: index.db_path {raw_str!r} escapes local_dir {local_dir}")

    cand_real = clean_realpath(cur)
    if not is_path_within(cand_real, local_real) or os.path.normcase(str(cand_real)) == os.path.normcase(str(local_real)):
        raise ConfigOrArgError(f"Security refusal: index.db_path {raw_str!r} must resolve to a file inside {local_dir}")
    if os.path.lexists(cur) and cur.is_dir():
        raise ConfigOrArgError(f"Fail-Closed: index.db_path {cur} cannot be a directory")
    for sidecar in (Path(str(cur) + "-wal"), Path(str(cur) + "-shm")):
        if os.path.lexists(sidecar) and is_reparse_or_symlink(sidecar):
            raise ConfigOrArgError(f"Security refusal: SQLite sidecar {sidecar} cannot be a symlink or junction")
    return cur


def _resolve_and_validate_aliases_path(
    vault_root: Path,
    special_dir: Path,
    special_prefix: str,
    raw_setting: Any,
    blocked_prefixes: Sequence[str],
    *,
    setting_name: str,
) -> Path:
    """
    Validate `index.aliases_file` / `index.aliases_local_file` against vault/special_dir boundaries,
    symlink/junction escapes, and `blocked_paths`.
    """
    if not isinstance(raw_setting, str) or not raw_setting.strip():
        raise ConfigOrArgError(f"Fail-Closed: {setting_name} must be a non-empty relative path")
    raw_str = raw_setting.strip()
    raw_clean = raw_str.replace("\\", "/")
    if os.path.isabs(raw_str) or (len(raw_clean) >= 2 and raw_clean[1] == ":"):
        raise ConfigOrArgError(f"Security refusal: {setting_name} {raw_str!r} must be a vault-relative path")
    if ".." in raw_clean.split("/"):
        raise ConfigOrArgError(f"Security refusal: '..' traversal in {setting_name} {raw_str!r} is forbidden")
    try:
        rel_norm = normalize_rel_path(raw_clean)
    except ValueError as exc:
        raise ConfigOrArgError(f"Invalid {setting_name} {raw_str!r}: {exc}") from exc

    if is_rel_path_blocked(rel_norm, blocked_prefixes):
        raise BlockedPathError(
            f"Access denied: {setting_name} {rel_norm!r} matches blocked_paths",
            details={"path": rel_norm},
        )

    if rel_norm.lower() == special_prefix.lower():
        raise ConfigOrArgError(f"Fail-Closed: {setting_name} {raw_str!r} must name a YAML file, not directory {special_prefix!r}")

    vault_real = clean_realpath(vault_root)
    if rel_norm.lower().startswith(special_prefix.lower() + "/"):
        if os.path.lexists(special_dir) and is_reparse_or_symlink(special_dir):
            raise ConfigOrArgError(f"Security refusal: {special_dir} cannot be a symlink or junction")
        sub_rel = rel_norm[len(special_prefix) + 1 :]
        base_real = clean_realpath(special_dir)
        cur = special_dir
        for part in sub_rel.split("/"):
            cur = cur / part
            cur_real = clean_realpath(cur)
            if is_path_within(cur_real, vault_real):
                in_vault_rel = real_relative_posix(cur_real, vault_real)
                if in_vault_rel and is_rel_path_blocked(in_vault_rel, blocked_prefixes):
                    raise BlockedPathError(
                        f"Access denied: {setting_name} {rel_norm!r} resolves to a blocked path",
                        details={"path": rel_norm},
                    )
            if os.path.lexists(cur) and is_reparse_or_symlink(cur):
                raise ConfigOrArgError(f"Security refusal: {setting_name} component {cur} cannot be a symlink or junction")
            if not is_path_within(cur_real, base_real):
                raise ConfigOrArgError(f"Security refusal: {setting_name} {rel_norm!r} escapes {special_dir}")
        return cur

    # Any vault-relative path outside `@config/` or `@local/` must strictly pass `resolve_safe_vault_path`
    safe_target, _ = resolve_safe_vault_path(vault_root, rel_norm, blocked_prefixes)
    return safe_target


@dataclass
class XpkmContext:
    vault_root: Path
    root_source: str
    config_dir: Path
    local_dir: Path
    config: dict[str, Any]
    aliases: dict[str, list[str]]
    shared_aliases: dict[str, list[str]]
    blocked_prefixes: list[str]
    blocked_paths_hash: str
    machine_id: str
    shared_config_exists: bool = False
    local_config_exists: bool = False
    alias_lookup: dict[str, list[str]] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.alias_lookup = self._build_bidirectional_aliases(self.aliases)

    @staticmethod
    def _build_bidirectional_aliases(source_aliases: dict[str, list[str]]) -> dict[str, list[str]]:
        """Map every lowercased term in each synonym group to all sibling terms in that group."""
        lookup: dict[str, list[str]] = {}
        for canonical, syns in source_aliases.items():
            group = [canonical, *syns]
            norm_group: list[str] = []
            seen_g: set[str] = set()
            for t in group:
                t_clean = t.strip()
                if t_clean and t_clean.lower() not in seen_g:
                    seen_g.add(t_clean.lower())
                    norm_group.append(t_clean)
            for member in norm_group:
                m_low = member.lower()
                bucket = lookup.setdefault(m_low, [])
                existing_low = {x.lower() for x in bucket}
                for peer in norm_group:
                    if peer.lower() != m_low and peer.lower() not in existing_low:
                        existing_low.add(peer.lower())
                        bucket.append(peer)
        return lookup

    @property
    def db_path(self) -> Path:
        raw = self.config.get("index", {}).get("db_path", "@local/wiki.db")
        return _resolve_and_validate_db_path(self.vault_root, self.local_dir, raw)

    @property
    def lock_path(self) -> Path:
        return self.local_dir / ".index.lock"

    @property
    def machine_id_path(self) -> Path:
        return self.local_dir / ".machine-id"

    @property
    def backups_dir(self) -> Path:
        return self.local_dir / "backups"


def load_xpkm_context(
    *,
    cli_vault: str | Path | None = None,
    cli_config_dir: str | Path | None = None,
    cli_local_dir: str | Path | None = None,
    env: Mapping[str, str] | None = None,
    script_path: str | Path | None = None,
    allow_desktop_fallback: bool = True,
    home_dir: Path | None = None,
    must_exist: bool = True,
    skip_model_profile: bool = False,
) -> XpkmContext:
    """
    Resolve `vault_root`, deep-merge `@config/config.yaml` + `@local/config.yaml` (Fail-Closed!),
    and union any vault-resident `<vault_root>/@local/config.yaml` `blocked_paths` so `--local-dir`
    can NEVER bypass a vault's own privacy policy!
    """
    environ = os.environ if env is None else env
    vault_root, root_source = resolve_vault_root(
        cli_vault=cli_vault,
        env=environ,
        script_path=script_path,
        allow_desktop_fallback=allow_desktop_fallback,
        home_dir=home_dir,
        must_exist=must_exist,
    )

    cfg_dir_override = cli_config_dir or environ.get("XPKM_CONFIG_DIR", "").strip() or None
    local_dir_override = cli_local_dir or environ.get("XPKM_LOCAL_DIR", "").strip() or None

    config_dir = Path(cfg_dir_override).resolve() if cfg_dir_override else (vault_root / "@config")
    local_dir = Path(local_dir_override).resolve() if local_dir_override else (vault_root / "@local")
    _validate_local_dir_boundary(vault_root, local_dir)

    merged_cfg = copy.deepcopy(DEFAULT_CONFIG)

    # Check shared config (Fail-Closed if path exists as non-file/corrupt)
    shared_cfg_file = config_dir / "config.yaml"
    shared_exists = os.path.lexists(shared_cfg_file)
    shared_data_dict: dict[str, Any] | None = None
    if shared_exists:
        if not shared_cfg_file.is_file():
            raise ConfigOrArgError(f"Shared config {shared_cfg_file} is not a regular file")
        try:
            shared_data = load_yaml_file(shared_cfg_file)
        except (OSError, YamlParseError) as exc:
            raise ConfigOrArgError(f"Failed to parse shared config {shared_cfg_file}: {exc}") from exc
        if shared_data is not None:
            if not isinstance(shared_data, dict):
                raise ConfigOrArgError(f"Shared config {shared_cfg_file} must be a YAML mapping")
            shared_data_dict = shared_data
            merged_cfg = deep_merge(merged_cfg, shared_data)

    # Compute the vault's native effective `blocked_paths` (`vault/@config` merged with `vault/@local`) whenever
    # `--config-dir` or `--local-dir` is overridden, so external directory overrides can NEVER weaken vault privacy!
    vault_native_blocked: list[str] = []
    vault_local_data: dict[str, Any] | None = None
    is_cfg_overridden = os.path.normcase(str(config_dir)) != os.path.normcase(str(vault_root / "@config"))
    is_local_overridden = os.path.normcase(str(local_dir)) != os.path.normcase(str(vault_root / "@local"))
    if is_cfg_overridden or is_local_overridden:
        native_cfg: dict[str, Any] = {"vault": {"blocked_paths": []}}
        vault_shared_cfg_file = vault_root / "@config" / "config.yaml"
        if os.path.lexists(vault_shared_cfg_file):
            if not vault_shared_cfg_file.is_file():
                raise ConfigOrArgError(f"Vault config {vault_shared_cfg_file} is not a regular file")
            try:
                vs_data = load_yaml_file(vault_shared_cfg_file) or {}
            except (OSError, YamlParseError) as exc:
                raise ConfigOrArgError(f"Failed to parse vault config {vault_shared_cfg_file}: {exc}") from exc
            if not isinstance(vs_data, dict):
                raise ConfigOrArgError(f"Vault config {vault_shared_cfg_file} must be a YAML mapping")
            native_cfg = deep_merge(native_cfg, vs_data)

        vault_local_cfg_file = vault_root / "@local" / "config.yaml"
        vault_local_data = _load_local_privacy_yaml_strict(vault_local_cfg_file)
        if vault_local_data:
            native_cfg = deep_merge(native_cfg, vault_local_data)
        vault_native_blocked = normalize_blocked_prefixes(native_cfg.get("vault", {}).get("blocked_paths", []))

    # Load active `<local_dir>/config.yaml` (Fail-Closed!)
    local_cfg_file = local_dir / "config.yaml"
    local_data = _load_local_privacy_yaml_strict(local_cfg_file)
    local_exists = local_data is not None
    if local_data:
        merged_cfg = deep_merge(merged_cfg, local_data)

    _enforce_inference_endpoint_trust(merged_cfg, local_data, shared_data_dict)
    if not skip_model_profile:  # The installer can repair a malformed profile without running inference.
        load_model_profile(vault_root, merged_cfg)

    blocked_raw = merged_cfg.get("vault", {}).get("blocked_paths", [])
    active_blocked = normalize_blocked_prefixes(blocked_raw)
    # Match Suite's legacy config lookup on older synced replicas. Import
    # restrictions only, never model endpoints, credentials or paths.
    for primary, legacy in (("@config", "_config"), ("@local", "_local")):
        if os.path.lexists(vault_root / primary / "config.yaml"):
            continue
        legacy_file = vault_root / legacy / "config.yaml"
        if not os.path.lexists(legacy_file):
            continue
        if is_reparse_or_symlink(legacy_file.parent) or is_reparse_or_symlink(legacy_file):
            raise ConfigOrArgError("Unsafe legacy privacy config. Check local access settings.")
        old = _load_local_privacy_yaml_strict(legacy_file) or {}
        restrictions = (old.get("vault") or {}).get("blocked_paths", old.get("blocked_paths", []))
        vault_native_blocked.extend(normalize_blocked_prefixes(restrictions))
    # Union `vault_native_blocked` (when `--local-dir` was overridden) with `active_blocked`
    seen_b = {p.lower() for p in active_blocked}
    for vb in vault_native_blocked:
        if vb.lower() not in seen_b:
            seen_b.add(vb.lower())
            active_blocked.append(vb)

    merged_cfg.setdefault("vault", {})["blocked_paths"] = active_blocked
    excluded = merged_cfg["vault"].get("exclude_dirs", [])
    if not isinstance(excluded, list) or not all(isinstance(name, str) for name in excluded):
        raise ConfigOrArgError("vault.exclude_dirs must be a list of directories.")
    # Do not invalidate a current database on machines without legacy folders.
    for folder in ("_local", "_config"):
        if os.path.lexists(vault_root / folder) and folder not in excluded:
            excluded.append(folder)
    merged_cfg["vault"]["exclude_dirs"] = excluded
    # Both current and legacy navigation pages stay out of search, even
    # when an existing vault replaces index_filenames with custom exclusions.
    index_names = merged_cfg["vault"].get("index_filenames", [])
    if not isinstance(index_names, list) or any(not isinstance(name, str) for name in index_names):
        raise ConfigOrArgError("vault.index_filenames must be a list of filenames.")
    merged_cfg["vault"]["index_filenames"] = list(dict.fromkeys((*RESERVED_INDEX_FILENAMES, *index_names)))
    # The local overview must never index itself, even under a custom exclusion list.
    root_files = merged_cfg["vault"].get("exclude_root_files", [])
    if not isinstance(root_files, list) or not all(isinstance(name, str) for name in root_files):
        raise ConfigOrArgError("vault.exclude_root_files must be a list of filenames.")
    if "Home.md" not in root_files:
        root_files.append("Home.md")
    merged_cfg["vault"]["exclude_root_files"] = root_files
    blocked_hash = compute_blocked_paths_hash(active_blocked)

    # Validate `index.db_path` strictly inside `local_dir` (`<vault>/@local/`)!
    _resolve_and_validate_db_path(
        vault_root,
        local_dir,
        merged_cfg.get("index", {}).get("db_path", "@local/wiki.db"),
    )

    # Merge shared aliases + optional local private aliases (validating vault boundaries & blocked_paths!)
    shared_aliases: dict[str, list[str]] = {}
    aliases: dict[str, list[str]] = {}
    shared_aliases_raw = merged_cfg.get("index", {}).get("aliases_file", "@config/aliases.yaml")
    local_aliases_raw = merged_cfg.get("index", {}).get("aliases_local_file", "@local/aliases.yaml")

    shared_aliases_path = _resolve_and_validate_aliases_path(
        vault_root,
        config_dir,
        "@config",
        shared_aliases_raw,
        active_blocked,
        setting_name="index.aliases_file",
    )
    local_aliases_path = _resolve_and_validate_aliases_path(
        vault_root,
        local_dir,
        "@local",
        local_aliases_raw,
        active_blocked,
        setting_name="index.aliases_local_file",
    )

    if os.path.lexists(shared_aliases_path):
        if not shared_aliases_path.is_file():
            raise ConfigOrArgError(f"Aliases path {shared_aliases_path} is not a regular file")
        try:
            loaded_sa = load_yaml_file(shared_aliases_path)
            _merge_aliases_dict(shared_aliases, loaded_sa)
            _merge_aliases_dict(aliases, loaded_sa)
        except (OSError, YamlParseError) as exc:
            raise ConfigOrArgError(f"Failed to parse aliases file {shared_aliases_path}: {exc}") from exc

    if os.path.lexists(local_aliases_path):
        if not local_aliases_path.is_file():
            raise ConfigOrArgError(f"Local aliases path {local_aliases_path} is not a regular file")
        try:
            _merge_aliases_dict(aliases, load_yaml_file(local_aliases_path))
        except (OSError, YamlParseError) as exc:
            raise ConfigOrArgError(f"Failed to parse local aliases file {local_aliases_path}: {exc}") from exc

    return XpkmContext(
        vault_root=vault_root,
        root_source=root_source,
        config_dir=config_dir,
        local_dir=local_dir,
        config=merged_cfg,
        aliases=aliases,
        shared_aliases=shared_aliases,
        blocked_prefixes=active_blocked,
        blocked_paths_hash=blocked_hash,
        machine_id=get_host_machine_id(),
        shared_config_exists=shared_exists,
        local_config_exists=local_exists or (vault_local_data is not None),
    )
