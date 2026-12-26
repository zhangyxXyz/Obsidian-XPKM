#!/usr/bin/env python3
"""Resolve target selection, release mode, and explicit vX.Y.Z / <component>/vX.Y.Z tags."""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

from versions import load_catalog, read_versions, repo_root

FULL_TAG_RE = re.compile(r"^v([0-9]+\.[0-9]+\.[0-9]+)$")
COMPONENT_TAG_RE = re.compile(r"^([a-z0-9][a-z0-9-]*)/v([0-9]+\.[0-9]+\.[0-9]+)$")


def parse_selection(value: str, available: list[str]) -> list[str]:
    raw = (value or "all").strip()
    names = [item.strip() for item in raw.split(",") if item.strip()]
    if names == ["all"]:
        if not available:
            raise ValueError("No components registered in .github/catalog.json")
        return list(available)
    if not names or "all" in names:
        raise ValueError("Use 'all', one component name, or comma-separated component names")
    unknown = set(names) - set(available)
    if unknown:
        raise ValueError(f"Unknown component(s): {', '.join(sorted(unknown))}")
    return list(dict.fromkeys(names))


def parse_release_tag(tag: str, available: list[str], versions: dict[str, str]) -> dict[str, Any]:
    full_match = FULL_TAG_RE.fullmatch(tag)
    if full_match:
        ver = full_match.group(1)
        if ver != versions["bundle"]:
            raise ValueError(
                f"Tag {tag!r} version {ver!r} differs from [bundle] version {versions['bundle']!r} in versions.ini"
            )
        return {
            "selected": list(available),
            "mode": "publish",
            "trigger_tag": tag,
            "bundle": True,
            "include_demo": True,
            "bundle_version": ver,
        }

    comp_match = COMPONENT_TAG_RE.fullmatch(tag)
    if comp_match:
        comp_name, ver = comp_match.group(1), comp_match.group(2)
        if comp_name not in available:
            raise ValueError(
                f"Tag {tag!r} references unregistered component {comp_name!r}; registered: {', '.join(available)}"
            )
        if ver != versions[comp_name]:
            raise ValueError(
                f"Tag {tag!r} version {ver!r} differs from [{comp_name}] version {versions[comp_name]!r} in versions.ini"
            )
        return {
            "selected": [comp_name],
            "mode": "publish",
            "trigger_tag": tag,
            "bundle": False,
            "include_demo": comp_name == "xpkm-demo",
            "bundle_version": versions["bundle"],
        }

    raise ValueError(
        f"Invalid release tag {tag!r}; expected 'vX.Y.Z' (full bundle) or '<component>/vX.Y.Z' (single component)"
    )


def make_plan(
    event: str,
    ref: str,
    selection: str,
    mode: str,
    include_demo: bool,
    available: list[str],
    versions: dict[str, str],
) -> dict[str, Any]:
    if event == "push" and ref.startswith("refs/tags/"):
        tag = ref.removeprefix("refs/tags/")
        return parse_release_tag(tag, available, versions)

    if event == "workflow_dispatch":
        resolved_mode = (mode or "check").strip()
        if resolved_mode not in {"check", "publish"}:
            raise ValueError("Mode must be 'check' or 'publish'")
        selected = parse_selection(selection, available)
        if include_demo and "xpkm-demo" not in selected:
            selected += parse_selection("xpkm-demo", available)
        return {
            "selected": selected,
            "mode": resolved_mode,
            "trigger_tag": "",
            "bundle": set(selected) == set(available),
            "include_demo": "xpkm-demo" in selected,
            "bundle_version": versions["bundle"],
        }

    # Default push to main / pull_request: always check all components, never publish.
    return {
        "selected": list(available),
        "mode": "check",
        "trigger_tag": "",
        "bundle": False,
        "include_demo": "xpkm-demo" in available,
        "bundle_version": versions["bundle"],
    }


def main() -> None:
    root = repo_root()
    catalog = load_catalog(root)
    available = list(catalog.keys())
    versions = read_versions(root / "versions.ini", catalog)

    plan = make_plan(
        event=os.environ.get("GITHUB_EVENT_NAME", "push"),
        ref=os.environ.get("GITHUB_REF", "refs/heads/main"),
        selection=os.environ.get("TARGET_SELECTION", "all"),
        mode=os.environ.get("TARGET_MODE", "check"),
        include_demo=os.environ.get("INCLUDE_DEMO", "false").lower() == "true",
        available=available,
        versions=versions,
    )

    github_output = os.environ.get("GITHUB_OUTPUT")
    if github_output:
        with open(github_output, "a", encoding="utf-8") as fh:
            for key, value in plan.items():
                if isinstance(value, bool):
                    serialized = "true" if value else "false"
                elif isinstance(value, list):
                    serialized = json.dumps(value)
                else:
                    serialized = str(value)
                fh.write(f"{key}={serialized}\n")
    print(json.dumps(plan))


if __name__ == "__main__":
    main()
