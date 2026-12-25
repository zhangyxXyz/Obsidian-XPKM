"""Read a vault's explicit, one-level directory links as hints, never as evidence."""

from __future__ import annotations

import posixpath
from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Callable, Iterable

from .config import RESERVED_INDEX_FILENAMES, XpkmContext
from .parser import parse_markdown_page
from .safety import (
    exact_dir_filenames,
    is_excluded_dir,
    is_reparse_or_symlink,
    is_vault_target_blocked,
    matches_ignore_globs,
    read_text_with_eol,
)


@dataclass
class Navigation:
    paths: dict[str, list[str]] = field(default_factory=dict)
    scores: dict[str, float] = field(default_factory=dict)
    indexes_read: int = 0

    def ranked(self) -> list[str]:
        # Author order breaks ties within a directory.
        return sorted(self.scores, key=lambda key: -self.scores[key])

    def boost(self, page_id: str) -> float:
        """A directory may boost existing lexical evidence by at most 30%."""
        return 1.0 + min(0.30, self.scores.get(page_id, 0.0) * 0.05)

    def describe(self, strategy: str, allowed: Iterable[str], limit: int) -> dict[str, Any]:
        visible = set(allowed)
        return {
            "strategy": strategy,
            "indexes_read": self.indexes_read,
            "candidates": [
                {"page_id": pid, "index_path": self.paths[pid]}
                for pid in self.ranked() if pid in visible
            ][:limit],
        }


def trace_indexes(ctx: XpkmContext, pages: Iterable[str], score: Callable[[str], float]) -> Navigation:
    """Only open ancestor indexes of eligible pages. Never open a file named by untrusted Markdown."""
    cfg = ctx.config["vault"]
    eligible = set(pages)
    folders = {""}
    for pid in eligible:
        folder = posixpath.dirname(pid)
        while folder and folder not in folders:
            folders.add(folder)
            folder = posixpath.dirname(folder)

    nav = Navigation()
    # A folder can be entered only from its immediate parent. This also rules
    # out cycles, arbitrary cross-links and a jump over a missing directory.
    incoming: dict[str, tuple[list[str], float, str]] = {"": ([], 0.0, "")}
    for folder in sorted(folders, key=lambda f: (f.count("/"), f)):
        if folder not in incoming or is_excluded_dir(folder, cfg["exclude_dirs"]):
            continue
        path, inherited, linked_name = incoming[folder]
        base = ctx.vault_root / folder
        if folder and (is_reparse_or_symlink(base)
                       or is_vault_target_blocked(ctx.vault_root, folder, ctx.blocked_prefixes)
                       or matches_ignore_globs(folder, cfg["ignore_globs"])):
            continue
        names = exact_dir_filenames(base)
        name = next((n for n in RESERVED_INDEX_FILENAMES if n in names), None)
        if not name or (linked_name and linked_name != name) or matches_ignore_globs(name, cfg["ignore_globs"]):
            continue
        idx = posixpath.join(folder, name)
        if (idx in cfg["exclude_root_files"] or is_vault_target_blocked(ctx.vault_root, idx, ctx.blocked_prefixes)
                or is_reparse_or_symlink(base / name) or not (base / name).is_file()):
            continue
        try:
            text, _ = read_text_with_eol(base / name, strict_utf8=True)
        except (OSError, UnicodeError):
            continue
        page = parse_markdown_page(idx, text, vault_root=ctx.vault_root)
        nav.indexes_read += 1
        trail = [*path, idx]
        branch = max(inherited, score(page.title) if folder else 0.0)
        line_counts = Counter(link.line_no for link in page.links)
        for link in page.links:
            if link.kind != "page" or link.is_image or link.is_same_file or link.escapes_root:
                continue
            dst = link.dst
            parent, child = posixpath.split(dst)
            # Keep descriptions from a one-link list item. Never attribute
            # a sibling's description to another link on a shared line.
            label = link.link_text
            if line_counts[link.line_no] == 1:
                label = page.cleaned_lines[link.line_no - 1].replace(link.raw_target, "")
            weight = score(label)
            if child in RESERVED_INDEX_FILENAMES:
                if parent in folders and parent and posixpath.dirname(parent) == folder:
                    incoming[parent] = (trail, max(weight, branch * 0.5), child)
            elif parent == folder and dst in eligible:
                nav.paths[dst] = trail
                priority = weight + 0.35 * branch
                if priority > 0:
                    nav.scores[dst] = max(nav.scores.get(dst, 0.0), priority)
    return nav
