"""Operational subcommands (`init`, `read`, `rename`, `home`, `log`, `status`, `doctor`) with full realpath & snapshot privacy hardening."""

from __future__ import annotations

import datetime
import json
import os
import posixpath
import re
import sqlite3
import sys
import uuid
from pathlib import Path
from typing import Any, Sequence
from urllib.parse import quote

from . import CHUNKER_VERSION, SCHEMA_VERSION, __version__
from .clients import probe_models_endpoint, redact_url, resolve_inference_api_key
from .config import DEFAULT_CONFIG, RESERVED_INDEX_FILENAMES, XpkmContext, _load_local_privacy_yaml_strict
from .obsidian import discover, supplement_links
from .parser import (
    _FENCE_OPEN_RE,
    ParsedPage,
    expects_fresh_updates,
    line_bq_depth_and_rest,
    parse_markdown_page,
    resolve_relative_link_target,
    scan_markdown_link_spans,
    strip_inline_code_spans,
)
from .safety import (
    BlockedPathError,
    CheckFailedError,
    ConfigOrArgError,
    FileLock,
    atomic_write_text,
    build_excluded_root_realpaths,
    clean_realpath,
    decode_bytes_with_eol,
    exact_dir_filenames,
    get_host_machine_id,
    is_excluded_dir,
    is_excluded_root_target,
    is_path_within,
    is_raw_vault_path,
    is_rel_path_blocked,
    is_reparse_or_symlink,
    is_vault_target_blocked,
    matches_ignore_globs,
    normalize_blocked_prefixes,
    normalize_rel_path,
    read_text_with_eol,
    read_text_with_format,
    resolve_safe_vault_path,
    walk_vault_files,
)
from .store import WikiStore, connect_sqlite, validate_readonly_db_snapshot
from .yaml_lite import YamlParseError, dump_yaml, has_pyyaml, load_yaml_file


DEFAULT_BRAINS = (
    ("infra", "基建与工具环境（home-lab / setup-guides / ai-services / dev-tools）"),
    ("study", "系统学习与读书（graphics / reading / cs / ai）"),
    ("work", "工作项目与研发积累"),
    ("life", "日常与私人记录"),
    ("shared", "跨场景全局约定与决策（decisions / conventions / topics）"),
    ("inbox", "顶级暂存区（未归类草稿，status: draft）"),
)

_EXTERNAL_URL_RE = re.compile(r"^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|//)")
_HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.DOTALL)


def _strip_html_comments(val: str) -> str:
    if not val:
        return ""
    cleaned = _HTML_COMMENT_RE.sub("", val).replace("<!--", "").replace("-->", "")
    return re.sub(r"\s+", " ", cleaned).strip()


# ---------------------------------------------------------------------------
# 1. `xpkm init`
# ---------------------------------------------------------------------------
def run_init(vault_path: Path, *, force: bool = False) -> dict[str, Any]:
    """
    Idempotently scaffold an XPKM vault (policy-aware):
    - Reads existing `@config/config.yaml` + `@local/config.yaml` `blocked_paths` (Fail-Closed if corrupt!).
    - Never overwrites an existing `@local/config.yaml` or `@config/config.yaml` carrying privacy policy even under `--force`,
      never scaffolds/touches directories or `@INDEX.md` inside `blocked_paths`, and never clobbers an existing `Home.md`
      or root `@INDEX.md` under `--force` when `blocked_paths` is active!
    """
    vault_root = vault_path.expanduser().resolve()
    vault_root.mkdir(parents=True, exist_ok=True)
    if is_reparse_or_symlink(vault_root):
        raise BlockedPathError(f"Security violation: vault root {vault_root} cannot be a symlink or junction")
    root_real = clean_realpath(vault_root)

    active_blocked_prefixes: list[str] = []
    seen_blk: set[str] = set()
    preserve_shared_cfg = False
    preserve_local_cfg = False

    shared_cfg_p = vault_root / "@config" / "config.yaml"
    if os.path.lexists(shared_cfg_p):
        if not shared_cfg_p.is_file():
            raise ConfigOrArgError(f"Fail-Closed: {shared_cfg_p} exists but is not a regular file")
        try:
            existing_shared = load_yaml_file(shared_cfg_p) or {}
        except (OSError, YamlParseError) as exc:
            raise ConfigOrArgError(f"Fail-Closed: failed to parse existing {shared_cfg_p}: {exc}") from exc
        if isinstance(existing_shared, dict) and isinstance(existing_shared.get("vault"), dict):
            if "blocked_paths" in existing_shared["vault"]:
                for p in normalize_blocked_prefixes(existing_shared["vault"]["blocked_paths"]):
                    if p.lower() not in seen_blk:
                        seen_blk.add(p.lower())
                        active_blocked_prefixes.append(p)
                if active_blocked_prefixes:
                    preserve_shared_cfg = True

    local_cfg_p = vault_root / "@local" / "config.yaml"
    if os.path.lexists(local_cfg_p):
        existing_local = _load_local_privacy_yaml_strict(local_cfg_p)
        preserve_local_cfg = True
        if existing_local and isinstance(existing_local.get("vault"), dict) and "blocked_paths" in existing_local["vault"]:
            for p in normalize_blocked_prefixes(existing_local["vault"]["blocked_paths"]):
                if p.lower() not in seen_blk:
                    seen_blk.add(p.lower())
                    active_blocked_prefixes.append(p)

    created_dirs: list[str] = []
    created_files: list[str] = []
    skipped_files: list[str] = []

    dirs_to_ensure = [
        "@config",
        "@local",
        "@local/backups",
        "@local/logs",
        "@raw/clips",
        "@raw/files",
        "@raw/legacy",
        "@attachments",
        "@logs",
        "meta",
        "setup",
        *[b for b, _ in DEFAULT_BRAINS],
    ]
    for d_rel in dirs_to_ensure:
        if active_blocked_prefixes and (
            is_rel_path_blocked(d_rel, active_blocked_prefixes)
            or is_vault_target_blocked(vault_root, d_rel, active_blocked_prefixes)
        ):
            continue
        dp = vault_root / Path(*d_rel.split("/"))
        dp_real = clean_realpath(dp)
        if not is_path_within(dp_real, root_real):
            raise BlockedPathError(f"Security violation: directory {d_rel!r} escapes vault root")
        if not dp.exists():
            dp.mkdir(parents=True, exist_ok=True)
            created_dirs.append(d_rel)

    def _write_if_needed(rel_posix: str, content: str, *, never_clobber: bool = False) -> None:
        if active_blocked_prefixes and (
            is_rel_path_blocked(rel_posix, active_blocked_prefixes)
            or is_vault_target_blocked(vault_root, rel_posix, active_blocked_prefixes)
        ):
            skipped_files.append(rel_posix)
            return
        fp, _ = resolve_safe_vault_path(vault_root, rel_posix, active_blocked_prefixes)
        if fp.exists() and (not force or never_clobber):
            skipped_files.append(rel_posix)
            return
        # `eol=None, preserve_bom=None` preserves existing file EOL & BOM if `fp` already exists!
        atomic_write_text(fp, content, eol=None, preserve_bom=None)
        created_files.append(rel_posix)

    # Newly scaffolded vaults use directory-local navigation. Legacy configurations
    # without layout_mode continue to inherit the compat default at load time.
    init_config = {**DEFAULT_CONFIG, "vault": {**DEFAULT_CONFIG["vault"], "layout_mode": "strict"}}
    _write_if_needed("@config/config.yaml", dump_yaml(init_config), never_clobber=preserve_shared_cfg)
    _write_if_needed(
        "@config/aliases.yaml",
        "# Shared non-sensitive synonym groups (0.6x damped expansion)\naliases: {}\n",
    )
    _write_if_needed(
        "@local/config.yaml",
        "# Local machine overrides (NEVER sync @local/ across devices!)\n"
        "# Uncomment vault.blocked_paths below to restrict folders on this machine:\n"
        "# vault:\n"
        '#   blocked_paths: ["life"]\n',
        never_clobber=preserve_local_cfg,
    )
    _write_if_needed("@local/.machine-id", get_host_machine_id() + "\n")
    _write_if_needed(
        "@logs/log.md",
        "# XPKM 架构与重大变更日志\n\n> 仅记录重大结构调整、契约演进与决策落地（禁写流水账或被阻断私密明细）。\n",
    )
    _write_if_needed(
        "meta/knowledge-conventions.md",
        "# XPKM 知识库维护规范\n\n"
        "- 知识页路径为 `brain/domain/[topic]/slug.md`，专题目录可省略。目录名采用英文 `lower-kebab-case`。\n"
        "- 根目录、Brain、Domain、Topic 和日记月份目录都使用 `@INDEX.md`。每页仅列直属文档和直接子目录的 `@INDEX.md`。\n"
        "- 使用普通 Markdown 列表和可读标题。上级链接 `- [图形学基础](rendering/@INDEX.md)`，专题内链接 `- [光照模型](lighting.md)`。\n"
        "- 每篇日记在当月目录登记。常规检索跳过导航页、日记与时间轴，查阅日志使用 `--type timeline`。\n"
        "- 新建普通笔记默认使用 `type: note` 与 `status: current`，补充摘要、别名、标签和来源。目录层级由路径推导。\n"
        "- 独立页与叶子页允许中英混合 slug，跨页统一采用标准相对 `.md` 链接。\n"
        "- 本机独占索引与隐私阻断统一存放在 `@local/`，同步客户端仅需排除 `@local/`。\n",
    )

    unblocked_brains = [
        (b, desc)
        for b, desc in DEFAULT_BRAINS
        if not is_rel_path_blocked(b, active_blocked_prefixes)
        and not is_vault_target_blocked(vault_root, b, active_blocked_prefixes)
    ]
    moc_header = "---\ncssclasses: [moc-index, noyaml]\nview-mode: preview\ntags: [moc]\n---\n\n"
    root_links = "".join(
        f"- **[{b}]({b}/@INDEX.md)** — {desc}\n"
        for b, desc in [*unblocked_brains, ("meta", "知识库归档与维护约定")]
        if not is_vault_target_blocked(vault_root, f"{b}/@INDEX.md", active_blocked_prefixes)
    )
    if not active_blocked_prefixes:
        root_links += "\n- **[全库汇总](Home.md)** — 浏览各知识域的文章与摘要\n"
    _write_if_needed(
        "@INDEX.md",
        moc_header + "# XPKM · 个人知识库\n\n## 内容索引\n\n" + root_links,
        never_clobber=bool(active_blocked_prefixes),
    )
    meta_links = ""
    if not is_vault_target_blocked(vault_root, "meta/knowledge-conventions.md", active_blocked_prefixes):
        meta_links = "- **[知识库维护规范](knowledge-conventions.md)** — 目录、文件命名与链接约定\n"
    _write_if_needed("meta/@INDEX.md", moc_header + "# Meta · 规则与约定\n\n" + meta_links)
    for b, desc in unblocked_brains:
        _write_if_needed(f"{b}/@INDEX.md", moc_header + f"# {b} · {desc}\n")

    _write_if_needed(
        "Home.md",
        "# Home · XPKM 知识库总览\n\n> 由 `xpkm home --apply` 自动生成。\n",
        never_clobber=bool(active_blocked_prefixes),
    )

    return {
        "ok": True,
        "vault_root": str(vault_root),
        "machine_id": get_host_machine_id(),
        "created_dirs": created_dirs,
        "created_files": created_files,
        "skipped_files": skipped_files,
    }


# ---------------------------------------------------------------------------
# 2. `xpkm read`
# ---------------------------------------------------------------------------
def _disk_1hop_neighbors(
    ctx: XpkmContext,
    rel_norm: str,
    parsed: ParsedPage,
    index_names_exact: set[str],
    *,
    limit: int = 20,
) -> list[dict[str, str]]:
    """
    Bidirectional (`in`, `out`, `both`) 1-hop page graph fallback when `wiki.db` is absent or untrusted:
    Scans formal non-blocked pages on disk while excluding `exclude_root_files` (`Home.md`), `@INDEX.md`,
    and `type: timeline` (unless `parsed` itself is `type: timeline`).
    """
    allow_timeline = parsed.page_type.strip().lower() in ("timeline", "diary")
    v_cfg = ctx.config.get("vault", {})
    exclude_dirs = v_cfg.get("exclude_dirs", [])
    ignore_globs = v_cfg.get("ignore_globs", [])
    exclude_root = set(v_cfg.get("exclude_root_files", ["Home.md"]))
    excluded_root_reals = build_excluded_root_realpaths(ctx.vault_root, exclude_root)

    disk_pages: dict[str, ParsedPage] = {}
    ci_map: dict[str, str] = {}
    for fpath, cand_rel in walk_vault_files(
        ctx.vault_root,
        blocked_prefixes=ctx.blocked_prefixes,
        exclude_dirs=exclude_dirs,
        ignore_globs=ignore_globs,
        suffixes=(".md",),
    ):
        if fpath.name in index_names_exact:
            continue
        if is_excluded_root_target(fpath, cand_rel, exclude_root, excluded_root_reals):
            continue
        if is_vault_target_blocked(ctx.vault_root, cand_rel, ctx.blocked_prefixes):
            continue
        try:
            c_txt, _ = read_text_with_eol(fpath)
        except OSError:
            continue
        disk_pages[cand_rel] = parse_markdown_page(cand_rel, c_txt, vault_root=ctx.vault_root)
        ci_map[cand_rel.lower()] = cand_rel

    def _canon(pid: str) -> str | None:
        if pid in disk_pages:
            return pid
        if os.name == "nt" and pid.lower() in ci_map:
            return ci_map[pid.lower()]
        return None

    self_canon = _canon(rel_norm) or rel_norm
    neighbor_dirs: dict[str, set[str]] = {}

    for lk in parsed.links:
        if lk.kind == "page" and not lk.is_same_file and not lk.escapes_root and lk.dst:
            if lk.dst.rsplit("/", 1)[-1] in index_names_exact:
                continue
            dst_c = _canon(lk.dst)
            if not dst_c or dst_c == self_canon:
                continue
            if not allow_timeline and disk_pages[dst_c].page_type.strip().lower() in ("timeline", "diary"):
                continue
            neighbor_dirs.setdefault(dst_c, set()).add("out")

    for cand_id, cand_page in disk_pages.items():
        if cand_id == self_canon:
            continue
        if not allow_timeline and cand_page.page_type.strip().lower() in ("timeline", "diary"):
            continue
        for lk in cand_page.links:
            if lk.kind == "page" and not lk.is_same_file and not lk.escapes_root and lk.dst:
                dst_c = _canon(lk.dst)
                if dst_c == self_canon or (os.name == "nt" and lk.dst.lower() == self_canon.lower()):
                    neighbor_dirs.setdefault(cand_id, set()).add("in")

    ordered = sorted(neighbor_dirs.keys(), key=lambda nid: (-len(neighbor_dirs[nid]), nid))
    out: list[dict[str, str]] = []
    for nid in ordered[:limit]:
        dirs = neighbor_dirs[nid]
        direction = "both" if len(dirs) == 2 else next(iter(dirs))
        out.append(
            {
                "page_id": nid,
                "title": disk_pages[nid].title,
                "direction": direction,
                "via": rel_norm,
                "status": disk_pages[nid].status,
            }
        )
    return out


def _parse_line_range(spec: str | None, total_lines: int) -> tuple[int, int]:
    if not spec:
        return (1, max(1, total_lines))
    m = re.match(r"^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$", spec)
    if not m:
        raise ConfigOrArgError(f"Invalid --lines specification {spec!r}; expected 'start-end' (e.g. '10-40')")
    start = int(m.group(1))
    end = int(m.group(2)) if m.group(2) else start
    if start < 1 or end < start:
        raise ConfigOrArgError(f"Invalid --lines range {spec!r}: requires 1 <= start <= end")
    if total_lines == 0:
        return (1, 1)
    return (min(start, total_lines), min(end, total_lines))


def run_read(
    ctx: XpkmContext,
    page_id: str,
    *,
    lines_spec: str | None = None,
    with_neighbors: bool = False,
    allow_raw: bool = False,
) -> dict[str, Any]:
    """
    `blocked_paths`-enforced line reader (`xpkm read <page_id> [--lines a-b] [--neighbors] [--raw]`):
    - Raises `BlockedPathError` (exit code 3) if `page_id` or its symlink target hits `blocked_paths`.
    - Checks BOTH logical AND realpath `@raw/` identity (`is_raw_vault_path`) to enforce `--raw` & `untrusted` warning.
    - Refuses returning unsanitized root `Home.md` (exit code 3) when `blocked_paths` is active and `Home.md` contains blocked sections/links!
    - Validates `wiki.db` snapshot trust & realpaths before querying `--neighbors`.
    """
    req_rel = page_id.strip().replace("\\", "/")
    if allow_raw and not req_rel.lower().startswith("@raw/"):
        cand_raw = f"@raw/{req_rel.lstrip('/')}"
        if not (ctx.vault_root / Path(*req_rel.strip("/").split("/"))).exists() and (
            ctx.vault_root / Path(*cand_raw.split("/"))
        ).exists():
            req_rel = cand_raw

    target_path, rel_norm = resolve_safe_vault_path(ctx.vault_root, req_rel, ctx.blocked_prefixes)
    is_raw = is_raw_vault_path(ctx.vault_root, rel_norm)

    if is_raw and not allow_raw:
        raise ConfigOrArgError(
            f"{rel_norm!r} resolves inside isolated `@raw/`; pass `--raw` explicitly when verifying raw sources."
        )

    if not target_path.is_file():
        raise ConfigOrArgError(f"Page not found: {rel_norm}")

    text, orig_eol = read_text_with_eol(target_path)

    # Layer 3/4 Privacy Guard on synced `Home.md` (both logical `Home.md` AND any symlink/alias resolving to `Home.md`!):
    home_candidate = ctx.vault_root / "Home.md"
    is_home_target = rel_norm.lower() == "home.md" or (
        os.path.lexists(home_candidate)
        and os.path.normcase(str(clean_realpath(target_path))) == os.path.normcase(str(clean_realpath(home_candidate)))
    )
    if is_home_target and ctx.blocked_prefixes:
        leaked_brains = _existing_home_contains_blocked_brain(ctx, text)
        if leaked_brains:
            raise BlockedPathError(
                "Access denied: synced Home.md contains sections restricted by active blocked_paths; "
                "use `xpkm read @INDEX.md` or `xpkm query` instead.",
                details={"path": rel_norm},
            )

    parsed = parse_markdown_page(rel_norm, text, vault_root=ctx.vault_root)
    raw_lines = text.splitlines()
    warnings: list[str] = []
    if ctx.blocked_prefixes and clean_realpath(target_path).name in RESERVED_INDEX_FILENAMES:
        # A synced parent index can still advertise restricted children.
        # Omit the whole entry, including its label, and preserve line numbers.
        hidden = {link.line_no for link in parsed.links
                  if link.dst and not link.escapes_root and not link.is_same_file
                  and is_vault_target_blocked(ctx.vault_root, link.dst, ctx.blocked_prefixes)}
        if hidden:
            for line_no in hidden:
                raw_lines[line_no - 1] = ""
            parsed = parse_markdown_page(rel_norm, "\n".join(raw_lines), vault_root=ctx.vault_root)
            warnings.append("restricted_index_entries_omitted")
    start_l, end_l = _parse_line_range(lines_spec, len(raw_lines))
    sliced_lines = raw_lines[start_l - 1 : end_l] if raw_lines else []

    if is_raw or bool(parsed.frontmatter.get("untrusted")):
        warnings.append("untrusted_raw_source: verify facts before promoting to formal wiki")
    st_low = parsed.status.lower()
    if st_low in ("stale", "deprecated", "archived"):
        warnings.append(f"page_status_{st_low}: check applicability before citing as current truth")
    elif st_low == "draft":
        warnings.append("page_status_draft: treat as unconfirmed clue")

    stale_days = int(ctx.config.get("lint", {}).get("stale_after_days", 180))
    if len(parsed.updated) >= 10 and expects_fresh_updates(parsed.page_type, parsed.status):
        try:
            dt = datetime.date.fromisoformat(parsed.updated[:10])
            age = (datetime.date.today() - dt).days
            if age > stale_days:
                warnings.append(f"stale_updated: last updated {parsed.updated[:10]} ({age}d ago > {stale_days}d)")
        except ValueError:
            pass

    neighbors: list[dict[str, str]] = []
    obsidian_links = False
    if with_neighbors:
        index_names_exact = set(ctx.config.get("vault", {}).get("index_filenames", ["@INDEX.md"]))
        used_db = False
        if ctx.db_path.is_file():
            try:
                conn = connect_sqlite(ctx.db_path, read_only=True)
                try:
                    conn.execute("BEGIN;")
                    snap_ok, _ = validate_readonly_db_snapshot(ctx, conn)
                    if snap_ok:
                        from .search import _query_1hop_neighbors

                        neighbors = _query_1hop_neighbors(
                            ctx,
                            conn,
                            [rel_norm],
                            index_names_exact,
                            allow_timeline=(parsed.page_type.strip().lower() in ("timeline", "diary")),
                            limit=20,
                        )
                        used_db = True
                finally:
                    conn.close()
            except sqlite3.DatabaseError:
                used_db = False

        if not used_db:
            neighbors = _disk_1hop_neighbors(ctx, rel_norm, parsed, index_names_exact, limit=20)
        if not is_raw:
            neighbors, obsidian_links = supplement_links(
                ctx, rel_norm, neighbors, allow_timeline=parsed.page_type.lower() in ("diary", "timeline"),
            )

    return {
        "ok": True,
        "page_id": rel_norm,
        "title": parsed.title,
        "brain": parsed.brain,
        "domain": parsed.domain,
        "topic": parsed.topic,
        "type": parsed.page_type,
        "status": parsed.status,
        "summary": parsed.summary,
        "updated": parsed.updated,
        "created": parsed.created,
        "source": parsed.source,
        "tags": parsed.tags,
        "aliases": parsed.aliases,
        "total_lines": len(raw_lines),
        "start_line": start_l,
        "end_line": end_l,
        "eol": "CRLF" if orig_eol == "\r\n" else "LF",
        "content": "\n".join(sliced_lines),
        "warnings": warnings,
        "neighbors_1hop": neighbors,
        "obsidian_links": obsidian_links,
    }


# ---------------------------------------------------------------------------
# 3. `xpkm rename`
# ---------------------------------------------------------------------------
def _relative_markdown_url(raw_path: str, source: str, target: str, *, directory: bool, angled: bool) -> str:
    """Keep the original spelling when it still resolves correctly after the move."""
    current, _, _, was_dir, escapes = resolve_relative_link_target(source, raw_path)
    if not escapes and current == target and directory == was_dir:
        return raw_path
    relative = posixpath.relpath(target, posixpath.dirname(source) or ".")
    # The resolver URL-decodes paths. Re-escape delimiters and whitespace
    # before reattaching query strings, fragments and optional link titles.
    unsafe = r"[%#?<>\r\n]" if angled else r"[%#?<>()\s]"
    return re.sub(unsafe, lambda m: quote(m[0], safe=""), relative) + ("/" if directory else "")


def _rewrite_markdown_links_for_moves(
    text: str,
    file_old_id: str,
    file_new_id: str,
    move_map_ci: dict[str, str],
) -> tuple[str, int]:
    """
    Rewrite standard Markdown links `[text](target#anchor)` in a single file using case-aware `move_map_ci`
    and `parser.scan_markdown_link_spans`.
    """
    lines = text.split("\n")
    in_fence = False
    fence_char = ""
    fence_len = 0
    fence_bq_depth = 0
    rewritten_count = 0
    parent_changed = posixpath.dirname(file_old_id) != posixpath.dirname(file_new_id)
    is_index_doc = Path(file_new_id).name in RESERVED_INDEX_FILENAMES

    out_lines: list[str] = []
    for line in lines:
        bq_depth, _ = line_bq_depth_and_rest(line)
        if in_fence and bq_depth < fence_bq_depth:
            in_fence, fence_char, fence_len, fence_bq_depth = False, "", 0, 0

        mf = _FENCE_OPEN_RE.match(line)
        if mf:
            mk = mf.group(1)
            if not in_fence:
                in_fence, fence_char, fence_len, fence_bq_depth = True, mk[0], len(mk), bq_depth
                out_lines.append(line)
                continue
            elif bq_depth == fence_bq_depth and mk[0] == fence_char and len(mk) >= fence_len and not mf.group(2).strip():
                in_fence, fence_char, fence_len, fence_bq_depth = False, "", 0, 0
                out_lines.append(line)
                continue

        if in_fence or "](" not in line:
            out_lines.append(line)
            continue

        masked = strip_inline_code_spans(line)
        spans = scan_markdown_link_spans(masked, line)
        if not spans:
            out_lines.append(line)
            continue

        chars = list(line)
        for _, _, _, op, cp, _, raw_inner in reversed(spans):
            inner_str = raw_inner.strip()
            if not inner_str:
                continue

            title_suffix = ""
            m_title = re.match(r'^(.*?)(\s+(?:"[^"]*"|\'[^\']*\'))\s*$', inner_str)
            if m_title:
                target_part = m_title.group(1).strip()
                title_suffix = m_title.group(2)
            else:
                target_part = inner_str

            angled = target_part.startswith("<") and target_part.endswith(">")
            if angled:
                target_part = target_part[1:-1].strip()
            if not target_part or _EXTERNAL_URL_RE.match(target_part):
                continue
            path_query, hash_sep, fragment = target_part.partition("#")
            raw_path, query_sep, query = path_query.partition("?")
            dst_rel, _, is_same, is_dir, escapes = resolve_relative_link_target(file_old_id, target_part)
            if escapes or not dst_rel or is_same:
                continue

            check_dst = f"{dst_rel}/@INDEX.md" if (is_dir and not dst_rel.endswith(".md")) else dst_rel
            new_dst = move_map_ci.get(check_dst.lower()) or move_map_ci.get(dst_rel.lower())
            if not new_dst and not parent_changed:
                continue

            effective_dst = new_dst or dst_rel
            if is_dir and effective_dst.endswith("/@INDEX.md"):
                effective_dst = posixpath.dirname(effective_dst)
            url = _relative_markdown_url(raw_path, file_new_id, effective_dst, directory=is_dir, angled=angled)
            url += f"{query_sep}{query}{hash_sep}{fragment}"
            new_full_inner = (f"<{url}>" if angled else url) + title_suffix
            if new_full_inner == inner_str:
                continue
            chars[op + 1 : cp] = list(raw_inner.replace(inner_str, new_full_inner, 1))
            rewritten_count += 1
            if is_index_doc and new_dst:
                old_fname = Path(dst_rel).name
                new_fname = Path(new_dst).name
                lbl_prefix = f"[{old_fname}]"
                lb_start = op - len(lbl_prefix)
                if lb_start >= 0 and "".join(chars[lb_start:op]) == lbl_prefix:
                    chars[lb_start:op] = list(f"[{new_fname}]")

        out_lines.append("".join(chars))

    return ("\n".join(out_lines), rewritten_count)


def _canonical_disk_rel(vault_root: Path, rel_posix: str) -> str:
    """Recover exact on-disk segment casing for an existing relative path under `vault_root` (fixes NTFS case-variant input!)."""
    cur = vault_root
    actual_parts: list[str] = []
    for seg in rel_posix.split("/"):
        try:
            entries = os.listdir(cur)
        except OSError:
            actual_parts.append(seg)
            cur = cur / seg
            continue
        exact_match = next((e for e in entries if e == seg), None)
        if exact_match is None:
            exact_match = next((e for e in entries if e.lower() == seg.lower()), seg)
        actual_parts.append(exact_match)
        cur = cur / exact_match
    return "/".join(actual_parts)


def _check_directory_path(ctx: XpkmContext, value: str, *, topic: bool) -> tuple[Path, str]:
    """Only allow complete, visible trees. Never move part of a blocked subtree."""
    rel = value.strip().replace("\\", "/").rstrip("/")
    if topic and not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*){2}", rel):
        raise ConfigOrArgError("Topic paths must be brain/domain/topic using lower-kebab-case.")
    if not rel or rel.startswith("/") or ".." in rel.split("/"):
        raise ConfigOrArgError("Specify a vault-relative directory path.")
    path, rel = resolve_safe_vault_path(ctx.vault_root, rel, ctx.blocked_prefixes)
    if any(prefix.lower().startswith(rel.lower() + "/") for prefix in ctx.blocked_prefixes):
        raise BlockedPathError("Cannot rename a directory with restricted descendants.")
    cfg = ctx.config.get("vault", {})
    if is_excluded_dir(rel, cfg.get("exclude_dirs", [])):
        raise ConfigOrArgError("Cannot rename within excluded system directories.")
    current = ctx.vault_root
    for segment in rel.split("/"):
        current /= segment
        if is_reparse_or_symlink(current):
            raise BlockedPathError("Cannot rename a directory through a symlink or junction.")
        if current.exists() and not current.is_dir():
            raise ConfigOrArgError(f"A path component is not a directory: {segment}")
    return path, rel


def _prepare_navigation_move(
    ctx: XpkmContext,
    src: str,
    dst: str,
    move_map_ci: dict[str, str],
    warnings: list[str],
    *,
    directory: bool,
) -> dict[str, tuple[str, str, int]]:
    """Move only the relevant list entry between parent indexes. Child @INDEX.md
    pages and all incoming links use the normal graph-aware file move plan.
    """
    old_idx = posixpath.join(posixpath.dirname(src), "@INDEX.md")
    new_idx = posixpath.join(posixpath.dirname(dst), "@INDEX.md")
    old_target = f"{src}/@INDEX.md" if directory else src
    new_target = f"{dst}/@INDEX.md" if directory else dst
    src_file, _ = resolve_safe_vault_path(ctx.vault_root, old_idx, ctx.blocked_prefixes)
    dst_file, _ = resolve_safe_vault_path(ctx.vault_root, new_idx, ctx.blocked_prefixes)
    if is_reparse_or_symlink(src_file) or is_reparse_or_symlink(dst_file):
        raise BlockedPathError("Cannot edit a directory index through a symlink or junction.")
    if old_target.lower() not in move_map_ci:
        warnings.append(f"Missing {old_target}. Check directory navigation after the move.")
        return {}
    for idx, path in ((old_idx, src_file), (new_idx, dst_file)):
        if "@INDEX.md" not in exact_dir_filenames(path.parent):
            warnings.append(f"Missing {idx}. Check directory navigation after the move.")
            return {}

    original, _ = read_text_with_eol(src_file, strict_utf8=True)
    source = parse_markdown_page(old_idx, original)
    matches = [lk for lk in source.links if lk.kind == "page" and lk.dst.lower() == old_target.lower()]
    if old_idx == new_idx:
        if matches and old_target.lower() != new_target.lower() and any(
            lk.dst.lower() == new_target.lower() for lk in source.links
        ):
            raise ConfigOrArgError(f"Stale destination link to {new_target} in {old_idx}. Resolve it before renaming.")
        return {}  # Rewrite in place, preserving custom labels and annotations.
    if not matches:
        warnings.append(f"No entry for {old_target} in {old_idx}. Check navigation after the move.")
        return {}
    destination, _ = read_text_with_eol(dst_file, strict_utf8=True)
    target = parse_markdown_page(new_idx, destination)
    if len(matches) != 1 or any(
        lk.dst.lower() in (old_target.lower(), new_target.lower()) for lk in target.links
    ):
        raise ConfigOrArgError(f"Duplicate navigation entries for {old_target} or {new_target}.")
    lines = original.splitlines(keepends=True)
    start = matches[0].line_no - 1
    if re.match(r"^ {0,3}(?:\*\*)?\[", lines[start]):
        lines[start] = "- " + lines[start].lstrip()
    bullet = re.match(r"^( {0,3})(?:[-+*]|\d+[.)])\s+", lines[start])
    if not bullet:
        raise ConfigOrArgError(f"Put {old_target} on its own Markdown list line in {old_idx} before moving it.")
    # Preserve any indented continuation of a hand-written item. Never transfer
    # other pages, local fragment links or unrelated prose into another index.
    end = start + 1
    while end < len(lines) and lines[end].strip() and lines[end].startswith(bullet.group(1) + " "):
        end += 1
    if any(lk.kind == "page" and lk is not matches[0] and start < lk.line_no <= end for lk in source.links):
        raise ConfigOrArgError(f"Mixed navigation entry in {old_idx}. Separate unrelated links before moving {old_target}.")

    entry, n_move = _rewrite_markdown_links_for_moves("".join(lines[start:end]), old_idx, new_idx, move_map_ci)
    remaining, n_src = _rewrite_markdown_links_for_moves("".join(lines[:start] + lines[end:]), old_idx, old_idx, move_map_ci)
    updated, n_dst = _rewrite_markdown_links_for_moves(destination, new_idx, new_idx, move_map_ci)
    separator = "\n" if updated.rstrip("\n").split("\n")[-1].lstrip().startswith(("- ", "* ", "+ ")) else "\n\n"
    return {
        old_idx: (original, remaining, n_src),
        new_idx: (destination, updated.rstrip("\n") + separator + entry.rstrip("\n") + "\n", n_dst + n_move),
    }


def run_rename(
    ctx: XpkmContext,
    old_path: str | None = None,
    new_path: str | None = None,
    *,
    with_children: bool = False,
    page_only: bool = False,
    from_topic: str | None = None,
    to_topic: str | None = None,
    from_domain: str | None = None,
    to_domain: str | None = None,
    apply: bool = False,
) -> dict[str, Any]:
    """
    Safe graph-aware page/Topic/Domain rename (`xpkm rename`):
    - Resolves canonical disk casing, validates every source & destination via `resolve_safe_vault_path`,
      rejects overlapping destinations, only unlinks verified written sources, and saves unique backup manifests.
    """
    warnings: list[str] = []
    if ctx.blocked_prefixes:
        warnings.append(
            f"blocked_paths is active ({ctx.blocked_prefixes}); incoming links inside blocked directories cannot be scanned or rewritten."
        )

    v_cfg = ctx.config.get("vault", {})
    exclude_dirs = v_cfg.get("exclude_dirs", [])
    ignore_globs = v_cfg.get("ignore_globs", [])
    exclude_root_set = set(v_cfg.get("exclude_root_files", ["Home.md"]))
    excluded_root_reals = build_excluded_root_realpaths(ctx.vault_root, exclude_root_set)

    move_map: dict[str, str] = {}
    asset_move_map: dict[str, str] = {}

    if page_only and with_children:
        raise ConfigOrArgError("--page-only and --with-children cannot be used together.")
    topic_move = from_topic is not None or to_topic is not None
    domain_move = from_domain is not None or to_domain is not None
    if (topic_move and domain_move) or (
        (topic_move or domain_move) and (old_path or new_path or with_children or page_only)
    ):
        raise ConfigOrArgError("Choose one rename mode: page, --from-topic/--to-topic, or --from-domain/--to-domain.")
    topic_dirs: dict[str, str] = {}
    if topic_move or domain_move:
        source, target = (from_topic, to_topic) if topic_move else (from_domain, to_domain)
        kind = "topic" if topic_move else "domain"
        if not (source and target):
            raise ConfigOrArgError(f"Both --from-{kind} and --to-{kind} must be specified together.")
        src_path, src_root = _check_directory_path(ctx, source, topic=topic_move)
        dst_path, dst_root = _check_directory_path(ctx, target, topic=topic_move)
        if not src_path.is_dir():
            raise ConfigOrArgError(f"Source {kind} does not exist: {src_root}")
        src_root = _canonical_disk_rel(ctx.vault_root, src_root)
        if os.path.lexists(dst_path) or dst_root.lower().startswith(src_root.lower() + "/"):
            raise ConfigOrArgError(f"Destination {kind} already exists or overlaps the source: {dst_root}")

        # Unlike a best-effort index scan, renaming a whole directory must stop if
        # an ignored or redirected child would be silently left behind.
        pending = [(src_root, dst_root)]
        while pending:
            src_dir, dst_dir = pending.pop()
            topic_dirs[src_dir] = dst_dir
            folder, _ = resolve_safe_vault_path(ctx.vault_root, src_dir, ctx.blocked_prefixes)
            for child in sorted(folder.iterdir(), key=lambda p: p.name):
                old, new = f"{src_dir}/{child.name}", f"{dst_dir}/{child.name}"
                if is_reparse_or_symlink(child):
                    raise BlockedPathError("Cannot move a directory containing a symlink or junction.")
                for rel in (old, new):
                    resolve_safe_vault_path(ctx.vault_root, rel, ctx.blocked_prefixes)
                    if is_excluded_dir(rel, exclude_dirs) or matches_ignore_globs(rel, ignore_globs):
                        raise ConfigOrArgError("Directory contains excluded entries. Resolve them before renaming.")
                if child.is_dir():
                    pending.append((old, new))
                elif child.is_file():
                    (move_map if old.lower().endswith(".md") else asset_move_map)[old] = new
                else:
                    raise ConfigOrArgError("Cannot rename a directory containing special files.")

    else:
        if not (old_path and new_path):
            raise ConfigOrArgError("Specify a page pair, --from-topic/--to-topic, or --from-domain/--to-domain.")
        old_rel_in = normalize_rel_path(old_path)
        new_rel = normalize_rel_path(new_path)
        if not old_rel_in.lower().endswith(".md"):
            old_rel_in += ".md"
        if not new_rel.lower().endswith(".md"):
            new_rel += ".md"

        if is_rel_path_blocked(old_rel_in, ctx.blocked_prefixes) or is_rel_path_blocked(new_rel, ctx.blocked_prefixes):
            raise BlockedPathError(f"Access denied: cannot rename from/to blocked_paths ({old_rel_in!r} -> {new_rel!r})")

        old_abs, _ = resolve_safe_vault_path(ctx.vault_root, old_rel_in, ctx.blocked_prefixes)
        if not old_abs.is_file():
            raise ConfigOrArgError(f"Source page does not exist: {old_rel_in}")
        old_rel = _canonical_disk_rel(ctx.vault_root, old_rel_in)
        if ctx.blocked_prefixes and is_excluded_root_target(old_abs, old_rel, exclude_root_set, excluded_root_reals):
            old_txt, _ = read_text_with_eol(old_abs)
            if _existing_home_contains_blocked_brain(ctx, old_txt):
                raise BlockedPathError(
                    "Access denied: synced Home.md contains sections restricted by active blocked_paths and cannot be renamed",
                    details={"path": old_rel},
                )
        if is_excluded_dir(posixpath.dirname(old_rel), exclude_dirs) or is_excluded_dir(posixpath.dirname(new_rel), exclude_dirs):
            raise ConfigOrArgError(f"Cannot rename files inside excluded system directories ({old_rel!r} -> {new_rel!r})")

        new_abs, new_rel = resolve_safe_vault_path(ctx.vault_root, new_rel, ctx.blocked_prefixes)
        if ctx.blocked_prefixes and os.path.lexists(new_abs) and is_excluded_root_target(
            new_abs, new_rel, exclude_root_set, excluded_root_reals
        ):
            raise BlockedPathError(
                "Access denied: cannot overwrite synced Home.md when blocked_paths is active",
                details={"path": new_rel},
            )
        if new_abs.exists() and os.path.normcase(str(old_abs)) != os.path.normcase(str(new_abs)):
            raise ConfigOrArgError(f"Destination page already exists: {new_rel}")

        move_map[old_rel] = new_rel

        old_topic_dir_rel = old_rel[:-3]
        new_topic_dir_rel = new_rel[:-3]
        old_topic_dir_abs = ctx.vault_root / Path(*old_topic_dir_rel.split("/"))
        if not page_only and old_topic_dir_abs.is_dir():
            if not with_children:
                raise ConfigOrArgError(
                    f"{old_rel!r} has a sibling directory {old_topic_dir_rel + '/'!r}. "
                    "Use --page-only to keep that directory or --with-children to move both."
                )
            resolve_safe_vault_path(ctx.vault_root, old_topic_dir_rel, ctx.blocked_prefixes)
            resolve_safe_vault_path(ctx.vault_root, new_topic_dir_rel, ctx.blocked_prefixes)
            for _, c_old in walk_vault_files(
                ctx.vault_root,
                blocked_prefixes=ctx.blocked_prefixes,
                exclude_dirs=exclude_dirs,
                ignore_globs=ignore_globs,
                suffixes=None,
                only_subtree=old_topic_dir_rel,
            ):
                sub_rel = c_old[len(old_topic_dir_rel) :].lstrip("/")
                c_new = f"{new_topic_dir_rel}/{sub_rel}"
                resolve_safe_vault_path(ctx.vault_root, c_old, ctx.blocked_prefixes)
                resolve_safe_vault_path(ctx.vault_root, c_new, ctx.blocked_prefixes)
                if c_old.lower().endswith(".md"):
                    move_map[c_old] = c_new
                else:
                    asset_move_map[c_old] = c_new

    if not move_map and not asset_move_map and not topic_dirs:
        raise ConfigOrArgError("Nothing matched to rename.")

    combined_map = {**move_map, **asset_move_map}
    # Ensure no two sources collide onto the same lowercased destination
    dest_lows = [v.lower() for v in combined_map.values()]
    if len(set(dest_lows)) != len(dest_lows):
        raise ConfigOrArgError("Rename plan contains colliding destination paths.")

    src_low_set = {k.lower() for k in combined_map}
    for o_rel, n_rel in combined_map.items():
        n_abs, _ = resolve_safe_vault_path(ctx.vault_root, n_rel, ctx.blocked_prefixes)
        o_abs, _ = resolve_safe_vault_path(ctx.vault_root, o_rel, ctx.blocked_prefixes)
        if n_abs.exists() and os.path.normcase(str(n_abs)) != os.path.normcase(str(o_abs)) and n_rel.lower() not in src_low_set:
            raise ConfigOrArgError(f"Target path already exists on disk: {n_rel}")

    combined_map_ci = {k.lower(): v for k, v in combined_map.items()}
    move_map_ci = {k.lower(): v for k, v in move_map.items()}
    nav_edits: dict[str, tuple[str, str, int]] = {}
    if topic_move or domain_move:
        combined_map_ci.update({key.lower(): value for key, value in topic_dirs.items()})
        nav_edits = _prepare_navigation_move(ctx, src_root, dst_root, combined_map_ci, warnings, directory=True)
    elif posixpath.basename(old_rel) not in RESERVED_INDEX_FILENAMES:
        nav_edits = _prepare_navigation_move(ctx, old_rel, new_rel, combined_map_ci, warnings, directory=False)

    rewrites: list[dict[str, Any]] = []
    planned_contents: dict[str, tuple[str, str, str, bool]] = {}  # old_id -> (new_id, new_text, eol, has_bom)
    backup_originals: dict[str, dict[str, Any]] = {}

    for fpath, rel_posix in walk_vault_files(
        ctx.vault_root,
        blocked_prefixes=ctx.blocked_prefixes,
        exclude_dirs=exclude_dirs,
        ignore_globs=ignore_globs,
        suffixes=(".md",),
    ):
        orig_text, orig_eol, has_bom = read_text_with_format(fpath, strict_utf8=True)
        if (
            ctx.blocked_prefixes
            and rel_posix not in move_map
            and rel_posix.lower() not in move_map_ci
            and is_excluded_root_target(fpath, rel_posix, exclude_root_set, excluded_root_reals)
            and _existing_home_contains_blocked_brain(ctx, orig_text)
        ):
            warnings.append(
                f"Skipped rewriting {rel_posix!r} because it contains sections restricted by active blocked_paths."
            )
            continue
        dest_id = move_map.get(rel_posix) or move_map_ci.get(rel_posix.lower(), rel_posix)
        if rel_posix in nav_edits:
            expected, new_text, n_rewritten = nav_edits.pop(rel_posix)
            if orig_text != expected:
                raise ConfigOrArgError("Directory navigation changed while planning this rename. Retry.")
        else:
            new_text, n_rewritten = _rewrite_markdown_links_for_moves(
                orig_text, rel_posix, dest_id, combined_map_ci
            )

        if new_text != orig_text or dest_id != rel_posix:
            planned_contents[rel_posix] = (dest_id, new_text, orig_eol, has_bom)
            backup_originals[rel_posix] = {
                "dest_id": dest_id,
                "eol": "CRLF" if orig_eol == "\r\n" else "LF",
                "has_bom": has_bom,
                "original_text": orig_text,
            }
            if new_text != orig_text:
                rewrites.append(
                    {
                        "page_id": dest_id,
                        "original_page_id": rel_posix,
                        "rewritten_links": n_rewritten,
                        "eol_preserved": "CRLF" if orig_eol == "\r\n" else "LF",
                    }
                )

    if nav_edits:
        raise ConfigOrArgError("Could not safely prepare the directory navigation edits.")
    # Verify EVERY planned `.md` move in `move_map` was actually read into `planned_contents`!
    missing_from_plan = [o for o in move_map if o not in planned_contents]
    if missing_from_plan:
        raise ConfigOrArgError(f"Aborted rename: failed to prepare source file(s): {missing_from_plan}")

    backup_file_str: str | None = None
    if apply:
        tx_id = f"{datetime.datetime.now().strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}"
        backup_path = ctx.backups_dir / f"rename-{tx_id}.json"
        atomic_write_text(
            backup_path,
            json.dumps(
                {
                    "tx_id": tx_id,
                    "vault_root": str(ctx.vault_root),
                    "moves": move_map,
                    "asset_moves": asset_move_map,
                    "topic_directories": topic_dirs,
                    "files": backup_originals,
                },
                ensure_ascii=False,
                indent=2,
            )
            + "\n",
            eol="\n",
        )
        backup_file_str = str(backup_path)

        for new_dir in topic_dirs.values():
            target, _ = resolve_safe_vault_path(ctx.vault_root, new_dir, ctx.blocked_prefixes)
            target.mkdir(parents=True, exist_ok=False)

        for a_old, a_new in asset_move_map.items():
            a_src, _ = resolve_safe_vault_path(ctx.vault_root, a_old, ctx.blocked_prefixes)
            a_dst, _ = resolve_safe_vault_path(ctx.vault_root, a_new, ctx.blocked_prefixes)
            a_dst.parent.mkdir(parents=True, exist_ok=True)
            resolve_safe_vault_path(ctx.vault_root, a_new, ctx.blocked_prefixes)
            os.replace(a_src, a_dst)

        written_dest_norms: set[str] = set()
        for old_id, (dest_id, new_txt, eol, has_bom) in planned_contents.items():
            dst_p, _ = resolve_safe_vault_path(ctx.vault_root, dest_id, ctx.blocked_prefixes)
            atomic_write_text(dst_p, new_txt, eol=eol, preserve_bom=has_bom)
            written_dest_norms.add(os.path.normcase(str(dst_p)))

        # Only unlink `old_p` when `old_id` was in `planned_contents` AND its destination is distinct and was NOT written over `old_p`!
        for old_id, (dest_id, _, _, _) in planned_contents.items():
            if old_id == dest_id:
                continue
            old_p, _ = resolve_safe_vault_path(ctx.vault_root, old_id, ctx.blocked_prefixes)
            if os.path.normcase(str(old_p)) not in written_dest_norms and old_p.is_file():
                old_p.unlink()

        # Remove only verified empty directories, deepest first. Preserve any
        # files created by another editor or sync client during this operation.
        for old_dir in reversed(topic_dirs):
            old_folder, _ = resolve_safe_vault_path(ctx.vault_root, old_dir, ctx.blocked_prefixes)
            try:
                old_folder.rmdir()
            except OSError:
                warnings.append(f"Could not remove old directory {old_dir!r}. Check for concurrent edits.")

        if ctx.db_path.is_file():
            try:
                WikiStore(ctx).sync_index(incremental=True, compute_embeddings=False)
            except Exception as exc:
                warnings.append(f"Index incremental refresh deferred: {exc}")

    return {
        "ok": True,
        "dry_run": not apply,
        "applied": apply,
        "moves": move_map,
        "asset_moves": asset_move_map,
        "topic_directories": topic_dirs,
        "rewritten_files_count": len(rewrites),
        "rewrites": rewrites,
        "backup_manifest": backup_file_str,
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# 4. `xpkm home`
# ---------------------------------------------------------------------------
def _existing_home_contains_blocked_brain(ctx: XpkmContext, existing_home_text: str) -> list[str]:
    """
    Layer 4 Privacy & Anti-Clobber Check:
    Detect whether an existing synced `Home.md` contains sections (including 0–3 space indented or formatted
    CommonMark ATX headings), legacy HTML markers, Markdown links, OR Obsidian `[[wikilinks]]`/`![[embeds]]`
    (logical or realpath!) for any active `blocked_paths`.
    """
    if not ctx.blocked_prefixes or not existing_home_text.strip():
        return []
    # A partial restriction may still leave visible siblings in the same brain.
    # Only grant this exception for a byte-equivalent local rendering.
    if (existing_home_text.startswith(_HOME_HEADER + _HOME_NOTICE + "\n")
            and existing_home_text == generate_home_markdown(ctx)[0]):
        return []
    found: list[str] = []
    seen_f: set[str] = set()
    low_text = existing_home_text.lower()
    parsed_home = parse_markdown_page("Home.md", existing_home_text, vault_root=ctx.vault_root)

    def _record_pref(pref: str) -> None:
        if pref.lower() not in seen_f:
            seen_f.add(pref.lower())
            found.append(pref)

    for pref in ctx.blocked_prefixes:
        p_low = pref.strip().replace("\\", "/").strip("/").lower()
        if not p_low:
            continue
        top_brain = p_low.split("/", 1)[0]
        patterns = [
            rf"(?m)^[ ]{{0,3}}#{{1,6}}\s+{re.escape(p_low)}(?:\s|·|/|\(|（|:|：|$)",
            rf"(?m)^[ ]{{0,3}}#{{1,6}}\s+{re.escape(top_brain)}(?:\s|·|/|\(|（|:|：|$)",
            rf"<!--\s*xpkm-brain:\s*{re.escape(top_brain)}\s*-->",
            rf"<!--\s*xpkm-brain:\s*{re.escape(p_low)}\s*-->",
        ]
        heading_tok_re = re.compile(
            rf"^(?:{re.escape(p_low)}|{re.escape(top_brain)})(?:\s|·|/|\(|（|:|：|$)"
        )
        if any(re.search(pat, low_text) for pat in patterns) or any(
            heading_tok_re.match(h.clean_text.strip().lower()) or heading_tok_re.match(h.raw_text.strip().lower())
            for h in parsed_home.headings
        ):
            _record_pref(pref)

    def _check_blocked_link_candidate(cand: str) -> None:
        if not cand:
            return
        if is_rel_path_blocked(cand, ctx.blocked_prefixes) or is_vault_target_blocked(
            ctx.vault_root, cand, ctx.blocked_prefixes
        ):
            matched_any = False
            for pref in ctx.blocked_prefixes:
                if is_rel_path_blocked(cand, [pref]) or is_vault_target_blocked(ctx.vault_root, cand, [pref]):
                    _record_pref(pref)
                    matched_any = True
            if not matched_any and not found:
                found.append(cand)

    # Check all standard Markdown links inside `Home.md` (logical + realpath + directory parent)
    for lk in parsed_home.links:
        if lk.dst:
            _check_blocked_link_candidate(lk.dst)
            if lk.is_dir_link and lk.dst.endswith("/@INDEX.md"):
                _check_blocked_link_candidate(posixpath.dirname(lk.dst))

    # Check all Obsidian `[[wikilink]]` and `![[embed]]` targets inside `Home.md` (with & without `.md`)
    for wl in parsed_home.wikilinks:
        wl_tgt = wl.target.strip().replace("\\", "/")
        if not wl_tgt:
            continue
        wl_root = wl_tgt.lstrip("/")
        if wl_root:
            _check_blocked_link_candidate(wl_root)
            if not Path(wl_root).suffix:
                _check_blocked_link_candidate(f"{wl_root}.md")
        dst_wl, _, wl_same, wl_dir, wl_escapes = resolve_relative_link_target("Home.md", wl_tgt)
        if not wl_same and not wl_escapes and dst_wl:
            _check_blocked_link_candidate(dst_wl)
            if not Path(dst_wl).suffix:
                _check_blocked_link_candidate(f"{dst_wl}.md")
            if wl_dir:
                _check_blocked_link_candidate(posixpath.dirname(dst_wl))

    return found


_HOME_HEADER = "# Home · XPKM 知识库总览\n\n"
_HOME_NOTICE = "> 本机自动生成的知识库总览。编辑笔记后自动更新，也可运行 `xpkm navigation --apply` 刷新。"
_LEGACY_NOTICES = (
    "> 由 `xpkm home --apply` 自动生成。",
    "> 派生导航总览（由 `xpkm home` 自动生成；修改正文后运行 `xpkm home --apply` 刷新）。",
)


def _home_link(path: str) -> str:
    return re.sub(r"[%#?<>\[\]()\s]", lambda m: quote(m.group()), path)


def generate_home_markdown(ctx: XpkmContext) -> tuple[str, dict[str, int]]:
    """Deterministically build root `Home.md` overview respecting `home.exclude_brains` and `blocked_paths`."""
    from .directory import mentions_restricted_path

    def navigation_path(directory: str) -> str | None:
        names = exact_dir_filenames(ctx.vault_root / directory)
        for name in RESERVED_INDEX_FILENAMES:
            rel = posixpath.join(directory, name)
            if name in names and not is_vault_target_blocked(ctx.vault_root, rel, ctx.blocked_prefixes):
                if (ctx.vault_root / rel).is_file():
                    return rel
        return None

    v_cfg = ctx.config.get("vault", {})
    exclude_dirs = v_cfg.get("exclude_dirs", [])
    ignore_globs = v_cfg.get("ignore_globs", [])
    exclude_root = set(v_cfg.get("exclude_root_files", ["Home.md"]))
    excluded_root_reals = build_excluded_root_realpaths(ctx.vault_root, exclude_root)
    index_names_exact = set(v_cfg.get("index_filenames", ["@INDEX.md"]))
    exclude_brains_low = {
        str(b).strip().strip("/").lower() for b in (ctx.config.get("home", {}).get("exclude_brains") or []) if str(b).strip()
    }

    by_brain: dict[str, list[tuple[str, str, str, str]]] = {}
    diary_shards_by_brain: dict[str, int] = {}
    diary_dir_name = str((ctx.config.get("diary") or {}).get("dir_name") or "diary").strip().lower()

    for fpath, rel_posix in walk_vault_files(
        ctx.vault_root,
        blocked_prefixes=ctx.blocked_prefixes,
        exclude_dirs=exclude_dirs,
        ignore_globs=ignore_globs,
        suffixes=(".md",),
    ):
        if is_excluded_root_target(fpath, rel_posix, exclude_root, excluded_root_reals):
            continue
        if fpath.name in index_names_exact or matches_ignore_globs(rel_posix, ["*.sync-conflict*", "*conflicted copy*"]):
            continue
        if is_vault_target_blocked(ctx.vault_root, rel_posix, ctx.blocked_prefixes):
            continue
        try:
            text, _ = read_text_with_eol(fpath)
        except OSError:
            continue
        parsed = parse_markdown_page(rel_posix, text, vault_root=ctx.vault_root)
        if parsed.brain.lower() in exclude_brains_low:
            continue
        segs_low = [s.lower() for s in rel_posix.split("/")[:-1]]
        if parsed.page_type.strip().lower() == "diary" and diary_dir_name in segs_low:
            diary_shards_by_brain[parsed.brain] = diary_shards_by_brain.get(parsed.brain, 0) + 1
            continue
        by_brain.setdefault(parsed.brain, []).append((rel_posix, parsed.title, parsed.summary, parsed.updated))

    lines: list[str] = [_HOME_HEADER + _HOME_NOTICE, ""]

    total_pages = sum(len(v) for v in by_brain.values())
    total_diaries = sum(diary_shards_by_brain.values())
    diary_sfx = f"（另含按月单日日记 `{total_diaries}` 篇）" if total_diaries else ""
    lines.append(f"- **收录正式页**：`{total_pages}` 篇{diary_sfx} · **分类目录**：`{len(set(by_brain.keys()) | set(diary_shards_by_brain.keys()))}` 个")
    root_index = navigation_path("")
    if root_index:
        lines.append(f"- **根目录入口**：[{root_index}]({root_index})")
    lines.append("")

    counts_per_brain: dict[str, int] = {}
    for brain in sorted(set(by_brain.keys()) | set(diary_shards_by_brain.keys())):
        entries = sorted(by_brain.get(brain, []), key=lambda x: x[0])
        n_d = diary_shards_by_brain.get(brain, 0)
        counts_per_brain[brain] = len(entries) + n_d
        hdr_sfx = f"，另含单日日记 `{n_d}` 篇" if n_d else ""
        diary_dir = f"{brain}/{diary_dir_name}"
        if n_d and (diary_index := navigation_path(diary_dir)):
            hdr_sfx += f" → [{diary_dir}/]({diary_index})"
        lines.append(f"## {brain}（{len(entries)}{hdr_sfx}）")
        lines.append("")
        if entries:
            lines.append("| 页面 | 摘要 / 说明 | 更新日期 |")
            lines.append("|---|---|---|")
            for pid, title, summary, updated in entries:
                clean_title = _strip_html_comments(title) or pid
                if mentions_restricted_path(clean_title, ctx.blocked_prefixes):
                    clean_title = Path(pid).stem
                safe_title = clean_title.replace("|", "\\|").replace("\n", " ").strip()
                clean_desc = _strip_html_comments(summary) or clean_title
                if mentions_restricted_path(clean_desc, ctx.blocked_prefixes):
                    clean_desc = clean_title
                desc = clean_desc.replace("|", "\\|").replace("\n", " ").strip()
                upd = updated[:10] if re.match(r"^\d{4}-\d\d-\d\d", updated or "") else "—"
                safe_title = re.sub(r"([\[\]])", r"\\\1", safe_title)
                lines.append(f"| [{safe_title}]({_home_link(pid)}) | {desc} | {upd} |")
            lines.append("")

    return ("\n".join(lines).rstrip() + "\n", counts_per_brain)


def run_navigation(ctx: XpkmContext, *, apply: bool = False) -> dict[str, Any]:
    """Maintain local views offline. A custom Home belongs to the user."""
    from .directory import backup_navigation, regenerate_indexes

    if not ctx.shared_config_exists:
        raise ConfigOrArgError("Local navigation requires an initialized XPKM vault with @config/config.yaml.")
    root = ctx.vault_root
    home = root / "Home.md"

    def policy_snapshot() -> dict[Path, bytes | None]:
        return {p: p.read_bytes() if p.is_file() else None
                for p in {dirpath / "config.yaml" for dirpath in
                          (ctx.config_dir, ctx.local_dir, root / "@config", root / "@local", root / "_config", root / "_local")}}

    def read_home() -> bytes | None:
        if is_reparse_or_symlink(home) or (home.exists() and (
                not home.is_file() or home.stat().st_nlink != 1 or home.name not in exact_dir_filenames(root))):
            raise ConfigOrArgError("Unsafe Home.md destination. No automatic replacement.")
        return home.read_bytes() if home.exists() else None

    policy = policy_snapshot()
    blocked = is_rel_path_blocked(home.name, ctx.blocked_prefixes)
    before = None if blocked else read_home()
    text, eol, bom = decode_bytes_with_eol(before or b"", strict_utf8=True)
    result = regenerate_indexes(ctx, apply=apply)
    if blocked:
        return result
    if any(re.match(r"^home(?:\.md)?(?:\.sync-conflict|.*conflicted copy)", name, re.I)
           for name in exact_dir_filenames(root)):
        result["warnings"].append("Conflicting Home.md copies. Automatic overview skipped.")
        return result
    notice = text.removeprefix(_HOME_HEADER).partition("\n")[0]
    legacy = notice in _LEGACY_NOTICES
    if text.strip() and (not text.startswith(_HOME_HEADER) or (not legacy and notice != _HOME_NOTICE)):
        result["warnings"].append("Custom Home.md preserved. Automatic overview skipped.")
        return result
    if policy != policy_snapshot():
        raise ConfigOrArgError("Configuration changed during local navigation. Retry.")
    rendered, counts = generate_home_markdown(ctx)
    result["brains"] = counts
    if text == rendered:
        return result
    result["changed"].append(home.name)
    if before is None:
        result["created"].append(home.name)
    custom_lines = any(
        line.strip() and not re.match(r"^(?:- \*\*(?:收录正式页|根目录入口)\*\*：|## .+（\d+(?:，另含单日日记 .+)?）$|\|.*\|$)", line)
        for line in text.splitlines()[3:]
    )
    if before and (legacy or custom_lines):
        result["would_backup"].append(home.name)
        if apply:
            result["backups"][home.name] = backup_navigation(ctx, home.name, before)
    if apply:
        if policy != policy_snapshot() or read_home() != before:
            raise ConfigOrArgError("Home.md or configuration changed during generation. Retry.")
        atomic_write_text(home, rendered, eol=eol, preserve_bom=bom)
    return result


def run_home(
    ctx: XpkmContext,
    *,
    apply: bool = False,
    check: bool = False,
) -> dict[str, Any]:
    """
    Generate, check, or write `<vault>/Home.md` (verified via `resolve_safe_vault_path`):
    - Refuses `--apply` (exit code 3) if `blocked_paths` is active and synced `Home.md` has blocked Brain sections/links.
    """
    home_path, _ = resolve_safe_vault_path(ctx.vault_root, "Home.md", ctx.blocked_prefixes)
    existing_text = ""
    existing_eol = "\n"
    has_bom = False
    if home_path.is_file():
        existing_text, existing_eol, has_bom = read_text_with_format(home_path, strict_utf8=False)

    blocked_in_existing = _existing_home_contains_blocked_brain(ctx, existing_text) if existing_text else []

    if apply and blocked_in_existing:
        raise BlockedPathError(
            "Refusing `xpkm home --apply`: machine has active blocked_paths and synced Home.md "
            "contains restricted Brain section(s). Configure `home.exclude_brains` in `@config/config.yaml` "
            "or regenerate Home.md only on an unblocked full-vault machine.",
            details={"path": "Home.md"},
        )

    rendered, counts = generate_home_markdown(ctx)
    up_to_date = existing_text == rendered

    warnings: list[str] = []
    if blocked_in_existing:
        warnings.append(
            f"Existing Home.md contains blocked Brain section(s) {blocked_in_existing}; `--apply` will be refused on this machine."
        )

    if check:
        if not up_to_date:
            raise CheckFailedError(
                "Home.md is out of date compared to current vault pages.",
                details={"up_to_date": False, "brains": counts, "warnings": warnings},
            )
        return {"ok": True, "check": True, "up_to_date": True, "brains": counts, "warnings": warnings}

    if apply:
        # Re-read `Home.md` immediately before replacing to close any concurrent sync race
        if home_path.is_file():
            latest_txt, existing_eol, has_bom = read_text_with_format(home_path, strict_utf8=False)
            recheck_blocked = _existing_home_contains_blocked_brain(ctx, latest_txt)
            if recheck_blocked:
                raise BlockedPathError(
                    f"Refusing `xpkm home --apply`: concurrent update added blocked Brain section(s) {recheck_blocked} to Home.md."
                )
        atomic_write_text(home_path, rendered, eol=existing_eol, preserve_bom=has_bom)

    return {
        "ok": True,
        "dry_run": not apply,
        "applied": apply,
        "up_to_date": up_to_date,
        "home_path": str(home_path),
        "brains": counts,
        "warnings": warnings,
        "preview": rendered if not apply else None,
    }


# ---------------------------------------------------------------------------
# 5. `xpkm log`
# ---------------------------------------------------------------------------
VALID_LOG_KINDS = ("structure", "contract", "runtime", "decision", "security")


def run_log(
    ctx: XpkmContext,
    summary: str,
    *,
    kind: str = "structure",
    links: Sequence[str] = (),
) -> dict[str, Any]:
    """Atomically append a major structural/decision entry to `<vault>/@logs/log.md` under lock & realpath checks."""
    if kind not in VALID_LOG_KINDS:
        raise ConfigOrArgError(f"Invalid --kind {kind!r}; expected one of {VALID_LOG_KINDS}")
    clean_sum = summary.strip()
    if not clean_sum:
        raise ConfigOrArgError("Log summary cannot be empty")

    norm_sum = clean_sum.replace("\\", "/").lower()
    for pref in ctx.blocked_prefixes:
        p_low = pref.strip().replace("\\", "/").strip("/").lower()
        if p_low and re.search(rf"(?<![a-z0-9_\-]){re.escape(p_low)}(?:/|(?![a-z0-9_\-]))", norm_sum):
            raise BlockedPathError(
                f"Refusing to write blocked path detail ({pref!r}) into synced `@logs/log.md`."
            )

    formatted_links: list[str] = []
    for raw_lk in links:
        s_lk = raw_lk.strip()
        if not s_lk:
            continue
        _, norm_lk = resolve_safe_vault_path(ctx.vault_root, s_lk, ctx.blocked_prefixes)
        rel_from_logs = posixpath.relpath(norm_lk, "@logs")
        formatted_links.append(f"[{norm_lk}]({rel_from_logs})")

    log_path, _ = resolve_safe_vault_path(ctx.vault_root, "@logs/log.md", ctx.blocked_prefixes)
    lock_timeout = float(ctx.config.get("index", {}).get("lock_timeout_s", 5.0))

    with FileLock(ctx.lock_path, timeout_s=lock_timeout):
        if log_path.is_file():
            existing, orig_eol, has_bom = read_text_with_format(log_path, strict_utf8=False)
        else:
            existing, orig_eol, has_bom = "# XPKM 架构与重大变更日志\n", "\n", False

        ts = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
        entry_lines = [f"## {ts} · [{kind}] {clean_sum}"]
        if formatted_links:
            entry_lines.append(f"- 关联页面：{', '.join(formatted_links)}")
        entry = "\n".join(entry_lines) + "\n"

        updated_log = existing.rstrip("\n") + "\n\n" + entry
        atomic_write_text(log_path, updated_log, eol=orig_eol, preserve_bom=has_bom)

    return {
        "ok": True,
        "log_path": "@logs/log.md",
        "timestamp": ts,
        "kind": kind,
        "summary": clean_sum,
        "links": list(links),
    }


# ---------------------------------------------------------------------------
# 6. `xpkm status`
# ---------------------------------------------------------------------------
def run_status(ctx: XpkmContext) -> dict[str, Any]:
    """Read-only vault & SQLite index telemetry (`xpkm status`) validating DB snapshot trust before exposing stats."""
    lock_state = FileLock(ctx.lock_path).inspect_state()
    db_exists = ctx.db_path.is_file()
    db_size = ctx.db_path.stat().st_size if db_exists else 0

    store = WikiStore(ctx)
    disk_files = store.scan_indexable_files()
    disk_by_brain: dict[str, int] = {}
    for _, rel_p, _, _ in disk_files:
        b = rel_p.split("/", 1)[0] if "/" in rel_p else "(root)"
        disk_by_brain[b] = disk_by_brain.get(b, 0) + 1

    db_stats: dict[str, Any] = {
        "snapshot_trusted": False,
        "snapshot_reason": "db_not_found" if not db_exists else None,
        "indexed_pages": 0,
        "chunks": 0,
        "links": 0,
        "pending_vectors": 0,
        "last_indexed_at": None,
        "embed_model": None,
        "embed_dim": None,
        "brains": {},
    }

    if db_exists:
        try:
            conn = connect_sqlite(ctx.db_path, read_only=True)
            try:
                conn.execute("BEGIN;")
                snap_ok, snap_reason = validate_readonly_db_snapshot(ctx, conn)
                db_stats["snapshot_trusted"] = snap_ok
                db_stats["snapshot_reason"] = snap_reason
                if snap_ok:
                    emb_cfg = ctx.config.get("embedding", {})
                    emb_model = str(emb_cfg.get("model", "qwen3-embedding-4b"))
                    emb_dim = int(emb_cfg.get("dimensions", 2560))

                    exclude_root_set = set(ctx.config.get("vault", {}).get("exclude_root_files", ["Home.md"]))
                    excluded_root_reals = build_excluded_root_realpaths(ctx.vault_root, exclude_root_set)
                    allowed_pids = [
                        str(r["page_id"])
                        for r in conn.execute("SELECT page_id, brain FROM pages").fetchall()
                        if not is_vault_target_blocked(ctx.vault_root, str(r["page_id"]), ctx.blocked_prefixes)
                        and not is_excluded_root_target(
                            ctx.vault_root / Path(*str(r["page_id"]).split("/")),
                            str(r["page_id"]),
                            exclude_root_set,
                            excluded_root_reals,
                        )
                    ]
                    db_stats["indexed_pages"] = len(allowed_pids)
                    if allowed_pids:
                        ph = ",".join("?" for _ in allowed_pids)
                        db_stats["chunks"] = int(
                            conn.execute(f"SELECT COUNT(*) AS c FROM chunks WHERE page_id IN ({ph})", allowed_pids).fetchone()["c"]
                        )
                        db_stats["pending_vectors"] = int(
                            conn.execute(
                                f"SELECT COUNT(*) AS c FROM chunks WHERE page_id IN ({ph}) AND (embedding IS NULL OR embed_model IS NOT ? OR embed_dim IS NOT ?)",
                                (*allowed_pids, emb_model, emb_dim),
                            ).fetchone()["c"]
                        )
                        for pid in allowed_pids:
                            b = pid.split("/", 1)[0] if "/" in pid else "(root)"
                            db_stats["brains"][b] = db_stats["brains"].get(b, 0) + 1
                    db_stats["links"] = int(conn.execute("SELECT COUNT(*) AS c FROM links").fetchone()["c"])
                    bm = conn.execute("SELECT * FROM build_meta WHERE id = 1").fetchone()
                    if bm is not None:
                        db_stats["last_indexed_at"] = str(bm["last_indexed_at"]) or None
                        db_stats["embed_model"] = str(bm["embed_model"])
                        db_stats["embed_dim"] = int(bm["embed_dim"])
            finally:
                conn.close()
        except sqlite3.DatabaseError as exc:
            db_stats["snapshot_reason"] = f"sqlite_error:{exc}"

    return {
        "ok": True,
        "version": __version__,
        "vault_root": str(ctx.vault_root),
        "root_source": ctx.root_source,
        "layout_mode": ctx.config.get("vault", {}).get("layout_mode", "compat"),
        "blocked_paths": ctx.blocked_prefixes,
        "blocked_paths_hash": ctx.blocked_paths_hash,
        "disk_pages": len(disk_files),
        "model_mode": ctx.config["model_mode"],
        "disk_brains": dict(sorted(disk_by_brain.items())),
        "db_exists": db_exists,
        "db_path": str(ctx.db_path),
        "db_size_bytes": db_size,
        "lock": lock_state,
        "index": db_stats,
    }


# ---------------------------------------------------------------------------
# 7. `xpkm doctor`
# ---------------------------------------------------------------------------
def _sanitize_effective_config(cfg: dict[str, Any]) -> dict[str, Any]:
    """Return effective merged config summary with endpoint URLs credential-scrubbed."""
    emb = cfg.get("embedding", {})
    jdg = cfg.get("judge", {})
    return {
        "model_mode": cfg["model_mode"],
        "layout_mode": cfg.get("vault", {}).get("layout_mode", "compat"),
        "exclude_dirs": cfg.get("vault", {}).get("exclude_dirs", []),
        "auto_sync_on_query": cfg.get("index", {}).get("auto_sync_on_query", True),
        "chunking": cfg.get("chunking", {}),
        "embedding": {
            "enabled": emb.get("enabled", True),
            "base_url": redact_url(str(emb.get("base_url", ""))),
            "model": emb.get("model"),
            "api_key_configured": bool(resolve_inference_api_key(emb, "XPKM_EMBEDDING_API_KEY")),
            "api_key_env": emb.get("api_key_env", "XPKM_EMBEDDING_API_KEY"),
            "dimensions": emb.get("dimensions"),
            "max_batch_items": emb.get("max_batch_items"),
            "max_batch_chars": emb.get("max_batch_chars"),
        },
        "judge": {
            "enabled": jdg.get("enabled", True),
            "base_url": redact_url(str(jdg.get("base_url", ""))),
            "model": jdg.get("model"),
            "protocol": jdg.get("protocol", "auto"),
            "api_key_configured": bool(resolve_inference_api_key(jdg, "XPKM_JUDGE_API_KEY")),
            "api_key_env": jdg.get("api_key_env", "XPKM_JUDGE_API_KEY"),
            "fallback_urls": [redact_url(str(u)) for u in (jdg.get("fallback_urls") or [])],
            "min_success_ratio": jdg.get("min_success_ratio"),
            "low_conf_noul": jdg.get("low_conf_noul"),
            "low_conf_score": jdg.get("low_conf_score"),
        },
    }


def run_doctor(ctx: XpkmContext, *, offline: bool = False) -> dict[str, Any]:
    """
    Full-chain read-only diagnostics (`xpkm doctor`):
    - `XPKM_ROOT` source, sanitized effective merged config, `blocked_paths` & hash
    - Python, PyYAML / `yaml_lite`, SQLite & FTS5 check
    - `.machine-id`, `wiki.db` `PRAGMA quick_check` + actual `build_meta` versions, sync conflicts
    - `19292` 3-model registry (`qwen3-embedding-4b`, `d3-nano`, `hy-mt3-1.8b`) + latency + `fallback_urls`
    """
    checks: list[dict[str, Any]] = []
    errors = 0
    warnings = 0

    def _add(name: str, status: str, detail: str, extra: dict[str, Any] | None = None) -> None:
        nonlocal errors, warnings
        if status == "error":
            errors += 1
        elif status == "warn":
            warnings += 1
        item: dict[str, Any] = {"check": name, "status": status, "detail": detail}
        if extra:
            item.update(extra)
        checks.append(item)

    _add(
        "vault_root",
        "ok",
        f"{ctx.vault_root} (resolved via {ctx.root_source})",
        {"vault_root": str(ctx.vault_root), "source": ctx.root_source},
    )
    _add(
        "config_merge",
        "ok",
        f"shared={ctx.shared_config_exists} ({ctx.config_dir}), local={ctx.local_config_exists} ({ctx.local_dir}), "
        f"models={ctx.config['model_mode']}, shared_aliases={len(ctx.shared_aliases)} groups, total_aliases={len(ctx.aliases)} groups",
        {"effective_config": _sanitize_effective_config(ctx.config)},
    )
    _add(
        "privacy_blocked_paths",
        "ok",
        f"blocked_paths={ctx.blocked_prefixes} (hash={ctx.blocked_paths_hash[:12]}...)",
        {"blocked_paths": ctx.blocked_prefixes, "blocked_paths_hash": ctx.blocked_paths_hash},
    )

    fts5_ok = False
    try:
        mem = sqlite3.connect(":memory:")
        mem.execute("CREATE VIRTUAL TABLE _t USING fts5(x);")
        mem.close()
        fts5_ok = True
    except Exception as exc:
        _add("sqlite_fts5", "error", f"SQLite FTS5 unavailable: {exc}")

    if fts5_ok:
        _add(
            "runtime_env",
            "ok",
            f"Python {sys.version.split()[0]}, SQLite {sqlite3.sqlite_version} (FTS5 OK), YAML={'PyYAML (YAML-1.2 strict)' if has_pyyaml() else 'yaml_lite (builtin)'}",
        )

    if ctx.machine_id_path.is_file():
        try:
            saved_mid = ctx.machine_id_path.read_text(encoding="utf-8").strip()
            if saved_mid == ctx.machine_id:
                _add("machine_id", "ok", f".machine-id matches current host ({ctx.machine_id})")
            else:
                _add(
                    "machine_id",
                    "error",
                    f".machine-id ({saved_mid}) mismatches current host ({ctx.machine_id}); exclude `@local/` from sync!",
                )
        except (OSError, UnicodeDecodeError) as exc:
            _add(
                "machine_id",
                "error",
                f".machine-id is corrupt or unreadable ({exc}); exclude `@local/` from sync and run `xpkm index`!",
            )
    else:
        _add("machine_id", "info", f".machine-id not yet initialized (current host={ctx.machine_id})")

    if ctx.db_path.is_file():
        try:
            conn = connect_sqlite(ctx.db_path, read_only=True)
            try:
                conn.execute("BEGIN;")
                qc = str(conn.execute("PRAGMA quick_check;").fetchone()[0])
                bm = conn.execute("SELECT * FROM build_meta WHERE id = 1").fetchone()
                if qc.lower() != "ok":
                    _add("sqlite_db", "error", f"PRAGMA quick_check failed: {qc}")
                elif bm is None:
                    _add("sqlite_db", "error", "wiki.db is missing build_meta row")
                elif str(bm["machine_id"]) != ctx.machine_id:
                    _add("sqlite_db", "error", f"wiki.db machine_id ({bm['machine_id']}) mismatches host ({ctx.machine_id})")
                elif str(bm["blocked_paths_hash"]) != ctx.blocked_paths_hash:
                    _add("sqlite_db", "warn", "wiki.db blocked_paths_hash differs from active config (will auto-purge on index/query)")
                else:
                    actual_sv = bm["schema_version"]
                    actual_cv = bm["chunker_version"]
                    _add(
                        "sqlite_db",
                        "ok",
                        f"wiki.db quick_check=ok ({ctx.db_path.stat().st_size} bytes, db_schema=v{actual_sv}/code=v{SCHEMA_VERSION}, db_chunker={actual_cv}/code=v{CHUNKER_VERSION})",
                        {"db_schema_version": actual_sv, "db_chunker_version": actual_cv, "last_indexed_at": bm["last_indexed_at"]},
                    )
            finally:
                conn.close()
        except Exception as exc:
            _add("sqlite_db", "error", f"Failed to inspect wiki.db: {exc}")
    else:
        _add("sqlite_db", "info", f"wiki.db not built yet at {ctx.db_path}. Use query --mode tree or run index --no-embed.")

    from .lint import _scan_conflict_artifacts

    conflict_issues = [i for i in _scan_conflict_artifacts(ctx) if i.page_id not in ("@local/.machine-id", "@local/wiki.db")]
    if conflict_issues:
        _add("sync_conflicts", "error", f"Found {len(conflict_issues)} sync conflict file(s): {[i.page_id for i in conflict_issues[:5]]}")
    else:
        _add("sync_conflicts", "ok", "0 sync-conflict files found")

    # Probe local `19292` inference endpoints (requiring non-empty model registry!) + companion translation model check
    emb_cfg = ctx.config.get("embedding", {})
    j_cfg = ctx.config.get("judge", {})
    emb_base = str(emb_cfg.get("base_url", "http://127.0.0.1:19292")).rstrip("/")
    emb_model = str(emb_cfg.get("model", "qwen3-embedding-4b"))
    emb_key = resolve_inference_api_key(emb_cfg, "XPKM_EMBEDDING_API_KEY")
    judge_base = str(j_cfg.get("base_url", "http://127.0.0.1:19292")).rstrip("/")
    judge_model = str(j_cfg.get("model", "d3-nano"))
    judge_key = resolve_inference_api_key(j_cfg, "XPKM_JUDGE_API_KEY")

    probed_cache: dict[tuple[str, str], dict[str, Any]] = {}
    if not offline:
        if ctx.blocked_prefixes:
            _add("obsidian_cli", "info", "skipped by blocked_paths; using local links")
        else:
            _add("obsidian_cli", "info", "open vault verified" if discover(ctx)
                 else "optional desktop connection unavailable; using local links")
    def probe(url: str, key: str) -> dict[str, Any]:
        if (url, key) not in probed_cache:
            probed_cache[(url, key)] = probe_models_endpoint(url, timeout_s=3.0, api_key=key)
        return probed_cache[(url, key)]

    p_emb = probe(emb_base, emb_key) if not offline and emb_cfg.get("enabled", True) else None
    if p_emb is None:
        _add("embedding_service", "info", "offline" if offline else "embedding.enabled=false")
    elif p_emb["ok"] and p_emb["models"] and emb_model in p_emb["models"]:
        _add(
            "embedding_service",
            "ok",
            f"{redact_url(emb_base)} reachable ({p_emb['latency_ms']} ms), model {emb_model!r} registered (all models: {p_emb['models']})",
            {"latency_ms": p_emb["latency_ms"], "models": p_emb["models"]},
        )
    elif p_emb["ok"]:
        _add("embedding_service", "warn", f"{redact_url(emb_base)} reachable but {emb_model!r} missing from {p_emb['models']}")
    else:
        _add("embedding_service", "warn", f"{redact_url(emb_base)} unreachable (will gracefully degrade to FTS5): {p_emb.get('error')}")

    p_jdg = probe(judge_base, judge_key) if not offline and j_cfg.get("enabled", True) else None
    if p_jdg is None:
        _add("judge_service", "info", "offline" if offline else "judge.enabled=false")
    elif p_jdg["ok"] and p_jdg["models"] and judge_model in p_jdg["models"]:
        _add(
            "judge_service",
            "ok",
            f"{redact_url(judge_base)} reachable ({p_jdg['latency_ms']} ms), model {judge_model!r} registered",
            {"latency_ms": p_jdg["latency_ms"]},
        )
    elif p_jdg["ok"]:
        _add("judge_service", "warn", f"{redact_url(judge_base)} reachable but {judge_model!r} missing from {p_jdg['models']}")
    else:
        _add("judge_service", "warn", f"{redact_url(judge_base)} unreachable (will gracefully degrade to RRF hybrid): {p_jdg.get('error')}")

    # Also report companion llama-swap resident translation model (`hy-mt3-1.8b`) status from Section 5 baseline
    if p_emb and p_emb["ok"]:
        has_mt = "hy-mt3-1.8b" in p_emb["models"]
        _add(
            "llama_swap_companion_models",
            "ok" if has_mt else "info",
            f"hy-mt3-1.8b={'registered' if has_mt else 'not_listed'} on {redact_url(emb_base)}",
        )

    for fb_url in [str(u).rstrip("/") for u in (j_cfg.get("fallback_urls") or []) if p_jdg and str(u).strip()]:
        p_fb = probe(fb_url, judge_key)
        _add(
            f"fallback:{redact_url(fb_url)}",
            "ok" if (p_fb["ok"] and bool(p_fb["models"])) else "warn",
            f"{'reachable' if p_fb['ok'] else 'unreachable'} ({p_fb['latency_ms']} ms, models={p_fb['models']})",
        )

    return {
        "ok": errors == 0,
        "summary": {"error": errors, "warn": warnings, "checks": len(checks)},
        "checks": checks,
    }
