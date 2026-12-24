#!/usr/bin/env python3
"""Build theme/plugin/engine sources and assemble latest runtime artifacts into demo/."""

from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

from versions import load_catalog, read_versions, repo_root, sync_target

SKIP_DIR_NAMES = {"__pycache__", ".pytest_cache", "node_modules", ".git"}
BASE_OBSIDIAN_JSONS = (
    "app.json",
    "appearance.json",
    "community-plugins.json",
    "core-plugins.json",
    "daily-notes.json",
    "hotkeys.json",
    "templates.json",
    "types.json",
    "workspaces.json",
)
DEMO_ZIP_EXCLUDE_PREFIXES = (
    "@local/wiki.db",
    "@local/.index.lock",
    "@local/.machine-id",
    "@local/obsidian-state.json",
    ".obsidian/workspace.json",
    ".obsidian/workspace-mobile.json",
)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def run_npm(plugin_dir: Path, args: list[str]) -> None:
    npm_cmd = "npm.cmd" if os.name == "nt" else "npm"
    cmd = [npm_cmd, *args]
    print(f"  [build] ({plugin_dir.name}) {' '.join(cmd)}", flush=True)
    subprocess.run(cmd, cwd=plugin_dir, check=True)


def build_plugin(plugin_dir: Path, skip_install: bool) -> None:
    if not skip_install and not (plugin_dir / "node_modules").is_dir():
        lockfile = plugin_dir / "package-lock.json"
        run_npm(plugin_dir, ["ci"] if lockfile.is_file() else ["install"])
    run_npm(plugin_dir, ["run", "build"])


def collect_tree_files(src_dir: Path, dst_root: Path, files: dict[Path, Path]) -> None:
    if not src_dir.is_dir():
        return
    for p in sorted(src_dir.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(src_dir)
        if any(part in SKIP_DIR_NAMES for part in rel.parts):
            continue
        files[dst_root / rel] = p


def build_assembly_map(root: Path, catalog: dict[str, dict], reset_demo_data: bool = False) -> tuple[dict[Path, Path], list[Path]]:
    """Return (dst_path -> src_path mapping, managed_directories_to_prune)."""
    files: dict[Path, Path] = {}
    managed_dirs: list[Path] = []
    demo = root / "demo"
    obs = demo / ".obsidian"
    setup_src = root / "setup"

    # 1. Themes & plugins from catalog
    for name, entry in catalog.items():
        ctype = entry["type"]
        src_dir = root / entry["directory"]
        dst_dir = root / entry["demo_target"]
        if ctype in ("theme", "plugin"):
            managed_dirs.append(dst_dir)
            for art in entry.get("artifacts", []):
                art_src = src_dir / art
                if not art_src.is_file():
                    raise FileNotFoundError(f"Missing built artifact for {name}: {art_src}")
                files[dst_dir / art] = art_src
            if ctype == "plugin":
                default_data = setup_src / "obsidian-base" / "plugin-defaults" / name / "data.json"
                target_data = dst_dir / "data.json"
                if default_data.is_file() and (reset_demo_data or not target_data.is_file()):
                    files[target_data] = default_data
                elif target_data.is_file():
                    # Keep existing curated demo data.json untouched during pruning
                    files[target_data] = target_data
        elif ctype == "engine":
            managed_dirs.append(dst_dir)
            for fname in ("xpkm.py", "mcp_server.py"):
                fsrc = src_dir / fname
                if fsrc.is_file():
                    files[dst_dir / fname] = fsrc
            collect_tree_files(src_dir / "xpkm_core", dst_dir / "xpkm_core", files)

    # 2. Shared Obsidian base JSONs, fonts (single copy in demo/.obsidian/fonts), baseline community plugins
    base_dir = setup_src / "obsidian-base"
    for jname in BASE_OBSIDIAN_JSONS:
        jsrc = base_dir / jname
        if jsrc.is_file():
            files[obs / jname] = jsrc

    fonts_dst = obs / "fonts"
    managed_dirs.append(fonts_dst)
    collect_tree_files(base_dir / "fonts", fonts_dst, files)

    snippets_dst = obs / "snippets"
    if (base_dir / "snippets").is_dir():
        managed_dirs.append(snippets_dst)
        collect_tree_files(base_dir / "snippets", snippets_dst, files)

    base_plugins_dir = base_dir / "plugins"
    if base_plugins_dir.is_dir():
        for plugin_sub in sorted(p for p in base_plugins_dir.iterdir() if p.is_dir()):
            dst_sub = obs / "plugins" / plugin_sub.name
            managed_dirs.append(dst_sub)
            collect_tree_files(plugin_sub, dst_sub, files)

    # 3. Native templates -> demo/@templates
    tpl_dst = demo / "@templates"
    managed_dirs.append(tpl_dst)
    collect_tree_files(setup_src / "templates", tpl_dst, files)

    # 4. Companion skills, agents, installers -> demo/setup/
    for sub in ("skills", "agents", "installers"):
        dst_sub = demo / "setup" / sub
        managed_dirs.append(dst_sub)
        collect_tree_files(setup_src / sub, dst_sub, files)

    return files, managed_dirs


def sync_files(root: Path, file_map: dict[Path, Path], managed_dirs: list[Path], check_only: bool) -> list[str]:
    drifts: list[str] = []
    expected_paths = set(file_map.keys())

    # Check or write expected files
    for dst, src in sorted(file_map.items()):
        if dst == src:
            continue
        if not dst.is_file() or sha256_file(dst) != sha256_file(src):
            rel = dst.relative_to(root).as_posix()
            if check_only:
                drifts.append(f"outdated-or-missing: {rel}")
            else:
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
                drifts.append(f"updated: {rel}")

    # Prune stale files inside managed directories
    for mdir in managed_dirs:
        if not mdir.is_dir():
            continue
        for existing in sorted(mdir.rglob("*")):
            if not existing.is_file():
                continue
            if existing not in expected_paths:
                rel = existing.relative_to(root).as_posix()
                if check_only:
                    drifts.append(f"stale-file: {rel}")
                else:
                    existing.unlink()
                    drifts.append(f"removed: {rel}")

    return drifts


def package_demo_zip(root: Path, out_zip: Path) -> Path:
    demo = root / "demo"
    out_zip.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for p in sorted(demo.rglob("*")):
            if not p.is_file():
                continue
            rel = p.relative_to(demo).as_posix()
            if any(part in SKIP_DIR_NAMES for part in p.relative_to(demo).parts):
                continue
            if any(rel.startswith(prefix) for prefix in DEMO_ZIP_EXCLUDE_PREFIXES):
                continue
            zf.write(p, arcname=f"Obsidian-XPKM-demo/{rel}")
    return out_zip


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Build and fail if demo/ differs from latest sources")
    parser.add_argument("--skip-build", action="store_true", help="Skip npm build (use existing compiled plugin artifacts)")
    parser.add_argument("--skip-install", action="store_true", help="Skip npm ci/install if node_modules missing")
    parser.add_argument("--reset-demo-data", action="store_true", help="Overwrite demo plugin data.json from defaults")
    parser.add_argument("--package-zip", type=Path, help="Package assembled demo/ into a release zip archive")
    args = parser.parse_args()

    if os.environ.get("XPKM_SKIP_AUTO_ASSEMBLE") == "1" and not args.check and not args.package_zip:
        print("Skipping demo assembly (XPKM_SKIP_AUTO_ASSEMBLE=1).")
        return

    root = repo_root()
    catalog = load_catalog(root)
    versions = read_versions(root / "versions.ini", catalog)

    # 1. Stamp or check versions from versions.ini
    for name in catalog:
        sync_target(root, name, versions[name], catalog, check_only=args.check)

    # 2. Build all plugins
    if not args.skip_build:
        for name, entry in catalog.items():
            if entry["type"] == "plugin":
                build_plugin(root / entry["directory"], skip_install=args.skip_install)

    # 3. Assemble or check demo/
    file_map, managed_dirs = build_assembly_map(root, catalog, reset_demo_data=args.reset_demo_data)
    changes = sync_files(root, file_map, managed_dirs, check_only=args.check)

    if args.check:
        if changes:
            print("demo/ is out of sync with built sources! Run `python scripts/assemble_demo.py`:", file=sys.stderr)
            for item in changes[:40]:
                print(f"  - {item}", file=sys.stderr)
            if len(changes) > 40:
                print(f"  ... and {len(changes) - 40} more", file=sys.stderr)
            sys.exit(1)
        print(f"OK: demo/ is synchronized ({len(file_map)} managed files verified).")
    else:
        print(f"Assembled demo/ ({len(changes)} file(s) changed, {len(file_map)} total managed files).")

    if args.package_zip:
        out = package_demo_zip(root, args.package_zip)
        print(f"Packaged demo archive: {out} ({out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
