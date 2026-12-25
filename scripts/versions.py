#!/usr/bin/env python3
"""Read versions.ini and synchronize or verify component manifest versions."""

from __future__ import annotations

import argparse
import configparser
import json
import re
from pathlib import Path
from typing import Any

SEMVER_RE = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+$")


def repo_root() -> Path:
    return Path(__file__).resolve().parents[1]


def load_catalog(root: Path | None = None) -> dict[str, dict[str, Any]]:
    base = root or repo_root()
    return json.loads((base / ".github" / "catalog.json").read_text(encoding="utf-8"))


def read_versions(path: Path, catalog: dict[str, Any]) -> dict[str, str]:
    config = configparser.ConfigParser(interpolation=None)
    with path.open(encoding="utf-8") as fh:
        config.read_file(fh)
    expected_sections = set(catalog.keys()) | {"bundle"}
    if config.defaults() or set(config.sections()) != expected_sections:
        missing = sorted(expected_sections - set(config.sections()))
        extra = sorted(set(config.sections()) - expected_sections)
        raise ValueError(
            f"versions.ini sections must match catalog + [bundle] (missing={missing}, extra={extra})"
        )
    versions: dict[str, str] = {}
    for section in sorted(expected_sections):
        if set(config[section].keys()) != {"version"}:
            raise ValueError(f"Expected only 'version' key in [{section}]")
        ver = config[section]["version"].strip()
        if not SEMVER_RE.fullmatch(ver):
            raise ValueError(f"Invalid semantic version in [{section}]: {ver!r} (expected X.Y.Z)")
        versions[section] = ver
    return versions


def _sync_json_version(path: Path, version: str, check_only: bool, *, lockfile: bool = False) -> bool:
    data = json.loads(path.read_text(encoding="utf-8"))
    records = [data, data["packages"][""]] if lockfile else [data]
    if all(record.get("version") == version for record in records):
        return False
    if check_only:
        raise ValueError(f"Version drift in {path}: expected {version!r}")
    for record in records:
        record["version"] = version
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    return True


def _sync_python_version(path: Path, version: str, check_only: bool) -> bool:
    source = path.read_text(encoding="utf-8")
    updated, count = re.subn(r'^__version__ = "[^"\n]+"$', f'__version__ = "{version}"', source, flags=re.M)
    if count != 1:
        raise ValueError(f"Expected one __version__ declaration in {path}")
    if updated == source:
        return False
    if check_only:
        raise ValueError(f"Version drift in {path}: expected {version!r}")
    path.write_text(updated, encoding="utf-8", newline="\n")
    return True


def sync_target(root: Path, name: str, version: str, catalog: dict[str, Any], check_only: bool = False) -> list[Path]:
    if name == "bundle":
        return []
    entry = catalog[name]
    changed: list[Path] = []
    for key in ("manifest", "package_json", "package_lock"):
        rel = entry.get(key)
        if not rel:
            continue
        target_path = root / rel
        if not target_path.is_file():
            raise FileNotFoundError(f"Missing versioned metadata file: {target_path}")
        if _sync_json_version(target_path, version, check_only, lockfile=key == "package_lock"):
            changed.append(target_path)
    if rel := entry.get("python_version_file"):
        if _sync_python_version(root / rel, version, check_only):
            changed.append(root / rel)
    return changed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", nargs="?", help="Component name or 'bundle'")
    parser.add_argument("--all", action="store_true", help="Operate on all registered components")
    parser.add_argument("--sync", "--prepare", dest="sync", action="store_true", help="Stamp versions.ini into manifests")
    parser.add_argument("--check", action="store_true", help="Fail if any manifest version differs from versions.ini")
    args = parser.parse_args()

    root = repo_root()
    catalog = load_catalog(root)
    versions = read_versions(root / "versions.ini", catalog)

    if args.all:
        targets = sorted(catalog.keys())
        for name in targets:
            if args.sync or args.check:
                sync_target(root, name, versions[name], catalog, check_only=args.check)
        print(json.dumps(versions, indent=2))
        return

    if not args.target:
        parser.error("Specify a target name (e.g. xpkm, xpkm-suite, xpkm-engine, bundle) or --all")
    if args.target not in versions:
        parser.error(f"Unknown target {args.target!r}; available: {', '.join(sorted(versions))}")

    ver = versions[args.target]
    if args.sync or args.check:
        sync_target(root, args.target, ver, catalog, check_only=args.check)
    print(ver)


if __name__ == "__main__":
    main()
