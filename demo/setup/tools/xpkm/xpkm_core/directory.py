"""Offline directory maintenance and local regeneration for XPKM Suite."""

from __future__ import annotations

import hashlib
import os
import posixpath
import re
from typing import Any
from urllib.parse import quote, unquote

from .config import XpkmContext
from .parser import ParsedPage, parse_markdown_page
from .references import parse_visible_page
from .safety import (
    ConfigOrArgError,
    atomic_write_bytes,
    detect_eol,
    is_excluded_dir,
    is_rel_path_blocked,
    is_reparse_or_symlink,
    is_vault_target_blocked,
    matches_ignore_globs,
)

_INDEX = "@INDEX.md"
_EXAMPLE = "@example/@INDEX.md"
_LOCAL_HEADER = "---\ncssclasses:\n  - moc-index\n  - noyaml\nview-mode: preview\nxpkm-local: true\ntags:\n  - moc\n---\n\n# "
_PLAIN_ROW = re.compile(r"^- \[(?:\\.|[^\]\\])*\]\([^\s()]+\.md\)$")
_OTHER_INDEX = re.compile(r"^@?index(?:\.md$|(?:\.md)?\.sync-conflict|.*conflicted copy|(?:\s*\(\d+\)| \d+)\.md$)", re.I)


def _folder_title(directory: str) -> str:
    return posixpath.basename(directory) or "知识库目录"


def mentions_restricted_path(text: str, blocked: list[str]) -> bool:
    if not blocked:
        return False
    decoded = unquote(text).lower().replace("\\", "/")
    return any(re.search(r"(?<![a-z0-9_-])" + re.escape(prefix.lower()) + r"(?![a-z0-9_-])", decoded)
               for prefix in blocked)


def article_label(page: ParsedPage, fallback: str, blocked: list[str]) -> str:
    # Navigation labels describe the rendered article, not its metadata.
    title = next((h.clean_text for h in page.headings if h.level == 1 and h.clean_text), "")
    title = " ".join(title.split()) or fallback
    return fallback if mentions_restricted_path(title, blocked) else title


def _row(name: str, title: str) -> str:
    url = re.sub(r"[%#?<>()\[\]\s]", lambda m: quote(m[0], safe=""), name)
    label = re.sub(r"([\\\[\]])", r"\\\1", title)
    return f"- [{label}]({url})"


def render_index(directory: str, entries: dict[str, str]) -> str:
    """One reproducible layout for CLI refresh, initialization and rename."""
    keys = sorted(entries, reverse="diary" in directory.split("/"))
    rows = [_row(k, entries[k]) for group in (True, False) for k in keys if ("/" in k) == group]
    return _LOCAL_HEADER + _folder_title(directory) + "\n" + (("\n" + "\n".join(rows) + "\n") if rows else "")


def _safe(ctx: XpkmContext, rel: str) -> bool:
    if is_rel_path_blocked(rel, ctx.blocked_prefixes):
        return False
    path = ctx.vault_root
    for part in rel.split("/"):
        path = path / part
        if is_reparse_or_symlink(path):
            return False
    return not is_vault_target_blocked(ctx.vault_root, rel, ctx.blocked_prefixes)


def backup_navigation(ctx: XpkmContext, rel: str, before: bytes) -> str:
    """Save exact legacy bytes under a deterministic name also used by the plugin."""
    key = rel.encode("utf-8")
    digest = hashlib.sha256(key + b"\n" + before).hexdigest()
    name = f"@local/backups/navigation/{digest}.bak"
    path = ctx.vault_root / name
    if not _safe(ctx, name):
        raise ConfigOrArgError("Cannot back up navigation to an unsafe or blocked local directory.")
    path.parent.mkdir(parents=True, exist_ok=True)
    if not _safe(ctx, name):
        raise ConfigOrArgError("Navigation backup directory changed during migration.")
    try:
        with path.open("xb") as stream:
            stream.write(before)
            stream.flush()
            os.fsync(stream.fileno())
    except FileExistsError:
        if (not _safe(ctx, name) or not path.is_file() or path.stat().st_nlink != 1
                or path.read_bytes() != before):
            raise ConfigOrArgError("Existing navigation backup is invalid. Original retained.")
    else:
        if not _safe(ctx, name) or path.read_bytes() != before:
            raise ConfigOrArgError("Navigation backup verification failed. Original retained.")
    return name


def _is_generated(raw: str, title: str) -> bool:
    """A modified banner, heading or commentary turns a derived page into a curated one."""
    prefix = _LOCAL_HEADER + title + "\n"
    text = raw.replace("\r\n", "\n")
    return text.startswith(prefix) and all(
        not line.strip() or _PLAIN_ROW.fullmatch(line) for line in text[len(prefix):].splitlines()
    )


def regenerate_indexes(ctx: XpkmContext, *, apply: bool = False) -> dict[str, Any]:
    """Build local indexes, including a synced replica that has no navigation files."""
    if not ctx.shared_config_exists:
        raise ConfigOrArgError("Local navigation requires an initialized XPKM vault with @config/config.yaml.")
    return _maintain(ctx, apply=apply, include_home=True)


def maintain_directories(ctx: XpkmContext, *, apply: bool = False, scope: set[str] | None = None) -> dict[str, Any]:
    """Rebuild visible directory indexes without changing Home.md."""
    return _maintain(ctx, apply=apply, include_home=False, scope=scope)


def _maintain(ctx: XpkmContext, *, apply: bool, include_home: bool, scope: set[str] | None = None) -> dict[str, Any]:
    root = ctx.vault_root
    cfg = ctx.config["vault"]
    excluded = [*cfg.get("exclude_dirs", []), *ctx.config.get("home", {}).get("exclude_brains", [])]
    excluded.extend(("_local", "_config", "_raw", "_logs", "_templates", "_attachments"))
    ignore = ["*.sync-conflict*", "*conflicted copy*", ".fnos*", *cfg.get("ignore_globs", [])]
    derived = {"Home.md", "SHOWCASE-GUIDE.md", "MIGRATION-REPORT.md", *cfg.get("exclude_root_files", [])}
    indexes = set(cfg.get("index_filenames", []))
    changes: dict[str, tuple[bytes | None, bytes]] = {}
    preserve: set[str] = set()
    backups: dict[str, str] = {}
    created: list[str] = []
    warnings: list[str] = []
    if not ctx.shared_config_exists and _INDEX not in os.listdir(root):
        message = "Missing XPKM configuration and root @INDEX.md. Check --vault or run init first."
        if apply:
            raise ConfigOrArgError(message)
        warnings.append(message)

    def policy_snapshot() -> dict:
        versions = {}
        for folder in {ctx.config_dir, ctx.local_dir, root / "@config", root / "@local", root / "_config", root / "_local"}:
            try:
                stat = (folder / "config.yaml").lstat()
                versions[folder] = stat.st_ino, stat.st_mtime_ns, stat.st_size
            except FileNotFoundError:
                continue
        return versions

    policy = policy_snapshot() if apply else None

    def visit(directory: str) -> str | None:
        folder = root / directory
        idx = posixpath.join(directory, _INDEX)
        path = root / idx
        if is_rel_path_blocked(idx, ctx.blocked_prefixes) or matches_ignore_globs(idx, ignore):
            return None
        if scope is not None and idx not in scope:
            # Rename only owns affected folders. Unrelated indexes are links, not write targets.
            if not _safe(ctx, idx) or not path.is_file() or path.stat().st_nlink != 1:
                return None
            return _folder_title(directory)
        names = sorted(os.listdir(folder))
        # Never fork an old index, clobber a differently cased filename on NTFS,
        # or pick a winner among conflicting synchronized copies.
        if any(name not in (_INDEX, "index.md") and _OTHER_INDEX.match(name) for name in names):
            warnings.append(f"{idx}: legacy, conflicting or noncanonical index; skipped.")
            return None
        exists = _INDEX in names
        if not _safe(ctx, idx) or (exists and (not path.is_file() or path.stat().st_nlink != 1)):
            warnings.append(f"{idx}: unsafe index; skipped.")
            return None
        before = path.read_bytes() if exists else None
        title = _folder_title(directory)
        try:
            raw = (before or b"").decode("utf-8-sig")
        except UnicodeDecodeError:
            warnings.append(f"{idx}: invalid UTF-8; skipped.")
            return None
        page = parse_markdown_page(idx, raw)
        if page.frontmatter_error or (raw.partition("\n")[0].strip() == "---" and not page.frontmatter_end_line):
            warnings.append(f"{idx}: incomplete or malformed frontmatter; skipped.")
            return None

        if page.unclosed_fence:
            warnings.append(f"{idx}: unfinished code block; skipped.")
            return None

        entries: dict[str, str] = {}
        generated = _is_generated(raw, title)
        eol = detect_eol(before or b"")
        home = root / "Home.md"
        if not directory and _safe(ctx, "Home.md") and (
                (include_home and not home.exists()) or (home.is_file() and home.stat().st_nlink == 1)):
            entries["Home.md"] = "全库汇总"
        # Only numbered examples belong to this navigation. Never enter custom/.
        if (not directory and "@example" in names and not matches_ignore_globs(_EXAMPLE, ignore)
                and _safe(ctx, _EXAMPLE) and (root / "@example").is_dir() and visit("@example")):
            entries[_EXAMPLE] = "@example"
        for name in names:
            rel = posixpath.join(directory, name)
            example = directory == "@example"
            if example and not re.fullmatch(r"[0-9]{2}-.+\.md", name):
                continue
            if (name.startswith((".", "@")) or name in indexes or "\\" in name or not name.isprintable()
                    or (not directory and name in derived) or matches_ignore_globs(rel, ignore)
                    or (not example and is_excluded_dir(rel, excluded)) or not _safe(ctx, rel)):
                continue
            child = folder / name
            if child.is_dir():
                valid_folder = name == name.strip() and ":" not in name and not name.endswith(".")
                if (directory in ("setup", "meta") or rel.count("/") >= 3 or not valid_folder
                        or name in ("assets", "attachments")):
                    continue
                child_title = visit(rel)
                if child_title:
                    entries[name + "/" + _INDEX] = child_title
            elif name.endswith(".md") and child.is_file() and child.stat().st_nlink == 1:
                try:
                    body = child.read_text(encoding="utf-8-sig")
                except (OSError, UnicodeDecodeError):
                    warnings.append(f"{rel}: unreadable note; skipped.")
                    continue
                visible, _ = parse_visible_page(ctx, rel, body)
                entries[name] = article_label(visible, child.stem, ctx.blocked_prefixes)
        if not exists and not entries and directory == "@example":
            return None
        if before and not generated:
            preserve.add(idx)
        updated = render_index(directory, entries).replace("\n", eol)
        encoding = "utf-8-sig" if before and before.startswith(b"\xef\xbb\xbf") else "utf-8"
        encoded = updated.encode(encoding)
        if encoded != before:
            # Validate labels and escaping before writing any generated view.
            targets = {link.dst for link in parse_markdown_page(idx, updated).links
                       if not link.is_image and not link.is_dir_link}
            if any(posixpath.join(directory, name) not in targets for name in entries):
                warnings.append(f"{idx}: unable to place links safely; skipped.")
                return None
            changes[idx] = before, encoded
            if not exists:
                created.append(idx)
        return title

    visit("")
    if apply:
        for idx, (before, updated) in changes.items():
            if policy_snapshot() != policy:
                raise ConfigOrArgError("XPKM configuration changed during directory maintenance. Retry.")
            path = root / idx
            if (not _safe(ctx, idx) or not path.parent.is_dir() or os.path.lexists(path) != (before is not None)
                    or (before is not None and (path.stat().st_nlink != 1 or path.read_bytes() != before))):
                raise ConfigOrArgError(f"{idx}: index changed during maintenance; retry after sync.")
            if before is not None and idx in preserve:
                backups[idx] = backup_navigation(ctx, idx, before)
                if (policy_snapshot() != policy or not _safe(ctx, idx)
                        or path.stat().st_nlink != 1 or path.read_bytes() != before):
                    raise ConfigOrArgError(f"{idx}: index or policy changed during backup, retry after sync.")
            atomic_write_bytes(path, updated)
    result = {"ok": True, "dry_run": not apply, "applied": apply,
              "changed": list(changes), "created": created, "warnings": warnings}
    result.update(backups=backups, would_backup=sorted(preserve.intersection(changes)))
    return result
