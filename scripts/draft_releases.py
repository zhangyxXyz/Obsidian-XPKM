#!/usr/bin/env python3
"""Transactional GitHub Draft Release lifecycle: prepare -> upload -> finalize / abort.

Never uses GitHub Actions artifact storage; all build artifacts transit through
temporary unpublished Draft Releases and are SHA-256 verified before publishing.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from versions import load_catalog, read_versions, repo_root


def gh_api(endpoint: str, method: str = "GET", payload: dict[str, Any] | None = None) -> Any:
    repo = os.environ["GITHUB_REPOSITORY"]
    cmd = ["gh", "api", f"repos/{repo}/{endpoint}", "-X", method]
    stdin_data = None
    if payload is not None:
        cmd.extend(["--input", "-"])
        stdin_data = json.dumps(payload)
    proc = subprocess.run(cmd, input=stdin_data, text=True, capture_output=True, check=True)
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


def temp_tag(name: str, version: str) -> str:
    run_id = os.environ["GITHUB_RUN_ID"]
    attempt = os.environ["GITHUB_RUN_ATTEMPT"]
    return f"tmp-{name}-{run_id}-{attempt}-v{version}"


def final_tag(name: str, version: str) -> str:
    return f"v{version}" if name == "bundle" else f"{name}/v{version}"


def release_title(name: str, version: str, catalog: dict[str, Any]) -> str:
    if name == "bundle":
        return f"Obsidian-XPKM v{version}"
    display = catalog[name]["display_name"]
    return f"{display} v{version}"


def prepare(selected: list[str], include_demo: bool) -> None:
    root = repo_root()
    catalog = load_catalog(root)
    versions = read_versions(root / "versions.ini", catalog)
    existing = {r["tag_name"]: r for r in list_releases()}
    sha = os.environ["GITHUB_SHA"]

    targets = list(selected)
    if include_demo:
        targets.append("bundle")

    drafts: dict[str, dict[str, Any]] = {}
    for name in targets:
        ver = versions[name]
        ttag = temp_tag(name, ver)
        ftag = final_tag(name, ver)
        title = release_title(name, ver, catalog)

        # Create temporary annotated tag pointing to GITHUB_SHA
        refs = gh_api(f"git/matching-refs/tags/{ttag}") or []
        if not any(r.get("ref") == f"refs/tags/{ttag}" for r in refs):
            tag_obj = gh_api(
                "git/tags",
                "POST",
                {"tag": ttag, "message": title, "object": sha, "type": "commit"},
            )
            gh_api("git/refs", "POST", {"ref": f"refs/tags/{ttag}", "sha": tag_obj["sha"]})

        rel = existing.get(ttag)
        if rel:
            if not rel.get("draft"):
                raise RuntimeError(f"Cannot reuse published release {ttag}")
        else:
            body = (
                f"Automated release for **{title}**.\n\n"
                f"- Target: `{name}`\n"
                f"- Version: `{ver}` (from `versions.ini`)\n"
                f"- Commit: `{sha}`\n"
            )
            rel = gh_api(
                "releases",
                "POST",
                {
                    "tag_name": ttag,
                    "name": title,
                    "body": body,
                    "draft": True,
                    "make_latest": "false",
                },
            )
        drafts[name] = {
            "id": rel["id"],
            "temp_tag": ttag,
            "final_tag": ftag,
            "version": ver,
            "title": title,
        }
        print(f"Prepared draft release: {name} -> {ttag} (final: {ftag})", flush=True)

    github_output = os.environ.get("GITHUB_OUTPUT")
    if github_output:
        with open(github_output, "a", encoding="utf-8") as fh:
            fh.write(f"drafts={json.dumps(drafts, separators=(',', ':'))}\n")


def upload(name: str, directory: Path) -> None:
    drafts = json.loads(os.environ["DRAFT_TAGS"])
    item = drafts[name]
    repo = os.environ["GITHUB_REPOSITORY"]
    rel = gh_api(f"releases/{item['id']}")
    if not rel.get("draft") or rel.get("tag_name") != item["temp_tag"]:
        raise RuntimeError("Uploads are only permitted against the original unpublished draft")

    files = sorted(p for p in directory.iterdir() if p.is_file() and not p.name.endswith(".sha256"))
    if not files:
        raise RuntimeError(f"No release files found in {directory}")

    checksum_file = directory / f"{name}-{item['version']}.sha256"
    lines = [
        f"{hashlib.sha256(p.read_bytes()).hexdigest()}  {p.name}\n"
        for p in files
    ]
    checksum_file.write_text("".join(lines), encoding="utf-8")

    subprocess.check_call(
        ["gh", "release", "upload", item["temp_tag"], *map(str, files), str(checksum_file), "--clobber", "--repo", repo]
    )
    print(f"Uploaded {len(files)} artifact(s) + checksum to draft {item['temp_tag']}", flush=True)


def verify_draft_assets(item: dict[str, Any], collect: Path | None = None) -> dict[str, str]:
    repo = os.environ["GITHUB_REPOSITORY"]
    verified: dict[str, str] = {}
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        subprocess.check_call(
            ["gh", "release", "download", item["temp_tag"], "--dir", str(tmp_dir), "--repo", repo]
        )
        manifests = list(tmp_dir.glob("*.sha256"))
        if not manifests:
            raise RuntimeError(f"Missing .sha256 checksum manifest in draft {item['temp_tag']}")
        for mf in manifests:
            for line in mf.read_text(encoding="utf-8").splitlines():
                if not line.strip():
                    continue
                digest, fname = line.split("  ", 1)
                if Path(fname).name != fname or fname in verified:
                    raise RuntimeError(f"Invalid or duplicate checksum entry: {fname}")
                target = tmp_dir / fname
                if not target.is_file():
                    raise RuntimeError(f"Checksum references missing asset {fname}")
                actual = hashlib.sha256(target.read_bytes()).hexdigest()
                if actual != digest:
                    raise RuntimeError(f"Checksum mismatch for {fname}: expected {digest}, got {actual}")
                verified[fname] = digest
        assets = {p.name for p in tmp_dir.iterdir() if p.is_file() and p not in manifests}
        if not verified or assets != verified.keys():
            raise RuntimeError(f"Incomplete checksum coverage for draft {item['temp_tag']}")
        if collect is not None:
            for archive in tmp_dir.glob("*.zip"):
                if (collect / archive.name).exists():
                    raise RuntimeError(f"Duplicate archive: {archive.name}")
                archive.rename(collect / archive.name)
    return verified


def combine_drafts(drafts: dict[str, dict[str, Any]]) -> None:
    # Keep each component's archive. Raw theme and plugin assets share filenames.
    with tempfile.TemporaryDirectory() as tmp:
        directory = Path(tmp)
        expected = {}
        for name, item in drafts.items():
            verified = verify_draft_assets(item, directory)
            prefix = {"bundle": "Obsidian-XPKM-demo-v", "xpkm": "xpkm-theme-"}.get(name, f"{name}-")
            archive = f"{prefix}{item['version']}.zip"
            if {f for f in verified if f.endswith(".zip")} != {archive}:
                raise RuntimeError(f"Expected exactly one archive for {name}: {archive}")
            expected[archive] = verified[archive]
        upload("bundle", directory)
        if verify_draft_assets(drafts["bundle"]) != expected:
            raise RuntimeError("Merged release differs from verified component archives")


def delete_tag_if_exists(tag_name: str) -> None:
    refs = gh_api(f"git/matching-refs/tags/{tag_name}") or []
    if any(r.get("ref") == f"refs/tags/{tag_name}" for r in refs):
        gh_api(f"git/refs/tags/{tag_name}", "DELETE")


def retag_rebuild(drafts: dict[str, dict[str, Any]], previous: str, sha: str) -> None:
    """Move only the requested release tags, in one push guarded by their exact old objects."""
    if (os.environ.get("GITHUB_EVENT_NAME") != "workflow_dispatch"
            or os.environ.get("GITHUB_REF") != "refs/heads/main"
            or not re.fullmatch(r"[0-9a-f]{40}", previous)):
        raise ValueError("A rebuild requires manual dispatch on main and the full previous commit SHA")
    refs = {f"refs/tags/{item['final_tag']}": item for item in drafts.values()}
    remote = subprocess.check_output(["git", "ls-remote", "--tags", "origin"], text=True)
    objects = {ref: oid for oid, ref in (line.split() for line in remote.splitlines())}
    # Consolidated releases may have no separate component tags.
    if "bundle" in drafts and set(drafts) == set(load_catalog()) | {"bundle"}:
        bundle_ref = "refs/tags/" + drafts["bundle"]["final_tag"]
        refs = {ref: item for ref, item in refs.items() if ref == bundle_ref or ref in objects}
    leases = []
    for ref in refs:
        if objects.get(ref + "^{}", objects.get(ref)) != previous:
            raise ValueError(f"Unexpected previous commit for {ref}. No tags updated.")
        leases.append(f"--force-with-lease={ref}:{objects[ref]}")
    for item in refs.values():
        subprocess.check_call([
            "git", "-c", "user.name=github-actions[bot]",
            "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
            "tag", "-fa", item["final_tag"], "-m", item["title"], sha,
        ])
    subprocess.check_call(["git", "push", "--atomic", *leases, "origin", *refs])


def finalize(drafts: dict[str, dict[str, Any]]) -> None:
    sha = os.environ["GITHUB_SHA"]
    previous = os.environ.get("REPUBLISH_FROM")
    selected = drafts
    # 1. Verify every draft before publishing any of them (atomic all-or-nothing gate)
    components = {}
    if "bundle" in drafts and set(drafts) == set(load_catalog()) | {"bundle"}:
        combine_drafts(drafts)
        components = {name: item for name, item in drafts.items() if name != "bundle"}
        drafts = {"bundle": drafts["bundle"]}
    else:
        for name, item in drafts.items():
            verify_draft_assets(item)
            print(f"Verified checksums for draft {name} ({item['temp_tag']})", flush=True)

    # 2. Ensure final tag exists and publish each draft independently
    existing = {r["tag_name"]: r for r in list_releases()}
    if previous:
        retag_rebuild(selected, previous, sha)
    for name, item in drafts.items():
        ftag = item["final_tag"]
        ttag = item["temp_tag"]

        # Replace prior release on identical tag if re-publishing same version
        prior = existing.get(ftag)
        if prior and prior["id"] != item["id"]:
            gh_api(f"releases/{prior['id']}", "DELETE")

        refs = gh_api(f"git/matching-refs/tags/{ftag}") or []
        if not any(r.get("ref") == f"refs/tags/{ftag}" for r in refs):
            tag_obj = gh_api(
                "git/tags",
                "POST",
                {"tag": ftag, "message": item["title"], "object": sha, "type": "commit"},
            )
            gh_api("git/refs", "POST", {"ref": f"refs/tags/{ftag}", "sha": tag_obj["sha"]})

        gh_api(
            f"releases/{item['id']}",
            "PATCH",
            {
                "tag_name": ftag,
                "name": item["title"],
                "draft": False,
                "make_latest": "true" if name == "bundle" else "false",
            },
        )
        delete_tag_if_exists(ttag)
        print(f"Published release {ftag}", flush=True)

    if components:
        abort(components)


def abort(drafts: dict[str, dict[str, Any]]) -> None:
    for name, item in drafts.items():
        try:
            rel = gh_api(f"releases/{item['id']}")
            if rel and rel.get("draft"):
                gh_api(f"releases/{item['id']}", "DELETE")
        except Exception as exc:
            print(f"Warning: could not delete draft release {name}: {exc}", flush=True)
        try:
            delete_tag_if_exists(item["temp_tag"])
        except Exception as exc:
            print(f"Warning: could not delete temp tag {item['temp_tag']}: {exc}", flush=True)
        print(f"Cleaned temporary draft for {name}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("prepare")
    up = sub.add_parser("upload")
    up.add_argument("target")
    up.add_argument("--directory", type=Path, required=True)
    sub.add_parser("finalize")
    sub.add_parser("abort")
    args = parser.parse_args()

    if args.command == "prepare":
        selected = json.loads(os.environ["SELECTED_TARGETS"])
        include_demo = os.environ.get("INCLUDE_DEMO", "false").lower() == "true"
        prepare(selected, include_demo=include_demo)
    elif args.command == "upload":
        upload(args.target, args.directory)
    elif args.command == "finalize":
        finalize(json.loads(os.environ["DRAFT_TAGS"]))
    else:
        abort(json.loads(os.environ["DRAFT_TAGS"]))


if __name__ == "__main__":
    main()
