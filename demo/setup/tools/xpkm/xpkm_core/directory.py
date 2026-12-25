"""Offline, additive maintenance of the same local @INDEX.md lists as XPKM Suite."""

from __future__ import annotations

import os
import posixpath
import re
from collections import defaultdict
from typing import Any
from urllib.parse import quote, unquote

from .config import XpkmContext
from .parser import ParsedPage, clean_heading_display_text, parse_markdown_page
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
_EXAMPLE_LABEL = "排版与交互示例"
_HEADER = "---\ncssclasses:\n  - moc-index\n  - noyaml\nview-mode: preview\ntags:\n  - moc\n---\n\n# "
_PERIOD = re.compile(r"(\d{4})(?:-(?:(\d\d)|[Qq]([1-4])))?")
_DAY = re.compile(r"\d{4}-\d\d-\d\d\.md")
_FOLDER = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*|\d{4}-Q[1-4]")
_OTHER_INDEX = re.compile(r"^@?index(?:\.md$|(?:\.md)?\.sync-conflict|.*conflicted copy)", re.I)
_LIST = re.compile(r"^[-*+]\s+(?:\*\*)?\[")
_SECTIONS = {
    True: ("子目录", "专题", "下属二级领域", "一级知识域", "分期"),
    False: ("本级文档", "直属文档", "本域直属", "独立文档", "同级文档"),
}


def _folder_title(directory: str) -> str:
    if directory == "setup":
        return "安装与使用"
    if directory == "meta":
        return "知识库规范"
    parent, name = posixpath.split(directory)
    match = _PERIOD.fullmatch(name) if parent.endswith("/diary") else None
    if not match:
        return name or "知识库目录"
    year, month, quarter = match.groups()
    suffix = f" {int(month)} 月" if month else f" {quarter} 季度" if quarter else ""
    return f"{year} 年{suffix}"


def _label(page: ParsedPage, fallback: str, blocked: list[str]) -> str:
    # Match the plugin's YAML title → H1 → basename policy, never an arbitrary H2.
    has_title = page.frontmatter.get("title") or any(h.level == 1 for h in page.headings)
    title = clean_heading_display_text(page.title) if has_title else ""
    title = " ".join(title.split()) or fallback
    decoded = unquote(title).lower().replace("\\", "/")
    if any(re.search(r"(?<![\w-])" + re.escape(prefix.lower()) + r"(?![\w-])", decoded)
           for prefix in blocked):
        title = fallback
    return re.sub(r"([\\\[\]])", r"\\\1", title)


def _row(name: str, title: str) -> str:
    url = re.sub(r"[%#?<>()\[\]\s]", lambda m: quote(m[0], safe=""), name)
    return f"- [{title}]({url})"


def _add_links(page: ParsedPage, raw: str, entries: dict[str, str], eol: str) -> str:
    """Insert only missing entries. Keep every original line, including mixed EOLs."""
    directory = posixpath.dirname(page.page_id)
    prefix = directory + "/" if directory else ""
    lines = raw.splitlines(keepends=True)
    missing = set(entries)
    slots: dict[bool, int] = {}
    dates: list[tuple[str, int]] = []
    for link in page.links:
        if link.is_image or link.is_dir_link or not link.dst.startswith(prefix):
            continue
        key = link.dst[len(prefix):]
        if key not in entries:
            continue
        missing.discard(key)
        if not _LIST.match(lines[link.line_no - 1]):
            continue
        if not directory and key in ("meta/@INDEX.md", "setup/@INDEX.md", _EXAMPLE):
            continue
        at = link.line_no
        # A hand-written description or indented sub-list belongs to its preceding row.
        while at < len(lines) and lines[at].startswith((" ", "\t")):
            at += 1
        slots["/" in key] = at
        if _DAY.fullmatch(key) or _PERIOD.fullmatch(posixpath.dirname(key)):
            dates.append((key, link.line_no - 1))
    if not missing:
        return raw

    headings = {
        group: h.line_no for h in page.headings for group, labels in _SECTIONS.items()
        if h.level == 2 and h.clean_text.startswith(labels)
    }
    end = len(lines)
    while end and not lines[end - 1].strip():
        end -= 1
    diary = "diary" in directory.split("/")
    insertions: dict[int, list[str]] = defaultdict(list)
    for sub in sorted((True, False), key=lambda kind: kind not in slots and kind not in headings):
        keys = sorted((k for k in missing if ("/" in k) == sub), reverse=diary)
        if not keys:
            continue
        slot = slots.get(sub, headings.get(sub, end))
        if sub not in slots and sub not in headings and headings:
            if insertions[slot]:
                insertions[slot].append("")
            insertions[slot].extend(["## " + _SECTIONS[sub][0], ""])
        for key in keys:
            at = slot
            if diary and (_DAY.fullmatch(key) or _PERIOD.fullmatch(posixpath.dirname(key))):
                at = next((i for existing, i in dates if ("/" in existing) == sub and existing < key), slot)
            insertions[at].append(_row(key, entries[key]))

    for at, additions in sorted(insertions.items(), reverse=True):
        before = lines[at - 1] if at else ""
        if before and not before.endswith(("\r", "\n")):
            lines[at - 1] += eol
        if before.strip() and (not _LIST.match(before) or additions[0].startswith("## ")):
            additions.insert(0, "")
        if at < len(lines) and lines[at].strip() and not _LIST.match(lines[at]):
            additions.append("")
        lines.insert(at, eol.join(additions) + eol)
    return "".join(lines)


def ensure_example_entry(text: str) -> str:
    """Only add the optional kit's root link. Never regenerate an existing vault."""
    raw = text.removeprefix("\ufeff")
    page = parse_markdown_page(_INDEX, raw)
    if page.frontmatter_error or (raw.partition("\n")[0].strip() == "---" and not page.frontmatter_end_line):
        raise ValueError("Cannot add the example link to an incomplete root index.")
    updated = _add_links(page, raw, {_EXAMPLE: _EXAMPLE_LABEL}, detect_eol(raw.encode("utf-8")))
    if not any(link.dst == _EXAMPLE and not link.is_image and not link.is_dir_link
               for link in parse_markdown_page(_INDEX, updated).links):
        raise ValueError("Cannot place the example link safely in the root index.")
    return ("\ufeff" if raw != text else "") + updated


def _safe(ctx: XpkmContext, rel: str) -> bool:
    if is_rel_path_blocked(rel, ctx.blocked_prefixes):
        return False
    path = ctx.vault_root
    for part in rel.split("/"):
        path = path / part
        if is_reparse_or_symlink(path):
            return False
    return not is_vault_target_blocked(ctx.vault_root, rel, ctx.blocked_prefixes)


def maintain_directories(ctx: XpkmContext, *, apply: bool = False) -> dict[str, Any]:
    """Plan or add one level of links per index, bottom-up. No DB, model or Obsidian required."""
    root = ctx.vault_root
    cfg = ctx.config["vault"]
    excluded = [*cfg.get("exclude_dirs", []), *ctx.config.get("home", {}).get("exclude_brains", [])]
    ignore = ["*.sync-conflict*", "*conflicted copy*", ".fnos*", *cfg.get("ignore_globs", [])]
    derived = {"Home.md", "SHOWCASE-GUIDE.md", "MIGRATION-REPORT.md", *cfg.get("exclude_root_files", [])}
    indexes = set(cfg.get("index_filenames", []))
    changes: dict[str, tuple[bytes | None, bytes]] = {}
    created: list[str] = []
    warnings: list[str] = []
    if not ctx.shared_config_exists and _INDEX not in os.listdir(root):
        message = "Missing XPKM configuration and root @INDEX.md. Check --vault or run init first."
        if apply:
            raise ConfigOrArgError(message)
        warnings.append(message)

    def policy_snapshot() -> dict:
        versions = {}
        for folder in {ctx.config_dir, ctx.local_dir, root / "@config", root / "@local"}:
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
        names = sorted(os.listdir(folder))
        # Never fork an old index, clobber a differently cased filename on NTFS,
        # or pick a winner among conflicting synchronized copies.
        if any(name != _INDEX and _OTHER_INDEX.match(name) for name in names):
            warnings.append(f"{idx}: legacy, conflicting or noncanonical index; skipped.")
            return None
        exists = _INDEX in names
        if not _safe(ctx, idx) or (exists and (not path.is_file() or path.stat().st_nlink != 1)):
            warnings.append(f"{idx}: unsafe index; skipped.")
            return None
        before = path.read_bytes() if exists else None
        title = _folder_title(directory)
        try:
            raw = (before or b"").decode("utf-8-sig") or _HEADER + title + "\n"
        except UnicodeDecodeError:
            warnings.append(f"{idx}: invalid UTF-8; skipped.")
            return None
        page = parse_markdown_page(idx, raw)
        if page.frontmatter_error or (raw.splitlines()[0].strip() == "---" and not page.frontmatter_end_line):
            warnings.append(f"{idx}: incomplete or malformed frontmatter; skipped.")
            return None

        entries: dict[str, str] = {}
        listed = {link.dst for link in page.links if not link.is_image and not link.is_dir_link}
        # Link the existing landing page, never recurse into the example pack.
        if (not directory and "@example" in names and not matches_ignore_globs(_EXAMPLE, ignore)
                and _safe(ctx, _EXAMPLE) and (root / _EXAMPLE).is_file()
                and (root / _EXAMPLE).stat().st_nlink == 1):
            entries[_EXAMPLE] = _EXAMPLE_LABEL
        for name in names:
            rel = posixpath.join(directory, name)
            if (name.startswith((".", "@")) or name in indexes or "\\" in name or not name.isprintable()
                    or (not directory and name in derived) or matches_ignore_globs(rel, ignore)
                    or is_excluded_dir(rel, excluded) or not _safe(ctx, rel)):
                continue
            child = folder / name
            if child.is_dir():
                if (directory in ("setup", "meta") or rel.count("/") >= 3 or not _FOLDER.fullmatch(name)
                        or name in ("assets", "attachments")):
                    continue
                child_title = visit(rel)
                if child_title:
                    entries[name + "/" + _INDEX] = child_title
            elif name.endswith(".md") and child.is_file() and child.stat().st_nlink == 1:
                if rel in listed or ("/diary/" in rel and _DAY.fullmatch(name)):
                    entries[name] = child.stem
                else:
                    try:
                        body = child.read_text(encoding="utf-8-sig")
                    except UnicodeDecodeError:
                        warnings.append(f"{rel}: invalid UTF-8; skipped.")
                        continue
                    entries[name] = _label(parse_markdown_page(rel, body), child.stem, ctx.blocked_prefixes)
        if not exists and not entries and (names or not directory or "/" not in directory or "/diary/" in directory):
            return None

        updated = _add_links(page, raw, entries, detect_eol(before or b""))
        if updated != raw or not before:
            # An unfinished fenced example or comment must not swallow new links.
            targets = {link.dst for link in parse_markdown_page(idx, updated).links
                       if not link.is_image and not link.is_dir_link}
            if any(posixpath.join(directory, name) not in targets for name in entries):
                warnings.append(f"{idx}: unable to place links safely; skipped.")
                return None
            encoding = "utf-8-sig" if before and before.startswith(b"\xef\xbb\xbf") else "utf-8"
            changes[idx] = before, updated.encode(encoding)
            if not exists:
                created.append(idx)
        return _label(page, title, ctx.blocked_prefixes)

    visit("")
    if apply:
        for idx, (before, updated) in changes.items():
            if policy_snapshot() != policy:
                raise ConfigOrArgError("XPKM configuration changed during directory maintenance. Retry.")
            path = root / idx
            if (not _safe(ctx, idx) or not path.parent.is_dir() or os.path.lexists(path) != (before is not None)
                    or (before is not None and path.read_bytes() != before)):
                raise ConfigOrArgError(f"{idx}: index changed during maintenance; retry after sync.")
            atomic_write_bytes(path, updated)
    return {"ok": True, "dry_run": not apply, "applied": apply,
            "changed": list(changes), "created": created, "warnings": warnings}
