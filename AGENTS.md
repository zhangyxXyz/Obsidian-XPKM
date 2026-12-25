# AGENTS.md — Obsidian-XPKM Repository Guide

This file is the primary entry point for AI agents and contributors iterating on the **Obsidian-XPKM** repository itself.

> **Important Distinction**:
> - **`.agents/`** (and this `AGENTS.md`) governs **how this repository develops, tests, assembles, and releases itself**.
> - **`setup/`** contains **user-facing companion assets** (Obsidian base configs, fonts, templates, installers, and the vault-facing `setup/skills/xpkm/` & `setup/agents/` used inside a user's personal knowledge base). Do not mix repo-maintenance rules into `setup/`.

---

## 1. Repository Map & Source-of-Truth Boundaries

| Directory | Role | Edit Directly? |
| --- | --- | :-: |
| `themes/<name>/` | Obsidian theme source code (`manifest.json`, `theme.css`, `README.md`) | **Yes (SSOT)** |
| `plugins/<name>/` | Obsidian plugin TypeScript source (`src/`, `tests/`, `manifest.json`, `styles.css`, `README.md`) | **Yes (SSOT)** |
| `engine/xpkm/` | XPKM Python CLI & MCP knowledge engine (`xpkm.py`, `mcp_server.py`, `xpkm_core/`, `tests/`, `eval/`) | **Yes (SSOT)** |
| `setup/` | User-facing companion assets (`obsidian-base/`, `templates/`, `skills/`, `agents/`, `installers/`) | **Yes (SSOT)** |
| `docs/` | Standalone architecture & philosophy docs (`philosophy.*`, `query-and-taxonomy.*`) | **Yes (SSOT)** |
| `demo/` | Complete ready-to-open Obsidian demo vault (committed whole) | **Notes: Yes · Assembled runtime artifacts: NO (use `assemble_demo.py`)** |
| `scripts/` | Build assembly, Git hooks, version stamping, release orchestration & repo validator | **Yes** |
| `.github/` | Component registry (`catalog.json`), atomic reusable workflows, top-level orchestrator, cleanup scripts | **Yes** |
| `.agents/` | Self-iteration playbooks & repository maintainer skill (`xpkm-repo-maintainer`) | **Yes** |

Read these companion playbooks before making structural changes:
- [`.agents/architecture.md`](.agents/architecture.md) — SSOT vs `demo/` assembly boundaries, deduplication rules, and component registration invariants.
- [`.agents/release-playbook.md`](.agents/release-playbook.md) — Adding new themes/plugins, managing `versions.ini`, and triggering `vX.Y.Z` / `<component>/vX.Y.Z` releases.
- [`.agents/skills/xpkm-repo-maintainer/SKILL.md`](.agents/skills/xpkm-repo-maintainer/SKILL.md) — End-to-end self-iteration workflow skill.

---

## 2. Hard Invariants (Never Violate)

1. **Never hand-edit assembled outputs inside `demo/`**:
   - Edit official examples in `setup/examples/@example/` and their images in its `@attachments/` subfolder. The builder owns the listed notes and images plus `demo/setup/examples.json`. Preserve shared root attachments. Leave `@example/custom/` for personal work and exclude it from distribution.
   - `demo/.obsidian/themes/XPKM/`, `demo/.obsidian/plugins/xpkm-suite/`, `demo/.obsidian/fonts/`, `demo/@templates/`, `demo/setup/tools/xpkm/`, `demo/setup/skills/`, `demo/setup/agents/`, and `demo/setup/installers/` are **owned by `scripts/assemble_demo.py`**.
   - Always edit the SSOT under `themes/`, `plugins/`, `engine/`, or `setup/`, then run `python scripts/assemble_demo.py` so `demo/` stays bit-for-bit synchronized before committing.
2. **Single source of truth for versions (`versions.ini`)**:
   - Every publishable component listed in `.github/catalog.json` plus `[bundle]` must have an exact `X.Y.Z` entry in `versions.ini`.
   - Sync manifests with `python scripts/versions.py --all --sync` (or automatically via `assemble_demo.py`).
3. **Every theme, plugin, and engine must maintain its own `README.md`**:
   - Enforced by `scripts/validate.py`.
   - Theme READMEs must preserve attribution to [`Blue-Topaz_Obsidian-css`](https://github.com/pkm-er/Blue-Topaz_Obsidian-css).
4. **Public repository privacy hygiene**:
   - Never commit real personal domains, LAN/public IPs, private hostnames, local machine absolute paths, `@local/wiki.db`, or `workspace.json`.
   - Demo network examples must strictly use fictional RFC 1918/5737/2606 ranges (`172.29.40.0/24`, `100.118.40.0/24`, `198.51.100.42`, `203.0.113.88`, `*.lab.example.org`, `*.demo.example.net`).
5. **Explicit release triggers only (default branch `main`)**:
   - Pushing to `main` or opening a PR runs `check` mode only (tests, validation, assembly check).
   - Builds & GitHub Releases trigger **only** on explicit tags (`v<version>` for full bundle, `<component>/v<version>` for single component) or manual `workflow_dispatch` with `mode=publish`.

---

## 3. Essential Commands

```bash
# Build all sources & assemble latest artifacts into demo/
python scripts/assemble_demo.py

# Verify demo/ matches latest built artifacts (CI check mode, no writes)
python scripts/assemble_demo.py --check

# Install local Git hooks (auto-assemble demo/ on git pull / git checkout)
python scripts/install_hooks.py

# Validate catalog.json, versions.ini, atomic workflows, READMEs, and privacy hygiene
python scripts/validate.py

# Run all test suites
python -m unittest discover -s scripts/tests -t .
python -m unittest discover -s engine/xpkm/tests -t engine/xpkm
npm --prefix plugins/xpkm-suite test
node --test .github/scripts/cleanup-workflow-runs.test.cjs
```
