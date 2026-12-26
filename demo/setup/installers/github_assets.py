"""Resolve and verify the public Obsidian-XPKM release archives, using only the stdlib."""

from __future__ import annotations

import hashlib
import io
import json
import os
import re
import stat
import subprocess
import unicodedata
import zipfile
import zlib
from dataclasses import dataclass
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

_REPO = "zhangyxXyz/Obsidian-XPKM"
_API = f"https://api.github.com/repos/{_REPO}/releases"
_DOWNLOAD = f"https://github.com/{_REPO}/releases/download/"
_PACKAGES = {
    # Component ID: (filename prefix, archive root)
    "xpkm": ("xpkm-theme-", "XPKM"),
    "xpkm-suite": ("xpkm-suite-", "xpkm-suite"),
    "xpkm-engine": ("xpkm-engine-", "xpkm-engine"),
    "xpkm-setup": ("xpkm-setup-", "xpkm-setup"),
    "xpkm-demo": ("Obsidian-XPKM-demo-v", "Obsidian-XPKM-demo"),
}
COMPONENTS = tuple(_PACKAGES)
_VERSION = r"[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}"
_TAG = re.compile(rf"(?:(xpkm(?:-[a-z]+)?)/)?v({_VERSION})")
_MIB = 1024 * 1024


@dataclass(frozen=True)
class Asset:
    component: str
    version: str
    name: str
    tag: str
    checksum: str
    digest: str | None = None
    checksum_digest: str | None = None


def _manifest_name(tag: str) -> str:
    match = _TAG.fullmatch(tag)
    if not match:
        raise ValueError("Invalid release tag")
    return f"{match[1] or 'bundle'}-{match[2]}.sha256"


class _ReleaseRedirect(HTTPRedirectHandler):
    """Allow GitHub to serve an asset via its HTTPS object storage only."""

    max_redirections = 4

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        dst = urlsplit(newurl)
        if (not req.full_url.startswith(_DOWNLOAD) or dst.scheme != "https"
                or dst.netloc not in ("release-assets.githubusercontent.com", "objects.githubusercontent.com")):
            raise ValueError("Unexpected redirect while fetching XPKM from GitHub")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _gh_listing(url: str) -> bytes:
    """Use an installed GitHub CLI for public metadata only, never for downloaded code."""
    if os.name == "nt":
        bins = [Path(os.environ.get("ProgramFiles", "")) / "GitHub CLI/gh.exe"]
    else:
        bins = [Path(d) / "gh" for d in ("/usr/bin", "/usr/local/bin", "/opt/homebrew/bin")]
    # Avoid searching the vault, PATH, or a directory chosen by a downloaded package.
    gh = next((p for p in bins if p.is_absolute() and p.is_file() and p.parent.resolve() != Path.cwd()), None)
    if gh is not None:
        keys = ("HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot", "XDG_CONFIG_HOME",
                "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "HTTPS_PROXY", "NO_PROXY")
        env = {k: os.environ[k] for k in keys if k in os.environ}
        env.update(GH_PROMPT_DISABLED="1", GH_NO_UPDATE_NOTIFIER="1")
        try:
            return subprocess.check_output(
                [str(gh), "api", "--hostname", "github.com", url.removeprefix("https://api.github.com/")],
                stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30, env=env, cwd=gh.parent,
            )
        except (OSError, subprocess.SubprocessError):
            pass
    raise OSError("GitHub API rate limit reached. Retry later or sign in with the official GitHub CLI (gh auth login).")


def _fetch(url: str, limit: int) -> bytes:
    request = Request(url, headers={"User-Agent": "Obsidian-XPKM-Setup"})
    try:
        with build_opener(_ReleaseRedirect()).open(request, timeout=30) as response:
            if int(response.headers.get("Content-Length", "0")) > limit:
                raise ValueError("GitHub response exceeds size limit")
            data = response.read(limit + 1)
    except HTTPError as exc:
        exc.close()
        limited = exc.code == 429 or (exc.code == 403 and (exc.headers or {}).get("X-RateLimit-Remaining") == "0")
        if not limited or not url.startswith(_API + "?"):
            raise OSError(f"GitHub returned HTTP {exc.code} for {url}") from None
        data = _gh_listing(url)
    except HTTPException as exc:
        raise OSError(f"Incomplete GitHub response for {url}") from exc
    if len(data) > limit:
        raise ValueError("GitHub response exceeds size limit")
    return data


def _releases():
    # Fetch pages by number rather than following arbitrary Link headers.
    for page in range(1, 51):
        rows = json.loads(_fetch(f"{_API}?per_page=100&page={page}", 16 * _MIB))
        if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
            raise ValueError("Invalid GitHub release listing")
        for row in rows:
            if not row.get("draft") and not row.get("prerelease"):
                yield row
        if len(rows) < 100:
            return
    raise ValueError("Too many GitHub release pages to determine the latest versions")


def resolve(components: list[str]) -> dict[str, Asset]:
    """Choose each archive by component version, independent of the bundle's version."""
    if not components or not set(components).issubset(COMPONENTS):
        raise ValueError(f"Choose one or more of {', '.join(COMPONENTS)}")
    chosen = {}
    for release in _releases():
        tag = release.get("tag_name")
        match = _TAG.fullmatch(tag) if isinstance(tag, str) else None
        if not match:
            continue
        single, tag_version = match.groups()
        if single and single not in components:
            continue
        published = release.get("published_at") or ""
        if not isinstance(published, str):
            raise ValueError(f"Invalid publication timestamp for {tag}")
        entries = release.get("assets")
        if not isinstance(entries, list) or not all(isinstance(e, dict) and isinstance(e.get("name"), str) for e in entries):
            raise ValueError(f"Invalid GitHub assets for {tag}")
        files = {entry["name"]: entry for entry in entries}
        if len(entries) != len(files):
            raise ValueError(f"Duplicate GitHub assets for {tag}")
        for component in ([single] if single else components):
            prefix, _ = _PACKAGES[component]
            for name in files:
                archive = re.fullmatch(rf"{re.escape(prefix)}({_VERSION})\.zip", name)
                if not archive:
                    continue
                version = archive[1]
                if single and version != tag_version:
                    raise ValueError(f"Version mismatch between {name} and {tag}")
                rank = (tuple(map(int, version.split("."))), published, not single, release.get("id", 0))
                if component not in chosen or rank > chosen[component][0]:
                    chosen[component] = rank, tag, version, name, files

    result = {}
    for component in components:
        if component not in chosen:
            raise ValueError(f"No published archive for {component} in {_REPO}")
        _, tag, version, name, files = chosen[component]
        checksum = [n for n in files if n.endswith(".sha256")]
        if checksum != [_manifest_name(tag)]:
            raise ValueError(f"Missing or ambiguous SHA-256 manifest for {tag}")
        result[component] = Asset(component, version, name, tag, checksum[0],
                                  files[name].get("digest"), files[checksum[0]].get("digest"))
    return result


def _read_zip(data: bytes, root: str) -> dict[str, bytes]:
    """Read regular files into memory; never extract a path or execute code from a ZIP."""
    result = {}
    seen = set()
    paths = {}
    total = 0
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        if len(archive.infolist()) > 4096:
            raise ValueError("Too many ZIP entries")
        for item in archive.infolist():
            name = item.orig_filename
            mode = stat.S_IFMT(item.external_attr >> 16)
            if (name != item.filename or "\\" in name or item.flag_bits & 1 or item.external_attr & 0x400
                    or mode not in (0, stat.S_IFDIR if item.is_dir() else stat.S_IFREG)
                    or item.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
                raise ValueError("Unsafe or unsupported release ZIP entry")
            parts = name.removesuffix("/").split("/")
            if (parts[0] != root or len(parts) > 32 or len(name) > 1024
                    or any(not part or part.endswith((" ", ".")) or re.search(r'[\x00-\x1f:<>|"?*]', part)
                           or re.fullmatch(r"(?i)CON|PRN|AUX|NUL|(?:COM|LPT)[0-9¹²³]", part.split(".")[0].rstrip())
                           for part in parts)):
                raise ValueError("Invalid release ZIP path")
            # Enforce a single spelling for every file and directory on all platforms.
            for index in range(1, len(parts) + 1):
                path = "/".join(parts[:index])
                key = unicodedata.normalize("NFC", path).casefold()
                node = (path, index < len(parts) or item.is_dir())
                if paths.setdefault(key, node) != node:
                    raise ValueError("Conflicting paths in release ZIP")
            if key in seen:
                raise ValueError("Duplicate release ZIP entry")
            seen.add(key)
            if item.is_dir():
                continue
            total += item.file_size
            if (len(parts) < 2 or total > 256 * _MIB or item.file_size > 64 * _MIB
                    or item.file_size > max(_MIB, 500 * item.compress_size)):
                raise ValueError("Invalid release archive layout or excessive expansion")
            result["/".join(parts[1:])] = archive.read(item)
    if not result:
        raise ValueError("Empty release ZIP")
    return result


def download(asset: Asset) -> dict[str, bytes]:
    """Fetch only a selected package and its checksum from the fixed upstream repository."""
    if (asset.component not in _PACKAGES
            or not re.fullmatch(_VERSION, asset.version)
            or asset.name != f"{_PACKAGES[asset.component][0]}{asset.version}.zip"
            or ("/" in asset.tag and asset.tag != f"{asset.component}/v{asset.version}")
            or asset.checksum != _manifest_name(asset.tag)):
        raise ValueError("Invalid XPKM release asset")
    base = _DOWNLOAD + quote(asset.tag, safe="") + "/"
    manifest = _fetch(base + asset.checksum, 64 * 1024)
    if asset.checksum_digest is not None and asset.checksum_digest != "sha256:" + hashlib.sha256(manifest).hexdigest():
        raise ValueError(f"GitHub digest mismatch for {asset.checksum}")
    hashes = {}
    for line in manifest.decode("utf-8").splitlines():
        match = re.fullmatch(r"([0-9a-fA-F]{64})  ([a-zA-Z0-9._-]+)", line)
        if not match or match[2] in hashes:
            raise ValueError(f"Invalid checksum manifest for {asset.tag}")
        hashes[match[2]] = match[1].lower()
    if asset.name not in hashes:
        raise ValueError(f"Missing SHA-256 for {asset.name}")
    data = _fetch(base + asset.name, 96 * _MIB)
    digest = hashlib.sha256(data).hexdigest()
    if digest != hashes[asset.name] or (asset.digest is not None and asset.digest != "sha256:" + digest):
        raise ValueError(f"SHA-256 mismatch for {asset.name}")
    try:
        return _read_zip(data, _PACKAGES[asset.component][1])
    except (zipfile.BadZipFile, RuntimeError, zlib.error, EOFError) as exc:
        raise ValueError(f"Invalid ZIP for {asset.name}") from exc
