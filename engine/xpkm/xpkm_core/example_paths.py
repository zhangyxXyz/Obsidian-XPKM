"""Public XPKM example files shared by the demo builder and vault installer."""

from __future__ import annotations

import hashlib
import json
import re
import stat
from pathlib import Path


_ASSET_FOLDERS = {"banners", "showcase", "drawio"}
_ASSET_TYPES = {".svg", ".jpg", ".jpeg", ".png", ".webp"}

# Retire only exact published copies when installing the corresponding replacement.
RENAMED_KIT_NOTES = {
    "@example/06-diary-and-timeline.md": ("@example/06-legacy-diary-and-timeline.md",
                                          "ca8995b4382fc46027f05c46a4f80c28e8d48dc936cf5313d2b94f0b3f67676f"),
    "@templates/diary-task.md": ("@templates/todo-timeline-entry.md",
                                 "a2f8ab8e3f63d6465d6a6fb116df61a894564033132c81bcbf5794883c158f6d"),
}


def is_published_copy(data: bytes, expected: str) -> bool:
    return hashlib.sha256(data.replace(b"\r\n", b"\n")).hexdigest() == expected


def _skip(name: str) -> bool:
    return name.startswith(".") or name == "__pycache__" or "sync-conflict" in name.casefold()


def is_example_path(rel: str, *, allow_legacy: bool = False) -> bool:
    """Accept only canonical vault-relative paths, including on Windows."""
    if not isinstance(rel, str) or re.search(r'[\\:*?"<>|\x00-\x1f]', rel):
        return False
    parts = rel.split("/")
    if len(parts) < 2 or parts[1].casefold() == "custom":
        return False
    for part in parts[1:]:
        if not part or _skip(part) or part.endswith((" ", ".")):
            return False
        if re.match(r"^(?:aux|con|nul|prn|com\d|lpt\d)(?:\.|$)", part, re.I):
            return False
    suffix = Path(rel).suffix.lower()
    if parts[-1].casefold() == "@index.md":
        return allow_legacy and rel == "@example/@INDEX.md"
    if parts[0] == "@example" and parts[1].casefold() != "@attachments":
        return suffix == ".md" and not any(p.startswith("@") for p in parts[1:-1])
    # Old manifests may indicate a prior opt-in, never a source of files to copy.
    if parts[0] == "@example":
        parts = parts[1:]
    elif not allow_legacy:
        return False
    return (len(parts) == 3 and parts[0] == "@attachments"
            and parts[1] in _ASSET_FOLDERS and suffix in _ASSET_TYPES)


def example_sources(folder: Path) -> dict[str, bytes]:
    """Read the checkout's curated sources only. Never walk an installed vault."""
    files: dict[str, bytes] = {}
    names: set[str] = set()

    def collect(path: Path) -> None:
        info = path.lstat()
        rel = path.relative_to(folder).as_posix()
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError(f"Linked example path: {rel}")
        if stat.S_ISDIR(info.st_mode):
            for child in sorted(path.iterdir()):
                if _skip(child.name):
                    continue
                if path == folder and child.name != "@example":
                    raise ValueError(f"Unexpected example source: {child.name}")
                if rel == "@example" and child.name.casefold() == "custom":
                    raise ValueError(f"Local examples must stay outside the kit: {rel}/{child.name}")
                collect(child)
            return
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or not is_example_path(rel):
            raise ValueError(f"Invalid example source: {rel}")
        if rel.casefold() in names:
            raise ValueError(f"Duplicate example path: {rel}")
        names.add(rel.casefold())
        files[rel] = path.read_bytes()

    collect(folder)
    if not any(re.fullmatch(r"@example/[0-9]{2}-[^/]+\.md", f) for f in files):
        raise ValueError("Missing numbered example notes")
    return files


def example_manifest(sources: dict[str, bytes]) -> bytes:
    """A portable inventory, never a second copy of the notes or attachments."""
    hashes = {name: hashlib.sha256(data).hexdigest() for name, data in sources.items()}
    obj = {"version": 1, "files": hashes}
    return (json.dumps(obj, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode("utf-8")


def parse_example_manifest(data: bytes, *, allow_legacy: bool = False) -> dict[str, str]:
    """Device-local navigation and legacy root assets only identify older installations."""
    def unique(pairs: list[tuple[str, object]]) -> dict:
        if len(pairs) != len({key.casefold() for key, _ in pairs}):
            raise ValueError("Duplicate path or key in example manifest")
        return dict(pairs)

    doc = json.loads(data, object_pairs_hook=unique)
    if (not isinstance(doc, dict) or set(doc) != {"version", "files"}
            or type(doc["version"]) is not int or doc["version"] != 1):
        raise ValueError("Invalid example manifest version or structure")
    files = doc["files"]
    if not isinstance(files, dict) or not (
        (allow_legacy and "@example/@INDEX.md" in files)
        or any(re.fullmatch(r"@example/[0-9]{2}-[^/]+\.md", f) for f in files)
    ):
        raise ValueError("Missing numbered example notes in manifest")
    for rel, digest in files.items():
        if not is_example_path(rel, allow_legacy=allow_legacy) or not isinstance(digest, str) or not re.fullmatch("[a-f0-9]{64}", digest):
            raise ValueError("Invalid path or checksum in example manifest")
    return files
