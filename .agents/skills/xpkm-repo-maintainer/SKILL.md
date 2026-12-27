---
name: xpkm-repo-maintainer
description: Self-iteration and maintenance workflow for the Obsidian-XPKM repository. Use when modifying themes, plugins, the Python engine, companion setup assets, demo vault assembly, versions.ini, or GitHub Actions pipelines, or when adding a new theme/plugin or cutting a vX.Y.Z / <component>/vX.Y.Z release.
---

# Obsidian-XPKM Repository Maintainer Skill

Follow this procedure whenever iterating on the **Obsidian-XPKM** repository itself.

## Pre-Flight Rules

1. **Locate SSOT before editing**:
   - Themes → `themes/<name>/`
   - Plugins → `plugins/<name>/`
   - Python engine → `engine/xpkm/`
   - User-facing vault kit (fonts, base JSONs, templates, vault skills/agents, installers) → `setup/`
   - Keep the Python, PowerShell and Bash installers in `setup/installers/`. Test the extracted Setup kit, then run the target vault's `setup/installers/install_xpkm.py --vault .` twice in an isolated profile. Verify that the shared skill and client rules are installed once and existing client copies remain intact.
   - Long-form architecture/philosophy docs → `docs/`
   - Never hand-edit assembled outputs under `demo/.obsidian/themes/`, `demo/.obsidian/plugins/`, `demo/.obsidian/fonts/`, `demo/@templates/`, or `demo/setup/{tools,skills,agents,installers}/`.
   - Maintain official notes and images under `setup/examples/@example/`. Keep the example guide in `00-guide.md`. Store their images in `@example/@attachments/` and verify Markdown, banner and cover paths against the kit manifest. Preserve shared root assets during upgrades. Never import, overwrite, prune, package or publish `@example/custom/`. Check clean installation, opt-out and repeat updates with `scripts.tests.test_install_xpkm` and verify demo links with `scripts.tests.test_demo_navigation`.
   - Rebuild demo navigation from the assembled vault. Use `python -B demo/setup/tools/xpkm/xpkm.py --vault demo navigation --apply` and verify the next preview reports no changes. Keep explanations in ordinary notes. Never hand-edit `@INDEX.md`, including the example index.
2. **Preserve documentation & attribution**:
   - Update affected component `README.md` / `README.zh-CN.md` when adding user-visible features or settings.
   - Preserve explicit attribution to `https://github.com/pkm-er/Blue-Topaz_Obsidian-css` in `themes/xpkm/README*.md` and root `README*.md`.
3. **Zero private data**:
   - Never introduce personal domains, real LAN/public IPs, personal hostnames, local machine absolute paths, or `@local/wiki.db`.

## Standard Self-Iteration Procedure

### Step 1: Implement Source Changes
- Edit code/CSS/docs in the SSOT directory.
- If adding a new theme or plugin, follow `.agents/release-playbook.md` Section 2 (source dir + `README.md` + `.github/catalog.json` + `versions.ini` + atomic workflow + `release.yml` wiring).

### Step 2: Sync Versions & Assemble `demo/`
- If bumping versions, edit `versions.ini` first (never drift `manifest.json` from `versions.ini`).
- Run:
  ```bash
  python scripts/assemble_demo.py
  ```
- This stamps versions from `versions.ini`, compiles plugins, and synchronizes all runtime assets into `demo/`.

### Step 3: Run Verification Gates
Execute all relevant checks before reporting done:

```bash
python scripts/validate.py
python scripts/assemble_demo.py --check
python -m unittest discover -s scripts/tests -t .
python -m unittest discover -s engine/xpkm/tests -t engine/xpkm
npm --prefix plugins/xpkm-suite run typecheck
npm --prefix plugins/xpkm-suite test
node --test .github/scripts/cleanup-workflow-runs.test.cjs
```

### Step 4: Commit & (Optional) Trigger Release
- Commit SSOT changes together with updated `demo/` artifacts on `main`.
- Only tag and push (`v<version>` or `<component>/v<version>`) when explicitly requested to publish a release.
