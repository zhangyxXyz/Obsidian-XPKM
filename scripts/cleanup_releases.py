#!/usr/bin/env python3
"""Prune superseded stable GitHub releases, preserving tags and unrelated data."""

from __future__ import annotations

import re
from typing import Any

from draft_releases import archive_prefix, gh_api, list_releases
from versions import load_catalog

VERSION = r"[0-9]+\.[0-9]+\.[0-9]+"
TAG = re.compile(rf"(?:([a-z0-9-]+)/)?v({VERSION})")


def build_cleanup_plan(
    releases: list[dict[str, Any]], catalog: dict[str, Any]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Keep the newest complete bundle and the latest available copy of each component.

    Compare the actual archive versions, since a bundle can contain different versions.
    Incomplete or unrelated releases cannot displace a working download. An older bundle
    is retained if it is still the sole source of a newer component.
    """
    candidates = set()
    best = {}
    for rel in releases:
        tag = TAG.fullmatch(rel.get("tag_name", ""))
        if not tag or rel.get("draft") or rel.get("prerelease"):
            continue
        single, version = tag.groups()
        if single and single not in catalog:
            continue
        files = {a["name"] for a in rel.get("assets", [])
                 if a.get("state") == "uploaded" and a.get("size", 0) > 0}
        if {f for f in files if f.endswith(".sha256")} != {f"{single or 'bundle'}-{version}.sha256"}:
            continue
        versions = {}
        for name in ([single] if single else catalog):
            pattern = re.compile(rf"{re.escape(archive_prefix(name))}({VERSION})\.zip")
            matches = [m[1] for f in files if (m := pattern.fullmatch(f))]
            if len(matches) == 1:
                versions[name] = matches[0]
        if not versions or (single and versions[single] != version):
            continue
        if not single and versions.keys() == catalog.keys():
            versions["bundle"] = version
        candidates.add(rel["id"])
        for name, ver in versions.items():
            rank = (tuple(map(int, ver.split("."))), rel.get("published_at") or "", not single, rel["id"])
            best[name] = max(best.get(name, rank), rank)

    # A partial historical bundle is only removed after a complete successor exists.
    winners = {rank[-1] for rank in best.values()}
    keep, remove = [], []
    for rel in releases:
        old = rel["id"] in candidates - winners
        if rel["tag_name"].startswith("v") and "bundle" not in best:
            old = False
        (remove if old else keep).append(rel)
    return keep, remove


def main() -> None:
    keep, remove = build_cleanup_plan(list_releases(), load_catalog())
    for rel in remove:
        gh_api(f"releases/{rel['id']}", "DELETE")
        print(f"Deleted superseded release (tag preserved): {rel['tag_name']}")
    print(f"Cleanup complete: kept={len(keep)}, deleted_releases={len(remove)}.")


if __name__ == "__main__":
    main()
