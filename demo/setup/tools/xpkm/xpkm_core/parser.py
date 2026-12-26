"""Markdown frontmatter, Obsidian comment cleaning (preserving code literals), GFM unique heading anchors, and link extraction."""

from __future__ import annotations

import posixpath
import re
import unicodedata
import urllib.parse
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .yaml_lite import YamlParseError, load_yaml


# Support optional blockquote prefix `> ` before fenced code blocks as well
_BQ_PREFIX_RE = re.compile(r"^(?:[ \t]{0,3}>[ \t]?)*")
_FENCE_OPEN_RE = re.compile(r"^(?:[ \t]{0,3}>[ \t]?)*[ \t]{0,3}(`{3,}|~{3,})(.*)$")
_HEADING_RE = re.compile(r"^[ \t]{0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$")
_THEMATIC_BREAK_RE = re.compile(r"^[ \t]{0,3}(?:[-*_][ \t]*){3,}$")
_LIST_ITEM_RE = re.compile(r"^(?:[-*+]|\d{1,9}[.)])[ \t]+")
_PARA_BREAK_RE = re.compile(
    r"^[ \t]{0,3}(?:#{1,6}(?:[ \t]|$)|(?:[-*_][ \t]*){3,}$|(?:[-*+]|\d{1,9}[.)])[ \t]+|>)"
)


def line_bq_depth_and_rest(line: str) -> tuple[int, str]:
    """Return `(blockquote_depth, remaining_text_after_blockquote_markers)`."""
    m = _BQ_PREFIX_RE.match(line)
    prefix = m.group(0) if m else ""
    return (prefix.count(">"), line[len(prefix) :])


def _leading_indent_cols(s: str) -> int:
    """Compute leading indentation columns expanding Tabs to 4-space tab stops (CommonMark §2.2 / §4.4)."""
    cols = 0
    for ch in s:
        if ch == " ":
            cols += 1
        elif ch == "\t":
            cols += 4 - (cols % 4)
        else:
            break
    return cols
_TIMELINE_MARKER_RE = re.compile(r"\[timeline\d*::timeline\]", re.IGNORECASE)
_OBS_INLINE_RE = re.compile(r"%%.*?%%", re.DOTALL)
_WIKILINK_RE = re.compile(r"(!?)\[\[([^\[\]\n]+)\]\]")
_INLINE_TAG_RE = re.compile(r"(?:^|(?<=\s))#([A-Za-z\u3400-\u4dbf\u4e00-\u9fff][\w\-\u3400-\u4dbf\u4e00-\u9fff/]*)")
_EXTERNAL_SCHEMES = ("http://", "https://", "mailto:", "tel:", "ssh://", "obsidian://", "data:", "javascript:", "ftp://")


@dataclass
class HeadingInfo:
    level: int
    raw_text: str
    clean_text: str
    anchor: str
    line_no: int


@dataclass
class LinkInfo:
    src: str
    raw_target: str
    dst: str  # normalized vault-relative posix path (or "" if escaped root)
    kind: str  # 'page' | 'asset'
    anchor: str
    link_text: str
    line_no: int
    is_image: bool = False
    is_same_file: bool = False
    is_dir_link: bool = False
    escapes_root: bool = False


@dataclass
class WikilinkInfo:
    raw: str
    target: str
    anchor: str
    alias: str
    line_no: int
    is_embed: bool = False


@dataclass
class ParsedPage:
    page_id: str
    brain: str
    domain: str
    topic: str
    is_hub: bool
    title: str
    summary: str
    page_type: str
    status: str
    tags: list[str]
    aliases: list[str]
    source: str
    created: str
    updated: str
    review_after: str
    frontmatter: dict[str, Any]
    frontmatter_end_line: int
    line_count: int
    headings: list[HeadingInfo] = field(default_factory=list)
    anchor_set: set[str] = field(default_factory=set)
    links: list[LinkInfo] = field(default_factory=list)
    wikilinks: list[WikilinkInfo] = field(default_factory=list)
    cleaned_lines: list[str] = field(default_factory=list)
    frontmatter_error: str | None = None
    unclosed_fence: bool = False


def expects_fresh_updates(page_type: str, status: str) -> bool:
    """Historical records keep their original dates. Explicit review deadlines still apply."""
    return page_type.strip().lower() not in ("diary", "timeline") and status.strip().lower() != "archived"


def _find_closing_backtick_run(line: str, ticks: str, search_from: int) -> int:
    """Find exact-length closing backtick run (not part of a longer backtick run)."""
    n = len(line)
    t_len = len(ticks)
    close_idx = line.find(ticks, search_from)
    while close_idx != -1:
        end_ticks = close_idx + t_len
        prev_ok = close_idx == search_from or line[close_idx - 1] != "`"
        next_ok = end_ticks == n or line[end_ticks] != "`"
        if prev_ok and next_ok:
            return close_idx
        close_idx = line.find(ticks, close_idx + 1)
    return -1


def strip_inline_code_spans(line: str) -> str:
    """Replace inline backtick code spans (including multi-backtick `` ``...`` ``) with spaces of equal length."""
    out: list[str] = []
    i = 0
    n = len(line)
    while i < n:
        if line[i] == "`":
            j = i
            while j < n and line[j] == "`":
                j += 1
            ticks = line[i:j]
            close_idx = _find_closing_backtick_run(line, ticks, j)
            if close_idx != -1:
                span_len = (close_idx + len(ticks)) - i
                out.append(" " * span_len)
                i = close_idx + len(ticks)
                continue
            # Unmatched run of backticks: advance past the entire run at once
            out.append(ticks)
            i = j
            continue
        out.append(line[i])
        i += 1
    return "".join(out)


def clean_metadata_noise(val: str) -> str:
    """Strip Obsidian `%% ... %%` comments and `[timelineN::timeline]` markers from frontmatter metadata fields."""
    if not val:
        return ""
    s = _OBS_INLINE_RE.sub("", val)
    s = _TIMELINE_MARKER_RE.sub("", s)
    return re.sub(r"\s+", " ", s).strip()


def clean_heading_display_text(raw: str) -> str:
    """Strip inline markdown decorations (`code`, **bold**, *italic*, [text](url), HTML tags, Obsidian comments) from a heading."""
    s = raw.strip()
    s = re.sub(r"%%.*?%%", "", s)
    s = _TIMELINE_MARKER_RE.sub("", s)
    s = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = s.replace("`", "")
    s = re.sub(r"(\*\*|__)(.*?)\1", r"\2", s)
    s = re.sub(r"(\*|_)(.*?)\1", r"\2", s)
    s = re.sub(r"~~(.*?)~~", r"\1", s)
    return s.strip()


def gfm_slugify(heading_raw: str) -> str:
    """
    GitHub Flavored Markdown (`github-slugger`) heading anchor slugification:
    1. Strip inline Markdown formatting (`[text](url)` -> `text`, backticks, bold/italic, HTML tags).
    2. Lowercase.
    3. Keep Unicode letters (`L*`), numbers (`N*`), `_`, `-`, and space `' '`; drop all other punctuation/symbols.
    4. Replace spaces `' '` with `'-'`.
    """
    cleaned = clean_heading_display_text(heading_raw).lower()
    chars: list[str] = []
    for ch in cleaned:
        if ch in ("-", "_", " "):
            chars.append(ch)
        else:
            cat = unicodedata.category(ch)
            if cat.startswith(("L", "N")):
                chars.append(ch)
    return "".join(chars).replace(" ", "-")


class SlugTracker:
    """Per-document GFM heading slug tracker guaranteeing global uniqueness across `-1`, `-2` suffixes."""

    def __init__(self) -> None:
        self._counts: dict[str, int] = {}
        self._used: set[str] = set()

    def slug(self, heading_raw: str) -> str:
        base = gfm_slugify(heading_raw) or "section"
        if base not in self._counts and base not in self._used:
            self._counts[base] = 0
            self._used.add(base)
            return base
        n = self._counts.get(base, 0) + 1
        while f"{base}-{n}" in self._used:
            n += 1
        self._counts[base] = n
        candidate = f"{base}-{n}"
        self._used.add(candidate)
        return candidate


def clean_obsidian_noise_preserve_lines(lines: list[str], body_start_idx: int = 0) -> list[str]:
    """
    Cross-Plan Contract (b):
    Strip Obsidian inline/multi-line `%% ... %%` comments (e.g. `%% [id::...] [thinoType::TODO] %%`)
    and `[timelineN::timeline]` markers OUTSIDE fenced code blocks (resetting blockquote-scoped fences when
    leaving `>`), OUTSIDE CommonMark 4-space/Tab indented codeblocks, AND OUTSIDE inline backtick code spans,
    preserving exact 1-based line count!
    """
    result = [""] * len(lines)
    in_fence = False
    fence_char = ""
    fence_len = 0
    fence_bq_depth = 0
    in_decorative_ad_fence = False
    in_indented_code = False
    indented_code_bq_depth = 0
    can_start_indented_code = True
    in_list = False
    list_bq_depth = 0
    consecutive_blanks = 0
    in_obs_comment = False
    in_inline_ticks = ""

    for idx in range(body_start_idx, len(lines)):
        line = lines[idx]
        bq_depth, rest_after_bq = line_bq_depth_and_rest(line)
        rest_stripped = rest_after_bq.strip()
        indent_cols = _leading_indent_cols(rest_after_bq)
        is_heading_line = _HEADING_RE.match(rest_after_bq) is not None
        is_thematic_break = _THEMATIC_BREAK_RE.match(rest_after_bq) is not None
        is_list_item = _LIST_ITEM_RE.match(rest_after_bq.lstrip(" \t")) is not None

        # A blockquote-scoped fenced code block automatically terminates if blockquote depth drops below fence_bq_depth!
        if in_fence and bq_depth < fence_bq_depth:
            in_fence = False
            fence_char = ""
            fence_len = 0
            fence_bq_depth = 0
            in_decorative_ad_fence = False
            can_start_indented_code = True
            in_list = False

        if in_indented_code:
            if bq_depth != indented_code_bq_depth:
                in_indented_code = False
            elif not rest_stripped:
                result[idx] = line
                can_start_indented_code = True
                continue
            elif indent_cols >= 4:
                result[idx] = line
                continue
            else:
                in_indented_code = False

        if in_list and bq_depth != list_bq_depth:
            in_list = False

        if not in_fence and not in_obs_comment and (
            not rest_stripped or _FENCE_OPEN_RE.match(line) or _PARA_BREAK_RE.match(line)
        ):
            # CommonMark inline code spans cannot cross blank lines, ATX headings, fences, lists, or blockquotes
            in_inline_ticks = ""

        if not in_obs_comment and not in_inline_ticks:
            m_fence = _FENCE_OPEN_RE.match(line)
            if m_fence:
                marker = m_fence.group(1)
                rest = m_fence.group(2).strip()
                if not in_fence:
                    in_fence = True
                    fence_char = marker[0]
                    fence_len = len(marker)
                    fence_bq_depth = bq_depth
                    in_decorative_ad_fence = rest.lower() in ("ad-icon", "ad-diary")
                    in_list = False
                    can_start_indented_code = False
                    consecutive_blanks = 0
                    result[idx] = "" if in_decorative_ad_fence else line
                    continue
                elif bq_depth == fence_bq_depth and marker[0] == fence_char and len(marker) >= fence_len and not rest:
                    was_decorative = in_decorative_ad_fence
                    in_fence = False
                    fence_char = ""
                    fence_len = 0
                    fence_bq_depth = 0
                    in_decorative_ad_fence = False
                    can_start_indented_code = True
                    in_list = False
                    consecutive_blanks = 0
                    result[idx] = "" if was_decorative else line
                    continue

        if in_fence:
            result[idx] = "" if in_decorative_ad_fence else line
            continue

        # Protect CommonMark 4-space / Tab indented codeblocks without blocking indented Thino/Markdown list subtasks
        if (
            not in_obs_comment
            and not in_inline_ticks
            and rest_stripped
            and indent_cols >= 4
            and can_start_indented_code
            and not (in_list and is_list_item)
        ):
            in_indented_code = True
            indented_code_bq_depth = bq_depth
            consecutive_blanks = 0
            result[idx] = line
            continue

        # Collect alternating `(is_code_literal, segment_text)` pieces supporting single- and multi-line inline backtick spans!
        segments: list[tuple[bool, str]] = []
        non_code_buf: list[str] = []
        i = 0
        n = len(line)
        while i < n:
            if in_inline_ticks:
                close_idx = _find_closing_backtick_run(line, in_inline_ticks, i)
                if close_idx == -1:
                    segments.append((True, line[i:]))
                    i = n
                    break
                end_pos = close_idx + len(in_inline_ticks)
                segments.append((True, line[i:end_pos]))
                in_inline_ticks = ""
                i = end_pos
                continue
            if in_obs_comment:
                end_pos = line.find("%%", i)
                if end_pos == -1:
                    i = n
                    break
                in_obs_comment = False
                i = end_pos + 2
                continue
            if line[i] == "`":
                j = i
                while j < n and line[j] == "`":
                    j += 1
                ticks = line[i:j]
                close_idx = _find_closing_backtick_run(line, ticks, j)
                if close_idx != -1:
                    if non_code_buf:
                        segments.append((False, "".join(non_code_buf)))
                        non_code_buf = []
                    segments.append((True, line[i : close_idx + len(ticks)]))
                    i = close_idx + len(ticks)
                    continue
                # Check if a matching closing backtick run exists on a later line within the SAME paragraph
                # (never starting from a single-line ATX heading, and never crossing ATX headings/lists/fences/blank lines!)
                found_later = False
                if not is_heading_line:
                    for look_idx in range(idx + 1, len(lines)):
                        look_ln = lines[look_idx]
                        if not look_ln.strip() or _FENCE_OPEN_RE.match(look_ln) or _PARA_BREAK_RE.match(look_ln):
                            break
                        if _find_closing_backtick_run(look_ln, ticks, 0) != -1:
                            found_later = True
                            break
                if found_later:
                    if non_code_buf:
                        segments.append((False, "".join(non_code_buf)))
                        non_code_buf = []
                    in_inline_ticks = ticks
                    segments.append((True, line[i:]))
                    i = n
                    break
                non_code_buf.append(ticks)
                i = j
                continue
            if line[i : i + 2] == "%%":
                in_obs_comment = True
                i += 2
                continue
            non_code_buf.append(line[i])
            i += 1

        if non_code_buf:
            segments.append((False, "".join(non_code_buf)))

        rebuilt_parts: list[str] = []
        for is_code, seg_txt in segments:
            if is_code:
                rebuilt_parts.append(seg_txt)
            else:
                rebuilt_parts.append(_TIMELINE_MARKER_RE.sub("", seg_txt))

        cleaned_line = "".join(rebuilt_parts)
        # Only rstrip trailing spaces if this line was actually modified by noise removal
        if cleaned_line != line:
            cleaned_line = cleaned_line.rstrip()
        result[idx] = cleaned_line

        if not rest_stripped:
            can_start_indented_code = True
            consecutive_blanks += 1
            if consecutive_blanks >= 2:
                in_list = False
        elif is_heading_line or is_thematic_break:
            can_start_indented_code = True
            in_list = False
            consecutive_blanks = 0
        elif is_list_item:
            can_start_indented_code = False
            in_list = True
            list_bq_depth = bq_depth
            consecutive_blanks = 0
        else:
            can_start_indented_code = False
            consecutive_blanks = 0
            if indent_cols == 0:
                in_list = False

    return result


def _extract_frontmatter(lines: list[str]) -> tuple[dict[str, Any], int, str | None]:
    """Extract YAML frontmatter starting on line 1 (`---` ... `---`/`...`). Returns `(dict, end_line_1based, err)`."""
    if not lines or lines[0].strip() != "---":
        return ({}, 0, None)
    end_idx = -1
    for i in range(1, len(lines)):
        if lines[i].strip() in ("---", "..."):
            end_idx = i
            break
    if end_idx == -1:
        return ({}, 0, None)
    yaml_text = "\n".join(lines[1:end_idx])
    try:
        parsed = load_yaml(yaml_text)
    except YamlParseError as exc:
        return ({}, end_idx + 1, str(exc))
    if parsed is None:
        return ({}, end_idx + 1, None)
    if not isinstance(parsed, dict):
        return ({}, end_idx + 1, "Frontmatter root must be a YAML mapping")
    return (parsed, end_idx + 1, None)


def _coerce_str_list(val: Any) -> list[str]:
    if val is None:
        return []
    if isinstance(val, list):
        out = []
        for item in val:
            if item is not None:
                s = str(item).strip()
                if s:
                    out.append(s)
        return out
    if isinstance(val, str):
        return [p.strip() for p in re.split(r"[,，]", val) if p.strip()]
    return [str(val).strip()] if str(val).strip() else []


def scan_markdown_link_spans(masked_line: str, orig_line: str) -> list[tuple[bool, int, int, int, int, str, str]]:
    """
    Balanced-parenthesis Markdown link scanner returning tuples:
    `(is_image, full_start, close_bracket, open_paren, close_paren, link_text, raw_target_inner)`
    Reused across `parser.py`, `fix.py`, `ops.py` (`rename`), and `migrator.py`!
    """
    found: list[tuple[bool, int, int, int, int, str, str]] = []
    n = len(masked_line)
    i = 0
    while i < n:
        is_img = False
        full_start = -1
        start_bracket = -1
        if masked_line[i] == "!" and i + 1 < n and masked_line[i + 1] == "[":
            if i + 2 < n and masked_line[i + 2] == "[":
                i += 3
                continue
            is_img = True
            full_start = i
            start_bracket = i + 1
        elif masked_line[i] == "[":
            if i + 1 < n and masked_line[i + 1] == "[":
                i += 2
                continue
            full_start = i
            start_bracket = i

        if start_bracket == -1:
            i += 1
            continue

        depth_b = 1
        j = start_bracket + 1
        while j < n and depth_b > 0:
            if masked_line[j] == "\\":
                j += 2
                continue
            if masked_line[j] == "[":
                depth_b += 1
            elif masked_line[j] == "]":
                depth_b -= 1
            j += 1

        if depth_b != 0 or j >= n or masked_line[j] != "(":
            i = start_bracket + 1
            continue

        close_bracket = j - 1
        open_paren = j
        k = open_paren + 1
        if k < n and masked_line[k] == "<":
            close_angle = masked_line.find(">", k + 1)
            close_paren = masked_line.find(")", close_angle + 1) if close_angle != -1 else -1
            if close_angle != -1 and close_paren != -1:
                link_text = orig_line[start_bracket + 1 : close_bracket].strip()
                raw_inner = orig_line[open_paren + 1 : close_paren]
                found.append((is_img, full_start, close_bracket, open_paren, close_paren, link_text, raw_inner))
                i = close_paren + 1
                continue

        depth_p = 1
        in_quotes: str | None = None
        while k < n and depth_p > 0:
            ch = orig_line[k]
            if ch == "\\":
                k += 2
                continue
            if in_quotes:
                if ch == in_quotes:
                    in_quotes = None
            else:
                if ch in ('"', "'") and k > open_paren + 1 and orig_line[k - 1] in (" ", "\t"):
                    in_quotes = ch
                elif masked_line[k] == "(":
                    depth_p += 1
                elif masked_line[k] == ")":
                    depth_p -= 1
            k += 1

        if depth_p == 0:
            close_paren = k - 1
            link_text = orig_line[start_bracket + 1 : close_bracket].strip()
            raw_inner = orig_line[open_paren + 1 : close_paren]
            if raw_inner.strip():
                found.append((is_img, full_start, close_bracket, open_paren, close_paren, link_text, raw_inner))
            i = close_paren + 1
        else:
            i = start_bracket + 1

    return found


def _scan_markdown_links_in_line(masked_line: str, orig_line: str) -> list[tuple[bool, str, str]]:
    """Return `(is_image, link_text, clean_target)` stripping optional link title and `<...>` angle brackets."""
    out: list[tuple[bool, str, str]] = []
    for is_img, _, _, _, _, link_text, raw_inner in scan_markdown_link_spans(masked_line, orig_line):
        inner = raw_inner.strip()
        m_title = re.match(r'^(.*?)\s+(?:"[^"]*"|\'[^\']*\')\s*$', inner)
        if m_title:
            inner = m_title.group(1).strip()
        if inner.startswith("<") and inner.endswith(">"):
            inner = inner[1:-1].strip()
        if inner:
            out.append((is_img, link_text, inner))
    return out


def resolve_relative_link_target(src_page_id: str, raw_target: str) -> tuple[str, str, bool, bool, bool]:
    """
    Resolve `raw_target` relative to `src_page_id` (posix vault-relative path).
    Returns `(dst_rel_posix, anchor_decoded, is_same_file, is_dir_link, escapes_root)`.
    """
    tgt = raw_target.strip()
    if tgt.startswith("#"):
        anchor = urllib.parse.unquote(tgt[1:].strip())
        return (src_page_id, anchor, True, False, False)

    if "#" in tgt:
        path_part, anchor_raw = tgt.split("#", 1)
        anchor = urllib.parse.unquote(anchor_raw.strip())
    else:
        path_part = tgt
        anchor = ""

    if "?" in path_part:
        path_part = path_part.split("?", 1)[0]

    path_unquoted = urllib.parse.unquote(path_part.strip()).replace("\\", "/")
    if not path_unquoted:
        return (src_page_id, anchor, True, False, False)

    if len(path_unquoted) >= 2 and path_unquoted[1] == ":":
        return ("", anchor, False, False, True)

    is_dir_link = path_unquoted.endswith("/")
    if path_unquoted.startswith("/"):
        joined = path_unquoted.lstrip("/")
    else:
        src_dir = posixpath.dirname(src_page_id)
        joined = f"{src_dir}/{path_unquoted}" if src_dir else path_unquoted

    parts: list[str] = []
    escapes = False
    for seg in joined.split("/"):
        if seg in ("", "."):
            continue
        if seg == "..":
            if not parts:
                escapes = True
                break
            parts.pop()
        else:
            parts.append(seg)

    if escapes:
        return ("", anchor, False, is_dir_link, True)
    return ("/".join(parts), anchor, False, is_dir_link, False)


def derive_hierarchy(page_id: str, vault_root: Path | None = None, page_type: str = "") -> tuple[str, str, str, bool]:
    """Derive `(brain, domain, topic, is_hub)` from vault-relative `page_id`."""
    parts = page_id.split("/")
    stem = Path(parts[-1]).stem
    if len(parts) == 1:
        brain, domain, topic = "(root)", "", ""
    elif len(parts) == 2:
        brain, domain, topic = parts[0], parts[0], ""
    elif len(parts) == 3:
        brain, domain, topic = parts[0], parts[1], ""
    else:
        brain, domain, topic = parts[0], parts[1], parts[2]

    # Preserve explicit legacy metadata for old databases. A same-named
    # sibling directory alone does not turn an ordinary page into a Hub.
    is_hub = stem not in ("@INDEX", "INDEX", "Home") and page_type.lower() in ("index", "hub")
    return (brain, domain, topic, is_hub)


def parse_markdown_page(
    page_id: str,
    text: str,
    *,
    vault_root: Path | None = None,
) -> ParsedPage:
    """Parse frontmatter, clean Obsidian inline comments/markers (outside code), extract unique GFM headings, links, and wikilinks."""
    norm_text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = norm_text.splitlines()
    line_count = len(lines)

    fm, fm_end_line, fm_err = _extract_frontmatter(lines)
    page_type = str(fm.get("type") or "").strip()
    status = str(fm.get("status") or "current").strip() or "current"
    summary = clean_metadata_noise(str(fm.get("summary") or "").strip())
    created = str(fm.get("created") or "").strip()
    updated = str(fm.get("updated") or "").strip()
    review_after = str(fm.get("review_after") or "").strip()

    raw_source = fm.get("source")
    if raw_source is None:
        source = ""
    elif isinstance(raw_source, str):
        source = raw_source.strip()
    else:
        source = str(raw_source)

    tags = [clean_metadata_noise(t.lstrip("#")) for t in _coerce_str_list(fm.get("tags")) if clean_metadata_noise(t.lstrip("#"))]
    aliases = [clean_metadata_noise(a) for a in _coerce_str_list(fm.get("aliases")) if clean_metadata_noise(a)]

    cleaned_lines = clean_obsidian_noise_preserve_lines(lines, body_start_idx=fm_end_line)

    headings: list[HeadingInfo] = []
    anchor_set: set[str] = set()
    links: list[LinkInfo] = []
    wikilinks: list[WikilinkInfo] = []
    slug_tracker = SlugTracker()
    inline_tags_seen = {t.lower() for t in tags}

    in_fence = False
    fence_char = ""
    fence_len = 0
    fence_bq_depth = 0

    for idx in range(fm_end_line, line_count):
        line_no = idx + 1
        cline = cleaned_lines[idx]
        bq_depth, _ = line_bq_depth_and_rest(cline)
        if in_fence and bq_depth < fence_bq_depth:
            in_fence = False
            fence_char = ""
            fence_len = 0
            fence_bq_depth = 0

        m_fence = _FENCE_OPEN_RE.match(cline)
        if m_fence:
            marker = m_fence.group(1)
            rest = m_fence.group(2).strip()
            if not in_fence:
                in_fence = True
                fence_char = marker[0]
                fence_len = len(marker)
                fence_bq_depth = bq_depth
                continue
            elif bq_depth == fence_bq_depth and marker[0] == fence_char and len(marker) >= fence_len and not rest:
                in_fence = False
                fence_char = ""
                fence_len = 0
                fence_bq_depth = 0
                continue

        if in_fence:
            continue

        m_head = _HEADING_RE.match(cline)
        if m_head:
            level = len(m_head.group(1))
            raw_h = m_head.group(2).strip()
            clean_h = clean_heading_display_text(raw_h)
            anchor = slug_tracker.slug(raw_h)
            headings.append(
                HeadingInfo(
                    level=level,
                    raw_text=raw_h,
                    clean_text=clean_h or raw_h,
                    anchor=anchor,
                    line_no=line_no,
                )
            )
            anchor_set.add(anchor)
            # Obsidian also links to the visible heading, including spaces and
            # punctuation. Keep the canonical GFM slug and its numbering intact.
            if clean_h:
                anchor_set.add(clean_h.lower())

        masked = strip_inline_code_spans(cline)

        for m_wl in _WIKILINK_RE.finditer(masked):
            start_pos, end_pos = m_wl.span()
            raw_token = cline[start_pos:end_pos]
            is_embed = raw_token.startswith("!")
            inner = cline[m_wl.start(2) : m_wl.end(2)].strip()
            if "|" in inner:
                left, alias = inner.split("|", 1)
            else:
                left, alias = inner, ""
            if "#" in left:
                wl_tgt, wl_anc = left.split("#", 1)
            else:
                wl_tgt, wl_anc = left, ""
            wikilinks.append(
                WikilinkInfo(
                    raw=raw_token,
                    target=wl_tgt.strip(),
                    anchor=wl_anc.strip(),
                    alias=alias.strip(),
                    line_no=line_no,
                    is_embed=is_embed,
                )
            )

        for is_img, l_text, raw_tgt in _scan_markdown_links_in_line(masked, cline):
            low_tgt = raw_tgt.lower()
            if any(low_tgt.startswith(sch) for sch in _EXTERNAL_SCHEMES) or low_tgt.startswith("//"):
                continue
            dst_rel, anc, is_same, is_dir, escapes = resolve_relative_link_target(page_id, raw_tgt)
            if is_same:
                kind = "page"
            elif is_dir:
                kind = "page"
                if dst_rel and not dst_rel.endswith(".md"):
                    dst_rel = f"{dst_rel}/@INDEX.md"
            elif dst_rel.lower().endswith(".md"):
                kind = "page"
            else:
                kind = "asset"
            links.append(
                LinkInfo(
                    src=page_id,
                    raw_target=raw_tgt,
                    dst=dst_rel,
                    kind=kind,
                    anchor=anc,
                    link_text=l_text,
                    line_no=line_no,
                    is_image=is_img,
                    is_same_file=is_same,
                    is_dir_link=is_dir,
                    escapes_root=escapes,
                )
            )

        if not m_head:
            for m_tag in _INLINE_TAG_RE.finditer(masked):
                t_val = m_tag.group(1)
                if t_val.lower() not in inline_tags_seen:
                    inline_tags_seen.add(t_val.lower())
                    tags.append(t_val)

    fm_title = clean_metadata_noise(str(fm.get("title") or "").strip())
    if fm_title:
        title = fm_title
    else:
        h1 = next((h.clean_text for h in headings if h.level == 1 and h.clean_text), "")
        title = h1 or (headings[0].clean_text if headings else Path(page_id).stem)

    brain, domain, topic, is_hub = derive_hierarchy(page_id, vault_root=vault_root, page_type=page_type)

    return ParsedPage(
        page_id=page_id,
        brain=brain,
        domain=domain,
        topic=topic,
        is_hub=is_hub,
        title=title,
        summary=summary,
        page_type=page_type,
        status=status,
        tags=tags,
        aliases=aliases,
        source=source,
        created=created,
        updated=updated,
        review_after=review_after,
        frontmatter=fm,
        frontmatter_end_line=fm_end_line,
        line_count=line_count,
        headings=headings,
        anchor_set=anchor_set,
        links=links,
        wikilinks=wikilinks,
        cleaned_lines=cleaned_lines,
        frontmatter_error=fm_err,
        unclosed_fence=in_fence,
    )
