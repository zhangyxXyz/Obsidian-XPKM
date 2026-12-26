"""Deterministic wiki health checks with realpath and blocked-path isolation."""

from __future__ import annotations

import datetime
import hashlib
import os
import posixpath
import re
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from .config import XpkmContext
from .example_links import check_example_note
from .example_paths import parse_example_manifest
from .parser import ParsedPage, expects_fresh_updates, parse_markdown_page
from .references import restricted_lines, restricted_link, restricted_target
from .safety import (
    clean_realpath,
    content_blocked_prefixes,
    exact_dir_filenames,
    is_path_within,
    is_rel_path_blocked,
    is_reparse_or_symlink,
    is_vault_target_blocked,
    read_text_with_eol,
    real_relative_posix,
    walk_vault_files,
)
from .store import connect_sqlite


_ENGLISH_KEBAB_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_MIXED_SLUG_RE = re.compile(r"^[a-z0-9.\u3400-\u4dbf\u4e00-\u9fff]+(?:-[a-z0-9.\u3400-\u4dbf\u4e00-\u9fff]+)*$")
_FORBIDDEN_SLUG_CHARS_RE = re.compile(r"[\s《》〈〉()（）\[\]【】{}「」『』、，。！？；：\"'‘’“”]")

_WIN_USER_PATH_RE = re.compile(r"\b[A-Za-z]:\\Users\\(?!(?:Public|Default|All Users|<|\{))[A-Za-z0-9._\-]+\\", re.IGNORECASE)
_MAC_USER_PATH_RE = re.compile(r"(?<![A-Za-z0-9])/Users/(?!(?:Shared|<|\{))[A-Za-z0-9._\-]+/")
# GitLab's container backup directory is fixed. Match other home paths even on the same line.
_LINUX_USER_PATH_RE = re.compile(
    r"(?<![A-Za-z0-9])/home/(?!(?:<|\{|user/|username/))"
    r"""(?!git/data/backups(?=$|[/\s`'"),;:，。；：）\]]))"""
    r"[A-Za-z0-9._\-]+/"
)

ALL_LINT_RULES = (
    "blocked-reference",
    "broken-link",
    "broken-anchor",
    "unindexed-page",
    "sync-conflict",
    "hardcoded-path",
    "stale-updated",
    "orphan-page",
    "bad-slug",
    "wikilink-unconverted",
    "depth-limit",
    "unlinked-index",
    "index-drift",
    "example-manifest",
    "example-missing",
    "example-modified",
    "example-location",
    "example-link",
)


@dataclass
class LintIssue:
    rule: str
    severity: str  # 'error' | 'warn' | 'info'
    page_id: str
    line: int
    message: str
    target: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _check_examples(ctx: XpkmContext) -> list[LintIssue]:
    """Only hash official files. Never read unlisted notes or enter custom/."""
    root, blocked = ctx.vault_root, ctx.blocked_prefixes
    manifest = "setup/examples.json"
    issues: list[LintIssue] = []

    def safe(rel: str) -> bool:
        if is_rel_path_blocked(rel, blocked):
            return False
        path = root
        for part in rel.split("/"):
            path /= part
            if is_reparse_or_symlink(path):
                return False
        return not is_vault_target_blocked(root, rel, blocked)

    if not safe("@example") or not safe(manifest):
        return issues
    inventory = root / manifest
    if not inventory.exists():
        if safe("@example/@INDEX.md") and (root / "@example/@INDEX.md").is_file():
            issues.append(LintIssue("example-manifest", "warn", manifest, 1,
                                    "缺少示例清单。个人示例请放在 @example/custom/，从原工程用 --with-examples 安装官方版。"))
        return issues
    try:
        if not inventory.is_file() or inventory.stat().st_nlink != 1:
            raise ValueError("unsafe example manifest")
        files = parse_example_manifest(inventory.read_bytes(), allow_legacy=True)
    except (ValueError, OSError):
        return [LintIssue("example-manifest", "error", manifest, 1,
                          "示例清单无效。请从原工程或完整 demo 重新安装示例。")]
    if any(rel.startswith("@attachments/") for rel in files):
        return [LintIssue("example-manifest", "warn", manifest, 1,
                          "旧版示例使用库根附件。请从新版原工程或 demo 用 --with-examples 升级，保留原有附件。")]
    for rel, expected in files.items():
        # Legacy kit manifests tracked the landing page. It is now a local view.
        if rel == "@example/@INDEX.md" or not safe(rel):
            continue
        path = root / rel
        try:
            if not path.is_file() or path.stat().st_nlink != 1:
                raise OSError("missing or linked example")
            checksum = hashlib.sha256()
            if rel.lower().endswith(".md"):
                data = path.read_bytes()
                checksum.update(data)
                try:
                    check_example_note(rel, data, files)
                except ValueError:
                    issues.append(LintIssue("example-link", "error", rel, 1,
                                            "官方示例的属性或引用无效。正文插图、横幅和封面应指向清单内的 @example/@attachments/。"))
            else:
                with path.open("rb") as stream:
                    for chunk in iter(lambda: stream.read(65536), b""):
                        checksum.update(chunk)
        except OSError:
            issues.append(LintIssue("example-missing", "error", rel, 1,
                                    "官方示例或配图缺失或不可读。请从原工程用 --with-examples 修复。"))
            continue
        if checksum.hexdigest() != expected:
            issues.append(LintIssue("example-modified", "warn", rel, 1,
                                    "与官方示例清单不一致。需要保留的改动请复制到 @example/custom/，再更新官方版。"))

    for folder, dirs, names in os.walk(root / "@example"):
        base = Path(folder).relative_to(root)
        dirs[:] = [d for d in dirs if not d.startswith(".") and d.casefold() != "custom"
                   and safe((base / d).as_posix())]
        for name in names:
            rel = (base / name).as_posix()
            if rel != "@example/@INDEX.md" and not name.startswith(".") and rel not in files and safe(rel):
                issues.append(LintIssue("example-location", "warn", rel, 1,
                                        "该文件不在官方清单中。个人示例请放在 @example/custom/。"))
    return issues


def _scan_conflict_artifacts(ctx: XpkmContext) -> list[LintIssue]:
    """Rule 4: `sync-conflict` — detect `*.sync-conflict*` / `.fnos*` conflict files (filtering blocked files & realpaths!) + `.machine-id` / `wiki.db` sync mismatches."""
    issues: list[LintIssue] = []
    root_real = clean_realpath(ctx.vault_root)
    content_blocks = content_blocked_prefixes(ctx.blocked_prefixes)

    for dirpath, dirnames, filenames in os.walk(ctx.vault_root):
        cur_p = Path(dirpath)
        cur_real = clean_realpath(cur_p)
        if not is_path_within(cur_real, root_real):
            dirnames[:] = []
            continue
        rel_dir = real_relative_posix(cur_real, root_real)
        if rel_dir and is_vault_target_blocked(ctx.vault_root, rel_dir, content_blocks):
            dirnames[:] = []
            continue
        kept_dirs: list[str] = []
        for d in dirnames:
            d_rel = f"{rel_dir}/{d}" if rel_dir else d
            if d in (".git", "node_modules") or d_rel.casefold() == "@example/custom":
                continue
            if is_vault_target_blocked(ctx.vault_root, d_rel, content_blocks):
                continue
            kept_dirs.append(d)
        dirnames[:] = kept_dirs

        for fn in filenames:
            low = fn.lower()
            if ".sync-conflict" in low or low.startswith(".fnos") or "conflicted copy" in low:
                f_rel = f"{rel_dir}/{fn}" if rel_dir else fn
                if is_vault_target_blocked(ctx.vault_root, f_rel, content_blocks):
                    continue
                issues.append(
                    LintIssue(
                        rule="sync-conflict",
                        severity="error",
                        page_id=f_rel,
                        line=1,
                        message=f"Sync conflict artifact detected: {f_rel}",
                    )
                )

    if ctx.machine_id_path.is_file():
        try:
            saved_mid = ctx.machine_id_path.read_text(encoding="utf-8").strip()
            if not saved_mid or saved_mid != ctx.machine_id:
                issues.append(
                    LintIssue(
                        rule="sync-conflict",
                        severity="error",
                        page_id="@local/.machine-id",
                        line=1,
                        message=(
                            f"@local/.machine-id ({saved_mid}) does not match current host ({ctx.machine_id}); "
                            "@local/ may have been accidentally synced across devices!"
                        ),
                    )
                )
        except (OSError, UnicodeDecodeError):
            issues.append(
                LintIssue(
                    rule="sync-conflict",
                    severity="error",
                    page_id="@local/.machine-id",
                    line=1,
                    message="@local/.machine-id is corrupt or unreadable; @local/ may have been corrupted by sync!",
                )
            )

    if ctx.db_path.is_file():
        try:
            conn = connect_sqlite(ctx.db_path, read_only=True)
            try:
                bm = conn.execute("SELECT machine_id, blocked_paths_hash FROM build_meta WHERE id = 1").fetchone()
                if bm is not None:
                    if str(bm["machine_id"]) != ctx.machine_id:
                        issues.append(
                            LintIssue(
                                rule="sync-conflict",
                                severity="error",
                                page_id="@local/wiki.db",
                                line=1,
                                message=(
                                    f"wiki.db machine_id ({bm['machine_id']}) mismatches host ({ctx.machine_id}); "
                                    "run `xpkm index` to purge and rebuild local DB."
                                ),
                            )
                        )
                    elif str(bm["blocked_paths_hash"]) != ctx.blocked_paths_hash:
                        issues.append(
                            LintIssue(
                                rule="sync-conflict",
                                severity="warn",
                                page_id="@local/wiki.db",
                                line=1,
                                message="wiki.db blocked_paths_hash differs from active config; next query/index will self-heal.",
                            )
                        )
            finally:
                conn.close()
        except Exception:
            pass

    return issues


def _target_exists_safe(vault_root: Path, rel_posix: str, *, is_dir_link: bool = False, index_names_exact: set[str] | None = None) -> bool:
    """
    Verify link target existence under `vault_root` guarding against symlink escapes outside `vault_root`,
    and requiring exact-case `@INDEX.md` when resolving directory navigation links (`devices/` -> `devices/@INDEX.md`).
    """
    if not rel_posix:
        return False
    root_real = clean_realpath(vault_root)
    candidate = vault_root / Path(*rel_posix.split("/"))
    cand_real = clean_realpath(candidate)
    if not is_path_within(cand_real, root_real):
        return False
    if is_dir_link:
        parent_dir = candidate.parent
        parent_real = clean_realpath(parent_dir)
        if not is_path_within(parent_real, root_real) or not parent_dir.is_dir():
            return False
        idx_names = index_names_exact or {"@INDEX.md"}
        if candidate.name in idx_names:
            # Either exact-case `@INDEX.md` exists or the directory itself exists as a valid folder link
            return True
        return parent_dir.is_dir()
    # If target filename is an index filename (`@INDEX.md`), enforce exact case on NTFS so lowercase `index.md` cannot impersonate `@INDEX.md`!
    if index_names_exact and candidate.name in index_names_exact:
        return candidate.name in exact_dir_filenames(candidate.parent) and candidate.is_file()
    return candidate.is_file()


def run_lint(
    ctx: XpkmContext,
    *,
    strict: bool = False,
) -> dict[str, Any]:
    """
    Execute XPKM lint rules in strictly read-only mode with full realpath `blocked_paths` isolation.
    """
    v_cfg = ctx.config.get("vault", {})
    lint_cfg = ctx.config.get("lint", {})
    is_strict = strict or str(v_cfg.get("layout_mode", "compat")).lower() == "strict"

    exclude_dirs = v_cfg.get("exclude_dirs", [])
    ignore_globs = v_cfg.get("ignore_globs", [])
    exclude_root = set(v_cfg.get("exclude_root_files", ["Home.md"]))
    from .safety import build_excluded_root_realpaths, is_excluded_root_target

    excluded_root_reals = build_excluded_root_realpaths(ctx.vault_root, exclude_root)
    index_names_exact = set(v_cfg.get("index_filenames", ["@INDEX.md"]))
    stale_after_days = int(lint_cfg.get("stale_after_days", 180))
    max_slug_len = int(lint_cfg.get("max_slug_length", 40))

    issues: list[LintIssue] = []
    issues.extend(_scan_conflict_artifacts(ctx))
    issues.extend(_check_examples(ctx))
    if is_strict and ctx.shared_config_exists:
        from .directory import maintain_directories

        preview = maintain_directories(ctx)
        for rel in preview["changed"]:
            issues.append(LintIssue("index-drift", "warn", rel, 1,
                                    "Directory differs from the local view. Preview directories and apply to rebuild."))
        for message in preview["warnings"]:
            rel, _, reason = message.partition(": ")
            issues.append(LintIssue("index-drift", "warn", rel, 1, reason or "Directory could not be verified."))

    parsed_pages: dict[str, ParsedPage] = {}
    raw_texts: dict[str, str] = {}

    for fpath, rel_posix in walk_vault_files(
        ctx.vault_root,
        blocked_prefixes=ctx.blocked_prefixes,
        exclude_dirs=exclude_dirs,
        ignore_globs=ignore_globs,
        suffixes=(".md",),
    ):
        if is_vault_target_blocked(ctx.vault_root, rel_posix, ctx.blocked_prefixes):
            continue
        if ("/" in rel_posix) and is_excluded_root_target(fpath, rel_posix, exclude_root, excluded_root_reals):
            # Ignore in-vault symlinks/aliases pointing back to derived root files like `Home.md`
            continue
        try:
            text, _ = read_text_with_eol(fpath)
        except OSError:
            continue
        if ("/" not in rel_posix and fpath.name in exclude_root) and ctx.blocked_prefixes:
            from .ops import _existing_home_contains_blocked_brain

            if _existing_home_contains_blocked_brain(ctx, text):
                continue
        raw_texts[rel_posix] = text
        parsed_pages[rel_posix] = parse_markdown_page(rel_posix, text, vault_root=ctx.vault_root)

    # Map lowercased page_id -> canonical exact-case page_id on disk (excluding `@INDEX.md` exact-case requirement)
    canonical_case_map: dict[str, str] = {}
    for k in parsed_pages:
        if Path(k).name not in index_names_exact:
            canonical_case_map[k.lower()] = k
        else:
            canonical_case_map[k] = k

    def _canonicalize_dst(dst: str) -> str:
        if dst in parsed_pages:
            return dst
        if Path(dst).name in index_names_exact:
            return dst
        if os.name == "nt" and dst.lower() in canonical_case_map:
            return canonical_case_map[dst.lower()]
        return dst

    incoming_from: dict[str, set[str]] = {}
    outgoing_by_src: dict[str, set[str]] = {}
    diary_cfg = ctx.config.get("diary", {}) if isinstance(ctx.config.get("diary"), dict) else {}
    diary_dir_name = str(diary_cfg.get("dir_name") or "diary").strip().lower()
    diary_roots_low = [
        str(r).strip("/").lower()
        for r in (diary_cfg.get("roots") or [])
        if isinstance(r, str) and str(r).strip("/")
    ]

    for pid, page in parsed_pages.items():
        is_root_home = "/" not in pid and Path(pid).name in exclude_root
        is_index_file = Path(pid).name in index_names_exact
        p_lines = raw_texts[pid].splitlines()
        hidden = restricted_lines(ctx, page, p_lines)
        for line_no in sorted(hidden):
            issues.append(LintIssue(
                "blocked-reference", "error", pid, line_no,
                "Visible note references a restricted location. Remove the reference or move it to a restricted note.",
            ))

        # Rule 1 & Rule 2: `broken-link` & `broken-anchor`
        for lk in page.links:
            if lk.line_no in hidden and restricted_link(ctx, lk):
                continue
            if lk.escapes_root:
                issues.append(
                    LintIssue(
                        rule="broken-link",
                        severity="error",
                        page_id=pid,
                        line=lk.line_no,
                        target=lk.raw_target,
                        message=f"Relative link escapes vault root: {lk.raw_target!r}",
                    )
                )
                continue

            # Layer 4 Privacy: check BOTH logical AND realpath (including parent dir on `devices/` dir links!) BEFORE any existence/anchor read!
            check_rel_for_block = posixpath.dirname(lk.dst) if (lk.is_dir_link and lk.dst.endswith("/@INDEX.md")) else lk.dst
            if (lk.dst and is_vault_target_blocked(ctx.vault_root, lk.dst, ctx.blocked_prefixes)) or (
                check_rel_for_block and is_vault_target_blocked(ctx.vault_root, check_rel_for_block, ctx.blocked_prefixes)
            ):
                continue

            canon_dst = _canonicalize_dst(lk.dst)

            if not lk.is_same_file:
                if lk.kind == "page":
                    # A strict index is local to one folder. A bare folder URL
                    # may resolve on disk but is not a portable entry to @INDEX.md.
                    owner = posixpath.dirname(canon_dst)
                    if posixpath.basename(canon_dst) in index_names_exact:
                        owner = posixpath.dirname(owner)
                    if is_strict and is_index_file and canon_dst != pid and (
                        lk.is_dir_link or owner != posixpath.dirname(pid)
                    ):
                        issues.append(
                            LintIssue(
                                rule="unlinked-index",
                                severity="warn",
                                page_id=pid,
                                line=lk.line_no,
                                target=lk.raw_target,
                                message="Directory navigation must link a direct note or an immediate child @INDEX.md.",
                            )
                        )
                    else:
                        outgoing_by_src.setdefault(pid, set()).add(canon_dst)
                    incoming_from.setdefault(canon_dst, set()).add(pid)
                    if lk.is_dir_link and lk.dst.endswith("/@INDEX.md"):
                        if not _target_exists_safe(ctx.vault_root, lk.dst, is_dir_link=True, index_names_exact=index_names_exact):
                            issues.append(
                                LintIssue(
                                    rule="broken-link",
                                    severity="error",
                                    page_id=pid,
                                    line=lk.line_no,
                                    target=lk.raw_target,
                                    message=f"Broken directory link: {lk.raw_target!r}",
                                )
                            )
                        continue

                exists = (canon_dst in parsed_pages) or _target_exists_safe(
                    ctx.vault_root,
                    canon_dst,
                    is_dir_link=lk.is_dir_link,
                    index_names_exact=index_names_exact,
                )
                if not exists:
                    issues.append(
                        LintIssue(
                            rule="broken-link",
                            severity="error",
                            page_id=pid,
                            line=lk.line_no,
                            target=lk.raw_target,
                            message=f"Broken {lk.kind} link: {lk.raw_target!r} (resolved to {lk.dst!r})",
                        )
                    )
                    continue

            if lk.anchor and lk.kind == "page":
                target_page = parsed_pages.get(canon_dst)
                if target_page is None and not is_vault_target_blocked(ctx.vault_root, canon_dst, ctx.blocked_prefixes):
                    if _target_exists_safe(ctx.vault_root, canon_dst, index_names_exact=index_names_exact):
                        try:
                            t_txt, _ = read_text_with_eol(ctx.vault_root / Path(*canon_dst.split("/")))
                            target_page = parse_markdown_page(canon_dst, t_txt, vault_root=ctx.vault_root)
                        except OSError:
                            target_page = None
                if target_page is not None:
                    anc_low = lk.anchor.lower()
                    if lk.anchor not in target_page.anchor_set and anc_low not in target_page.anchor_set:
                        issues.append(
                            LintIssue(
                                rule="broken-anchor",
                                severity="error",
                                page_id=pid,
                                line=lk.line_no,
                                target=lk.raw_target,
                                message=f"Broken heading anchor '#{lk.anchor}' in {canon_dst}",
                            )
                        )

        if is_root_home or is_index_file:
            continue

        # Rule 9: `wikilink-unconverted` (check logical + realpath blocked_paths before emitting raw [[target]])
        for wl in page.wikilinks:
            if restricted_target(ctx, pid, wl.target):
                continue
            issues.append(
                LintIssue(
                    rule="wikilink-unconverted",
                    severity="warn",
                    page_id=pid,
                    line=wl.line_no,
                    target=wl.raw,
                    message=f"Unconverted Obsidian wikilink {wl.raw!r}; use standard relative Markdown link.",
                )
            )

        # Rule 5: `hardcoded-path`
        for idx_l in range(page.frontmatter_end_line, len(p_lines)):
            if idx_l + 1 in hidden:
                continue
            ln_str = p_lines[idx_l]
            m_hp = _WIN_USER_PATH_RE.search(ln_str) or _MAC_USER_PATH_RE.search(ln_str) or _LINUX_USER_PATH_RE.search(ln_str)
            if m_hp:
                issues.append(
                    LintIssue(
                        rule="hardcoded-path",
                        severity="warn",
                        page_id=pid,
                        line=idx_l + 1,
                        target=m_hp.group(0),
                        message=f"Hardcoded workstation user path {m_hp.group(0)!r}; prefer ~ / %USERPROFILE%.",
                    )
                )

        # Rule 6: `stale-updated`
        today = datetime.date.today()
        if page.review_after and len(page.review_after) >= 10:
            try:
                rev_dt = datetime.date.fromisoformat(page.review_after[:10])
                if rev_dt < today:
                    issues.append(
                        LintIssue(
                            rule="stale-updated",
                            severity="warn",
                            page_id=pid,
                            line=1,
                            target=page.review_after,
                            message=f"review_after {page.review_after[:10]} has passed.",
                        )
                    )
            except ValueError:
                pass
        if len(page.updated) >= 10 and expects_fresh_updates(page.page_type, page.status):
            try:
                upd_dt = datetime.date.fromisoformat(page.updated[:10].replace("/", "-"))
                age_days = (today - upd_dt).days
                if age_days > stale_after_days:
                    issues.append(
                        LintIssue(
                            rule="stale-updated",
                            severity="warn",
                            page_id=pid,
                            line=1,
                            target=page.updated,
                            message=f"Page updated {age_days} days ago ({page.updated[:10]} > {stale_after_days}d).",
                        )
                    )
            except ValueError:
                pass

        # Rule 8: `bad-slug`
        segments = pid.split("/")
        dir_segments = segments[:-1]
        stem = Path(segments[-1]).stem
        slug_sev = "warn" if is_strict else "info"

        bad_dirs = [d for d in dir_segments if not _ENGLISH_KEBAB_RE.match(d)]
        if bad_dirs:
            issues.append(
                LintIssue(
                    rule="bad-slug",
                    severity=slug_sev,
                    page_id=pid,
                    line=1,
                    target="/".join(bad_dirs),
                    message=f"Directory segment(s) {bad_dirs} must be pure English lower-kebab-case.",
                )
            )

        # A vault's distribution README is also a linked entry point in the demo.
        if pid != "README.md" and (_FORBIDDEN_SLUG_CHARS_RE.search(stem) or not _MIXED_SLUG_RE.match(stem)):
            issues.append(
                LintIssue(
                    rule="bad-slug",
                    severity=slug_sev,
                    page_id=pid,
                    line=1,
                    target=stem,
                    message=f"Page slug '{stem}.md' contains uppercase, spaces, or forbidden punctuation.",
                )
            )
        elif len(stem) > max_slug_len:
            issues.append(
                LintIssue(
                    rule="bad-slug",
                    severity="info",
                    page_id=pid,
                    line=1,
                    target=stem,
                    message=f"Page slug '{stem}.md' length ({len(stem)}) exceeds soft limit ({max_slug_len}).",
                )
            )

        # Rule 10 (`strict` only): `depth-limit` (physical path depth <= 4 segments including filename; configured diary shards exempted)
        pid_low = pid.lower()
        in_configured_diary = (
            diary_dir_name in [s.lower() for s in dir_segments]
            or any(pid_low.startswith(f"{dr}/") for dr in diary_roots_low)
        )
        is_diary_timeline = page.page_type.strip().lower() in ("timeline", "diary") and in_configured_diary
        if is_strict and len(segments) > 4 and not is_diary_timeline:
            issues.append(
                LintIssue(
                    rule="depth-limit",
                    severity="error",
                    page_id=pid,
                    line=1,
                    target=str(len(segments)),
                    message=f"Path depth {len(segments)} exceeds strict 4-segment limit ({{brain}}/{{domain}}/{{topic}}/{{leaf}}.md).",
                )
            )

    # Rule 11: every visible knowledge folder, including intermediate folders
    # and diary months, needs its own @INDEX.md and an explicit link from its parent.
    if is_strict:
        required_indexes = {"@INDEX.md"}
        for pid in parsed_pages:
            dirs = pid.split("/")[:-1]
            for depth in range(1, len(dirs) + 1):
                required_indexes.add("/".join([*dirs[:depth], "@INDEX.md"]))
        for idx in sorted(required_indexes):
            if is_vault_target_blocked(ctx.vault_root, idx, ctx.blocked_prefixes):
                continue
            parent_idx = posixpath.join(posixpath.dirname(posixpath.dirname(idx)), "@INDEX.md")
            if idx not in parsed_pages:
                issues.append(LintIssue(
                    rule="unlinked-index", severity="warn", page_id=idx, line=1, target=idx,
                    message=f"Missing directory index {idx!r}.",
                ))
            elif idx != parent_idx and parent_idx in parsed_pages and idx not in outgoing_by_src.get(parent_idx, set()):
                issues.append(LintIssue(
                    rule="unlinked-index", severity="warn", page_id=idx, line=1, target=parent_idx,
                    message=f"Directory index is not linked from its parent {parent_idx!r}.",
                ))

    for pid, page in parsed_pages.items():
        if "/" not in pid and Path(pid).name in exclude_root:
            continue

        segments = pid.split("/")
        parent_dir = posixpath.dirname(pid)
        if segments[-1] in index_names_exact:
            continue

        # Rule 7: timelines and daily diary shards are discovered dynamically.
        is_timeline = page.page_type.strip().lower() in ("timeline", "diary")
        if not is_timeline:
            inc = incoming_from.get(pid, set()) - {pid}
            if not inc:
                issues.append(
                    LintIssue(
                        rule="orphan-page",
                        severity="warn",
                        page_id=pid,
                        line=1,
                        message="Orphan page has 0 incoming Markdown links from any page or @INDEX.md.",
                    )
                )

        # Rule 3: `unindexed-page`
        # Only compat vaults rely on dynamic timeline discovery for diary shards.
        if not is_strict and is_timeline and (
            diary_dir_name in [s.lower() for s in segments[:-1]]
            or any(pid.lower().startswith(f"{dr}/") for dr in diary_roots_low)
        ):
            continue
        if is_strict:
            idx = posixpath.join(parent_dir, "@INDEX.md")
            if is_vault_target_blocked(ctx.vault_root, idx, ctx.blocked_prefixes):
                continue
            if pid not in outgoing_by_src.get(idx, set()):
                issues.append(
                    LintIssue(
                        rule="unindexed-page",
                        severity="warn",
                        page_id=pid,
                        line=1,
                        target=idx,
                        message=f"Page is not linked directly from {idx!r}.",
                    )
                )
        else:
            same_idx = f"{parent_dir}/@INDEX.md" if parent_dir else "@INDEX.md"
            if same_idx in parsed_pages:
                if pid not in outgoing_by_src.get(same_idx, set()):
                    issues.append(
                        LintIssue(
                            rule="unindexed-page",
                            severity="warn",
                            page_id=pid,
                            line=1,
                            target=same_idx,
                            message=f"Page is not listed in directory index {same_idx!r}.",
                        )
                    )
            elif "/" in parent_dir:
                grand_dir = posixpath.dirname(parent_dir)
                grand_idx = f"{grand_dir}/@INDEX.md" if grand_dir else "@INDEX.md"
                linked_from_parent = any(
                    posixpath.dirname(src) == grand_dir for src in incoming_from.get(pid, set())
                )
                if not linked_from_parent and grand_idx in parsed_pages:
                    issues.append(
                        LintIssue(
                            rule="unindexed-page",
                            severity="warn",
                            page_id=pid,
                            line=1,
                            target=grand_idx,
                            message=f"Subdirectory page has no {same_idx!r} and is not linked from {grand_dir or 'root'}/.",
                        )
                    )

    issues.sort(
        key=lambda x: (
            0 if x.severity == "error" else (1 if x.severity == "warn" else 2),
            x.page_id,
            x.line,
            x.rule,
        )
    )
    counts = {"error": 0, "warn": 0, "info": 0}
    by_rule: dict[str, int] = {}
    for iss in issues:
        counts[iss.severity] = counts.get(iss.severity, 0) + 1
        by_rule[iss.rule] = by_rule.get(iss.rule, 0) + 1

    return {
        "ok": counts["error"] == 0,
        "mode": "strict" if is_strict else "compat",
        "scanned_pages": len(parsed_pages),
        "summary": counts,
        "by_rule": by_rule,
        "issues": [iss.to_dict() for iss in issues],
    }
