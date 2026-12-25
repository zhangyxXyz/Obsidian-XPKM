"""
Hardened non-destructive vault migrator (`xpkm migrate`):
- Enforces source vault `@local/config.yaml` / `@config/config.yaml` `blocked_paths` & per-file realpath containment.
- Always excludes `@local` (never copying private `wiki.db`, `aliases.yaml`, `.machine-id`, or backups) plus `@example`/`@template`/`@help`/`@tips`/`@canvas`.
- Validates every `dir_map`/`file_map` target with `normalize_rel_path`, checks destination parent realpaths against junction escapes, and tracks unified cross-type + existing-file collisions.
- Rewrites BOTH `[[wikilink]]` / `![[embed]]` AND existing relative Markdown links `[text](old.md#anchor)` to migrated slugs, and converts ```` ```ad-* ```` codeblocks (including blockquote-nested fences) to native Callouts.
"""

from __future__ import annotations

import ctypes
import datetime
import errno
import json
import os
import posixpath
import re
import stat
import time
import urllib.parse
import uuid

if os.name != "nt":  # pragma: no cover
    import fcntl
from pathlib import Path
from typing import Any, Sequence

from .config import XpkmContext, _load_local_privacy_yaml_strict
from .parser import (
    gfm_slugify,
    resolve_relative_link_target,
    scan_markdown_link_spans,
    strip_inline_code_spans,
)
from .safety import (
    ConfigOrArgError,
    FileLock,
    clean_realpath,
    is_path_within,
    is_reparse_or_symlink,
    is_vault_target_blocked,
    normalize_blocked_prefixes,
    normalize_rel_path,
    read_text_with_format,
    real_relative_posix,
)
from .yaml_lite import YamlParseError, load_yaml_file


DEFAULT_NOISE_DIRS = {
    "@local",
    "@example",
    "@template",
    "@help",
    "@tips",
    "@canvas",
    ".obsidian",
    ".trash",
    ".git",
    "node_modules",
    "__pycache__",
}

_FENCE_RE = re.compile(r"^((?:[ \t]{0,3}>[ \t]?)*[ \t]{0,3})(`{3,}|~{3,})(.*)$")
_BQ_PREFIX_RE = re.compile(r"^(?:[ \t]{0,3}>[ \t]?)*")
_AD_LANG_RE = re.compile(r"^ad-([A-Za-z0-9_\-]+)$", re.IGNORECASE)
_WIKILINK_RE = re.compile(r"(!?)\[\[([^\[\]\n]+)\]\]")
_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif"}
_EXTERNAL_SCHEMES = ("http://", "https://", "mailto:", "tel:", "ssh://", "obsidian://", "data:", "javascript:", "ftp://")


def clean_slug_segment(segment: str, *, english_only: bool = False, is_file_stem: bool = True) -> str:
    """Normalize a slug while preserving navigation filenames, Home and system directories."""
    raw = segment.strip()
    if is_file_stem and raw in ("@INDEX", "INDEX", "Home"):
        return raw
    if not is_file_stem and raw in ("@raw", "@attachments", "@config", "@logs"):
        return raw

    s = raw.lower()
    s = s.replace("&", "-and-").replace("+", "-plus-")
    if english_only:
        s = re.sub(r"[^a-z0-9]+", "-", s)
    else:
        s = re.sub(r"[^a-z0-9.\u3400-\u4dbf\u4e00-\u9fff]+", "-", s)
    s = re.sub(r"\.{2,}", ".", s)
    s = re.sub(r"-{2,}", "-", s).strip("-.")
    return s or ("page" if is_file_stem else "section")


def convert_legacy_ad_codeblocks(text: str) -> tuple[str, int]:
    """
    Cross-Plan Contract (c):
    Convert legacy `obsidian-admonition` fenced codeblocks (```` ```ad-icon ````, ```` ```ad-flex ````, etc.,
    including blockquote-indented fences) into native Obsidian Callouts (`> [!icon]`, `> [!flex]`).
    """
    lines = text.split("\n")
    out: list[str] = []
    converted = 0
    i = 0
    n = len(lines)

    while i < n:
        line = lines[i]
        m = _FENCE_RE.match(line)
        if not m:
            out.append(line)
            i += 1
            continue

        indent_prefix = m.group(1)
        bq_depth = indent_prefix.count(">")
        marker = m.group(2)
        info = m.group(3).strip()
        f_char = marker[0]
        f_len = len(marker)

        j = i + 1
        found_close = False
        while j < n:
            mc = _FENCE_RE.match(lines[j])
            if (
                mc
                and mc.group(1).count(">") == bq_depth
                and mc.group(2)[0] == f_char
                and len(mc.group(2)) >= f_len
                and not mc.group(3).strip()
            ):
                found_close = True
                break
            j += 1

        m_ad = _AD_LANG_RE.match(info) if found_close else None
        if not m_ad:
            end_idx = (j + 1) if found_close else n
            out.extend(lines[i:end_idx])
            i = end_idx
            continue

        ad_type = m_ad.group(1).lower()
        # Strip outer blockquote prefix from inner lines before re-wrapping as Callout
        body_lines: list[str] = []
        for raw_bl in lines[i + 1 : j]:
            if bq_depth > 0:
                m_bq = _BQ_PREFIX_RE.match(raw_bl)
                stripped_bl = raw_bl[m_bq.end() :] if (m_bq and m_bq.group(0).count(">") >= bq_depth) else raw_bl
                body_lines.append(stripped_bl)
            else:
                body_lines.append(raw_bl)

        title = ""
        fold = ""
        body_start = 0
        while body_start < len(body_lines):
            bline = body_lines[body_start].strip()
            if bline.lower().startswith("title:"):
                title = bline[6:].strip()
                body_start += 1
            elif bline.lower().startswith("collapse:"):
                cval = bline[9:].strip().lower()
                if cval in ("open", "true"):
                    fold = "+"
                elif cval in ("closed", "close"):
                    fold = "-"
                body_start += 1
            elif re.match(r"^(?:icon|color)\s*:", bline, re.IGNORECASE):
                body_start += 1
            else:
                break

        header = f"{indent_prefix}> [!{ad_type}]{fold}" + (f" {title}" if title else "")
        out.append(header)
        for bl in body_lines[body_start:]:
            if bl.strip() == "":
                out.append(f"{indent_prefix}>")
            else:
                out.append(f"{indent_prefix}> {bl}")
        converted += 1
        i = j + 1

    return ("\n".join(out), converted)


_SAFE_URL_CHARS = (
    "-_.~@abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
    + "".join(chr(c) for c in range(0x3400, 0xA000))
)


def _encode_rel_link_path(rel_posix: str) -> str:
    """Percent-encode any unsafe URL characters (` `, `(`, `)`, `[`, `]`, `#`, `?`, `%`) in every path segment while preserving `/` & CJK."""
    return "/".join(urllib.parse.quote(seg, safe=_SAFE_URL_CHARS) for seg in rel_posix.split("/"))


def _escape_md_label(label: str) -> str:
    return label.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")


def _common_dir_depth(dir_a: str, dir_b: str) -> int:
    segs_a = [s for s in dir_a.split("/") if s]
    segs_b = [s for s in dir_b.split("/") if s]
    depth = 0
    for sa, sb in zip(segs_a, segs_b):
        if sa.lower() != sb.lower():
            break
        depth += 1
    return depth


def _rewrite_links_and_wikilinks_in_markdown(
    text: str,
    current_old_rel: str,
    current_dst_rel: str,
    *,
    redirect_all_ci: dict[str, str],
    md_by_old_rel_no_ext: dict[str, list[str]],
    md_by_old_stem: dict[str, list[str]],
    md_by_new_stem: dict[str, list[str]],
    asset_by_old_rel: dict[str, list[str]],
    asset_by_basename: dict[str, list[str]],
) -> tuple[str, int, int, list[str]]:
    """
    1. Rewrite existing standard relative Markdown links `[text](old_target#anchor)` via `redirect_all_ci`!
    2. Convert `[[Note]]`, `[[Note#Heading|Alias]]`, `[[#SameHeading]]`, and `![[image.png|600]]` into relative Markdown links!
    Returns `(new_text, wikilinks_converted, md_links_updated, unresolved_or_ambiguous_notes)`.
    """
    lines = text.split("\n")
    in_fence = False
    fence_char = ""
    fence_len = 0
    wl_converted = 0
    md_updated = 0
    diagnostics: list[str] = []
    cur_dir = posixpath.dirname(current_dst_rel)

    def _pick_closest(candidates: list[str], raw_ref: str) -> str:
        unique = list(dict.fromkeys(candidates))
        if len(unique) == 1:
            return unique[0]
        ranked = sorted(
            unique,
            key=lambda c: (-_common_dir_depth(cur_dir, posixpath.dirname(c)), len(c.split("/")), c),
        )
        diagnostics.append(f"{current_dst_rel}: ambiguous {raw_ref!r} -> chose {ranked[0]!r} among {unique}")
        return ranked[0]

    def _resolve_note_target(raw_tgt: str) -> str | None:
        norm = raw_tgt.strip().replace("\\", "/").strip("/")
        norm_no_ext = norm[:-3] if norm.lower().endswith(".md") else norm
        low_no_ext = norm_no_ext.lower()
        if low_no_ext in md_by_old_rel_no_ext:
            return _pick_closest(md_by_old_rel_no_ext[low_no_ext], raw_tgt)
        base_low = low_no_ext.rsplit("/", 1)[-1]
        if base_low in md_by_old_stem:
            return _pick_closest(md_by_old_stem[base_low], raw_tgt)
        cleaned_base = clean_slug_segment(base_low, is_file_stem=True).lower()
        if cleaned_base in md_by_new_stem:
            return _pick_closest(md_by_new_stem[cleaned_base], raw_tgt)
        return None

    def _resolve_asset_target(raw_tgt: str) -> str | None:
        norm = raw_tgt.strip().replace("\\", "/").strip("/")
        low = norm.lower()
        if low in asset_by_old_rel:
            return _pick_closest(asset_by_old_rel[low], raw_tgt)
        base_low = low.rsplit("/", 1)[-1]
        if base_low in asset_by_basename:
            return _pick_closest(asset_by_basename[base_low], raw_tgt)
        return None

    out_lines: list[str] = []
    for line in lines:
        mf = _FENCE_RE.match(line)
        if mf:
            mk = mf.group(2)
            if not in_fence:
                in_fence, fence_char, fence_len = True, mk[0], len(mk)
                out_lines.append(line)
                continue
            elif mk[0] == fence_char and len(mk) >= fence_len and not mf.group(3).strip():
                in_fence, fence_char, fence_len = False, "", 0
                out_lines.append(line)
                continue

        if in_fence:
            out_lines.append(line)
            continue

        cur_line = line
        # Step A: Update existing relative Markdown links `[text](old_rel#anchor)` if source/target slugs moved
        if "](" in cur_line:
            masked_md = strip_inline_code_spans(cur_line)
            spans = scan_markdown_link_spans(masked_md, cur_line)
            if spans:
                chars_md = list(cur_line)
                for _, _, _, op, cp, _, raw_inner in reversed(spans):
                    inner_s = raw_inner.strip()
                    low_s = inner_s.lower()
                    if not inner_s or inner_s.startswith("#") or low_s.startswith("//") or any(
                        low_s.startswith(sch) for sch in _EXTERNAL_SCHEMES
                    ):
                        continue
                    m_title = re.match(r'^(.*?)(\s+(?:"[^"]*"|\'[^\']*\'))\s*$', inner_s)
                    if m_title:
                        t_part, title_sfx = m_title.group(1).strip(), m_title.group(2)
                    else:
                        t_part, title_sfx = inner_s, ""
                    if t_part.startswith("<") and t_part.endswith(">"):
                        t_part = t_part[1:-1].strip()
                    anc_sfx = f"#{t_part.split('#', 1)[1]}" if "#" in t_part else ""

                    dst_old_rel, _, is_same, is_dir, escapes = resolve_relative_link_target(current_old_rel, t_part)
                    if is_same or escapes or not dst_old_rel:
                        continue
                    mapped_target = redirect_all_ci.get(dst_old_rel.lower())
                    if mapped_target is not None:
                        if is_dir and mapped_target.endswith("/@INDEX.md"):
                            rel_new = posixpath.relpath(posixpath.dirname(mapped_target), cur_dir or ".") + "/"
                        else:
                            rel_new = posixpath.relpath(mapped_target, cur_dir or ".")
                        new_inner = f"{_encode_rel_link_path(rel_new)}{anc_sfx}{title_sfx}"
                        if new_inner != inner_s:
                            chars_md[op + 1 : cp] = list(new_inner)
                            md_updated += 1
                cur_line = "".join(chars_md)

        # Step B: Convert `[[wikilink]]` & `![[embed]]`
        if "[[" not in cur_line:
            out_lines.append(cur_line)
            continue

        masked = strip_inline_code_spans(cur_line)
        matches = list(_WIKILINK_RE.finditer(masked))
        if not matches:
            out_lines.append(cur_line)
            continue

        chars = list(cur_line)
        for m_wl in reversed(matches):
            s_pos, e_pos = m_wl.span()
            raw_tok = cur_line[s_pos:e_pos]
            is_embed = raw_tok.startswith("!")
            inner = cur_line[m_wl.start(2) : m_wl.end(2)].strip()

            if "|" in inner:
                left, alias = inner.split("|", 1)
                alias = alias.strip()
            else:
                left, alias = inner, ""

            if "#" in left:
                tgt_part, anc_part = left.split("#", 1)
                tgt_part, anc_part = tgt_part.strip(), anc_part.strip()
            else:
                tgt_part, anc_part = left.strip(), ""

            anc_slug = gfm_slugify(anc_part.lstrip("^")) if anc_part else ""
            anc_suffix = f"#{anc_slug}" if anc_slug else ""

            if not tgt_part and anc_slug:
                label = _escape_md_label(alias or anc_part)
                chars[s_pos:e_pos] = list(f"[{label}](#{anc_slug})")
                wl_converted += 1
                continue

            ext_low = Path(tgt_part).suffix.lower()
            resolved_asset = _resolve_asset_target(tgt_part) if (is_embed or (ext_low and ext_low != ".md")) else None
            if resolved_asset is not None:
                rel_p_enc = _encode_rel_link_path(posixpath.relpath(resolved_asset, cur_dir or "."))
                if is_embed and ext_low in _IMAGE_EXTS:
                    alt = _escape_md_label(alias if (alias and not alias.isdigit()) else Path(tgt_part).name)
                    repl = f"![{alt}]({rel_p_enc})"
                else:
                    label = _escape_md_label(alias or Path(tgt_part).name)
                    repl = f"[{label}]({rel_p_enc})"
                chars[s_pos:e_pos] = list(repl)
                wl_converted += 1
                continue

            resolved_md = _resolve_note_target(tgt_part)
            if resolved_md is not None:
                rel_p_enc = _encode_rel_link_path(posixpath.relpath(resolved_md, cur_dir or "."))
                default_label = Path(tgt_part).stem or Path(resolved_md).stem
                if anc_part and not alias:
                    default_label = f"{default_label} § {anc_part}"
                label = _escape_md_label(alias or default_label)
                chars[s_pos:e_pos] = list(f"[{label}]({rel_p_enc}{anc_suffix})")
                wl_converted += 1
            else:
                diagnostics.append(f"{current_dst_rel}: unresolved {raw_tok}")

        out_lines.append("".join(chars))

    return ("\n".join(out_lines), wl_converted, md_updated, diagnostics)


def _load_source_vault_blocked_prefixes(src_root: Path, extra_blocked: Sequence[str] = ()) -> list[str]:
    """Read source vault's `@config/config.yaml` + `@local/config.yaml` `blocked_paths` (Fail-Closed!) so migration never leaks blocked dirs."""
    prefixes: list[str] = list(extra_blocked)
    seen = {p.lower() for p in prefixes}

    src_shared = src_root / "@config" / "config.yaml"
    if os.path.lexists(src_shared):
        if not src_shared.is_file():
            raise ConfigOrArgError(f"Source vault config {src_shared} is not a regular file")
        try:
            s_data = load_yaml_file(src_shared) or {}
        except (OSError, YamlParseError) as exc:
            raise ConfigOrArgError(f"Failed to parse source config {src_shared}: {exc}") from exc
        if isinstance(s_data, dict) and isinstance(s_data.get("vault"), dict) and "blocked_paths" in s_data["vault"]:
            for p in normalize_blocked_prefixes(s_data["vault"]["blocked_paths"]):
                if p.lower() not in seen:
                    seen.add(p.lower())
                    prefixes.append(p)

    src_local = src_root / "@local" / "config.yaml"
    l_data = _load_local_privacy_yaml_strict(src_local)
    if l_data and isinstance(l_data.get("vault"), dict) and "blocked_paths" in l_data["vault"]:
        for p in normalize_blocked_prefixes(l_data["vault"]["blocked_paths"]):
            if p.lower() not in seen:
                seen.add(p.lower())
                prefixes.append(p)
    return prefixes


def _validate_map_rel_target(raw_val: str, field_name: str, *, allow_empty: bool = False) -> str:
    """Strictly normalize `dir_map` / `file_map` destinations, rejecting `..`, drive letters, absolute paths, and `@local`."""
    s = str(raw_val).strip().replace("\\", "/")
    if not s and allow_empty:
        return ""
    if s.startswith("/") or (len(s) >= 2 and s[1] == ":") or ".." in s.split("/"):
        raise ConfigOrArgError(f"Security refusal: invalid {field_name} target {raw_val!r} (must be vault-relative without '..')")
    try:
        norm = normalize_rel_path(s, allow_empty=allow_empty)
    except ValueError as exc:
        raise ConfigOrArgError(f"Invalid {field_name} target {raw_val!r}: {exc}") from exc
    if norm.lower() == "@local" or norm.lower().startswith("@local/"):
        raise ConfigOrArgError(f"Security refusal: {field_name} target {raw_val!r} cannot write into reserved '@local/'")
    return norm


def _verify_dest_path_containment(dst_root: Path, dst_real: Path, src_real: Path, rel_posix: str) -> Path:
    """
    Verify `dst_root` AND every prefix component of `dst_root / rel_posix` so NO symlink or NTFS junction
    (neither escaping nor intra-tree aliasing!) can exist anywhere along the destination path.
    """
    if os.path.lexists(dst_root) and is_reparse_or_symlink(dst_root):
        raise ConfigOrArgError(f"Security refusal: --to root ({dst_root}) cannot be a symlink or junction")
    cur = dst_root
    for part in rel_posix.split("/"):
        cur = cur / part
        if os.path.lexists(cur) and is_reparse_or_symlink(cur):
            raise ConfigOrArgError(
                f"Security refusal: destination component {cur} inside --to is a symlink or NTFS junction"
            )
        cur_real = clean_realpath(cur)
        if not is_path_within(cur_real, dst_real):
            raise ConfigOrArgError(
                f"Security refusal: destination path {rel_posix!r} resolves outside --to directory ({cur_real})"
            )
        if is_path_within(cur_real, src_real):
            raise ConfigOrArgError(
                f"Security refusal: destination path {rel_posix!r} resolves into read-only --source ({cur_real})"
            )
    return cur


class _Win32FileTime(ctypes.Structure):
    _fields_ = [("dwLowDateTime", ctypes.c_uint32), ("dwHighDateTime", ctypes.c_uint32)]


class _Win32ByHandleFileInfo(ctypes.Structure):
    _fields_ = [
        ("dwFileAttributes", ctypes.c_uint32),
        ("ftCreationTime", _Win32FileTime),
        ("ftLastAccessTime", _Win32FileTime),
        ("ftLastWriteTime", _Win32FileTime),
        ("dwVolumeSerialNumber", ctypes.c_uint32),
        ("nFileSizeHigh", ctypes.c_uint32),
        ("nFileSizeLow", ctypes.c_uint32),
        ("nNumberOfLinks", ctypes.c_uint32),
        ("nFileIndexHigh", ctypes.c_uint32),
        ("nFileIndexLow", ctypes.c_uint32),
    ]


def _normalize_win_final_path(raw: str) -> Path:
    if raw.startswith("\\\\?\\UNC\\"):
        raw = "\\\\" + raw[8:]
    elif raw.startswith("\\\\?\\"):
        raw = raw[4:]
    return Path(raw)


def _exclusive_write_new_bytes(
    dst_root: Path,
    dst_real: Path,
    src_real: Path,
    rel_posix: str,
    data: bytes,
) -> Path:
    """
    Atomic, parent-pinned, non-overwriting file publish:
    - Windows: pins every ancestor directory handle (`CreateFileW` WITHOUT `FILE_SHARE_DELETE` + `FILE_FLAG_OPEN_REPARSE_POINT`),
      verifying on the open kernel handles that zero component is a reparse point/junction and each resides strictly under `dst_real`
      (and outside `src_real`), writes + `fsync`s a complete sibling temp file, then atomically renames via `MoveFileExW(..., MOVEFILE_WRITE_THROUGH)`
      (WITHOUT `MOVEFILE_REPLACE_EXISTING`, so existing files can NEVER be overwritten and sync clients never see half-written files!).
    - POSIX: walks `dir_fd` component-by-component with `O_RDONLY | O_DIRECTORY | O_NOFOLLOW`, writes + `fsync`s a sibling temp file
      inside `parent_dfd`, and atomically publishes via `os.link(..., src_dir_fd=parent_dfd, dst_dir_fd=parent_dfd)` + `os.unlink`.
    """
    out_file = _verify_dest_path_containment(dst_root, dst_real, src_real, rel_posix)
    parts = [p for p in rel_posix.split("/") if p]
    dir_parts = parts[:-1]
    final_name = parts[-1]

    if os.name == "nt":
        GENERIC_READ = 0x80000000
        FILE_SHARE_READ_WRITE_NO_DELETE = 0x00000001 | 0x00000002
        OPEN_EXISTING = 3
        FILE_FLAG_BACKUP_SEMANTICS = 0x02000000
        FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000
        FILE_ATTRIBUTE_DIRECTORY = 0x10
        FILE_ATTRIBUTE_REPARSE_POINT = 0x400
        MOVEFILE_WRITE_THROUGH = 0x8
        INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value

        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.CreateFileW.argtypes = [
            ctypes.c_wchar_p,
            ctypes.c_uint32,
            ctypes.c_uint32,
            ctypes.c_void_p,
            ctypes.c_uint32,
            ctypes.c_uint32,
            ctypes.c_void_p,
        ]
        k32.CreateFileW.restype = ctypes.c_void_p
        k32.GetFileInformationByHandle.argtypes = [ctypes.c_void_p, ctypes.POINTER(_Win32ByHandleFileInfo)]
        k32.GetFileInformationByHandle.restype = ctypes.c_int
        k32.GetFinalPathNameByHandleW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_uint32]
        k32.GetFinalPathNameByHandleW.restype = ctypes.c_uint32
        k32.MoveFileExW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_uint32]
        k32.MoveFileExW.restype = ctypes.c_int
        k32.CloseHandle.argtypes = [ctypes.c_void_p]
        k32.CloseHandle.restype = ctypes.c_int

        pinned_handles: list[int] = []

        def _pin_win_dir(dir_path: Path, expected_parent_real: Path | None, seg_name: str | None) -> Path:
            h = k32.CreateFileW(
                str(dir_path),
                GENERIC_READ,
                FILE_SHARE_READ_WRITE_NO_DELETE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                None,
            )
            if not h or h == INVALID_HANDLE_VALUE:
                raise ConfigOrArgError(
                    f"Security refusal: unable to pin destination directory {dir_path} (winerr={ctypes.get_last_error()})"
                )
            pinned_handles.append(h)
            info = _Win32ByHandleFileInfo()
            if not k32.GetFileInformationByHandle(h, ctypes.byref(info)):
                raise ConfigOrArgError(f"Security refusal: unable to inspect directory handle {dir_path}")
            if not (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY):
                raise ConfigOrArgError(f"Security refusal: destination component {dir_path} is not a directory")
            if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT:
                raise ConfigOrArgError(
                    f"Security refusal: destination component {dir_path} inside --to is a symlink or NTFS junction"
                )
            buf = ctypes.create_unicode_buffer(32768)
            n_chars = k32.GetFinalPathNameByHandleW(h, buf, 32768, 0)
            if n_chars == 0 or n_chars >= 32768:
                raise ConfigOrArgError(f"Security refusal: unable to resolve final path for handle {dir_path}")
            h_real = _normalize_win_final_path(buf.value)
            if not is_path_within(h_real, dst_real) or is_path_within(h_real, src_real):
                raise ConfigOrArgError(
                    f"Security refusal: pinned directory {dir_path} resolves outside --to ({h_real})"
                )
            if expected_parent_real is not None and seg_name is not None:
                if os.path.normcase(str(h_real)) != os.path.normcase(str(expected_parent_real / seg_name)):
                    raise ConfigOrArgError(
                        f"Security refusal: directory parent identity mismatch on {dir_path} ({h_real})"
                    )
            return h_real

        tmp_path: Path | None = None
        try:
            cur_dir = dst_root
            cur_real = _pin_win_dir(cur_dir, None, None)
            for seg in dir_parts:
                cur_dir = cur_dir / seg
                if not os.path.lexists(cur_dir):
                    cur_dir.mkdir(exist_ok=True)
                cur_real = _pin_win_dir(cur_dir, cur_real, seg)

            if os.path.lexists(out_file):
                raise ConfigOrArgError(f"Safety refusal: refusing to overwrite pre-existing file in --to: {rel_posix}")

            tmp_path = cur_dir / f".{final_name}.mig-tmp.{uuid.uuid4().hex}"
            flags = os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_BINARY", 0)
            fd = os.open(str(tmp_path), flags, 0o666)
            with os.fdopen(fd, "wb") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())

            # Atomic publish WITHOUT `MOVEFILE_REPLACE_EXISTING` while all ancestor handles are pinned!
            if not k32.MoveFileExW(str(tmp_path), str(out_file), MOVEFILE_WRITE_THROUGH):
                win_err = ctypes.get_last_error()
                raise ConfigOrArgError(
                    f"Safety refusal: atomic non-overwrite commit failed for {rel_posix} (winerr={win_err})"
                )
            tmp_path = None
            return out_file
        finally:
            if tmp_path is not None:
                try:
                    tmp_path.unlink(missing_ok=True)
                except OSError:
                    pass
            for h in reversed(pinned_handles):
                try:
                    k32.CloseHandle(h)
                except Exception:
                    pass

def _posix_open_verified_ancestor_chain(
    abs_dst: Path,
    src_real: Path,
    src_anc_ids: set[tuple[int, int]],
) -> tuple[list[tuple[int, str, tuple[int, int]]], Path, list[str], str]:
    """
    Open and retain the ENTIRE controlled ancestor `dir_fd` chain from `/` down to the deepest existing parent prefix
    ONCE at the start of `run_migrate`:
    - Every opened `dir_fd` in `chain` (`[(dfd, seg_name, (st_dev, st_ino)), ...]`) stays open for the entire migration so
      `_posix_verify_outer_chain_intact` can prove from `/` downward that `posix_outer_dfd` has never moved from `bound_dst_real.parent`!
    Returns `(chain, bound_dst_real, missing_parent_segs, dst_name)`.
    """
    if os.path.lexists(abs_dst) and is_reparse_or_symlink(abs_dst):
        raise ConfigOrArgError(f"Security refusal: Migration --to ({abs_dst}) cannot be a symlink")
    dst_name = abs_dst.name
    if not dst_name or dst_name in (".", ".."):
        raise ConfigOrArgError(f"Invalid --to target path: {abs_dst}")

    missing_rev: list[str] = []
    probe = abs_dst.parent
    while not os.path.lexists(probe):
        if not probe.name or probe == probe.parent:
            break
        missing_rev.append(probe.name)
        probe = probe.parent
    missing_parent_segs = list(reversed(missing_rev))

    existing_anc_real = clean_realpath(probe)
    anc_parts = existing_anc_real.parts
    if not anc_parts or anc_parts[0] != "/":
        raise ConfigOrArgError(f"Security refusal: unexpected non-absolute POSIX ancestor {existing_anc_real}")

    bound_dst_real = Path("/" + "/".join([p for p in [*anc_parts[1:], *missing_parent_segs, dst_name] if p]))
    if is_path_within(bound_dst_real, src_real) or is_path_within(src_real, bound_dst_real):
        raise ConfigOrArgError(
            f"Safety refusal: --to ({bound_dst_real}) must be completely separate from --source ({src_real}) so source stays 100% read-only."
        )

    o_dir_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    euid = os.geteuid() if hasattr(os, "geteuid") else 0

    def _assert_anc_ok(dfd_chk: int, label: str) -> os.stat_result:
        st_d = os.fstat(dfd_chk)
        if not stat.S_ISDIR(st_d.st_mode):
            raise ConfigOrArgError(f"Security refusal: ancestor {label} is not a directory")
        if (st_d.st_dev, st_d.st_ino) in src_anc_ids and label == str(bound_dst_real):
            raise ConfigOrArgError(f"Safety refusal: --to ({label}) overlaps --source")
        if st_d.st_uid not in (euid, 0):
            raise ConfigOrArgError(f"Security refusal: ancestor directory {label} is owned by untrusted UID {st_d.st_uid}")
        if (st_d.st_mode & 0o022) and not (st_d.st_mode & stat.S_ISVTX):
            raise ConfigOrArgError(
                f"Security refusal: ancestor directory {label} is group/world-writable without sticky bit"
            )
        return st_d

    src_st = os.stat(src_real)
    src_id = (src_st.st_dev, src_st.st_ino)
    chain: list[tuple[int, str, tuple[int, int]]] = []
    try:
        root_dfd = os.open("/", o_dir_flags)
        st_slash = _assert_anc_ok(root_dfd, "/")
        if (st_slash.st_dev, st_slash.st_ino) == src_id:
            os.close(root_dfd)
            raise ConfigOrArgError("Safety refusal: --source cannot be filesystem root '/'")
        chain.append((root_dfd, "/", (st_slash.st_dev, st_slash.st_ino)))

        cur_label = "/"
        for seg in anc_parts[1:]:
            if not seg:
                continue
            prev_dfd = chain[-1][0]
            try:
                next_dfd = os.open(seg, o_dir_flags, dir_fd=prev_dfd)
            except OSError as exc:
                raise ConfigOrArgError(f"Security refusal: unable to open verified ancestor segment {seg!r}: {exc}") from exc
            cur_label = f"{cur_label.rstrip('/')}/{seg}"
            try:
                st_cur = _assert_anc_ok(next_dfd, cur_label)
                if (st_cur.st_dev, st_cur.st_ino) == src_id:
                    raise ConfigOrArgError(f"Safety refusal: --to ({bound_dst_real}) resides inside --source ({src_real})")
            except Exception:
                try:
                    os.close(next_dfd)
                except OSError:
                    pass
                raise
            chain.append((next_dfd, seg, (st_cur.st_dev, st_cur.st_ino)))
        return (chain, bound_dst_real, missing_parent_segs, dst_name)
    except Exception:
        for d_fd, _, _ in reversed(chain):
            try:
                os.close(d_fd)
            except OSError:
                pass
        raise


def _posix_verify_outer_chain_intact(chain: list[tuple[int, str, tuple[int, int]]]) -> None:
    """
    Verify from `/` (`chain[0]`) downward at every single hop AND via `'..'` upward that `posix_outer_dfd` (`chain[-1]`)
    still resides at the exact path validated at the start of `run_migrate` (detecting any moved ancestor directory!).
    """
    o_dir_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    for idx in range(len(chain) - 1):
        parent_dfd, _, _ = chain[idx]
        child_dfd, child_seg, expected_child_id = chain[idx + 1]
        try:
            st_fwd = os.stat(child_seg, dir_fd=parent_dfd, follow_symlinks=False)
        except OSError as exc:
            raise ConfigOrArgError(
                f"Security refusal: --to ancestor segment {child_seg!r} was moved or deleted concurrently ({exc})"
            ) from exc
        if not stat.S_ISDIR(st_fwd.st_mode) or (st_fwd.st_dev, st_fwd.st_ino) != expected_child_id:
            raise ConfigOrArgError(
                f"Security refusal: --to ancestor segment {child_seg!r} changed inode concurrently"
            )
        st_open = os.fstat(child_dfd)
        if (st_open.st_dev, st_open.st_ino) != expected_child_id:
            raise ConfigOrArgError(f"Security refusal: handle mismatch on ancestor {child_seg!r}")

    if len(chain) > 1:
        climb_dfd = chain[-1][0]
        opened_climbs: list[int] = []
        try:
            for _, exp_seg, exp_id in reversed(chain[:-1]):
                up_dfd = os.open("..", o_dir_flags, dir_fd=climb_dfd)
                opened_climbs.append(up_dfd)
                st_up = os.fstat(up_dfd)
                if (st_up.st_dev, st_up.st_ino) != exp_id:
                    raise ConfigOrArgError(
                        f"Security refusal: --to parent directory moved away from ancestor {exp_seg!r} concurrently"
                    )
                climb_dfd = up_dfd
        finally:
            for c_fd in opened_climbs:
                try:
                    os.close(c_fd)
                except OSError:
                    pass


def _posix_acquire_outer_lock(outer_dfd: int, dst_name: str, timeout_s: float = 5.0) -> int:
    """
    Acquire an exclusive `flock` on `.{dst_name}.xpkm-migrate.lock` inside `outer_dfd` (OUTSIDE `--to`, so it is NEVER
    swapped out by `RENAME_EXCHANGE` and remains held until commit or rollback finishes!).
    Uses `O_EXCL` creation + strict `st_uid == euid` verification so it is safe even in sticky `/tmp` (`fs.protected_regular`).
    """
    euid = os.geteuid() if hasattr(os, "geteuid") else 0
    lock_name = f".{dst_name}.xpkm-migrate.lock"
    o_nofollow = getattr(os, "O_NOFOLLOW", 0)
    lfd: int | None = None
    for _ in range(8):
        try:
            lfd = os.open(lock_name, os.O_RDWR | o_nofollow, dir_fd=outer_dfd)
            break
        except FileNotFoundError:
            try:
                lfd = os.open(lock_name, os.O_CREAT | os.O_EXCL | os.O_RDWR | o_nofollow, 0o600, dir_fd=outer_dfd)
                break
            except FileExistsError:
                continue
        except OSError as exc:
            raise ConfigOrArgError(f"Security refusal: cannot open migration lock {lock_name!r}: {exc}") from exc

    if lfd is None:
        raise ConfigOrArgError(f"Security refusal: failed to open migration lock {lock_name!r}")

    try:
        st_l = os.fstat(lfd)
        if not stat.S_ISREG(st_l.st_mode) or st_l.st_uid != euid or (st_l.st_mode & 0o022):
            raise ConfigOrArgError(
                f"Security refusal: untrusted migration lock {lock_name!r} in parent directory (uid={st_l.st_uid})"
            )
        deadline = time.monotonic() + timeout_s
        while True:
            try:
                fcntl.flock(lfd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return lfd
            except OSError as exc:
                if time.monotonic() >= deadline:
                    raise ConfigOrArgError(f"Timed out waiting for migration lock {lock_name!r}") from exc
                time.sleep(0.04)
    except Exception:
        try:
            os.close(lfd)
        except OSError:
            pass
        raise


def _posix_renameat_atomic(
    src_dfd: int,
    src_name: str,
    dst_name: str,
    *,
    dst_dfd: int | None = None,
    exchange: bool = False,
) -> None:
    """
    Execute kernel-atomic directory publish (`RENAME_NOREPLACE`/`RENAME_EXCL` when `exchange=False`,
    or `RENAME_EXCHANGE`/`RENAME_SWAP` when `exchange=True`) from `(src_dfd, src_name)` to `(dst_dfd or src_dfd, dst_name)`.
    Fails closed (`ConfigOrArgError`) if the OS or filesystem lacks atomic rename flags — NEVER falls back to overwritable `os.rename`!
    """
    target_dfd = src_dfd if dst_dfd is None else dst_dfd
    src_b = os.fsencode(src_name)
    dst_b = os.fsencode(dst_name)
    try:
        libc = ctypes.CDLL(None, use_errno=True)
    except Exception as exc:
        raise ConfigOrArgError(f"Safety refusal: unable to load libc for atomic directory publish: {exc}") from exc

    if hasattr(libc, "renameat2"):
        flag = 2 if exchange else 1  # RENAME_EXCHANGE = 2, RENAME_NOREPLACE = 1
        fn = libc.renameat2
        fn.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        fn.restype = ctypes.c_int
        if fn(src_dfd, src_b, target_dfd, dst_b, flag) == 0:
            return
        err = ctypes.get_errno()
        raise ConfigOrArgError(
            f"Safety refusal: atomic directory {'exchange' if exchange else 'publish'} {dst_name!r} failed (errno={err}: {os.strerror(err)})"
        )

    if hasattr(libc, "renameatx_np"):
        flag = 0x00000002 if exchange else 0x00000004  # RENAME_SWAP = 2, RENAME_EXCL = 4
        fn = libc.renameatx_np
        fn.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        fn.restype = ctypes.c_int
        if fn(src_dfd, src_b, target_dfd, dst_b, flag) == 0:
            return
        err = ctypes.get_errno()
        raise ConfigOrArgError(
            f"Safety refusal: atomic directory {'exchange' if exchange else 'publish'} {dst_name!r} failed (errno={err}: {os.strerror(err)})"
        )

    raise ConfigOrArgError(
        "Safety refusal: platform libc lacks atomic non-overwriting renameat2/renameatx_np; refusing unsafe fallback rename"
    )


def _posix_rmtree_at(parent_dfd: int, entry_name: str, expected_id: tuple[int, int] | None = None) -> None:
    """Recursively delete a staging/old directory strictly via `dir_fd` (`O_DIRECTORY | O_NOFOLLOW`), never by path."""
    o_dir_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    try:
        st_top = os.stat(entry_name, dir_fd=parent_dfd, follow_symlinks=False)
    except OSError:
        return
    if expected_id is not None and (st_top.st_dev, st_top.st_ino) != expected_id:
        return
    if not stat.S_ISDIR(st_top.st_mode):
        try:
            os.unlink(entry_name, dir_fd=parent_dfd)
        except OSError:
            pass
        return

    dfd = os.open(entry_name, o_dir_flags, dir_fd=parent_dfd)
    try:
        if expected_id is not None:
            st_open = os.fstat(dfd)
            if (st_open.st_dev, st_open.st_ino) != expected_id:
                return
        dup_fd = os.dup(dfd)
        entries: list[tuple[str, bool]] = []
        with os.scandir(dup_fd) as it:
            for ent in it:
                entries.append((ent.name, ent.is_dir(follow_symlinks=False)))
        for child_name, is_sub_dir in entries:
            if is_sub_dir:
                _posix_rmtree_at(dfd, child_name)
            else:
                try:
                    os.unlink(child_name, dir_fd=dfd)
                except OSError:
                    pass
    finally:
        try:
            os.close(dfd)
        except OSError:
            pass
    try:
        os.rmdir(entry_name, dir_fd=parent_dfd)
    except OSError:
        pass


def _posix_scan_and_optionally_clone_dfd(
    src_dfd: int,
    *,
    src_root_id: tuple[int, int],
    clone_into_dfd: int | None = None,
) -> tuple[set[str], dict[str, tuple[Any, ...]]]:
    """
    Pure `dir_fd` (`O_DIRECTORY | O_NOFOLLOW`) traversal of an existing `--to` handle:
    - Rejects any symlink, special file, foreign-UID directory, group/world-writable directory (`st_mode & 0o022`), or `--source` overlap.
    - Returns `(existing_rel_paths_low, tree_snapshot)` and optionally hardlink-clones all regular files + directory modes into `clone_into_dfd`.
    """
    o_dir_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    euid = os.geteuid() if hasattr(os, "geteuid") else 0
    existing_low: set[str] = set()
    snapshot: dict[str, tuple[Any, ...]] = {}

    st_top = os.fstat(src_dfd)
    if not stat.S_ISDIR(st_top.st_mode) or st_top.st_uid != euid or (st_top.st_mode & 0o022):
        raise ConfigOrArgError(
            "Security refusal: existing --to directory must be owned by current UID without group/world write permission"
        )
    if (st_top.st_dev, st_top.st_ino) == src_root_id:
        raise ConfigOrArgError("Safety refusal: --to overlaps --source")
    snapshot["."] = ("dir", st_top.st_dev, st_top.st_ino, stat.S_IMODE(st_top.st_mode))

    def _walk_dfd(cur_src_dfd: int, cur_clone_dfd: int | None, rel_prefix: str) -> None:
        dup_fd = os.dup(cur_src_dfd)
        names: list[str] = []
        with os.scandir(dup_fd) as it:
            for ent in it:
                names.append(ent.name)
        for name in sorted(names):
            rel = f"{rel_prefix}/{name}" if rel_prefix else name
            st_ent = os.stat(name, dir_fd=cur_src_dfd, follow_symlinks=False)
            if stat.S_ISLNK(st_ent.st_mode):
                raise ConfigOrArgError(f"Security refusal: existing symlink inside --to is forbidden: {rel}")
            if stat.S_ISDIR(st_ent.st_mode):
                child_src_dfd = os.open(name, o_dir_flags, dir_fd=cur_src_dfd)
                child_clone_dfd: int | None = None
                try:
                    st_c = os.fstat(child_src_dfd)
                    if not stat.S_ISDIR(st_c.st_mode) or st_c.st_uid != euid or (st_c.st_mode & 0o022):
                        raise ConfigOrArgError(
                            f"Security refusal: existing subdirectory {rel!r} inside --to must be owned by current UID without group/world write bits"
                        )
                    if (st_c.st_dev, st_c.st_ino) == src_root_id:
                        raise ConfigOrArgError(f"Safety refusal: subdirectory {rel!r} inside --to overlaps --source")
                    existing_low.add(rel.lower())
                    snapshot[rel] = ("dir", st_c.st_dev, st_c.st_ino, stat.S_IMODE(st_c.st_mode))
                    if cur_clone_dfd is not None:
                        os.mkdir(name, 0o700, dir_fd=cur_clone_dfd)
                        child_clone_dfd = os.open(name, o_dir_flags, dir_fd=cur_clone_dfd)
                        os.fchmod(child_clone_dfd, stat.S_IMODE(st_c.st_mode) & 0o755)
                    _walk_dfd(child_src_dfd, child_clone_dfd, rel)
                finally:
                    if child_clone_dfd is not None:
                        try:
                            os.close(child_clone_dfd)
                        except OSError:
                            pass
                    try:
                        os.close(child_src_dfd)
                    except OSError:
                        pass
            elif stat.S_ISREG(st_ent.st_mode):
                existing_low.add(rel.lower())
                snapshot[rel] = ("file", st_ent.st_dev, st_ent.st_ino, st_ent.st_size, st_ent.st_mtime_ns)
                if cur_clone_dfd is not None:
                    os.link(name, name, src_dir_fd=cur_src_dfd, dst_dir_fd=cur_clone_dfd)
            else:
                raise ConfigOrArgError(f"Security refusal: special non-regular entry inside --to is forbidden: {rel}")

    _walk_dfd(src_dfd, clone_into_dfd, "")
    return (existing_low, snapshot)


def _posix_write_new_file_in_stage_dfd(stage_dfd: int, rel_posix: str, data: bytes) -> None:
    """Write and `fsync` a brand-new file inside private `0o700` `stage_dfd` purely via `dir_fd` (`O_EXCL` + `os.link`)."""
    o_dir_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
    parts = [p for p in rel_posix.split("/") if p]
    dir_parts = parts[:-1]
    final_name = parts[-1]
    sub_dfds: list[int] = []
    tmp_name = f".{final_name}.mig-tmp.{uuid.uuid4().hex}"
    tmp_created = False
    parent_dfd = stage_dfd
    try:
        cur_dfd = stage_dfd
        for seg in dir_parts:
            created = False
            try:
                os.mkdir(seg, 0o700, dir_fd=cur_dfd)
                created = True
            except FileExistsError:
                pass
            next_dfd = os.open(seg, o_dir_flags, dir_fd=cur_dfd)
            sub_dfds.append(next_dfd)
            if created:
                try:
                    os.fchmod(next_dfd, 0o700)
                except OSError:
                    pass
            cur_dfd = next_dfd

        parent_dfd = sub_dfds[-1] if sub_dfds else stage_dfd
        fd = os.open(
            tmp_name,
            os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_NOFOLLOW", 0),
            0o600,
            dir_fd=parent_dfd,
        )
        tmp_created = True
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        try:
            os.link(tmp_name, final_name, src_dir_fd=parent_dfd, dst_dir_fd=parent_dfd)
        except FileExistsError as exc:
            raise ConfigOrArgError(
                f"Safety refusal: refusing to overwrite pre-existing file in --to: {rel_posix}"
            ) from exc
        os.unlink(tmp_name, dir_fd=parent_dfd)
        tmp_created = False
        try:
            os.fsync(parent_dfd)
        except OSError:
            pass
    finally:
        if tmp_created:
            try:
                os.unlink(tmp_name, dir_fd=parent_dfd)
            except OSError:
                pass
        for s_dfd in reversed(sub_dfds):
            try:
                os.close(s_dfd)
            except OSError:
                pass


def _encode_text_for_migration(text: str, eol: str, has_bom: bool) -> bytes:
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    if eol == "\r\n":
        normalized = normalized.replace("\n", "\r\n")
    return (b"\xef\xbb\xbf" if has_bom else b"") + normalized.encode("utf-8")


def _is_real_rel_noise(real_rel_posix: str, noise_dirs_low: set[str]) -> bool:
    """Return True if a resolved realpath relative to `src_root` resides inside `@local` or any excluded noise dir."""
    if not real_rel_posix:
        return False
    parts_low = [seg.lower() for seg in real_rel_posix.split("/") if seg]
    if not parts_low:
        return False
    if parts_low[0] in noise_dirs_low or parts_low[0].startswith(".fnos"):
        return True
    for i in range(1, len(parts_low) + 1):
        prefix = "/".join(parts_low[:i])
        if prefix in noise_dirs_low or parts_low[i - 1] == "@local" or parts_low[i - 1].startswith(".fnos"):
            return True
    return False


def run_migrate(
    ctx: XpkmContext | None,
    *,
    source_dir: str | Path,
    target_dir: str | Path,
    map_yaml_path: str | Path | None = None,
    apply: bool = False,
    convert_ad: bool = True,
) -> dict[str, Any]:
    """
    Execute non-destructive vault migration (`--dry-run` by default; `--apply` writes to `target_dir`).
    """
    raw_dst = Path(target_dir).expanduser()
    if os.path.lexists(raw_dst) and is_reparse_or_symlink(raw_dst):
        raise ConfigOrArgError(f"Security refusal: Migration --to ({raw_dst}) cannot be a symlink or NTFS junction")
    src_root = Path(source_dir).expanduser().resolve()
    if not src_root.is_dir():
        raise ConfigOrArgError(f"Migration --source directory does not exist: {src_root}")
    src_real = clean_realpath(src_root)

    posix_chain: list[tuple[int, str, tuple[int, int]]] = []
    posix_existing_dst_dfd: int | None = None
    posix_lock_fd: int | None = None
    posix_missing_parents: list[str] = []
    posix_dst_name = ""
    posix_initial_snapshot: dict[str, tuple[Any, ...]] = {}
    posix_retained_prev_tree: str | None = None

    if os.name == "nt":
        dst_root = raw_dst.resolve()
        dst_real = clean_realpath(dst_root)
        if is_path_within(dst_real, src_real) or is_path_within(src_real, dst_real):
            raise ConfigOrArgError(
                f"Safety refusal: --to ({dst_root}) must be completely separate from --source ({src_root}) so source stays 100% read-only."
            )
    else:
        abs_dst = Path(os.path.abspath(str(raw_dst)))
        src_anc_ids: set[tuple[int, int]] = set()
        for anc_p in [src_real, *src_real.parents]:
            try:
                st_a = os.stat(anc_p)
                src_anc_ids.add((st_a.st_dev, st_a.st_ino))
            except OSError:
                pass
        posix_chain, dst_real, posix_missing_parents, posix_dst_name = _posix_open_verified_ancestor_chain(
            abs_dst, src_real, src_anc_ids
        )
        dst_root = dst_real

    try:
        blocked_prefixes = _load_source_vault_blocked_prefixes(
            src_root, extra_blocked=(ctx.blocked_prefixes if ctx is not None else ())
        )

        explicit_dir_map: dict[str, str] = {}
        explicit_file_map: dict[str, str] = {}
        noise_dirs = set(DEFAULT_NOISE_DIRS)
        english_dirs_only = False

        if map_yaml_path is not None:
            mp = Path(map_yaml_path).expanduser().resolve()
            if not mp.is_file():
                raise ConfigOrArgError(f"Migration --map YAML file does not exist: {mp}")
            try:
                mdata = load_yaml_file(mp) or {}
            except (OSError, YamlParseError) as exc:
                raise ConfigOrArgError(f"Invalid --map YAML {mp}: {exc}") from exc
            if not isinstance(mdata, dict):
                raise ConfigOrArgError("--map YAML root must be a mapping")
            for n_item in mdata.get("exclude_dirs", []) or []:
                noise_dirs.add(str(n_item).strip().strip("/").lower())
            for k, v in (mdata.get("dir_map") or {}).items():
                k_norm = _validate_map_rel_target(str(k), "dir_map key")
                v_norm = _validate_map_rel_target(str(v), "dir_map value", allow_empty=True)
                explicit_dir_map[k_norm.lower()] = v_norm
            for k, v in (mdata.get("file_map") or {}).items():
                k_norm = _validate_map_rel_target(str(k), "file_map key")
                v_norm = _validate_map_rel_target(str(v), "file_map value")
                explicit_file_map[k_norm.lower()] = v_norm
            if "convert_ad_blocks" in mdata:
                convert_ad = bool(mdata["convert_ad_blocks"])
            if "english_dirs_only" in mdata:
                english_dirs_only = bool(mdata["english_dirs_only"])

        # `@local` can NEVER be removed from `noise_dirs`
        noise_dirs_low = {d.lower() for d in noise_dirs} | {"@local"}

        # Pre-scan existing entries in `dst_root` (via bound `dir_fd` on POSIX, `os.walk` on Windows):
        existing_dst_files_low: set[str] = set()
        existing_dst_real_paths: set[str] = set()
        if os.name == "nt":
            if os.path.lexists(dst_root):
                if is_reparse_or_symlink(dst_root):
                    raise ConfigOrArgError(f"Security refusal: Migration --to ({dst_root}) cannot be a symlink or NTFS junction")
                if not dst_root.is_dir():
                    raise ConfigOrArgError(f"Migration --to path exists and is not a directory: {dst_root}")
                for dirpath, dirnames, filenames in os.walk(dst_root, followlinks=False):
                    dp = Path(dirpath)
                    if is_reparse_or_symlink(dp):
                        raise ConfigOrArgError(f"Security refusal: existing symlink/junction inside --to is forbidden: {dp}")
                    dp_real = clean_realpath(dp)
                    if not is_path_within(dp_real, dst_real) or is_path_within(dp_real, src_real):
                        raise ConfigOrArgError(f"Security refusal: existing symlink/junction inside --to escapes target: {dp}")
                    rel_d = real_relative_posix(dp_real, dst_real)
                    if rel_d:
                        existing_dst_files_low.add(rel_d.lower())
                        existing_dst_real_paths.add(os.path.normcase(str(dp_real)))
                    for d in dirnames:
                        d_entry = dp / d
                        if is_reparse_or_symlink(d_entry):
                            raise ConfigOrArgError(f"Security refusal: existing symlink/junction inside --to is forbidden: {d_entry}")
                        dc_real = clean_realpath(d_entry)
                        if not is_path_within(dc_real, dst_real) or is_path_within(dc_real, src_real):
                            raise ConfigOrArgError(f"Security refusal: existing junction {d_entry} inside --to escapes target")
                        d_entry_rel = f"{rel_d}/{d}" if rel_d else d
                        existing_dst_files_low.add(d_entry_rel.lower())
                        existing_dst_real_paths.add(os.path.normcase(str(dc_real)))
                    for fn in filenames:
                        f_entry = dp / fn
                        if is_reparse_or_symlink(f_entry):
                            raise ConfigOrArgError(f"Security refusal: existing file symlink inside --to is forbidden: {f_entry}")
                        f_rel = f"{rel_d}/{fn}" if rel_d else fn
                        existing_dst_files_low.add(f_rel.lower())
                        existing_dst_real_paths.add(os.path.normcase(str(clean_realpath(f_entry))))
        else:
            o_dir_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
            src_st_now = os.stat(src_real)
            src_root_id = (src_st_now.st_dev, src_st_now.st_ino)
            if not posix_missing_parents and posix_chain:
                outer_dfd_now = posix_chain[-1][0]
                if apply:
                    # Acquire non-exchanged migration lock in `outer_dfd_now` BEFORE opening/snapshotting `--to`!
                    posix_lock_fd = _posix_acquire_outer_lock(outer_dfd_now, posix_dst_name, timeout_s=5.0)
                try:
                    posix_existing_dst_dfd = os.open(posix_dst_name, o_dir_flags, dir_fd=outer_dfd_now)
                except FileNotFoundError:
                    posix_existing_dst_dfd = None
                except OSError as exc:
                    raise ConfigOrArgError(
                        f"Security refusal: --to ({dst_root}) exists as a symlink or non-directory ({exc})"
                    ) from exc

                if posix_existing_dst_dfd is not None:
                    euid_now = os.geteuid() if hasattr(os, "geteuid") else 0
                    st_ex = os.fstat(posix_existing_dst_dfd)
                    if not stat.S_ISDIR(st_ex.st_mode) or st_ex.st_uid != euid_now or (st_ex.st_mode & 0o022):
                        raise ConfigOrArgError(
                            f"Security refusal: existing --to ({dst_root}) must be owned by current UID without group/world write bits"
                        )
                    if (st_ex.st_dev, st_ex.st_ino) in src_anc_ids:
                        raise ConfigOrArgError(
                            f"Safety refusal: existing --to ({dst_root}) overlaps --source ({src_real})"
                        )
                    existing_dst_files_low, posix_initial_snapshot = _posix_scan_and_optionally_clone_dfd(
                        posix_existing_dst_dfd,
                        src_root_id=src_root_id,
                        clone_into_dfd=None,
                    )

        # Phase 1: Scan source files (100% READ-ONLY!) enforcing `src_real` containment + `blocked_prefixes` + logical & realpath `@local`/noise filtering
        md_sources: list[tuple[Path, str]] = []
        asset_sources: list[tuple[Path, str]] = []
        skipped_noise: list[str] = []

        for dirpath, dirnames, filenames in os.walk(src_root, followlinks=False):
            cur_p = Path(dirpath)
            cur_real = clean_realpath(cur_p)
            if not is_path_within(cur_real, src_real):
                dirnames[:] = []
                continue
            cur_real_rel = real_relative_posix(cur_real, src_real)
            if cur_real_rel and _is_real_rel_noise(cur_real_rel, noise_dirs_low):
                dirnames[:] = []
                continue
            rel_dir = cur_p.relative_to(src_root).as_posix() if cur_p != src_root else ""
            if rel_dir and is_vault_target_blocked(src_root, rel_dir, blocked_prefixes):
                dirnames[:] = []
                continue

            kept_d: list[str] = []
            for d in sorted(dirnames):
                d_rel = f"{rel_dir}/{d}" if rel_dir else d
                if d.lower() in noise_dirs_low or d_rel.lower() in noise_dirs_low or d.startswith(".fnos"):
                    skipped_noise.append(d_rel + "/")
                    continue
                d_real = clean_realpath(cur_p / d)
                if not is_path_within(d_real, src_real) or is_vault_target_blocked(src_root, d_rel, blocked_prefixes):
                    continue
                d_real_rel = real_relative_posix(d_real, src_real)
                if not d_real_rel or _is_real_rel_noise(d_real_rel, noise_dirs_low) or is_vault_target_blocked(
                    src_root, d_real_rel, blocked_prefixes
                ):
                    skipped_noise.append(d_rel + "/")
                    continue
                kept_d.append(d)
            dirnames[:] = kept_d

            for fn in sorted(filenames):
                low_fn = fn.lower()
                f_rel = f"{rel_dir}/{fn}" if rel_dir else fn
                if ".sync-conflict" in low_fn or low_fn.startswith(".fnos") or low_fn in (".ds_store", "thumbs.db"):
                    skipped_noise.append(f_rel)
                    continue
                full_p = cur_p / fn
                f_real = clean_realpath(full_p)
                if not is_path_within(f_real, src_real) or is_vault_target_blocked(src_root, f_rel, blocked_prefixes):
                    continue
                f_real_rel = real_relative_posix(f_real, src_real)
                f_real_name_low = f_real.name.lower()
                if (
                    not f_real_rel
                    or _is_real_rel_noise(f_real_rel, noise_dirs_low)
                    or ".sync-conflict" in f_real_name_low
                    or f_real_name_low.endswith(".canvas")
                    or f_real_name_low in (".ds_store", "thumbs.db")
                    or is_vault_target_blocked(src_root, f_real_rel, blocked_prefixes)
                ):
                    skipped_noise.append(f_rel)
                    continue
                if not full_p.is_file():
                    continue
                if low_fn.endswith(".md"):
                    md_sources.append((full_p, f_rel))
                elif low_fn.endswith(".canvas"):
                    skipped_noise.append(f_rel)
                else:
                    asset_sources.append((full_p, f_rel))

        # Phase 2: Unified collision-free destination planning across Markdown, assets, AND existing files in `dst_root`
        taken_all_paths_low: set[str] = set(existing_dst_files_low)
        taken_real_paths: set[str] = set(existing_dst_real_paths)
        redirect_map: dict[str, str] = {}
        asset_redirect_map: dict[str, str] = {}
        redirect_all_ci: dict[str, str] = {}
        collisions: list[dict[str, str]] = []

        md_by_old_rel_no_ext: dict[str, list[str]] = {}
        md_by_old_stem: dict[str, list[str]] = {}
        md_by_new_stem: dict[str, list[str]] = {}

        def _map_directory(old_dir: str) -> str:
            if not old_dir:
                return ""
            low = old_dir.lower()
            if low in explicit_dir_map:
                return explicit_dir_map[low]
            parts = old_dir.split("/")
            for prefix_len in range(len(parts), 0, -1):
                pref = "/".join(parts[:prefix_len]).lower()
                if pref in explicit_dir_map:
                    mapped_pref = explicit_dir_map[pref]
                    rest = [clean_slug_segment(s, english_only=english_dirs_only, is_file_stem=False) for s in parts[prefix_len:]]
                    return "/".join([p for p in [mapped_pref, *rest] if p])
            return "/".join(clean_slug_segment(s, english_only=english_dirs_only, is_file_stem=False) for s in parts)

        def _is_rel_dest_taken(cand_rel_posix: str) -> bool:
            if cand_rel_posix.lower() in taken_all_paths_low:
                return True
            if os.name == "nt":
                cand_p = _verify_dest_path_containment(dst_root, dst_real, src_real, cand_rel_posix)
                if os.path.lexists(cand_p):
                    return True
                return os.path.normcase(str(clean_realpath(cand_p))) in taken_real_paths
            return False

        def _record_rel_dest_taken(final_rel_posix: str) -> None:
            taken_all_paths_low.add(final_rel_posix.lower())
            if os.name == "nt":
                vp = _verify_dest_path_containment(dst_root, dst_real, src_real, final_rel_posix)
                taken_real_paths.add(os.path.normcase(str(clean_realpath(vp))))

        planned_md: list[tuple[Path, str, str]] = []
        current_indexes = {posixpath.dirname(rel) for _, rel in md_sources if posixpath.basename(rel) == "@INDEX.md"}
        for src_p, old_rel in md_sources:
            old_low = old_rel.lower()
            if old_low in explicit_file_map:
                cand_rel = explicit_file_map[old_low]
            else:
                old_dir = posixpath.dirname(old_rel)
                old_stem = Path(old_rel).stem
                new_dir = _map_directory(old_dir)
                new_stem = clean_slug_segment(old_stem, english_only=False, is_file_stem=True)
                if old_stem == "INDEX" and old_dir not in current_indexes:
                    new_stem = "@INDEX"
                cand_rel = f"{new_dir}/{new_stem}.md" if new_dir else f"{new_stem}.md"

            cand_rel = _validate_map_rel_target(cand_rel, "planned markdown path")
            base_no_ext = cand_rel[:-3] if cand_rel.lower().endswith(".md") else cand_rel
            final_rel = f"{base_no_ext}.md"
            suffix_n = 2
            while _is_rel_dest_taken(final_rel):
                final_rel = f"{base_no_ext}-{suffix_n}.md"
                suffix_n += 1
            if final_rel != f"{base_no_ext}.md":
                collisions.append({"source": old_rel, "collided_base": f"{base_no_ext}.md", "assigned": final_rel})

            _record_rel_dest_taken(final_rel)
            redirect_map[old_rel] = final_rel
            redirect_all_ci[old_rel.lower()] = final_rel
            planned_md.append((src_p, old_rel, final_rel))

            old_no_ext_low = (old_rel[:-3] if old_rel.lower().endswith(".md") else old_rel).lower()
            md_by_old_rel_no_ext.setdefault(old_no_ext_low, []).append(final_rel)
            md_by_old_stem.setdefault(Path(old_rel).stem.lower(), []).append(final_rel)
            md_by_new_stem.setdefault(Path(final_rel).stem.lower(), []).append(final_rel)

        asset_by_old_rel: dict[str, list[str]] = {}
        asset_by_basename: dict[str, list[str]] = {}
        planned_assets: list[tuple[Path, str, str]] = []

        for src_ap, old_arel in asset_sources:
            parts = old_arel.split("/")
            ext = Path(old_arel).suffix.lower()
            clean_stem = clean_slug_segment(Path(old_arel).stem, is_file_stem=True)
            if "assets" in [p.lower() for p in parts[:-1]] or parts[0] in ("@attachments", "@config", "@raw", "@logs"):
                old_dir = posixpath.dirname(old_arel)
                mapped_dir = _map_directory(old_dir)
                base_asset = f"{mapped_dir}/{clean_stem}" if mapped_dir else clean_stem
            else:
                base_asset = f"@attachments/{clean_stem}"

            final_arel = _validate_map_rel_target(f"{base_asset}{ext}", "planned asset path")
            idx_a = 2
            while _is_rel_dest_taken(final_arel):
                final_arel = _validate_map_rel_target(f"{base_asset}-{idx_a}{ext}", "planned asset path")
                idx_a += 1
            if final_arel != f"{base_asset}{ext}":
                collisions.append({"source": old_arel, "collided_base": f"{base_asset}{ext}", "assigned": final_arel})

            _record_rel_dest_taken(final_arel)
            asset_redirect_map[old_arel] = final_arel
            redirect_all_ci[old_arel.lower()] = final_arel
            asset_by_old_rel.setdefault(old_arel.lower(), []).append(final_arel)
            asset_by_basename.setdefault(Path(old_arel).name.lower(), []).append(final_arel)
            planned_assets.append((src_ap, old_arel, final_arel))

        # Phase 3: Prepare all transformed Markdown documents in memory BEFORE writing anything to disk!
        total_wikilinks_converted = 0
        total_md_links_updated = 0
        total_ad_converted = 0
        all_diagnostics: list[str] = []
        staged_md_writes: list[tuple[str, str, str, bool]] = []

        for src_p, old_rel, new_rel in planned_md:
            text, orig_eol, has_bom = read_text_with_format(src_p, strict_utf8=False)
            if convert_ad:
                text, n_ad = convert_legacy_ad_codeblocks(text)
                total_ad_converted += n_ad
            text, n_wl, n_md, diags = _rewrite_links_and_wikilinks_in_markdown(
                text,
                old_rel,
                new_rel,
                redirect_all_ci=redirect_all_ci,
                md_by_old_rel_no_ext=md_by_old_rel_no_ext,
                md_by_old_stem=md_by_old_stem,
                md_by_new_stem=md_by_new_stem,
                asset_by_old_rel=asset_by_old_rel,
                asset_by_basename=asset_by_basename,
            )
            total_wikilinks_converted += n_wl
            total_md_links_updated += n_md
            all_diagnostics.extend(diags)

            if os.name == "nt":
                _verify_dest_path_containment(dst_root, dst_real, src_real, new_rel)
            staged_md_writes.append((new_rel, text, orig_eol, has_bom))

        unresolved_only = [d for d in all_diagnostics if ": unresolved " in d]
        ambiguous_only = [d for d in all_diagnostics if ": ambiguous " in d]

        if apply:
            ts = datetime.datetime.now().strftime("%Y%m%d-%H%M%S-%f")
            manifest_rel = f"@local/backups/migrate-map-{ts}.json"
            m_counter = 2
            while _is_rel_dest_taken(manifest_rel):
                manifest_rel = f"@local/backups/migrate-map-{ts}-{m_counter}.json"
                m_counter += 1
            manifest_payload = (
                json.dumps(
                    {
                        "created_at": ts,
                        "source": str(src_root),
                        "target": str(dst_root),
                        "redirects": redirect_map,
                        "asset_redirects": asset_redirect_map,
                        "collisions": collisions,
                        "unresolved_wikilinks": unresolved_only,
                        "ambiguous_wikilinks": ambiguous_only,
                    },
                    ensure_ascii=False,
                    indent=2,
                )
                + "\n"
            ).encode("utf-8")

            if os.name == "nt":
                dst_root.parent.mkdir(parents=True, exist_ok=True)
                if not os.path.lexists(dst_root):
                    os.mkdir(dst_root, 0o700)
                if is_reparse_or_symlink(dst_root):
                    raise ConfigOrArgError(f"Security refusal: --to ({dst_root}) cannot be a symlink or junction")
                mig_lock_dir = dst_root / "@local"
                mig_lock_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
                if is_reparse_or_symlink(mig_lock_dir):
                    raise ConfigOrArgError(f"Security refusal: {mig_lock_dir} inside --to cannot be a symlink or junction")
                with FileLock(mig_lock_dir / ".migrate.lock", timeout_s=5.0):
                    for rel_md_out, text, orig_eol, has_bom in staged_md_writes:
                        _exclusive_write_new_bytes(
                            dst_root,
                            dst_real,
                            src_real,
                            rel_md_out,
                            _encode_text_for_migration(text, orig_eol, has_bom),
                        )
                    for src_ap, _, new_arel in planned_assets:
                        _exclusive_write_new_bytes(dst_root, dst_real, src_real, new_arel, src_ap.read_bytes())
                    _exclusive_write_new_bytes(dst_root, dst_real, src_real, manifest_rel, manifest_payload)
            else:
                # POSIX full-chain handle-bound commit:
                # 1. Extend `posix_chain` (`/` -> `posix_outer_dfd`) through any `posix_missing_parents` strictly via `dir_fd`,
                #    keeping EVERY ancestor `dir_fd` open until `finally:`.
                # 2. Hold `.{dst_name}.xpkm-migrate.lock` inside non-exchanged `posix_outer_dfd` across staging, publish, verification, and rollback!
                # 3. Verify `/` -> `posix_outer_dfd` forward & backward chain integrity BEFORE and AFTER atomic publish,
                #    and roll back `RENAME_EXCHANGE` on ANY post-exchange exception without ever deleting the user's pre-existing tree!
                o_dir_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)
                euid_now = os.geteuid() if hasattr(os, "geteuid") else 0
                src_st_c = os.stat(src_real)
                src_root_id_c = (src_st_c.st_dev, src_st_c.st_ino)

                if posix_missing_parents:
                    for seg in posix_missing_parents:
                        prev_dfd = posix_chain[-1][0]
                        created_p = False
                        try:
                            os.mkdir(seg, 0o700, dir_fd=prev_dfd)
                            created_p = True
                        except FileExistsError:
                            pass
                        next_dfd = os.open(seg, o_dir_flags, dir_fd=prev_dfd)
                        try:
                            if created_p:
                                try:
                                    os.fchmod(next_dfd, 0o700)
                                except OSError:
                                    pass
                            st_p = os.fstat(next_dfd)
                            if not stat.S_ISDIR(st_p.st_mode) or st_p.st_uid != euid_now or (st_p.st_mode & 0o022):
                                raise ConfigOrArgError(
                                    f"Security refusal: intermediate parent {seg!r} must be owned by current UID without group/world write bits"
                                )
                            if (st_p.st_dev, st_p.st_ino) in src_anc_ids:
                                raise ConfigOrArgError("Safety refusal: intermediate --to parent overlaps --source")
                        except Exception:
                            try:
                                os.close(next_dfd)
                            except OSError:
                                pass
                            raise
                        posix_chain.append((next_dfd, seg, (st_p.st_dev, st_p.st_ino)))

                posix_outer_dfd = posix_chain[-1][0]
                if posix_lock_fd is None:
                    posix_lock_fd = _posix_acquire_outer_lock(posix_outer_dfd, posix_dst_name, timeout_s=5.0)

                _posix_verify_outer_chain_intact(posix_chain)

                stage_dir_name = f".{posix_dst_name}.xpkm-stage-{uuid.uuid4().hex}"
                os.mkdir(stage_dir_name, 0o700, dir_fd=posix_outer_dfd)
                stage_dfd = os.open(stage_dir_name, o_dir_flags, dir_fd=posix_outer_dfd)
                stage_st = os.fstat(stage_dfd)
                stage_id: tuple[int, int] | None = (stage_st.st_dev, stage_st.st_ino)
                cleanup_stage_entry = True
                try:
                    os.fchmod(stage_dfd, 0o700)
                    if posix_existing_dst_dfd is not None:
                        st_live = os.stat(posix_dst_name, dir_fd=posix_outer_dfd, follow_symlinks=False)
                        exp_root_id = posix_initial_snapshot["."][1:3]
                        if (st_live.st_dev, st_live.st_ino) != exp_root_id:
                            raise ConfigOrArgError("Security refusal: --to directory inode changed concurrently before staging")
                        _, clone_snap = _posix_scan_and_optionally_clone_dfd(
                            posix_existing_dst_dfd,
                            src_root_id=src_root_id_c,
                            clone_into_dfd=stage_dfd,
                        )
                        if clone_snap != posix_initial_snapshot:
                            raise ConfigOrArgError("Safety refusal: concurrent modification detected in --to during staging")

                    for rel_md_out, text, orig_eol, has_bom in staged_md_writes:
                        _posix_write_new_file_in_stage_dfd(
                            stage_dfd,
                            rel_md_out,
                            _encode_text_for_migration(text, orig_eol, has_bom),
                        )
                    for src_ap, _, new_arel in planned_assets:
                        _posix_write_new_file_in_stage_dfd(stage_dfd, new_arel, src_ap.read_bytes())
                    _posix_write_new_file_in_stage_dfd(stage_dfd, manifest_rel, manifest_payload)

                    try:
                        os.fsync(stage_dfd)
                    except OSError:
                        pass

                    _posix_verify_outer_chain_intact(posix_chain)

                    def _check_chain_ok_now() -> bool:
                        try:
                            _posix_verify_outer_chain_intact(posix_chain)
                            return True
                        except BaseException:
                            return False

                    def _verify_hops_from_outer(hops: Sequence[tuple[int, str, tuple[int, int]]]) -> bool:
                        if not _check_chain_ok_now():
                            return False
                        for idx_h, (p_dfd, c_name, exp_c_id) in enumerate(hops):
                            if idx_h == 0 and p_dfd != posix_outer_dfd:
                                return False
                            try:
                                st_p = os.fstat(p_dfd)
                                if idx_h > 0 and (st_p.st_dev, st_p.st_ino) != hops[idx_h - 1][2]:
                                    return False
                                st_c = os.stat(c_name, dir_fd=p_dfd, follow_symlinks=False)
                                if not stat.S_ISDIR(st_c.st_mode) or (st_c.st_dev, st_c.st_ino) != exp_c_id:
                                    return False
                                c_dfd = os.open(c_name, o_dir_flags, dir_fd=p_dfd)
                                try:
                                    st_co = os.fstat(c_dfd)
                                    if (st_co.st_dev, st_co.st_ino) != exp_c_id:
                                        return False
                                    st_up = os.stat("..", dir_fd=c_dfd, follow_symlinks=False)
                                    if (st_up.st_dev, st_up.st_ino) != (st_p.st_dev, st_p.st_ino):
                                        return False
                                finally:
                                    os.close(c_dfd)
                            except OSError:
                                return False
                        return True

                    def _describe_outer_hops(
                        rel_under_outer: str,
                        hops: Sequence[tuple[int, str, tuple[int, int]]],
                    ) -> tuple[str, bool]:
                        if _verify_hops_from_outer(hops):
                            return (str(dst_root.parent / Path(*rel_under_outer.split("/"))), True)
                        return (f"<unverified-parent>/{rel_under_outer}", False)

                    def _describe_outer_slot(
                        rel_under_outer: str,
                        *,
                        verify_dfd: int,
                        verify_entry: str,
                        expected_id: tuple[int, int],
                    ) -> tuple[str, bool]:
                        return _describe_outer_hops(rel_under_outer, [(verify_dfd, verify_entry, expected_id)])

                    if posix_existing_dst_dfd is None:
                        stage_orig_id = (stage_st.st_dev, stage_st.st_ino)
                        _posix_renameat_atomic(posix_outer_dfd, stage_dir_name, posix_dst_name, exchange=False)
                        # Once externally visible at `posix_dst_name`, NEVER recursively delete the published tree!
                        cleanup_stage_entry = False
                        try:
                            st_pub = os.stat(posix_dst_name, dir_fd=posix_outer_dfd, follow_symlinks=False)
                            if not stat.S_ISDIR(st_pub.st_mode) or (st_pub.st_dev, st_pub.st_ino) != stage_orig_id:
                                raise ConfigOrArgError("published --to inode does not match staged directory")
                            _posix_verify_outer_chain_intact(posix_chain)
                        except BaseException as exc:
                            pub_loc, pub_ver = _describe_outer_slot(
                                posix_dst_name,
                                verify_dfd=posix_outer_dfd,
                                verify_entry=posix_dst_name,
                                expected_id=stage_orig_id,
                            )
                            raise ConfigOrArgError(
                                f"Security refusal: post-publish verification failed ({exc}); "
                                f"published tree preserved at {pub_loc} (location_verified={pub_ver})",
                                details={
                                    "preserved_published_tree": pub_loc,
                                    "location_verified": pub_ver,
                                },
                            ) from exc
                    else:
                        stage_orig_id = (stage_st.st_dev, stage_st.st_ino)
                        exp_root_id = posix_initial_snapshot["."][1:3]

                        def _both_exchange_entries_match(
                            expected_dst_id: tuple[int, int],
                            expected_stage_id: tuple[int, int],
                        ) -> bool:
                            try:
                                st_d_now = os.stat(posix_dst_name, dir_fd=posix_outer_dfd, follow_symlinks=False)
                                st_s_now = os.stat(stage_dir_name, dir_fd=posix_outer_dfd, follow_symlinks=False)
                            except OSError:
                                return False
                            return (
                                stat.S_ISDIR(st_d_now.st_mode)
                                and stat.S_ISDIR(st_s_now.st_mode)
                                and (st_d_now.st_dev, st_d_now.st_ino) == expected_dst_id
                                and (st_s_now.st_dev, st_s_now.st_ino) == expected_stage_id
                            )

                        if not _both_exchange_entries_match(exp_root_id, stage_orig_id):
                            raise ConfigOrArgError("Security refusal: --to or staging directory inode changed concurrently before exchange")
                        _, pre_snap = _posix_scan_and_optionally_clone_dfd(
                            posix_existing_dst_dfd,
                            src_root_id=src_root_id_c,
                            clone_into_dfd=None,
                        )
                        if pre_snap != posix_initial_snapshot:
                            raise ConfigOrArgError("Safety refusal: concurrent modification detected in --to before exchange")

                        _posix_renameat_atomic(posix_outer_dfd, stage_dir_name, posix_dst_name, exchange=True)
                        # CRITICAL INVARIANT: Once `stage_orig_id` has been externally published via exchange,
                        # NEVER recursively delete EITHER `exp_root_id` OR `stage_orig_id` (even after rollback!) so user edits can NEVER be lost!
                        cleanup_stage_entry = False
                        identity_mismatch_after_swap = False
                        try:
                            if not _both_exchange_entries_match(stage_orig_id, exp_root_id):
                                identity_mismatch_after_swap = True
                                raise ConfigOrArgError("post-exchange directory inodes do not match expected swap pair")
                            _posix_verify_outer_chain_intact(posix_chain)
                            _, post_old_snap = _posix_scan_and_optionally_clone_dfd(
                                posix_existing_dst_dfd,
                                src_root_id=src_root_id_c,
                                clone_into_dfd=None,
                            )
                            if post_old_snap != posix_initial_snapshot:
                                raise ConfigOrArgError(
                                    "Safety refusal: concurrent modification detected in --to during atomic exchange"
                                )
                        except BaseException as exc:
                            if identity_mismatch_after_swap or not _both_exchange_entries_match(stage_orig_id, exp_root_id):
                                prev_loc, prev_ver = _describe_outer_slot(
                                    stage_dir_name,
                                    verify_dfd=posix_outer_dfd,
                                    verify_entry=stage_dir_name,
                                    expected_id=exp_root_id,
                                )
                                new_loc, new_ver = _describe_outer_slot(
                                    posix_dst_name,
                                    verify_dfd=posix_outer_dfd,
                                    verify_entry=posix_dst_name,
                                    expected_id=stage_orig_id,
                                )
                                raise ConfigOrArgError(
                                    f"Security refusal: post-exchange verification failed and directory identities changed ({exc}); "
                                    f"both trees preserved without rollback (previous tree: {prev_loc} [verified={prev_ver}], "
                                    f"published tree: {new_loc} [verified={new_ver}])",
                                    details={
                                        "retained_previous_tree": prev_loc,
                                        "retained_previous_tree_verified": prev_ver,
                                        "preserved_published_tree": new_loc,
                                        "preserved_published_tree_verified": new_ver,
                                        "location_verified": prev_ver and new_ver,
                                    },
                                ) from exc
                            try:
                                _posix_renameat_atomic(posix_outer_dfd, stage_dir_name, posix_dst_name, exchange=True)
                            except Exception as rb_exc:
                                prev_loc, prev_ver = _describe_outer_slot(
                                    stage_dir_name,
                                    verify_dfd=posix_outer_dfd,
                                    verify_entry=stage_dir_name,
                                    expected_id=exp_root_id,
                                )
                                new_loc, new_ver = _describe_outer_slot(
                                    posix_dst_name,
                                    verify_dfd=posix_outer_dfd,
                                    verify_entry=posix_dst_name,
                                    expected_id=stage_orig_id,
                                )
                                raise ConfigOrArgError(
                                    f"Safety refusal: verification failed ({exc}) and rollback exchange failed ({rb_exc}); "
                                    f"both trees preserved (previous tree: {prev_loc} [verified={prev_ver}], "
                                    f"published tree: {new_loc} [verified={new_ver}])",
                                    details={
                                        "retained_previous_tree": prev_loc,
                                        "retained_previous_tree_verified": prev_ver,
                                        "preserved_published_tree": new_loc,
                                        "preserved_published_tree_verified": new_ver,
                                        "location_verified": prev_ver and new_ver,
                                    },
                                ) from exc
                            # Rollback exchange executed: re-verify BOTH slot identities AND parent chain before reporting paths!
                            rest_loc, rest_ver = _describe_outer_slot(
                                posix_dst_name,
                                verify_dfd=posix_outer_dfd,
                                verify_entry=posix_dst_name,
                                expected_id=exp_root_id,
                            )
                            pub_loc, pub_ver = _describe_outer_slot(
                                stage_dir_name,
                                verify_dfd=posix_outer_dfd,
                                verify_entry=stage_dir_name,
                                expected_id=stage_orig_id,
                            )
                            all_ver = rest_ver and pub_ver
                            raise ConfigOrArgError(
                                f"{exc} (rolled back --to: restored_target={rest_loc} [verified={rest_ver}], "
                                f"preserved_published_tree={pub_loc} [verified={pub_ver}])",
                                details={
                                    "restored_target": rest_loc,
                                    "restored_target_verified": rest_ver,
                                    "retained_previous_tree": rest_loc,
                                    "retained_previous_tree_verified": rest_ver,
                                    "preserved_published_tree": pub_loc,
                                    "preserved_published_tree_verified": pub_ver,
                                    "location_verified": all_ver,
                                },
                            ) from exc
                        else:
                            # Archive swapped-out pre-migration tree intact into `<new_dst>/@local/backups/pre-migrate-tree-<ts>`;
                            # EVERY exception (including ConfigOrArgError from native rename or post-archive chain check!) enriches recovery details!
                            loc_bkp_dfd: int | None = None
                            bkp_sub_dfd: int | None = None
                            loc_bkp_id: tuple[int, int] | None = None
                            bkp_sub_id: tuple[int, int] | None = None
                            archived_ok = False
                            bkp_tree_name = f"pre-migrate-tree-{ts}"
                            try:
                                loc_bkp_dfd = os.open("@local", o_dir_flags, dir_fd=stage_dfd)
                                st_lb = os.fstat(loc_bkp_dfd)
                                loc_bkp_id = (st_lb.st_dev, st_lb.st_ino)
                                bkp_sub_dfd = os.open("backups", o_dir_flags, dir_fd=loc_bkp_dfd)
                                st_bs = os.fstat(bkp_sub_dfd)
                                bkp_sub_id = (st_bs.st_dev, st_bs.st_ino)
                                bkp_idx = 2
                                while True:
                                    try:
                                        os.stat(bkp_tree_name, dir_fd=bkp_sub_dfd, follow_symlinks=False)
                                        bkp_tree_name = f"pre-migrate-tree-{ts}-{bkp_idx}"
                                        bkp_idx += 1
                                    except FileNotFoundError:
                                        break
                                if not _both_exchange_entries_match(stage_orig_id, exp_root_id):
                                    raise ConfigOrArgError("target or swapped-out directory identity changed before backup archiving")
                                if not _verify_hops_from_outer(
                                    [
                                        (posix_outer_dfd, posix_dst_name, stage_orig_id),
                                        (stage_dfd, "@local", loc_bkp_id),
                                        (loc_bkp_dfd, "backups", bkp_sub_id),
                                    ]
                                ):
                                    raise ConfigOrArgError("@local/backups directory chain changed before backup archiving")
                                _posix_renameat_atomic(
                                    posix_outer_dfd,
                                    stage_dir_name,
                                    bkp_tree_name,
                                    dst_dfd=bkp_sub_dfd,
                                    exchange=False,
                                )
                                archived_ok = True
                                try:
                                    os.fsync(bkp_sub_dfd)
                                except OSError:
                                    pass
                                archive_full_hops = [
                                    (posix_outer_dfd, posix_dst_name, stage_orig_id),
                                    (stage_dfd, "@local", loc_bkp_id),
                                    (loc_bkp_dfd, "backups", bkp_sub_id),
                                    (bkp_sub_dfd, bkp_tree_name, exp_root_id),
                                ]
                                if not _verify_hops_from_outer(archive_full_hops):
                                    raise ConfigOrArgError(
                                        "--to/@local/backups archive path chain changed concurrently after backup archiving"
                                    )
                                posix_retained_prev_tree = f"@local/backups/{bkp_tree_name}"
                            except BaseException as arc_exc:
                                if (
                                    archived_ok
                                    and loc_bkp_dfd is not None
                                    and bkp_sub_dfd is not None
                                    and loc_bkp_id is not None
                                    and bkp_sub_id is not None
                                ):
                                    prev_loc, prev_ver = _describe_outer_hops(
                                        f"{posix_dst_name}/@local/backups/{bkp_tree_name}",
                                        [
                                            (posix_outer_dfd, posix_dst_name, stage_orig_id),
                                            (stage_dfd, "@local", loc_bkp_id),
                                            (loc_bkp_dfd, "backups", bkp_sub_id),
                                            (bkp_sub_dfd, bkp_tree_name, exp_root_id),
                                        ],
                                    )
                                else:
                                    prev_loc, prev_ver = _describe_outer_slot(
                                        stage_dir_name,
                                        verify_dfd=posix_outer_dfd,
                                        verify_entry=stage_dir_name,
                                        expected_id=exp_root_id,
                                    )
                                tgt_loc, tgt_ver = _describe_outer_slot(
                                    posix_dst_name,
                                    verify_dfd=posix_outer_dfd,
                                    verify_entry=posix_dst_name,
                                    expected_id=stage_orig_id,
                                )
                                raise ConfigOrArgError(
                                    f"Safety refusal: post-exchange backup archiving/verification failed ({arc_exc}); "
                                    f"both trees preserved (retained_previous_tree={prev_loc} [verified={prev_ver}], "
                                    f"target={tgt_loc} [verified={tgt_ver}])",
                                    details={
                                        "target": tgt_loc,
                                        "target_verified": tgt_ver,
                                        "retained_previous_tree": prev_loc,
                                        "retained_previous_tree_verified": prev_ver,
                                        "location_verified": prev_ver and tgt_ver,
                                    },
                                ) from arc_exc
                            finally:
                                if bkp_sub_dfd is not None:
                                    try:
                                        os.close(bkp_sub_dfd)
                                    except OSError:
                                        pass
                                if loc_bkp_dfd is not None:
                                    try:
                                        os.close(loc_bkp_dfd)
                                    except OSError:
                                        pass

                    try:
                        os.fsync(posix_outer_dfd)
                    except OSError:
                        pass
                finally:
                    try:
                        os.close(stage_dfd)
                    except OSError:
                        pass
                    if posix_existing_dst_dfd is not None:
                        try:
                            os.close(posix_existing_dst_dfd)
                        except OSError:
                            pass
                        posix_existing_dst_dfd = None
                    if cleanup_stage_entry:
                        _posix_rmtree_at(posix_outer_dfd, stage_dir_name, expected_id=stage_id)
                    if posix_lock_fd is not None:
                        try:
                            fcntl.flock(posix_lock_fd, fcntl.LOCK_UN)
                        except OSError:
                            pass
                        try:
                            os.close(posix_lock_fd)
                        except OSError:
                            pass
                        posix_lock_fd = None

        return {
            "ok": True,
            "dry_run": not apply,
            "applied": apply,
            "source": str(src_root),
            "target": str(dst_root),
            "migrated_pages": len(planned_md),
            "migrated_assets": len(planned_assets),
            "skipped_noise_count": len(skipped_noise),
            "skipped_noise_sample": skipped_noise[:30],
            "collisions_count": len(collisions),
            "collisions": collisions,
            "wikilinks_converted": total_wikilinks_converted,
            "markdown_links_updated": total_md_links_updated,
            "ad_codeblocks_converted": total_ad_converted,
            "unresolved_wikilinks_count": len(unresolved_only),
            "unresolved_wikilinks": unresolved_only[:50],
            "ambiguous_wikilinks_count": len(ambiguous_only),
            "ambiguous_wikilinks": ambiguous_only[:50],
            "retained_previous_tree": posix_retained_prev_tree,
            "redirects": redirect_map,
        }
    finally:
        if posix_lock_fd is not None:
            try:
                fcntl.flock(posix_lock_fd, fcntl.LOCK_UN)
            except OSError:
                pass
            try:
                os.close(posix_lock_fd)
            except OSError:
                pass
        if posix_existing_dst_dfd is not None:
            try:
                os.close(posix_existing_dst_dfd)
            except OSError:
                pass
        for d_fd, _, _ in reversed(posix_chain):
            try:
                os.close(d_fd)
            except OSError:
                pass
