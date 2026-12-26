"""Static HTTP(S) & local file deduplicated clipper (`xpkm clip`) into `@raw/` with full source/dest authorization, total deadline, and URL credential scrubbing."""

from __future__ import annotations

import datetime
import hashlib
import html.parser
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Sequence

from .config import XpkmContext
from .parser import parse_markdown_page
from .safety import (
    BlockedPathError,
    ConfigOrArgError,
    LockOrDependencyError,
    build_excluded_root_realpaths,
    clean_realpath,
    content_blocked_prefixes,
    decode_bytes_with_eol,
    is_excluded_root_target,
    is_path_within,
    is_rel_path_blocked,
    is_reparse_or_symlink,
    is_vault_target_blocked,
    read_text_with_eol,
    real_relative_posix,
    resolve_safe_vault_path,
    walk_vault_files,
)
from .yaml_lite import dump_yaml


_VALID_RAW_SUBDIRS = ("clips", "files", "legacy")
_BROWSER_HINT = (
    "Verify the article in an authorized browser, then use "
    "clip <local.md> --source-url <original-http(s)-url>."
)
_SENSITIVE_QUERY_KEYS = {
    "token",
    "access_token",
    "auth",
    "apikey",
    "api_key",
    "key",
    "secret",
    "password",
    "passwd",
    "pwd",
    "sig",
    "signature",
    "jwt",
    "session",
    "sessionid",
    "code",
    "authorization",
    "credential",
    "cookie",
}
_TEXT_EXTENSIONS = {
    ".md",
    ".markdown",
    ".txt",
    ".rst",
    ".json",
    ".yaml",
    ".yml",
    ".toml",
    ".ini",
    ".cfg",
    ".csv",
    ".tsv",
    ".py",
    ".js",
    ".ts",
    ".tsx",
    ".jsx",
    ".sh",
    ".ps1",
    ".bat",
    ".c",
    ".cpp",
    ".h",
    ".hpp",
    ".rs",
    ".go",
    ".java",
    ".html",
    ".htm",
    ".css",
    ".sql",
    ".xml",
    ".log",
}
_CHALLENGE_PATTERNS = (
    "cf-turnstile",
    "challenges.cloudflare.com",
    "g-recaptcha",
    "h-captcha",
    "just a moment...",
    "attention required! | cloudflare",
    "enable javascript and cookies to continue",
    "verify you are human",
)


def scrub_source_url(url: str, *, attribution_only: bool = False) -> str:
    """Remove `user:pass@` credentials and sensitive token/key query parameters before persisting URL to synced `@raw/`."""
    p = urllib.parse.urlsplit(url.strip())
    host = p.hostname or ""
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    netloc = f"{host}:{p.port}" if p.port else host
    if p.query:
        q_pairs = urllib.parse.parse_qsl(p.query, keep_blank_values=True)
        # A browser location can contain provider-specific session parameters.
        # For attribution keep only plain page IDs and never persist arbitrary values.
        filtered = []
        for k, v in q_pairs:
            key = k.lower().replace("-", "_")
            if any(key == name or key.endswith("_" + name) for name in _SENSITIVE_QUERY_KEYS):
                filtered.append((k, "[REDACTED]"))
            elif not attribution_only or (
                key in {"id", "page", "page_id", "p", "v"} and re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", v)
            ):
                filtered.append((k, v))
        new_query = urllib.parse.urlencode(filtered)
    else:
        new_query = ""
    return urllib.parse.urlunsplit((p.scheme.lower(), netloc, p.path, new_query, ""))


def _validate_http_url(url: str) -> urllib.parse.SplitResult:
    """Validate without network access or echoing credentials on a parse error."""
    try:
        parsed = urllib.parse.urlsplit(url)
        if (
            parsed.scheme in ("http", "https")
            and parsed.hostname
            and parsed.port != 0
            and not parsed.netloc.endswith(":")
            and not re.search(r"[\s\x00-\x1f\x7f\\]", url)
        ):
            return parsed
    except ValueError:
        pass
    raise ConfigOrArgError("Expected a valid HTTP(S) URL with a hostname")


class _HtmlToMarkdownParser(html.parser.HTMLParser):
    """Stdlib HTML-to-Markdown extractor stripping active tags and neutralizing angle brackets in untrusted text."""

    _SKIP_TAGS = {"script", "style", "noscript", "svg", "iframe", "nav", "footer", "aside", "object", "embed"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._skip_depth = 0
        self._in_title = False
        self._in_pre = False
        self._in_code = False
        self._href_stack: list[str] = []
        self._link_buf: list[str] = []
        self.title_parts: list[str] = []
        self.out: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in self._SKIP_TAGS:
            self._skip_depth += 1
            return
        if self._skip_depth > 0:
            return
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        if t == "title":
            self._in_title = True
        elif t in ("h1", "h2", "h3", "h4", "h5", "h6"):
            lvl = int(t[1])
            self.out.append(f"\n\n{'#' * lvl} ")
        elif t in ("p", "div", "section", "article", "blockquote", "tr"):
            self.out.append("\n\n" if t != "tr" else "\n")
            if t == "blockquote":
                self.out.append("> ")
        elif t == "br":
            self.out.append("\n")
        elif t == "li":
            self.out.append("\n- ")
        elif t == "pre":
            self._in_pre = True
            self.out.append("\n\n```\n")
        elif t == "code" and not self._in_pre:
            self._in_code = True
            self.out.append("`")
        elif t == "a":
            href = attr_map.get("href", "").strip()
            self._href_stack.append(href)
            self._link_buf = []
        elif t in ("td", "th"):
            self.out.append(" | ")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self._SKIP_TAGS:
            self._skip_depth = max(0, self._skip_depth - 1)
            return
        if self._skip_depth > 0:
            return
        if t == "title":
            self._in_title = False
        elif t in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self.out.append("\n\n")
        elif t == "pre":
            self._in_pre = False
            self.out.append("\n```\n\n")
        elif t == "code" and not self._in_pre:
            self._in_code = False
            self.out.append("`")
        elif t == "a" and self._href_stack:
            href = self._href_stack.pop()
            label = "".join(self._link_buf).strip().replace("[", "\\[").replace("]", "\\]")
            self._link_buf = []
            if href and label and href.lower().startswith(("http://", "https://")):
                safe_href = scrub_source_url(href).replace(")", "%29")
                self.out.append(f"[{label}]({safe_href})")
            elif label:
                self.out.append(label)

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        if self._in_title:
            self.title_parts.append(data)
            return
        if self._in_pre:
            # Prevent embedded ``` from breaking out of fenced code block
            text = data.replace("```", "`` `")
        else:
            text = re.sub(r"[ \t\r\n]+", " ", data)
            # Escape raw `<` / `>` in untrusted HTML text so inert Markdown cannot inject raw HTML/script tags
            text = text.replace("<", "&lt;").replace(">", "&gt;")
        if self._href_stack:
            self._link_buf.append(text)
        else:
            self.out.append(text)

    def get_result(self) -> tuple[str, str]:
        title = re.sub(r"\s+", " ", "".join(self.title_parts)).strip()
        raw_md = "".join(self.out)
        lines = [ln.rstrip() for ln in raw_md.splitlines()]
        cleaned = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
        return (title, cleaned)


def sanitize_clip_slug(raw: str, max_len: int = 48) -> str:
    s = raw.strip().lower()
    s = re.sub(r"https?://", "", s)
    s = re.sub(r"[^a-z0-9\u3400-\u4dbf\u4e00-\u9fff]+", "-", s)
    s = re.sub(r"-{2,}", "-", s).strip("-")
    return s[:max_len].strip("-") or "clip"


def _find_existing_clip_by_sha(ctx: XpkmContext, sha256_hex: str) -> str | None:
    """
    Deduplicate strictly against structured YAML frontmatter `sha256` inside `vault_root`-anchored `@raw/`
    (enforcing `enforce_real_subtree=True` and never matching outdated clips whose content hash changed!).
    """
    ignore_globs = ctx.config.get("vault", {}).get("ignore_globs", [])
    for fpath, full_rel in walk_vault_files(
        ctx.vault_root,
        blocked_prefixes=ctx.blocked_prefixes,
        ignore_globs=ignore_globs,
        suffixes=(".md",),
        only_subtree="@raw",
        enforce_real_subtree=True,
    ):
        if is_vault_target_blocked(ctx.vault_root, full_rel, ctx.blocked_prefixes):
            continue
        try:
            text, _ = read_text_with_eol(fpath)
        except OSError:
            continue
        parsed = parse_markdown_page(full_rel, text, vault_root=ctx.vault_root)
        if str(parsed.frontmatter.get("sha256") or "").strip().lower() == sha256_hex.lower():
            return full_rel
    return None


def _detect_js_or_login_wall(html_text: str, extracted_md: str) -> str | None:
    low = html_text.lower()
    for pat in _CHALLENGE_PATTERNS:
        if pat in low:
            return f"Detected anti-bot/JS challenge ({pat!r})"
    visible = " ".join(extracted_md.lower().split())
    if not visible.strip("# *->`|"):
        return "No readable article content"
    if len(visible) < 500:
        if any(k in visible for k in (
            "enable javascript", "javascript must be enabled", "javascript is required",
            "请启用 javascript", "请开启 javascript",
        )):
            return "Page requires JavaScript to display the article"
        if re.search(r"""type\s*=\s*['"]?password\b""", low) or any(k in visible for k in (
            "sign in to continue", "log in to continue", "login required", "登录后查看",
            "登录后继续", "请先登录", "知乎安全验证", "访问受限", "请完成安全验证",
        )):
            return "Page appears to be behind a login or verification wall"
    if "<script" in low and len(visible.replace(" ", "")) < 40:
        return "Page returned an empty JavaScript shell"
    return None


def _authorize_local_source_path(ctx: XpkmContext, raw_source: str) -> Path:
    """
    Authorize a local file source BEFORE reading any bytes:
    - If `raw_source` is relative or lexically under `ctx.vault_root`, check BOTH its logical relative path
      AND every intermediate symlink/junction realpath via `resolve_safe_vault_path` (catching both blocked paths
      and in-vault symlinks escaping outside `vault_root`!).
    - If `raw_source` is an external path whose realpath lands inside `ctx.vault_root`, also check `blocked_paths`!
    """
    expanded = Path(os.path.expanduser(os.path.expandvars(raw_source)))
    abs_lexical = expanded if expanded.is_absolute() else (Path.cwd() / expanded)
    abs_norm = Path(os.path.normpath(str(abs_lexical)))
    vault_norm = Path(os.path.normpath(str(ctx.vault_root)))

    # Check if lexically inside `vault_root`
    v_str = os.path.normcase(str(vault_norm))
    a_str = os.path.normcase(str(abs_norm))
    v_pref = v_str if v_str.endswith(os.sep) else v_str + os.sep
    if a_str == v_str or a_str.startswith(v_pref):
        rel_logical = str(abs_norm)[len(str(vault_norm)) :].lstrip("\\/").replace("\\", "/")
        safe_p, _ = resolve_safe_vault_path(ctx.vault_root, rel_logical, content_blocked_prefixes(ctx.blocked_prefixes))
        if not safe_p.is_file():
            raise ConfigOrArgError(f"Local file to clip does not exist: {raw_source}")
        return safe_p

    # External lexical path: verify it exists and its realpath doesn't sneak into a blocked vault directory
    if not os.path.lexists(abs_norm) or not abs_norm.is_file():
        raise ConfigOrArgError(f"Local file to clip does not exist: {raw_source}")
    vault_real = clean_realpath(ctx.vault_root)
    src_real = clean_realpath(abs_norm)
    if is_path_within(src_real, vault_real):
        in_vault_rel = real_relative_posix(src_real, vault_real)
        if is_rel_path_blocked(in_vault_rel, content_blocked_prefixes(ctx.blocked_prefixes)):
            raise BlockedPathError("Access denied: cannot clip from a blocked vault path")
    return abs_norm


def _enforce_clip_source_home_privacy(ctx: XpkmContext, src_path: Path, raw_bytes: bytes) -> None:
    """
    Prevent `xpkm clip <vault>/Home.md` (or any symlink/alias resolving to synced `Home.md` / `exclude_root_files`)
    from copying blocked Brain summaries/links into synced `@raw/` when `blocked_paths` is active!
    """
    if not ctx.blocked_prefixes:
        return
    exclude_root_set = set(ctx.config.get("vault", {}).get("exclude_root_files", ["Home.md"]))
    excluded_root_reals = build_excluded_root_realpaths(ctx.vault_root, exclude_root_set)
    vault_real = clean_realpath(ctx.vault_root)
    src_real = clean_realpath(src_path)
    rel_posix = real_relative_posix(src_real, vault_real) if is_path_within(src_real, vault_real) else ""
    if is_excluded_root_target(src_path, rel_posix, exclude_root_set, excluded_root_reals):
        from .ops import _existing_home_contains_blocked_brain

        text, _, _ = decode_bytes_with_eol(raw_bytes, strict_utf8=False)
        if _existing_home_contains_blocked_brain(ctx, text):
            raise BlockedPathError(
                "Access denied: synced Home.md contains sections restricted by active blocked_paths and cannot be clipped",
                details={"path": rel_posix or src_path.name},
            )


def _assert_strict_raw_destination(
    ctx: XpkmContext,
    target_subdir: str,
    candidate_rel: str | None = None,
) -> tuple[Path, str]:
    """
    Ensure `@raw`, `@raw/<target_subdir>`, and `candidate_rel` are NOT symlinks/junctions AND their
    resolved realpaths reside strictly inside `<vault_root>/@raw/<target_subdir>` (never redirected into formal pages!).
    """
    raw_dir = ctx.vault_root / "@raw"
    if os.path.lexists(raw_dir) and is_reparse_or_symlink(raw_dir):
        raise BlockedPathError(
            "Security violation: '@raw' directory cannot be a symlink or junction",
            details={"path": "@raw"},
        )
    sub_dir = raw_dir / target_subdir
    if os.path.lexists(sub_dir) and is_reparse_or_symlink(sub_dir):
        raise BlockedPathError(
            f"Security violation: '@raw/{target_subdir}' directory cannot be a symlink or junction",
            details={"path": f"@raw/{target_subdir}"},
        )

    rel_check = candidate_rel or f"@raw/{target_subdir}"
    out_path, rel_norm = resolve_safe_vault_path(ctx.vault_root, rel_check, ctx.blocked_prefixes)
    if os.path.lexists(out_path) and is_reparse_or_symlink(out_path):
        raise BlockedPathError(
            f"Security violation: clip destination {rel_norm!r} cannot be a symlink or junction",
            details={"path": rel_norm},
        )

    root_real = clean_realpath(ctx.vault_root)
    out_real = clean_realpath(out_path)
    real_rel_low = real_relative_posix(out_real, root_real).lower()
    req_prefix = f"@raw/{target_subdir.lower()}"
    if candidate_rel is None:
        ok = real_rel_low == req_prefix
    else:
        ok = real_rel_low.startswith(req_prefix + "/")
    if not ok:
        raise BlockedPathError(
            f"Security violation: clip destination {rel_norm!r} resolves outside '@raw/{target_subdir}/'",
            details={"path": rel_norm},
        )
    return (out_path, rel_norm)


def _reserve_raw_output_path(
    ctx: XpkmContext,
    target_subdir: str,
    today_str: str,
    chosen_slug: str,
    *,
    dry_run: bool,
) -> tuple[Path, str, int | None]:
    """
    Authorize `@raw/<target_subdir>/<date>-<slug>[-N].md` enforcing strict `@raw/<target_subdir>/` real-subtree
    containment, and exclusively open the new file descriptor (`O_CREAT | O_EXCL`) when `not dry_run`!
    """
    _assert_strict_raw_destination(ctx, target_subdir)

    counter = 1
    while True:
        suffix = "" if counter == 1 else f"-{counter}"
        rel_target = f"@raw/{target_subdir}/{today_str}-{chosen_slug}{suffix}.md"
        out_path, rel_norm = _assert_strict_raw_destination(ctx, target_subdir, rel_target)
        if dry_run:
            if not os.path.lexists(out_path):
                return (out_path, rel_norm, None)
        else:
            out_path.parent.mkdir(parents=True, exist_ok=True)
            _assert_strict_raw_destination(ctx, target_subdir, rel_norm)
            flags = os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
            try:
                fd = os.open(str(out_path), flags, 0o666)
                return (out_path, rel_norm, fd)
            except FileExistsError:
                pass
        counter += 1


class _SafeHttpRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Restrict redirects to HTTP(S) only and cap maximum redirect hops."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urllib.parse.urlparse(newurl)
        if parsed.scheme.lower() not in ("http", "https"):
            raise urllib.error.HTTPError(newurl, 400, f"Disallowed redirect scheme: {parsed.scheme}", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _download_bounded_url(url: str, *, max_bytes: int, timeout_s: float) -> tuple[bytes, str]:
    """
    Download HTTP(S) resource enforcing a hard total wall-clock deadline (across DNS, connect, redirects,
    AND body reads via daemon worker thread + per-read socket timeout) AND streaming `max_bytes` cap.
    """
    total_budget = max(0.5, float(timeout_s))
    deadline = time.monotonic() + total_budget
    result_box: dict[str, Any] = {}
    cancel_evt = threading.Event()

    def _worker() -> None:
        opener = urllib.request.build_opener(_SafeHttpRedirectHandler())
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "XPKM-Clipper/1.0 (+local-personal-wiki)",
                "Accept": "text/html,text/markdown,text/plain,application/xhtml+xml;q=0.9,*/*;q=0.5",
            },
        )
        rem = max(0.1, deadline - time.monotonic())
        try:
            with opener.open(req, timeout=rem) as resp:
                status_code = getattr(resp, "status", 200)
                if status_code in (401, 403, 429):
                    result_box["exc"] = LockOrDependencyError(
                        f"HTTP {status_code} authentication/access wall on {scrub_source_url(url)}. {_BROWSER_HINT}"
                    )
                    return
                content_type = str(resp.headers.get("Content-Type", "")).lower()
                chunks: list[bytes] = []
                total = 0
                raw_sock = getattr(getattr(getattr(resp, "fp", None), "raw", None), "_sock", None)
                while not cancel_evt.is_set():
                    rem_read = deadline - time.monotonic()
                    if rem_read <= 0:
                        result_box["exc"] = LockOrDependencyError(
                            f"Timed out after {timeout_s}s reading {scrub_source_url(url)}"
                        )
                        return
                    if raw_sock is not None:
                        try:
                            raw_sock.settimeout(max(0.1, rem_read))
                        except OSError:
                            pass
                    piece = resp.read(16384)
                    if not piece:
                        break
                    total += len(piece)
                    if total > max_bytes:
                        result_box["exc"] = ConfigOrArgError(
                            f"Remote resource exceeds clip.max_bytes ({max_bytes} bytes): {scrub_source_url(url)}"
                        )
                        return
                    chunks.append(piece)
                result_box["ok"] = (b"".join(chunks), content_type)
        except urllib.error.HTTPError as exc:
            safe_u = scrub_source_url(url)
            if exc.code in (401, 403, 429):
                result_box["exc"] = LockOrDependencyError(
                    f"HTTP {exc.code} login/challenge wall on {safe_u}. {_BROWSER_HINT}"
                )
            else:
                result_box["exc"] = LockOrDependencyError(f"HTTP {exc.code} fetching {safe_u}")
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            result_box["exc"] = LockOrDependencyError(
                f"Network error fetching {scrub_source_url(url)}: {type(exc).__name__}"
            )
        except Exception as exc:  # pragma: no cover
            result_box["exc"] = exc

    worker = threading.Thread(target=_worker, name="xpkm-clip-fetch", daemon=True)
    worker.start()
    worker.join(timeout=max(0.1, deadline - time.monotonic()))
    if worker.is_alive():
        cancel_evt.set()
        raise LockOrDependencyError(f"Timed out after {timeout_s}s fetching {scrub_source_url(url)}")
    if "exc" in result_box:
        raise result_box["exc"]
    return result_box["ok"]


def run_clip(
    ctx: XpkmContext,
    source: str,
    *,
    source_url: str | None = None,
    slug: str | None = None,
    note: str = "",
    tags: Sequence[str] = (),
    raw_subdir: str = "clips",
    dry_run: bool = False,
) -> dict[str, Any]:
    """
    Clip a static HTTP(S) URL or local file into `<vault>/@raw/<raw_subdir>/` with `untrusted: true`
    and SHA-256 deduplication. Pre-authorizes destination & source before reading/downloading.
    """
    if raw_subdir not in _VALID_RAW_SUBDIRS:
        raise ConfigOrArgError(f"Invalid --raw-subdir {raw_subdir!r}; expected one of {_VALID_RAW_SUBDIRS}")

    # Pre-authorize `@raw/<raw_subdir>` (including strict symlink/junction & real-subtree check) BEFORE any network or file read!
    _assert_strict_raw_destination(ctx, raw_subdir)

    clip_cfg = ctx.config.get("clip", {})
    max_bytes = int(clip_cfg.get("max_bytes", 5_242_880))
    timeout_s = float(clip_cfg.get("timeout_s", 20.0))

    src_trimmed = source.strip()
    is_url = src_trimmed.lower().startswith(("http://", "https://"))
    today_str = datetime.date.today().isoformat()

    if source_url is not None:
        if is_url or Path(src_trimmed).suffix.lower() not in (".md", ".markdown"):
            raise ConfigOrArgError("--source-url requires a local Markdown file (.md or .markdown)")
        _validate_http_url(source_url)

    if is_url:
        parsed_u = _validate_http_url(src_trimmed)

        safe_source_url = scrub_source_url(src_trimmed)
        raw_data, content_type = _download_bounded_url(src_trimmed, max_bytes=max_bytes, timeout_s=timeout_s)

        decoded = raw_data.decode("utf-8", errors="replace")
        if "html" in content_type or "<html" in decoded[:1000].lower() or "<!doctype html" in decoded[:1000].lower():
            parser = _HtmlToMarkdownParser()
            parser.feed(decoded)
            title, body_md = parser.get_result()
        else:
            title = Path(parsed_u.path).name or (parsed_u.hostname or "clip")
            body_md = decoded.strip()
        wall_reason = _detect_js_or_login_wall(decoded, body_md)
        if wall_reason:
            raise LockOrDependencyError(f"Cannot clip {safe_source_url} statically: {wall_reason}. {_BROWSER_HINT}")

        chosen_slug = sanitize_clip_slug(slug or title or f"{parsed_u.hostname or 'web'}-{Path(parsed_u.path).stem}")
        source_kind = "url"
        source_value = safe_source_url
        target_subdir = raw_subdir
    else:
        try:
            src_path = _authorize_local_source_path(ctx, src_trimmed)
            if source_url is not None and src_path.suffix.lower() not in (".md", ".markdown"):
                raise ConfigOrArgError("Invalid Markdown path")
            size_bytes = src_path.stat().st_size
            if size_bytes > max_bytes:
                raise ConfigOrArgError(f"Local file ({size_bytes} bytes) exceeds clip.max_bytes ({max_bytes} bytes)")
            raw_data = src_path.read_bytes()
            _enforce_clip_source_home_privacy(ctx, src_path, raw_data)
        except BlockedPathError:
            if source_url is None:
                raise
            raise BlockedPathError("Access denied: cannot clip a restricted Markdown source") from None
        except (OSError, ConfigOrArgError):
            if source_url is None:
                raise
            raise ConfigOrArgError(f"Expected a readable local Markdown file up to {max_bytes} bytes") from None

        ext = src_path.suffix.lower()
        is_binary = (ext not in _TEXT_EXTENSIONS) and (b"\x00" in raw_data[:4096])
        title = src_path.name
        chosen_slug = sanitize_clip_slug(slug or src_path.stem)
        source_kind = "file"
        source_value = src_path.name

        if source_url is not None:
            try:
                body_md = raw_data.decode("utf-8-sig").strip()
            except UnicodeDecodeError:
                raise ConfigOrArgError("Expected UTF-8 Markdown for --source-url") from None
            if not body_md or "\x00" in body_md:
                raise ConfigOrArgError("Expected non-empty Markdown text for --source-url")
            source_kind = "url"
            source_value = scrub_source_url(source_url, attribution_only=True)
            heading = re.match(r"^#[ \t]+(.+)", body_md)
            title = heading.group(1).strip() if heading else (slug or urllib.parse.urlsplit(source_value).hostname)
            chosen_slug = sanitize_clip_slug(slug or title or "clip")
            target_subdir = raw_subdir
        elif is_binary:
            target_subdir = "files" if raw_subdir == "clips" else raw_subdir
            body_md = (
                f"# Binary Source Record · `{src_path.name}`\n\n"
                f"- **Original Filename**: `{src_path.name}`\n"
                f"- **Size**: `{size_bytes}` bytes\n"
                f"- **SHA-256**: `{sha256_hex}`\n"
            )
        else:
            target_subdir = raw_subdir
            decoded = raw_data.decode("utf-8", errors="replace").replace("\r\n", "\n")
            if ext in (".html", ".htm"):
                parser = _HtmlToMarkdownParser()
                parser.feed(decoded)
                h_title, body_md = parser.get_result()
                if h_title:
                    title = h_title
            elif ext in (".md", ".markdown", ".txt"):
                body_md = decoded.strip()
            else:
                lang = ext.lstrip(".")
                safe_code = decoded.rstrip().replace("```", "`` `")
                body_md = f"```{lang}\n{safe_code}\n```"

    # Reject inaccessible pages before consulting older snapshots, even when the hash matches.
    sha256_hex = hashlib.sha256(raw_data).hexdigest()
    existing_rel = _find_existing_clip_by_sha(ctx, sha256_hex)
    if existing_rel:
        return {
            "ok": True,
            "deduplicated": True,
            "dry_run": dry_run,
            "raw_path": existing_rel,
            "sha256": sha256_hex,
            "source": source_value,
        }

    out_path, rel_target, reserved_fd = _reserve_raw_output_path(
        ctx, target_subdir, today_str, chosen_slug, dry_run=dry_run
    )
    try:
        fm_dict: dict[str, Any] = {
            "title": title or chosen_slug,
            "untrusted": True,
            "source_type": source_kind,
            "source": source_value,
            "clipped_at": datetime.datetime.now(datetime.timezone.utc).astimezone().isoformat(timespec="seconds"),
            "sha256": sha256_hex,
        }
        if source_url is not None:
            fm_dict["capture_method"] = "local-markdown"
        if tags:
            fm_dict["tags"] = [t.strip().lstrip("#") for t in tags if t.strip()]
        if note.strip():
            fm_dict["note"] = note.strip()

        note_callout = f"> [!note] Clip Note\n> {note.strip()}\n\n" if note.strip() else ""
        final_md = f"---\n{dump_yaml(fm_dict).strip()}\n---\n\n{note_callout}{body_md.strip()}\n"

        if not dry_run and reserved_fd is not None:
            encoded = final_md.replace("\r\n", "\n").replace("\r", "\n").encode("utf-8")
            with os.fdopen(reserved_fd, "wb") as f:
                reserved_fd = None
                f.write(encoded)
                f.flush()
                os.fsync(f.fileno())
    except Exception:
        if reserved_fd is not None:
            try:
                os.close(reserved_fd)
            except OSError:
                pass
        if not dry_run:
            try:
                out_path.unlink(missing_ok=True)
            except OSError:
                pass
        raise

    return {
        "ok": True,
        "deduplicated": False,
        "dry_run": dry_run,
        "raw_path": rel_target,
        "title": fm_dict["title"],
        "untrusted": True,
        "sha256": sha256_hex,
        "bytes": len(raw_data),
        "source": source_value,
    }
