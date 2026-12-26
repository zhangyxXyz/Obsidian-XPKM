"""6-layer privacy & filesystem safety: blocked_paths, symlink/junction escape guard, BOM/EOL preservation, atomic writes, and mutex PID lock."""

from __future__ import annotations

import ctypes
import fnmatch
import hashlib
import json
import os
import platform
import re
import socket
import stat
import tempfile
import time
import uuid
from pathlib import Path
from typing import Iterator, Sequence

if os.name == "nt":
    import msvcrt
else:  # pragma: no cover
    import fcntl


# Unified CLI Exit Codes (Section 7.3):
# 0 = OK
# 1 = Lint / Doctor error
# 2 = Argument / Config / Vault root missing or invalid
# 3 = blocked_paths access denied (or Home.md blocked overwrite refusal)
# 4 = Lock timeout or mandatory service/dependency unavailable
EXIT_OK = 0
EXIT_CHECK_FAILED = 1
EXIT_USAGE_OR_CONFIG = 2
EXIT_BLOCKED_PATH = 3
EXIT_LOCK_OR_DEP = 4


class XpkmError(Exception):
    """Base structured exception carrying an exact CLI exit code."""

    exit_code: int = EXIT_USAGE_OR_CONFIG
    error_code: str = "xpkm_error"

    def __init__(self, message: str, *, exit_code: int | None = None, error_code: str | None = None, details: dict | None = None):
        super().__init__(message)
        if exit_code is not None:
            self.exit_code = exit_code
        if error_code is not None:
            self.error_code = error_code
        self.details = details or {}


class CheckFailedError(XpkmError):
    exit_code = EXIT_CHECK_FAILED
    error_code = "check_failed"


class ConfigOrArgError(XpkmError):
    exit_code = EXIT_USAGE_OR_CONFIG
    error_code = "config_or_arg_error"


class BlockedPathError(XpkmError):
    exit_code = EXIT_BLOCKED_PATH
    error_code = "blocked_path_denied"


class LockOrDependencyError(XpkmError):
    exit_code = EXIT_LOCK_OR_DEP
    error_code = "lock_or_dependency_unavailable"


def clean_realpath(path: Path | str) -> Path:
    """Resolve symlinks and Windows NTFS junctions while normalizing Windows `\\\\?\\` extended prefixes."""
    raw = os.path.realpath(str(path))
    if os.name == "nt":
        if raw.startswith("\\\\?\\UNC\\"):
            raw = "\\\\" + raw[8:]
        elif raw.startswith("\\\\?\\"):
            raw = raw[4:]
    return Path(raw)


def is_path_within(child_real: Path, root_real: Path) -> bool:
    """Case-aware containment check on resolved real paths."""
    c_str = os.path.normcase(os.path.normpath(str(child_real)))
    r_str = os.path.normcase(os.path.normpath(str(root_real)))
    if c_str == r_str:
        return True
    prefix = r_str if r_str.endswith(os.sep) else r_str + os.sep
    return c_str.startswith(prefix)


def real_relative_posix(child_real: Path, root_real: Path) -> str:
    """Return forward-slash relative path from `root_real` to `child_real`, raising ValueError if outside."""
    if not is_path_within(child_real, root_real):
        raise ValueError(f"Path {child_real} escapes vault root {root_real}")
    c_norm = os.path.normpath(str(child_real))
    r_norm = os.path.normpath(str(root_real))
    if os.path.normcase(c_norm) == os.path.normcase(r_norm):
        return ""
    r_prefix_len = len(r_norm) if r_norm.endswith(os.sep) else len(r_norm) + 1
    rel = c_norm[r_prefix_len:].replace("\\", "/").strip("/")
    return rel


def normalize_rel_path(rel: str, *, allow_empty: bool = False) -> str:
    """Normalize a vault-relative path (`\\` -> `/`, collapse `.`, reject `..` escape above root or Windows drive prefix)."""
    s = rel.strip().replace("\\", "/")
    if len(s) >= 2 and s[1] == ":":
        raise ValueError(f"Drive-qualified path is not a valid vault-relative path: {rel!r}")
    while s.startswith("/"):
        s = s[1:]
    parts: list[str] = []
    for seg in s.split("/"):
        if seg in ("", "."):
            continue
        if seg == "..":
            if not parts:
                raise ValueError(f"Relative path escapes vault root via '..': {rel!r}")
            parts.pop()
        else:
            parts.append(seg)
    norm = "/".join(parts)
    if not norm and not allow_empty:
        raise ValueError("Relative path cannot be empty")
    return norm


def normalize_blocked_prefixes(blocked_paths: object) -> list[str]:
    """
    Fail-Closed validation of `vault.blocked_paths`:
    - MUST be an explicit YAML list (`[]` when empty; `null`/`None` or scalar string is rejected so typos never silently disable blocking!).
    - Empty/whitespace-only entries, drive prefixes, or `..` escapes are rejected immediately.
    """
    if not isinstance(blocked_paths, list):
        raise ConfigOrArgError(
            f"Fail-Closed: vault.blocked_paths must be an explicit YAML list (e.g. [] or ['life']), got {type(blocked_paths).__name__}"
        )
    prefixes: list[str] = []
    seen: set[str] = set()
    for entry in blocked_paths:
        if not isinstance(entry, str):
            raise ConfigOrArgError(f"Fail-Closed: non-string entry in vault.blocked_paths: {entry!r}")
        raw = entry.strip()
        if not raw:
            raise ConfigOrArgError("Fail-Closed: empty or whitespace-only entry in vault.blocked_paths is forbidden")
        if ".." in raw.replace("\\", "/").split("/"):
            raise ConfigOrArgError(f"Fail-Closed: '..' segment in vault.blocked_paths entry {entry!r} is forbidden")
        try:
            norm = normalize_rel_path(raw)
        except ValueError as exc:
            raise ConfigOrArgError(f"Fail-Closed: invalid vault.blocked_paths entry {entry!r}: {exc}") from exc
        low = norm.lower()
        if low not in seen:
            seen.add(low)
            prefixes.append(norm)
        # A machine-local rule for a legacy index must protect its replacement
        # after another device changes the synchronized navigation filename.
        if norm.rsplit("/", 1)[-1] == "INDEX.md":
            replacement = norm[:-len("INDEX.md")] + "@INDEX.md"
            if replacement.lower() not in seen:
                seen.add(replacement.lower())
                prefixes.append(replacement)
    return prefixes


def compute_blocked_paths_hash(blocked_prefixes: Sequence[str]) -> str:
    """Invalidate old restricted snapshots when the projection policy changes."""
    canonical = sorted({p.strip().replace("\\", "/").strip("/").lower() for p in blocked_prefixes if p.strip()})
    payload = json.dumps(canonical, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    # A previous engine could have indexed sync history even in a vault with
    # no user-defined blocks. Re-project once on upgrade, reusing safe chunks.
    payload = b"references-sync-v1\n" + payload
    return hashlib.sha256(payload).hexdigest()


def _matches_any_prefix_ci(rel_low: str, prefixes_low: Sequence[str]) -> bool:
    for p in prefixes_low:
        if rel_low == p or rel_low.startswith(p + "/"):
            return True
    return False


def content_blocked_prefixes(blocked_prefixes: Sequence[str]) -> Sequence[str]:
    """Old backups, logs and databases may predate a policy. Never expose them as notes."""
    return (*blocked_prefixes, "@local", "_local") if blocked_prefixes else ()


_SYNC_ARTIFACT = re.compile(
    r"(?:^|/)(?:\.stversions|\.stfolder|(?:\.syncthing\.|~syncthing~)[^/]*\.tmp|[^/]*\.~#\d+)(?=/|$)",
    re.IGNORECASE,
)


def is_rel_path_blocked(rel_path: str, blocked_prefixes: Sequence[str]) -> bool:
    """Protect a logical path and its mirrored raw sources and note attachments."""
    # Historical and temporary copies are never notes. Apply at every depth
    # and before checking whether this device has configured personal exclusions.
    if _SYNC_ARTIFACT.search(rel_path.replace("\\", "/")):
        return True
    if not blocked_prefixes:
        return False
    prefixes_low = [p.strip().replace("\\", "/").strip("/").lower() for p in blocked_prefixes if p.strip()]
    if not prefixes_low:
        return False
    try:
        norm = normalize_rel_path(rel_path, allow_empty=True)
    except ValueError:
        return True
    if not norm:
        return False
    rel_low = norm.lower()
    if _matches_any_prefix_ci(rel_low, prefixes_low):
        return True
    if rel_low.startswith("@attachments/"):
        mirror = rel_low[len("@attachments/"):]
        return _matches_any_prefix_ci(mirror, [p.removesuffix(".md") for p in prefixes_low])
    if rel_low.startswith("@raw/"):
        after_raw = rel_low[5:]
        if _matches_any_prefix_ci(after_raw, prefixes_low):
            return True
        for sub in ("clips/", "files/", "legacy/"):
            if after_raw.startswith(sub):
                if _matches_any_prefix_ci(after_raw[len(sub) :], prefixes_low):
                    return True
    return False


def is_vault_target_blocked(vault_root: Path, rel_path: str, blocked_prefixes: Sequence[str]) -> bool:
    """
    Full logical + component-by-component realpath (`resolve()` / NTFS junction / symlink) check:
    Returns `True` if `rel_path` escapes `vault_root` OR hits `blocked_prefixes` logically or via any symlink/junction!
    """
    try:
        rel_norm = normalize_rel_path(rel_path, allow_empty=False)
    except ValueError:
        return True
    if is_rel_path_blocked(rel_norm, blocked_prefixes):
        return True
    root_real = clean_realpath(vault_root)
    cur = vault_root
    for part in rel_norm.split("/"):
        cur = cur / part
        cur_real = clean_realpath(cur)
        if not is_path_within(cur_real, root_real):
            return True
        real_rel = real_relative_posix(cur_real, root_real)
        if real_rel and is_rel_path_blocked(real_rel, blocked_prefixes):
            return True
    return False


def is_raw_vault_path(vault_root: Path, rel_path: str) -> bool:
    """Return True if `rel_path` is inside `@raw/` EITHER logically OR via resolved symlink/junction realpath."""
    try:
        rel_norm = normalize_rel_path(rel_path, allow_empty=False)
    except ValueError:
        return False
    if rel_norm.lower() == "@raw" or rel_norm.lower().startswith("@raw/"):
        return True
    root_real = clean_realpath(vault_root)
    cur = vault_root
    for part in rel_norm.split("/"):
        cur = cur / part
        cur_real = clean_realpath(cur)
        if not is_path_within(cur_real, root_real):
            return False
        real_rel = real_relative_posix(cur_real, root_real).lower()
        if real_rel == "@raw" or real_rel.startswith("@raw/"):
            return True
    return False


def resolve_safe_vault_path(
    vault_root: Path,
    rel_or_subpath: str,
    blocked_prefixes: Sequence[str] = (),
) -> tuple[Path, str]:
    """
    Resolve `rel_or_subpath` under `vault_root` enforcing:
    1. Lexical `..` check (if lexical normalization lands in `blocked_paths` -> BlockedPathError exit 3; if outside root -> ConfigOrArgError exit 2).
    2. Logical prefix `blocked_paths` check (case-insensitive -> BlockedPathError exit 3).
    3. Component-by-component realpath (`resolve()` / NTFS junction / symlink) containment inside `vault_root` AND realpath `blocked_paths` check -> BlockedPathError exit 3!
    Returns `(resolved_target_path, normalized_logical_rel_path)`.
    """
    raw_clean = rel_or_subpath.strip().replace("\\", "/")
    if os.path.isabs(rel_or_subpath) or (len(raw_clean) >= 2 and raw_clean[1] == ":"):
        root_real = clean_realpath(vault_root)
        cand_real = clean_realpath(Path(rel_or_subpath))
        if not is_path_within(cand_real, root_real):
            raise ConfigOrArgError(f"Path {rel_or_subpath!r} is outside vault root {vault_root}")
        rel_norm = real_relative_posix(cand_real, root_real)
    else:
        try:
            rel_norm = normalize_rel_path(raw_clean)
        except ValueError as exc:
            raise ConfigOrArgError(str(exc)) from exc

    if is_rel_path_blocked(rel_norm, blocked_prefixes):
        raise BlockedPathError(
            f"Access denied: {rel_norm!r} matches blocked_paths",
            details={"path": rel_norm},
        )

    root_real = clean_realpath(vault_root)
    candidate = vault_root / Path(*rel_norm.split("/"))

    cur = vault_root
    for part in rel_norm.split("/"):
        cur = cur / part
        cur_real = clean_realpath(cur)
        if not is_path_within(cur_real, root_real):
            raise BlockedPathError(
                f"Security violation: symlink/junction {rel_norm!r} escapes vault root",
                details={"path": rel_norm},
            )
        real_rel = real_relative_posix(cur_real, root_real)
        if real_rel and is_rel_path_blocked(real_rel, blocked_prefixes):
            raise BlockedPathError(
                f"Access denied: {rel_norm!r} resolves to a blocked path",
                details={"path": rel_norm},
            )

    target_real = clean_realpath(candidate)
    if not is_path_within(target_real, root_real):
        raise BlockedPathError(
            f"Security violation: {rel_norm!r} escapes vault root",
            details={"path": rel_norm},
        )
    target_real_rel = real_relative_posix(target_real, root_real)
    if target_real_rel and is_rel_path_blocked(target_real_rel, blocked_prefixes):
        raise BlockedPathError(
            f"Access denied: {rel_norm!r} resolves to a blocked path",
            details={"path": rel_norm},
        )

    return (candidate, rel_norm)


def matches_ignore_globs(name_or_rel: str, ignore_globs: Sequence[str]) -> bool:
    base = name_or_rel.rsplit("/", 1)[-1]
    for pat in ignore_globs:
        if fnmatch.fnmatchcase(base, pat) or fnmatch.fnmatch(base.lower(), pat.lower()):
            return True
    return False


def is_excluded_dir(rel_dir: str, exclude_dirs: Sequence[str]) -> bool:
    rel_low = rel_dir.strip("/").lower()
    for ex in exclude_dirs:
        ex_low = ex.strip().replace("\\", "/").strip("/").lower()
        if ex_low and (rel_low == ex_low or rel_low.startswith(ex_low + "/")):
            return True
    return False


def build_excluded_root_realpaths(vault_root: Path, exclude_root_files: Sequence[str]) -> set[str]:
    """Resolve normalized realpaths for root-excluded derived files (e.g. `<vault>/Home.md`) so aliases/symlinks cannot re-expose them."""
    out: set[str] = set()
    for name in exclude_root_files:
        clean_name = str(name).strip().strip("/\\")
        if not clean_name:
            continue
        cand = vault_root / clean_name
        if os.path.lexists(cand):
            out.add(os.path.normcase(str(clean_realpath(cand))))
    return out


def is_excluded_root_target(
    fpath: Path,
    rel_posix: str,
    exclude_root_set: set[str],
    excluded_root_reals: set[str],
) -> bool:
    """Return True if `fpath` matches `exclude_root_files` either logically at vault root OR via resolved realpath identity."""
    if "/" not in rel_posix and fpath.name in exclude_root_set:
        return True
    if excluded_root_reals and os.path.normcase(str(clean_realpath(fpath))) in excluded_root_reals:
        return True
    return False


def exact_dir_filenames(directory: Path) -> set[str]:
    """Return exact-case child entry names in `directory` (prevents NTFS case-insensitive `.exists()` false matches)."""
    try:
        return set(os.listdir(directory))
    except OSError:
        return set()


def is_reparse_or_symlink(path: Path) -> bool:
    """Detect symlinks AND Windows NTFS directory junctions / reparse points without following them."""
    try:
        if os.path.islink(path):
            return True
        st = os.lstat(path)
        file_attrs = getattr(st, "st_file_attributes", 0)
        reparse_flag = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
        return bool(file_attrs & reparse_flag)
    except OSError:
        return False


def walk_vault_files(
    vault_root: Path,
    *,
    blocked_prefixes: Sequence[str] = (),
    exclude_dirs: Sequence[str] = (),
    ignore_globs: Sequence[str] = (),
    suffixes: tuple[str, ...] | None = (".md",),
    only_subtree: str | None = None,
    enforce_real_subtree: bool = False,
) -> Iterator[tuple[Path, str]]:
    """
    Safely traverse `vault_root` (optionally restricted to `only_subtree`, e.g. `"@raw"`) yielding `(file_path, logical_rel_posix)`:
    - ALWAYS anchors trust root at `vault_root` (never trusting a redirected subtree root!).
    - When `enforce_real_subtree=True` (used for `@raw` isolation), requires the resolved realpath of `start_dir`
      AND every yielded directory/file to ALSO reside strictly inside `only_subtree` under `vault_root`!
    - Prunes `blocked_paths` (logical + realpath) and `exclude_dirs` before descending.
    """
    blocked_prefixes = content_blocked_prefixes(blocked_prefixes)
    root_real = clean_realpath(vault_root)
    visited_real_dirs: set[str] = set()

    start_dir = vault_root
    start_rel = ""
    required_real_prefix_low = ""
    if only_subtree:
        norm_sub = normalize_rel_path(only_subtree)
        if is_vault_target_blocked(vault_root, norm_sub, blocked_prefixes):
            return
        start_dir = vault_root / Path(*norm_sub.split("/"))
        if not start_dir.is_dir():
            return
        start_real = clean_realpath(start_dir)
        if not is_path_within(start_real, root_real):
            return
        start_real_rel = real_relative_posix(start_real, root_real)
        if start_real_rel and is_rel_path_blocked(start_real_rel, blocked_prefixes):
            return
        if enforce_real_subtree:
            required_real_prefix_low = norm_sub.lower()
            s_low = start_real_rel.lower()
            if s_low != required_real_prefix_low and not s_low.startswith(required_real_prefix_low + "/"):
                return
        start_rel = norm_sub

    def _in_required_real_subtree(real_rel: str) -> bool:
        if not required_real_prefix_low:
            return True
        r_low = real_rel.lower()
        return r_low == required_real_prefix_low or r_low.startswith(required_real_prefix_low + "/")

    def _walk(cur_dir: Path, rel_prefix: str) -> Iterator[tuple[Path, str]]:
        cur_real = clean_realpath(cur_dir)
        if not is_path_within(cur_real, root_real):
            return
        real_rel_dir = real_relative_posix(cur_real, root_real)
        if real_rel_dir and is_rel_path_blocked(real_rel_dir, blocked_prefixes):
            return
        if not _in_required_real_subtree(real_rel_dir):
            return
        real_key = os.path.normcase(str(cur_real))
        if real_key in visited_real_dirs:
            return
        visited_real_dirs.add(real_key)

        try:
            entries = sorted(os.scandir(cur_dir), key=lambda e: e.name.lower())
        except OSError:
            return

        for entry in entries:
            name = entry.name
            rel = f"{rel_prefix}/{name}" if rel_prefix else name
            if matches_ignore_globs(rel, ignore_globs):
                continue
            if is_rel_path_blocked(rel, blocked_prefixes):
                continue
            entry_path = Path(entry.path)
            entry_real = clean_realpath(entry_path)
            if not is_path_within(entry_real, root_real):
                continue
            entry_real_rel = real_relative_posix(entry_real, root_real)
            if entry_real_rel and is_rel_path_blocked(entry_real_rel, blocked_prefixes):
                continue
            if not _in_required_real_subtree(entry_real_rel):
                continue

            try:
                is_dir = entry.is_dir(follow_symlinks=True)
                is_file = entry.is_file(follow_symlinks=True)
            except OSError:
                continue

            if is_dir:
                if is_excluded_dir(rel, exclude_dirs) or (entry_real_rel and is_excluded_dir(entry_real_rel, exclude_dirs)):
                    continue
                yield from _walk(entry_path, rel)
            elif is_file:
                if suffixes is not None and not any(name.lower().endswith(sfx.lower()) for sfx in suffixes):
                    continue
                yield (entry_path, rel)

    yield from _walk(start_dir, start_rel)


def detect_eol(raw_bytes: bytes) -> str:
    """Detect predominant EOL (`\\r\\n` vs `\\n`) of an existing file."""
    crlf = raw_bytes.count(b"\r\n")
    lf_only = raw_bytes.count(b"\n") - crlf
    if crlf > 0 and crlf >= lf_only:
        return "\r\n"
    return "\n"


def decode_bytes_with_eol(raw: bytes, *, strict_utf8: bool = False) -> tuple[str, str, bool]:
    """Decode raw bytes returning `(normalized_text, detected_eol, has_utf8_bom)`."""
    eol = detect_eol(raw)
    has_bom = raw.startswith(b"\xef\xbb\xbf")
    payload = raw[3:] if has_bom else raw
    text = payload.decode("utf-8", errors="strict" if strict_utf8 else "replace")
    return (text.replace("\r\n", "\n").replace("\r", "\n"), eol, has_bom)


def read_text_with_eol(path: Path, *, strict_utf8: bool = False) -> tuple[str, str]:
    """Read UTF-8 text normalized to `\\n` alongside the original file's detected EOL (`\\r\\n` or `\\n`)."""
    text, eol, _ = decode_bytes_with_eol(path.read_bytes(), strict_utf8=strict_utf8)
    return (text, eol)


def read_text_with_format(path: Path, *, strict_utf8: bool = True) -> tuple[str, str, bool]:
    """Read strict UTF-8 text normalized to `\\n` alongside `(eol, has_utf8_bom)` for lossless mechanical rewrites."""
    return decode_bytes_with_eol(path.read_bytes(), strict_utf8=strict_utf8)


def _replace_with_retry(tmp_path: Path, dst_path: Path) -> None:
    delays = (0.02, 0.05, 0.1, 0.2)
    last_err: Exception | None = None
    for idx, delay in enumerate(delays):
        try:
            os.replace(tmp_path, dst_path)
            return
        except PermissionError as exc:
            last_err = exc
            if idx == len(delays) - 1:
                break
            time.sleep(delay)
    if last_err is not None:
        raise last_err


def atomic_write_bytes(path: Path, data: bytes) -> None:
    """Write bytes atomically via sibling temp file + fsync + os.replace."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.tmp.", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        _replace_with_retry(tmp_path, path)
    except Exception:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def atomic_write_text(
    path: Path,
    text: str,
    *,
    eol: str | None = None,
    preserve_bom: bool | None = None,
) -> str:
    """
    Atomically write UTF-8 text via temp file + `os.replace`, preserving existing CRLF/LF EOL
    and UTF-8 BOM when `path` already exists. Returns the EOL used.
    """
    chosen_eol = eol
    chosen_bom = False if preserve_bom is None else bool(preserve_bom)
    if (chosen_eol is None or preserve_bom is None) and path.exists():
        try:
            existing_raw = path.read_bytes()
            if chosen_eol is None:
                chosen_eol = detect_eol(existing_raw)
            if preserve_bom is None:
                chosen_bom = existing_raw.startswith(b"\xef\xbb\xbf")
        except OSError:
            pass
    if chosen_eol is None:
        chosen_eol = "\n"
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    if chosen_eol == "\r\n":
        normalized = normalized.replace("\n", "\r\n")
    encoded = (b"\xef\xbb\xbf" if chosen_bom else b"") + normalized.encode("utf-8")
    atomic_write_bytes(path, encoded)
    return chosen_eol


def get_host_machine_id() -> str:
    """Compute a deterministic, non-PII 16-hex machine identifier for `@local/.machine-id`."""
    override = os.environ.get("XPKM_MACHINE_ID", "").strip()
    if override:
        return override
    seed = f"{platform.system()}:{platform.node()}:{socket.gethostname()}:{uuid.getnode()}"
    if os.name == "nt":
        try:
            import winreg

            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Cryptography") as key:
                guid, _ = winreg.QueryValueEx(key, "MachineGuid")
                if guid:
                    seed += f":{guid}"
        except OSError:
            pass
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:16]
    return f"machine-{digest}"


def is_pid_alive(pid: int) -> bool:
    """Side-effect-free cross-platform check whether process `pid` is currently running."""
    if pid <= 0:
        return False
    if pid == os.getpid():
        return True
    if os.name == "nt":
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        ERROR_ACCESS_DENIED = 5
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
        if not handle:
            err = ctypes.get_last_error()
            return err == ERROR_ACCESS_DENIED
        try:
            exit_code = ctypes.c_ulong(0)
            ok = kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code))
            if not ok:
                return False
            return exit_code.value == STILL_ACTIVE
        finally:
            kernel32.CloseHandle(handle)
    else:
        try:
            os.kill(pid, 0)
            return True
        except ProcessLookupError:
            return False
        except PermissionError:
            return True
        except OSError:
            return False


def _try_os_lock_fd(fd: int) -> bool:
    """Acquire a non-blocking OS kernel exclusive lock on byte 0 of open descriptor `fd`."""
    try:
        os.lseek(fd, 0, os.SEEK_SET)
        if os.name == "nt":
            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
        else:  # pragma: no cover
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except OSError:
        return False


def _os_unlock_fd(fd: int) -> None:
    try:
        os.lseek(fd, 0, os.SEEK_SET)
        if os.name == "nt":
            msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
        else:  # pragma: no cover
            fcntl.flock(fd, fcntl.LOCK_UN)
    except OSError:
        pass


class FileLock:
    """
    OS-kernel handle-held single-writer lock (`.index.lock` via `msvcrt.locking` / `fcntl.flock`):
    - Kernel automatically releases the lock on process crash/exit with ZERO unlink/rename race!
    - Records PID/machine telemetry inside the locked handle and reports `recovered_stale_pid` if a dead PID's
      leftover metadata was present on acquisition.
    """

    def __init__(self, lock_path: Path, timeout_s: float = 5.0):
        self.lock_path = lock_path
        self.timeout_s = max(0.0, float(timeout_s))
        self._fd: int | None = None
        self.recovered_stale_pid: int | None = None

    def inspect_state(self) -> dict:
        if not self.lock_path.exists():
            return {"locked": False, "status": "unlocked"}
        # Non-blocking kernel lock probe is the ground-truth source of whether a live handle holds the lock
        probe_fd: int | None = None
        kernel_held = False
        try:
            probe_fd = os.open(str(self.lock_path), os.O_RDWR)
            # Ensure at least 1 byte exists for byte-range probe on Windows
            if os.fstat(probe_fd).st_size == 0:
                os.write(probe_fd, b" ")
            if _try_os_lock_fd(probe_fd):
                _os_unlock_fd(probe_fd)
                kernel_held = False
            else:
                kernel_held = True
        except OSError:
            kernel_held = True
        finally:
            if probe_fd is not None:
                try:
                    os.close(probe_fd)
                except OSError:
                    pass

        try:
            # On Windows, reading bytes locked at offset 0..1 from another fd fails unless we read via unlocked tail or tolerate PermissionError
            raw = self.lock_path.read_bytes()
            txt = raw.lstrip(b" ").decode("utf-8", errors="replace").strip()
            data = json.loads(txt) if txt else {}
            pid = int(data.get("pid", -1))
            created_at = float(data.get("created_at", 0.0))
            if kernel_held:
                return {
                    "locked": True,
                    "status": "locked",
                    "pid": pid,
                    "age_s": round(max(0.0, time.time() - created_at), 2) if created_at else None,
                }
            if pid > 0 and not is_pid_alive(pid):
                return {"locked": False, "status": "stale_pid", "pid": pid}
            return {"locked": False, "status": "unlocked"}
        except PermissionError:
            return {"locked": True, "status": "locked"}
        except Exception:
            return {"locked": kernel_held, "status": "locked" if kernel_held else "unlocked"}

    def acquire(self) -> "FileLock":
        self.lock_path.parent.mkdir(parents=True, exist_ok=True)
        deadline = time.monotonic() + self.timeout_s
        # Leading space reserves byte 0 for Windows `msvcrt.locking(..., 1)` while JSON follows cleanly!
        payload = (
            " "
            + json.dumps(
                {
                    "pid": os.getpid(),
                    "machine_id": get_host_machine_id(),
                    "created_at": time.time(),
                }
            )
            + "\n"
        ).encode("utf-8")

        while True:
            fd: int | None = None
            try:
                fd = os.open(str(self.lock_path), os.O_RDWR | os.O_CREAT, 0o600)
                if os.fstat(fd).st_size == 0:
                    os.write(fd, b" ")
                if _try_os_lock_fd(fd):
                    # Check if previous uncleaned metadata belonged to a dead PID (stale recovery telemetry)
                    try:
                        os.lseek(fd, 0, os.SEEK_SET)
                        prev_raw = os.read(fd, 4096).decode("utf-8", errors="replace").strip()
                        if prev_raw:
                            prev_data = json.loads(prev_raw)
                            prev_pid = int(prev_data.get("pid", -1))
                            if prev_pid > 0 and prev_pid != os.getpid() and not is_pid_alive(prev_pid):
                                self.recovered_stale_pid = prev_pid
                    except Exception:
                        pass

                    os.lseek(fd, 0, os.SEEK_SET)
                    os.ftruncate(fd, 0)
                    os.write(fd, payload)
                    os.fsync(fd)
                    self._fd = fd
                    return self
                os.close(fd)
                fd = None
            except OSError:
                if fd is not None:
                    try:
                        os.close(fd)
                    except OSError:
                        pass

            if time.monotonic() >= deadline:
                state = self.inspect_state()
                raise LockOrDependencyError(
                    f"Timed out waiting {self.timeout_s}s for index lock {self.lock_path} (state={state})",
                    error_code="index_lock_timeout",
                    details={"lock_path": str(self.lock_path), "state": state},
                )
            time.sleep(0.04)

    def release(self) -> None:
        fd = self._fd
        if fd is None:
            return
        self._fd = None
        try:
            os.lseek(fd, 1, os.SEEK_SET)
            os.ftruncate(fd, 1)
            os.fsync(fd)
        except OSError:
            pass
        _os_unlock_fd(fd)
        try:
            os.close(fd)
        except OSError:
            pass
        # Intentionally retain the fixed `.index.lock` inode on disk (never unlink on release!)
        # so POSIX `flock` / Windows byte locks never suffer a 3-process unlink/recreate split-brain race.

    def __enter__(self) -> "FileLock":
        return self.acquire()

    def __exit__(self, exc_type, exc, tb) -> None:
        self.release()
