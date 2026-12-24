#!/usr/bin/env python3
"""Retain only each component's current release (per versions.ini) and prune old releases,
orphaned temporary build drafts, and all GitHub Actions artifacts (preserving Git tags).
"""

from __future__ import annotations

import json
import os
import re
import subprocess
from typing import Any

from versions import load_catalog, read_versions, repo_root

BUNDLE_TAG_RE = re.compile(r"^v[0-9]+\.[0-9]+\.[0-9]+$")


def gh_api(endpoint: str, method: str = "GET") -> Any:
    repo = os.environ["GITHUB_REPOSITORY"]
    proc = subprocess.run(
        ["gh", "api", f"repos/{repo}/{endpoint}", "-X", method],
        text=True,
        capture_output=True,
        check=True,
    )
    return json.loads(proc.stdout) if proc.stdout.strip() else None


def list_releases() -> list[dict[str, Any]]:
    repo = os.environ["GITHUB_REPOSITORY"]
    proc = subprocess.run(
        ["gh", "api", f"repos/{repo}/releases?per_page=100", "--paginate", "--jq", ".[]"],
        text=True,
        capture_output=True,
        check=True,
    )
    return [json.loads(line) for line in proc.stdout.splitlines() if line.strip()]


def build_cleanup_plan(
    releases: list[dict[str, Any]],
    catalog: dict[str, Any],
    versions: dict[str, str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Return (releases_to_keep, releases_to_delete).

    Rules (fail-safe):
    - Keep every component's current stable release matching versions.ini (<name>/v<ver>)
      and the current bundle release (v<bundle_ver>).
    - Only delete an older stable release of a target if that target's CURRENT stable release
      is already published (never leave a component with zero published releases).
    - Delete orphaned temporary build drafts (`tmp-*`).
    - Unknown tags / unrelated releases are never touched.
    """
    expected_tags: dict[str, str] = {"bundle": f"v{versions['bundle']}"}
    for name in catalog:
        expected_tags[name] = f"{name}/v{versions[name]}"

    published_by_tag = {
        r["tag_name"]: r for r in releases if not r.get("draft") and not r.get("prerelease")
    }
    has_current = {target: (tag in published_by_tag) for target, tag in expected_tags.items()}

    # Build exact component tag matcher (longest names first to avoid prefix ambiguity)
    ordered_names = sorted(catalog.keys(), key=len, reverse=True)
    comp_re = re.compile(
        r"^(" + "|".join(re.escape(n) for n in ordered_names) + r")/v[0-9]+\.[0-9]+\.[0-9]+$"
    )

    keep: list[dict[str, Any]] = []
    remove: list[dict[str, Any]] = []

    for rel in releases:
        tag = rel.get("tag_name", "")
        if rel.get("draft"):
            if tag.startswith("tmp-"):
                remove.append(rel)
            else:
                keep.append(rel)
            continue

        if BUNDLE_TAG_RE.fullmatch(tag):
            if tag == expected_tags["bundle"]:
                keep.append(rel)
            elif has_current["bundle"]:
                remove.append(rel)
            else:
                keep.append(rel)
            continue

        m = comp_re.fullmatch(tag)
        if m:
            comp = m.group(1)
            if tag == expected_tags[comp]:
                keep.append(rel)
            elif has_current[comp]:
                remove.append(rel)
            else:
                keep.append(rel)
            continue

        # Unrecognized release: keep untouched
        keep.append(rel)

    return keep, remove


def cleanup_actions_artifacts() -> int:
    artifacts: list[dict[str, Any]] = []
    page = 1
    while True:
        data = gh_api(f"actions/artifacts?per_page=100&page={page}") or {}
        batch = data.get("artifacts", [])
        artifacts.extend(batch)
        if len(batch) < 100:
            break
        page += 1
    total_bytes = sum(int(a.get("size_in_bytes", 0)) for a in artifacts)
    for art in artifacts:
        gh_api(f"actions/artifacts/{art['id']}", "DELETE")
        print(f"Deleted Actions artifact: {art['name']} ({art['id']})")
    print(f"Deleted {len(artifacts)} Actions artifacts ({total_bytes} bytes). Release assets preserved.")
    return len(artifacts)


def main() -> None:
    root = repo_root()
    catalog = load_catalog(root)
    versions = read_versions(root / "versions.ini", catalog)
    all_releases = list_releases()
    keep, remove = build_cleanup_plan(all_releases, catalog, versions)

    for rel in remove:
        gh_api(f"releases/{rel['id']}", "DELETE")
        print(f"Deleted old/temp release (tag preserved): {rel['tag_name']}")

    cleanup_actions_artifacts()
    print(f"Cleanup complete: kept={len(keep)}, deleted_releases={len(remove)}.")


if __name__ == "__main__":
    main()
