#!/usr/bin/env python3
"""Build theme/plugin/engine sources and assemble latest runtime artifacts into demo/."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import zipfile
from collections.abc import Iterator
from pathlib import Path

from versions import load_catalog, read_versions, repo_root, sync_target

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine/xpkm"))
from xpkm_core.config import load_xpkm_context  # noqa: E402
from xpkm_core.directory import article_label, render_index  # noqa: E402
from xpkm_core.example_links import check_example_links  # noqa: E402
from xpkm_core.example_paths import RENAMED_KIT_NOTES, example_manifest, example_sources, is_published_copy  # noqa: E402
from xpkm_core.ops import run_navigation  # noqa: E402
from xpkm_core.parser import parse_markdown_page  # noqa: E402
from xpkm_core.safety import is_reparse_or_symlink  # noqa: E402

SKIP_DIR_NAMES = {"__pycache__", ".pytest_cache", "node_modules", ".git"}
# Standalone demo notes also use banners and diagrams. Keep this explicit
# inventory independent of the optional kit and of the user's open vault.
DEMO_PUBLIC_ATTACHMENTS = {
    "@attachments/banners/anime-catgirl-plushies-blue.jpg",
    "@attachments/banners/anime-girl-pc-desk-setup.jpg",
    "@attachments/banners/anime-silver-hair-talisman-girl.jpg",
    "@attachments/banners/blue-spiral-vortex-glow.jpg",
    "@attachments/banners/chinese-ink-wash-landscape.jpg",
    "@attachments/banners/colorful-translucent-circles.jpg",
    "@attachments/banners/crimson-gold-ribbon-waves.jpg",
    "@attachments/banners/dark-constellation-network-mesh.jpg",
    "@attachments/banners/five-colorful-dandelions.jpg",
    "@attachments/banners/glowing-blue-cyber-microchip.jpg",
    "@attachments/banners/golden-hour-beach-sneakers.jpg",
    "@attachments/banners/laptop-coding-workspace-closeup.jpg",
    "@attachments/banners/layered-blue-ridge-mountains.jpg",
    "@attachments/banners/minimal-teal-ocean-waves-lighthouse.jpg",
    "@attachments/banners/misty-blue-mountain-peaks.jpg",
    "@attachments/banners/neon-magenta-violet-wave.jpg",
    "@attachments/banners/one-piece-nakama-alabasta.jpg",
    "@attachments/banners/open-book-sunglasses-yellow-flowers.jpg",
    "@attachments/banners/paper-plane-climbing-book-stack.jpg",
    "@attachments/banners/pastel-lavender-bokeh-sparkles.jpg",
    "@attachments/banners/pastel-mint-pink-3d-swirl.jpg",
    "@attachments/banners/pastel-retro-synth-poolside-collage.jpg",
    "@attachments/banners/purple-green-aurora-coastline.jpg",
    "@attachments/banners/soft-lilac-silk-ribbons.jpg",
    "@attachments/banners/sunset-filmstrip-photographer-boat.jpg",
    "@attachments/showcase/aurora-frame-graph.svg",
    "@attachments/showcase/lab-network-topology.svg",
    "@attachments/showcase/local-llm-pipeline.svg",
    "@attachments/showcase/xpkm-avatar-badge.svg",
    "@attachments/showcase/xpkm-book-cover.svg",
    "@attachments/showcase/xpkm-retrieval-flow.svg",
}
# Only the settings of these optional plugins belong to the demo. Preserve
# Obsidian's local installations across builds and keep them out of release zips.
LOCAL_PLUGIN_FILES = {
    f".obsidian/plugins/{plugin}/{asset}"
    for plugin in ("dataview", "obsidian-style-settings")
    for asset in ("main.js", "styles.css", "manifest.json")
}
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


def public_files(folder: Path) -> Iterator[Path]:
    """Prune local examples before descent, including on Windows junctions."""
    for base, dirs, names in os.walk(folder):
        current = Path(base)
        dirs[:] = [
            name for name in dirs
            if name.casefold() not in {".git", ".stfolder", ".stversions", ".trash", "_local"}
            and not (current.name.casefold() == "@example" and name.casefold() == "custom")
            and not is_reparse_or_symlink(current / name)
        ]
        for name in names:
            if name.casefold() in {".stignore", ".gitignore"} or ".sync-conflict" in name.casefold():
                continue
            path = current / name
            if not is_reparse_or_symlink(path) and path.is_file():
                yield path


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


def collect_tree_files(src_dir: Path, dst_root: Path, files: dict[Path, Path | bytes]) -> None:
    if not src_dir.is_dir():
        return
    for p in sorted(src_dir.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(src_dir)
        if any(part in SKIP_DIR_NAMES for part in rel.parts):
            continue
        files[dst_root / rel] = p


def checked_examples(source: Path) -> dict[str, bytes]:
    sources = example_sources(source)
    check_example_links(sources)
    return sources


def check_example_target(demo: Path, dst: Path) -> None:
    """Never overwrite a linked local note or an external directory during assembly."""
    path = demo
    for name in dst.relative_to(demo).parts:
        path /= name
        try:
            info = path.lstat()
        except FileNotFoundError:
            return
        if (stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                or (stat.S_ISREG(info.st_mode) and info.st_nlink != 1)):
            raise ValueError(f"Linked demo example destination: {path}")


def upgrade_demo_tracks(target: Path, defaults: Path) -> Path | bytes:
    """Update only former built-in tracks. Preserve unrelated curated settings."""
    settings = json.loads(target.read_text(encoding="utf-8-sig"))
    obsolete = {"timelineUseDiaryShards", "workTimelinePath", "lifeTimelinePath",
                "archiveThresholdLines", "includeCurrentYearArchiveInStats"}
    if not obsolete.intersection(settings):
        return target
    for key in obsolete:
        settings.pop(key, None)
    presets = json.loads(defaults.read_text(encoding="utf-8"))["todoTracks"]
    for tr in settings.get("todoTracks", []):
        for preset in presets:
            root = preset["id"]
            if tr.get("id") != root or tr.get("label") != preset["label"]:
                continue
            if tr.get("path") != root or (tr.get("paths") or [root])[0] != root:
                continue
            tr["path"] = preset["path"]
            tr["paths"] = list(dict.fromkeys([preset["path"], *(tr.get("paths") or [])[1:]]))
            tr["onlyDiary"] = True
    return (json.dumps(settings, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def build_assembly_map(root: Path, catalog: dict[str, dict], reset_demo_data: bool = False) -> tuple[dict[Path, Path | bytes], list[Path]]:
    """Return (destination -> source path or generated data, managed directories to prune)."""
    files: dict[Path, Path | bytes] = {}
    managed_dirs: list[Path] = []
    demo = root / "demo"
    obs = demo / ".obsidian"
    setup_src = root / "setup"

    # 1. Themes & plugins from catalog
    for name, entry in catalog.items():
        ctype = entry["type"]
        if ctype in ("setup", "demo"):
            # Setup has its own mapping below. Demo is the assembly destination.
            continue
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
                elif name == "xpkm-suite" and target_data.is_file() and default_data.is_file():
                    check_example_target(demo, target_data)
                    files[target_data] = upgrade_demo_tracks(target_data, default_data)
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

    # Ship a reference copy, never replace the device's active .stignore here.
    sync_template = setup_src / "syncthing.stignore"
    if sync_template.is_file():
        files[demo / "setup/syncthing.stignore"] = sync_template

    # Navigation is rebuilt from the installed guides and other visible notes below.
    for guide in (setup_src / "guides").glob("*.md"):
        if guide.name not in ("@INDEX.md", "INDEX.md"):
            files[demo / "setup" / guide.name] = guide

    # 5. Write only listed @example files. Never prune personal examples or
    # migrate existing vault-level attachments referenced by other notes.
    examples = setup_src / "examples"
    manifest = demo / "setup/examples.json"
    if examples.exists() or manifest.exists():
        sources = checked_examples(examples)
        for rel, data in sources.items():
            check_example_target(demo, demo / rel)
            files[demo / rel] = data
        check_example_target(demo, manifest)
        files[manifest] = example_manifest(sources)
        for note in sorted(public_files(demo / "@example")):
            rel = note.relative_to(demo).as_posix()
            if rel not in sources and rel != "@example/@INDEX.md" and rel not in {v[0] for v in RENAMED_KIT_NOTES.values()}:
                print(f"Local example preserved and excluded from release: {rel}", file=sys.stderr)

    return files, managed_dirs


def sync_files(root: Path, file_map: dict[Path, Path | bytes], managed_dirs: list[Path], check_only: bool) -> list[str]:
    drifts: list[str] = []
    expected_paths = set(file_map.keys())

    # Check or write expected files
    for dst, src in sorted(file_map.items()):
        if dst == src:
            continue
        if isinstance(src, bytes):
            matches = dst.is_file() and dst.read_bytes() == src
        else:
            matches = dst.is_file() and sha256_file(dst) == sha256_file(src)
        if not matches:
            rel = dst.relative_to(root).as_posix()
            if check_only:
                drifts.append(f"outdated-or-missing: {rel}")
            else:
                dst.parent.mkdir(parents=True, exist_ok=True)
                if isinstance(src, bytes):
                    dst.write_bytes(src)
                else:
                    shutil.copy2(src, dst)
                drifts.append(f"updated: {rel}")

    demo = root / "demo"
    for replacement, (old, checksum) in RENAMED_KIT_NOTES.items():
        previous = demo / old
        if previous in expected_paths:
            continue
        check_example_target(demo, previous)
        if not previous.is_file():
            continue
        expected_paths.add(previous)  # Exempt customized originals from generic pruning.
        if demo / replacement not in file_map or not is_published_copy(previous.read_bytes(), checksum):
            print(f"Local note preserved: {old}", file=sys.stderr)
            continue
        if check_only:
            drifts.append(f"stale-file: demo/{old}")
        else:
            previous.unlink()
            drifts.append(f"removed: demo/{old}")

    # Prune stale files inside managed directories
    for mdir in managed_dirs:
        if not mdir.is_dir():
            continue
        for existing in sorted(mdir.rglob("*")):
            if not existing.is_file():
                continue
            if existing not in expected_paths:
                rel = existing.relative_to(root).as_posix()
                if rel.startswith("demo/") and rel.removeprefix("demo/") in LOCAL_PLUGIN_FILES:
                    continue
                if check_only:
                    drifts.append(f"stale-file: {rel}")
                else:
                    existing.unlink()
                    drifts.append(f"removed: {rel}")

    return drifts


def sync_navigation(demo: Path, *, check_only: bool) -> list[str]:
    """Build the same offline views as a clean vault install. Do not touch the search DB."""
    ctx = load_xpkm_context(cli_vault=demo, allow_desktop_fallback=False, skip_model_profile=True)
    result = run_navigation(ctx, apply=not check_only)
    if not result["ok"] or result["warnings"]:
        raise ValueError(f"Demo navigation incomplete: {result['warnings']}")
    return [f"navigation: demo/{name}" for name in result["changed"]]


def package_demo_zip(root: Path, out_zip: Path) -> Path:
    demo = root / "demo"
    source = root / "setup/examples"
    examples = checked_examples(source) if source.exists() else {}
    if examples:
        examples["setup/examples.json"] = example_manifest(examples)
        # Local example pages are outside the public inventory. Derive the
        # packaged index from the approved bytes, never the open vault.
        entries = {}
        for rel, data in examples.items():
            if re.fullmatch(r"@example/[0-9]{2}-[^/]+\.md", rel):
                page = parse_markdown_page(rel, data.decode("utf-8-sig"))
                entries[Path(rel).name] = article_label(page, Path(rel).stem, [])
        examples["@example/@INDEX.md"] = render_index("@example", entries).encode("utf-8")
    out_zip.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        # Use curated bytes even if an open vault changes a diagram mid-build.
        for rel, data in examples.items():
            zf.writestr(f"Obsidian-XPKM-demo/{rel}", data)
        for p in sorted(public_files(demo)):
            rel = p.relative_to(demo).as_posix()
            if rel in examples or rel.casefold().startswith(("setup/examples/", "@example/")):
                continue
            if rel.casefold().startswith("@attachments/") and rel not in DEMO_PUBLIC_ATTACHMENTS:
                continue
            if rel.startswith("@local/") and rel != "@local/config.company-demo.yaml":
                continue
            if rel in LOCAL_PLUGIN_FILES:
                continue
            if any(part in SKIP_DIR_NAMES for part in p.relative_to(demo).parts):
                continue
            if any(rel.startswith(prefix) for prefix in DEMO_ZIP_EXCLUDE_PREFIXES):
                continue
            if rel.startswith("setup/installers/") and p.suffix == ".sh":
                info = zipfile.ZipInfo.from_file(p, f"Obsidian-XPKM-demo/{rel}")
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | 0o755) << 16
                zf.writestr(info, p.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
            else:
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
    changes.extend(sync_navigation(root / "demo", check_only=args.check))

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
