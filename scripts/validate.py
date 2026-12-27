#!/usr/bin/env python3
"""Validate Obsidian-XPKM repository invariants, workflow wiring, docs, and privacy hygiene."""

from __future__ import annotations

import re
import sys
from pathlib import Path

from assemble_demo import DEMO_PUBLIC_ATTACHMENTS, checked_examples, public_files
from versions import load_catalog, read_versions, repo_root, sync_target

BLUE_TOPAZ_URL = "https://github.com/pkm-er/Blue-Topaz_Obsidian-css"
PRIVACY_FORBIDDEN_RE = re.compile(
    r"onlyzyx|34\.94\.255\.18|101\.43\.255\.195|10\.10\.0\.252|10\.10\.0\.128|"
    r"SoftDataLibrary|lab\.example\.internal|aurora-demo\.example|"
    r"safeline|moviepilot|metatube|3x-ui|rt-be86u|ax86u",
    re.I,
)
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".pytest_cache", "fonts", "dataview", "obsidian-style-settings"}
SKIP_EXTS = {".woff2", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".db", ".zip", ".7z", ".ico", ".pdf"}


def validate_repo(root: Path) -> list[str]:
    errors: list[str] = []

    # 1. Core docs & self-iteration agent playbooks
    required_files = [
        "README.md",
        "README.zh-CN.md",
        "CHANGELOG.md",
        "CHANGELOG.zh-CN.md",
        "AGENTS.md",
        ".agents/architecture.md",
        ".agents/release-playbook.md",
        ".agents/skills/xpkm-repo-maintainer/SKILL.md",
        "docs/philosophy.md",
        "docs/philosophy.zh-CN.md",
        "docs/query-and-taxonomy.md",
        "docs/query-and-taxonomy.zh-CN.md",
        "setup/guides/knowledge-architecture.md",
        "setup/syncthing.stignore",
        "setup/examples/@example/00-guide.md",
        "engine/xpkm/xpkm_core/example_paths.py",
        "engine/xpkm/xpkm_core/example_links.py",
        "engine/xpkm/xpkm_core/references.py",
        "versions.ini",
        ".github/catalog.json",
        ".github/workflows/release.yml",
        ".github/workflows/cleanup-releases.yml",
        ".github/workflows/delete-old-workflow-runs.yml",
        ".github/scripts/cleanup-workflow-runs.cjs",
        ".github/scripts/cleanup-workflow-runs.test.cjs",
    ]
    for rel in required_files:
        if not (root / rel).is_file():
            errors.append(f"Missing required repository file: {rel}")

    if errors:
        return errors

    # Validate the public kit before assembling a vault. Contributor practice
    # notes belong in demo/@example/custom, never in the distributable sources.
    try:
        checked_examples(root / "setup/examples")
    except (OSError, ValueError) as exc:
        errors.append(f"Invalid example kit: {exc}")
    for path in sorted(DEMO_PUBLIC_ATTACHMENTS):
        if not (root / "demo" / path).is_file():
            errors.append(f"Missing standalone demo attachment: {path}")

    # 2. Bilingual navigation and release history
    for suffix, other in ((".md", ".zh-CN.md"), (".zh-CN.md", ".md")):
        readme = (root / f"README{suffix}").read_text(encoding="utf-8")
        for target in (f"README{other}", f"CHANGELOG{suffix}"):
            if f"]({target})" not in readme:
                errors.append(f"Root README{suffix} must link to {target}")

    # 3. Catalog, versions.ini, atomic workflows, and component READMEs
    catalog = load_catalog(root)
    try:
        versions = read_versions(root / "versions.ini", catalog)
    except Exception as exc:
        errors.append(f"versions.ini invalid: {exc}")
        return errors

    release_wf = (root / ".github/workflows/release.yml").read_text(encoding="utf-8")

    for name, entry in catalog.items():
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", name):
            errors.append(f"Invalid component id in catalog.json: {name!r}")
        comp_dir = root / entry["directory"]
        if not comp_dir.is_dir():
            errors.append(f"Missing component directory: {entry['directory']}")
        if not (comp_dir / "README.md").is_file():
            errors.append(f"Component {name} is missing standalone README.md in {entry['directory']}")

        wf_rel = entry["workflow"]
        if not (root / wf_rel).is_file():
            errors.append(f"Missing atomic workflow for {name}: {wf_rel}")
        if f"uses: ./{wf_rel}" not in release_wf:
            errors.append(f"Atomic workflow {wf_rel} is not wired into .github/workflows/release.yml")

        try:
            sync_target(root, name, versions[name], catalog, check_only=True)
        except Exception as exc:
            errors.append(str(exc))

    # 4. Theme Blue Topaz attribution
    for rel in ("themes/xpkm/README.md", "themes/xpkm/README.zh-CN.md", "README.md", "README.zh-CN.md"):
        if BLUE_TOPAZ_URL not in (root / rel).read_text(encoding="utf-8"):
            errors.append(f"Missing Blue-Topaz_Obsidian-css attribution URL in {rel}")

    # 5. Commercial font redistribution guard (only verified open-source fonts may be bundled)
    forbidden_font_re = re.compile(r"monolisa", re.I)
    files = sorted(public_files(root))
    for p in files:
        if p.suffix.lower() in {".woff2", ".woff", ".ttf", ".otf"} and forbidden_font_re.search(p.name):
            errors.append(f"Forbidden commercial font binary found: {p.relative_to(root).as_posix()}")

    # 6. Privacy regression scan (exclude this validator file itself)
    self_path = (root / "scripts/validate.py").resolve()
    for p in files:
        if p.resolve() == self_path:
            continue
        if any(part in SKIP_DIRS for part in p.parts) or p.suffix.lower() in SKIP_EXTS:
            continue
        if p.name in ("main.js", "package-lock.json"):
            continue
        txt = p.read_text(encoding="utf-8", errors="ignore")
        match = PRIVACY_FORBIDDEN_RE.search(txt)
        if match:
            errors.append(f"Privacy check failed in {p.relative_to(root).as_posix()}: matched {match.group(0)!r}")

    return errors


def main() -> None:
    root = repo_root()
    errors = validate_repo(root)
    if errors:
        print("Repository validation failed:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        sys.exit(1)
    print("OK: Repository structure, versions.ini, workflows, READMEs, and privacy checks passed.")


if __name__ == "__main__":
    main()
