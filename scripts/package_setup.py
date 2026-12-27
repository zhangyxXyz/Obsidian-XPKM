#!/usr/bin/env python3
"""Package the official Setup kit and its private copy of the Python runtime."""

from __future__ import annotations

import argparse
import stat
import subprocess
import zipfile
from pathlib import Path, PurePosixPath

from assemble_demo import BASE_OBSIDIAN_JSONS
from versions import load_catalog, read_versions, repo_root
from xpkm_core.example_links import check_example_links
from xpkm_core.example_paths import RENAMED_KIT_NOTES, is_example_path
from xpkm_core.safety import is_reparse_or_symlink

INSTALLERS = {
    "install-xpkm.ps1", "install-xpkm.sh", "install_xpkm.py",
    "install-obsidian.ps1", "install-obsidian.sh", "github_assets.py", "github_install.py",
}
NAVIGATION_ASSETS = {
    "setup/templates/diary-task.md", "setup/examples/@example/06-diary-and-timeline.md",
    "setup/syncthing.stignore", "setup/guides/knowledge-architecture.md", "setup/guides/article-layout.md",
    "engine/xpkm/xpkm_core/references.py", "setup/examples/@example/00-guide.md",
}
REQUIRED = {
    "LICENSE", "setup/README.md", "engine/xpkm/xpkm.py", "engine/xpkm/mcp_server.py",
    "engine/xpkm/xpkm_core/__init__.py", "engine/xpkm/xpkm_core/config.py",
    "setup/skills/xpkm/SKILL.md",
    *NAVIGATION_ASSETS,
    *(f"setup/installers/{name}" for name in INSTALLERS),
}


def public_path(name: str) -> bool:
    path = PurePosixPath(name)
    if any(part.startswith(".") or part.casefold() in {"@local", "custom", "__pycache__", "node_modules"}
           or "sync-conflict" in part.casefold() for part in path.parts):
        return False
    if name in REQUIRED:
        return True
    if name.startswith("engine/xpkm/xpkm_core/"):
        return path.suffix == ".py"
    if name.startswith("setup/examples/"):
        return is_example_path(name.removeprefix("setup/examples/"))
    if name.startswith("setup/obsidian-base/"):
        rel = name.removeprefix("setup/obsidian-base/")
        return (rel in BASE_OBSIDIAN_JSONS
                or rel in {"fonts/LICENSES.md", "plugin-defaults/xpkm-suite/data.json",
                           "plugins/dataview/data.json", "plugins/obsidian-style-settings/data.json"}
                or rel.startswith("fonts/") and path.suffix == ".woff2"
                or rel.startswith("snippets/") and path.suffix == ".css")
    return (name.startswith(("setup/guides/", "setup/skills/")) and path.suffix == ".md"
            or name.startswith("setup/templates/") and path.suffix in {".md", ".js"}
            or name.startswith("setup/agents/") and path.suffix == ".toml")


def package_setup_zip(root: Path, output: Path) -> Path:
    # Only tracked paths plus the fixed, mandatory entry points. A local build
    # can include pending edits to these scripts before the first commit.
    tracked = subprocess.check_output(
        ["git", "ls-files", "-z", "--", "LICENSE", "setup", "engine/xpkm"], cwd=root,
    ).decode("utf-8").split("\0")
    retired = {("setup/examples/" + old if old.startswith("@example/") else "setup/" + old[1:])
               for old, _ in RENAMED_KIT_NOTES.values()}
    names = {name for name in tracked if name not in retired and public_path(name)}
    names.update(f"setup/installers/{name}" for name in INSTALLERS)
    names.update(NAVIGATION_ASSETS)
    if missing := REQUIRED - names:
        raise ValueError(f"Missing required Setup sources: {sorted(missing)}")
    files = {}
    for name in sorted(names):
        src = root
        for part in PurePosixPath(name).parts:
            src /= part
            if is_reparse_or_symlink(src):
                raise ValueError(f"Linked Setup source: {name}")
        info = src.stat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError(f"Invalid Setup source: {name}")
        files[name] = src.read_bytes()
    check_example_links({name.removeprefix("setup/examples/"): data for name, data in files.items()
                         if name.startswith("setup/examples/")})
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w") as archive:
        for name, data in files.items():
            entry = zipfile.ZipInfo(f"xpkm-setup/{name}")
            entry.create_system = 3
            mode = 0o755 if name.endswith(".sh") else 0o644
            entry.external_attr = (stat.S_IFREG | mode) << 16
            archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED)
    return output


def main() -> None:
    root = repo_root()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=root / "dist/xpkm-setup")
    args = parser.parse_args()
    version = read_versions(root / "versions.ini", load_catalog(root))["xpkm-setup"]
    out = package_setup_zip(root, args.directory / f"xpkm-setup-{version}.zip")
    print(f"Packaged Setup archive: {out} ({out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
