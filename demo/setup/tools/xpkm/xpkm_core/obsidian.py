"""Optional read-only Obsidian desktop metadata for an already open vault."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from .config import XpkmContext
from .parser import parse_markdown_page
from .safety import (
    is_excluded_dir, is_path_within, is_reparse_or_symlink, is_vault_target_blocked,
    matches_ignore_globs, read_text_with_eol,
)


def _executable(vault: Path) -> Path | None:
    # Never resolve a program relative to a synced vault or the working directory.
    names = ("obsidian.com",) if os.name == "nt" else ("obsidian",)
    for entry in os.get_exec_path():
        base = Path(entry.strip('"'))
        if not base.is_absolute():
            continue
        for name in names:
            candidate = base / name
            if candidate.is_file() and os.access(candidate, os.X_OK) and not is_path_within(candidate.resolve(), vault):
                return candidate
    return None


def _registry() -> Path:
    if os.name == "nt":
        base = Path(os.environ["APPDATA"])
    elif sys.platform == "darwin":
        base = Path.home() / "Library/Application Support"
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    return base / "obsidian/obsidian.json"


def _run(args: list[str]) -> str:
    result = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, timeout=2, check=True,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return result.stdout.decode("utf-8-sig", errors="replace").strip()


def _running() -> bool:
    # The registered open flag can survive a shutdown. Calling even "version"
    # can launch Obsidian, so check the process before any native CLI request.
    if os.name == "nt":
        program = Path(os.environ["SystemRoot"]) / "System32/tasklist.exe"
        out = _run([str(program), "/FI", "IMAGENAME eq Obsidian.exe", "/NH", "/FO", "CSV"])
        return any(line.lower().startswith('"obsidian.exe",') for line in out.splitlines())
    return bool(_run(["/usr/bin/pgrep", "-ix", "-u", str(os.getuid()), "obsidian"]))


@dataclass(frozen=True)
class _Desktop:
    binary: Path
    vault_id: str

    def call(self, *args: str) -> str:
        text = _run([str(self.binary), "vault=" + self.vault_id, *args])
        if text.lower().startswith(("error:", "unknown command")):
            raise ValueError("Obsidian CLI unavailable")
        return text


_UNAVAILABLE = (OSError, ValueError, KeyError, subprocess.SubprocessError, RuntimeError)


def discover(ctx: XpkmContext) -> _Desktop | None:
    """Fail quietly on missing CLI, closed vault, stale registration or a different vault."""
    # Native backlinks can inspect the entire vault. Never contact the app,
    # even for an allowed source page, if the vault has any restricted path.
    if ctx.blocked_prefixes:
        return None
    root = ctx.vault_root
    try:
        binary = _executable(root)
        if not binary:
            return None
        data = json.loads(_registry().read_text(encoding="utf-8-sig"))
        vaults = data.get("vaults") if isinstance(data, dict) else None
        if not isinstance(vaults, dict):
            return None
        for key, meta in vaults.items():
            if not isinstance(meta, dict) or meta.get("open") is not True or not re.fullmatch("[0-9a-fA-F]{16}", key):
                continue
            path = meta.get("path")
            if not isinstance(path, str) or not Path(path).is_absolute() or Path(path) != root:
                continue
            if not _running():
                return None
            desktop = _Desktop(binary, key)
            if Path(desktop.call("vault", "info=path")) == root:
                return desktop
    except _UNAVAILABLE:
        pass
    return None


def _eligible(ctx: XpkmContext, pid: str, *, source: bool = False) -> bool:
    """Re-check every native path before reading it or including it in output."""
    cfg = ctx.config["vault"]
    if not pid.endswith(".md") or not pid.isprintable() or any(c in pid for c in '\\:"'):
        return False
    parts = pid.split("/")
    if any(not part or part.startswith(".") or part != part.strip() for part in parts):
        return False
    if parts[0].startswith("@") and pid != "@INDEX.md":
        return False
    if not source and parts[-1] in cfg["index_filenames"]:
        return False
    if pid in cfg["exclude_root_files"] or is_excluded_dir(pid, cfg["exclude_dirs"]):
        return False
    if any(matches_ignore_globs(p, cfg["ignore_globs"]) for p in parts):
        return False
    if is_vault_target_blocked(ctx.vault_root, pid, ctx.blocked_prefixes):
        return False
    path = ctx.vault_root
    for part in parts:
        path /= part
        if is_reparse_or_symlink(path):
            return False
    return path.is_file() and path.stat().st_nlink == 1


def supplement_links(ctx: XpkmContext, pid: str, existing: list[dict[str, str]],
                     *, allow_timeline: bool, limit: int = 20) -> tuple[list[dict[str, str]], bool]:
    """Keep local results and complement them with resolved wikilinks from the live app."""
    try:
        if ctx.blocked_prefixes or not _eligible(ctx, pid, source=True) or len(existing) >= limit:
            return existing, False
        desktop = discover(ctx)
        if not desktop:
            return existing, False
        target = "path=" + pid
        incoming = json.loads(desktop.call("backlinks", target, "format=json"))
        if not isinstance(incoming, list):
            return existing, False
        outgoing = desktop.call("links", target).splitlines()
        by_id = {item["page_id"]: item.copy() for item in existing}
        for direction, raw in (("out", outgoing), ("in", incoming)):
            for item in raw:
                name = item.get("file") if isinstance(item, dict) else item
                if not isinstance(name, str) or name == pid or not _eligible(ctx, name):
                    continue
                if name in by_id:
                    if by_id[name]["direction"] != direction:
                        by_id[name]["direction"] = "both"
                    continue
                if len(by_id) >= limit:
                    continue
                text, _ = read_text_with_eol(ctx.vault_root / name)
                page = parse_markdown_page(name, text, vault_root=ctx.vault_root)
                if not allow_timeline and page.page_type.strip().lower() in ("diary", "timeline"):
                    continue
                by_id[name] = {"page_id": name, "title": page.title, "status": page.status,
                               "direction": direction, "via": pid}
        return list(by_id.values()), True
    except _UNAVAILABLE:
        return existing, False
