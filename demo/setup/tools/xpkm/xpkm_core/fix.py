"""Safe mechanical Markdown fixer (`xpkm fix`) preserving frontmatter YAML, fenced code, BOM, and original CRLF/LF EOL."""

from __future__ import annotations

import datetime
import re
from typing import Any, Sequence

from .config import XpkmContext
from .parser import scan_markdown_link_spans, strip_inline_code_spans
from .safety import (
    ConfigOrArgError,
    atomic_write_text,
    is_vault_target_blocked,
    read_text_with_format,
    resolve_safe_vault_path,
    walk_vault_files,
)
from .yaml_lite import YamlParseError, load_yaml


WHITELIST_FIX_RULES = (
    "trailing-whitespace",
    "eof-newline",
    "backslash-links",
    "duplicate-blank-lines",
)

_FENCE_RE = re.compile(r"^(?:[ \t]{0,3}>[ \t]?)*[ \t]{0,3}(`{3,}|~{3,})(.*)$")
_EXTERNAL_SCHEMES = ("http://", "https://", "mailto:", "tel:", "ssh://", "obsidian://", "data:", "javascript:", "ftp://")


def _fix_backslash_links_in_line(line: str) -> tuple[str, int]:
    """
    Convert `\\` -> `/` inside relative Markdown link targets `[text](foo\\bar.md "Title")`
    using `parser.scan_markdown_link_spans` so balanced parens, angle brackets, and titles are respected!
    """
    if "](" not in line or "\\" not in line:
        return (line, 0)
    masked = strip_inline_code_spans(line)
    spans = scan_markdown_link_spans(masked, line)
    if not spans:
        return (line, 0)

    edits: list[tuple[int, int, str]] = []
    for _, _, _, open_p, close_p, _, raw_inner in spans:
        inner_stripped = raw_inner.strip()
        m_title = re.match(r'^(\s*)(.*?)(\s+(?:"[^"]*"|\'[^\']*\')\s*)$', raw_inner)
        if m_title:
            lead_ws, url_part, title_tail = m_title.group(1), m_title.group(2), m_title.group(3)
        else:
            lead_len = len(raw_inner) - len(raw_inner.lstrip())
            trail_len = len(raw_inner) - len(raw_inner.rstrip())
            lead_ws = raw_inner[:lead_len]
            title_tail = raw_inner[len(raw_inner) - trail_len :] if trail_len else ""
            url_part = inner_stripped

        core = url_part[1:-1] if (url_part.startswith("<") and url_part.endswith(">")) else url_part
        low = core.strip().lower()
        is_drive = len(low) >= 3 and low[1] == ":" and low[2] in ("\\", "/")
        if is_drive or low.startswith("\\\\") or any(low.startswith(s) for s in _EXTERNAL_SCHEMES):
            continue
        if "\\" in core:
            fixed_core = core.replace("\\", "/")
            fixed_url = f"<{fixed_core}>" if (url_part.startswith("<") and url_part.endswith(">")) else fixed_core
            edits.append((open_p + 1, close_p, f"{lead_ws}{fixed_url}{title_tail}"))

    if not edits:
        return (line, 0)

    out = list(line)
    for start, end, repl in reversed(edits):
        out[start:end] = list(repl)
    return ("".join(out), len(edits))


def apply_mechanical_fixes_to_text(
    text: str,
    *,
    active_rules: set[str],
    fill_updated_date: str | None = None,
) -> tuple[str, dict[str, int]]:
    """
    Apply whitelisted mechanical fixes to `\\n`-normalized Markdown `text`:
    - Protects YAML frontmatter (leaves YAML block scalars intact; `--fill-updated` validates YAML mapping first).
    - Protects fenced code blocks (including blockquote-nested fences).
    """
    counts: dict[str, int] = {}
    has_trailing_nl = text.endswith("\n")
    lines = text.split("\n")
    if has_trailing_nl:
        lines.pop()

    # Locate and protect YAML frontmatter (`0 .. fm_end`) so YAML block scalars are never altered by Markdown rules!
    fm_end = -1
    if lines and lines[0].strip() == "---":
        for idx in range(1, len(lines)):
            if lines[idx].strip() in ("---", "..."):
                fm_end = idx
                break

    if fm_end != -1 and fill_updated_date:
        yaml_body = "\n".join(lines[1:fm_end])
        try:
            parsed_fm = load_yaml(yaml_body)
            if isinstance(parsed_fm, dict) and "updated" not in parsed_fm:
                lines.insert(fm_end, f"updated: {fill_updated_date}")
                fm_end += 1
                counts["fill-updated"] = 1
        except YamlParseError:
            # Do not blindly inject lines into invalid YAML frontmatter
            pass

    out_lines: list[str] = []
    body_start_idx = (fm_end + 1) if fm_end != -1 else 0
    if body_start_idx > 0:
        out_lines.extend(lines[:body_start_idx])

    in_fence = False
    fence_char = ""
    fence_len = 0
    consecutive_blanks = 0

    for line in lines[body_start_idx:]:
        m_fence = _FENCE_RE.match(line)
        if m_fence:
            marker = m_fence.group(1)
            rest = m_fence.group(2).strip()
            if not in_fence:
                in_fence = True
                fence_char = marker[0]
                fence_len = len(marker)
                consecutive_blanks = 0
                if "trailing-whitespace" in active_rules:
                    stripped = line.rstrip(" \t")
                    if stripped != line:
                        counts["trailing-whitespace"] = counts.get("trailing-whitespace", 0) + 1
                        line = stripped
                out_lines.append(line)
                continue
            elif marker[0] == fence_char and len(marker) >= fence_len and not rest:
                in_fence = False
                fence_char = ""
                fence_len = 0
                consecutive_blanks = 0
                if "trailing-whitespace" in active_rules:
                    stripped = line.rstrip(" \t")
                    if stripped != line:
                        counts["trailing-whitespace"] = counts.get("trailing-whitespace", 0) + 1
                        line = stripped
                out_lines.append(line)
                continue

        if in_fence:
            out_lines.append(line)
            continue

        cur = line
        if "trailing-whitespace" in active_rules:
            stripped = cur.rstrip(" \t")
            if stripped != cur:
                counts["trailing-whitespace"] = counts.get("trailing-whitespace", 0) + 1
                cur = stripped

        if "backslash-links" in active_rules:
            cur, n_bs = _fix_backslash_links_in_line(cur)
            if n_bs:
                counts["backslash-links"] = counts.get("backslash-links", 0) + n_bs

        if cur == "":
            consecutive_blanks += 1
            if "duplicate-blank-lines" in active_rules and consecutive_blanks > 1:
                counts["duplicate-blank-lines"] = counts.get("duplicate-blank-lines", 0) + 1
                continue
        else:
            consecutive_blanks = 0

        out_lines.append(cur)

    result = "\n".join(out_lines)
    if "eof-newline" in active_rules:
        if not has_trailing_nl and result != "":
            result += "\n"
            counts["eof-newline"] = counts.get("eof-newline", 0) + 1
        elif has_trailing_nl:
            trimmed = result.rstrip("\n")
            if trimmed + "\n" != result + "\n":
                counts["eof-newline"] = counts.get("eof-newline", 0) + 1
            result = (trimmed + "\n") if trimmed else ""
    else:
        if has_trailing_nl:
            result += "\n"

    return (result, counts)


def run_fix(
    ctx: XpkmContext,
    *,
    apply: bool = False,
    rules: Sequence[str] | None = None,
    fill_updated: bool = False,
) -> dict[str, Any]:
    """
    Run whitelisted mechanical fixes across formal wiki pages (default `apply=False` -> `--dry-run`),
    refusing non-UTF-8 files, preserving UTF-8 BOM + original CRLF/LF EOL, and re-checking `resolve_safe_vault_path`.
    """
    if rules:
        unknown = [r for r in rules if r not in WHITELIST_FIX_RULES]
        if unknown:
            raise ConfigOrArgError(
                f"Unknown or non-whitelisted fix rule(s): {unknown}. Allowed: {list(WHITELIST_FIX_RULES)}"
            )
        active_rules = set(rules)
    else:
        active_rules = set(WHITELIST_FIX_RULES)

    v_cfg = ctx.config.get("vault", {})
    exclude_dirs = v_cfg.get("exclude_dirs", [])
    ignore_globs = v_cfg.get("ignore_globs", [])
    exclude_root = set(v_cfg.get("exclude_root_files", ["Home.md"]))
    index_names = set(v_cfg.get("index_filenames", ["@INDEX.md"]))

    modified_files: list[dict[str, Any]] = []
    skipped_invalid_utf8: list[str] = []
    totals_by_rule: dict[str, int] = {}
    scanned = 0

    for fpath, rel_posix in walk_vault_files(
        ctx.vault_root,
        blocked_prefixes=ctx.blocked_prefixes,
        exclude_dirs=exclude_dirs,
        ignore_globs=ignore_globs,
        suffixes=(".md",),
    ):
        if "/" not in rel_posix and fpath.name in exclude_root:
            continue
        if ".sync-conflict" in fpath.name.lower():
            continue
        if is_vault_target_blocked(ctx.vault_root, rel_posix, ctx.blocked_prefixes):
            continue
        scanned += 1
        try:
            orig_text, orig_eol, has_bom = read_text_with_format(fpath, strict_utf8=True)
        except UnicodeDecodeError:
            skipped_invalid_utf8.append(rel_posix)
            continue
        except OSError:
            continue

        fill_date: str | None = None
        if fill_updated and fpath.name not in index_names:
            try:
                mtime = fpath.stat().st_mtime
                fill_date = datetime.date.fromtimestamp(mtime).isoformat()
            except OSError:
                fill_date = datetime.date.today().isoformat()

        new_text, rule_counts = apply_mechanical_fixes_to_text(
            orig_text,
            active_rules=active_rules,
            fill_updated_date=fill_date,
        )
        if new_text != orig_text and rule_counts:
            if apply:
                safe_target, _ = resolve_safe_vault_path(ctx.vault_root, rel_posix, ctx.blocked_prefixes)
                atomic_write_text(safe_target, new_text, eol=orig_eol, preserve_bom=has_bom)
            for rk, rv in rule_counts.items():
                totals_by_rule[rk] = totals_by_rule.get(rk, 0) + rv
            modified_files.append(
                {
                    "page_id": rel_posix,
                    "eol_preserved": "CRLF" if orig_eol == "\r\n" else "LF",
                    "changes": rule_counts,
                }
            )

    return {
        "ok": True,
        "dry_run": not apply,
        "applied": apply,
        "scanned_files": scanned,
        "modified_count": len(modified_files),
        "skipped_invalid_utf8": skipped_invalid_utf8,
        "totals_by_rule": totals_by_rule,
        "files": modified_files,
    }
