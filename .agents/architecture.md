# Repository Architecture & Self-Iteration Boundaries

This document defines how **Obsidian-XPKM** separates editable sources, companion distribution assets, and the committed ready-to-open `demo/` vault.

---

## 1. Two-Layer Agent Separation

| Layer | Location | Audience | Purpose |
| --- | --- | --- | --- |
| **Repo Self-Iteration** | `AGENTS.md`, `.agents/` | Maintainer agents & contributors | Explains how to evolve themes, plugins, engine, scripts, workflows, and `demo/` without drift |
| **Vault Companion Kit** | `setup/skills/`, `setup/agents/` | End users & vault-side AI assistants | Installed into a personal Obsidian vault for daily ingest, query, crystallize, and lint workflows |

---

## 2. Single Source of Truth (SSOT) vs Assembled `demo/`

`demo/` is intentionally committed as a **complete, ready-to-open Obsidian vault** so anyone cloning the repository can immediately open `demo/` in Obsidian. To prevent drift and file bloat:

### Owned by `scripts/assemble_demo.py` (Do NOT edit directly in `demo/`)

| Source (SSOT) | Target inside `demo/` | Build Step |
| --- | --- | --- |
| `themes/xpkm/{manifest.json,theme.css}` | `demo/.obsidian/themes/XPKM/` | Stamp version from `versions.ini` & copy |
| `plugins/xpkm-suite/` | `demo/.obsidian/plugins/xpkm-suite/{manifest.json,main.js,styles.css}` | Stamp version, run `npm run build`, copy runtime bundle |
| `setup/obsidian-base/plugin-defaults/xpkm-suite/data.json` | `demo/.obsidian/plugins/xpkm-suite/data.json` | Copy curated demo defaults (only when absent or `--reset-demo-data`) |
| `setup/obsidian-base/fonts/*.woff2` | `demo/.obsidian/fonts/` | Copy once (**never** duplicated into `demo/setup/`) |
| `setup/obsidian-base/plugins/{dataview,obsidian-style-settings}` | `demo/.obsidian/plugins/` | Copy baseline community plugins |
| `setup/obsidian-base/*.json` | `demo/.obsidian/` | Enforce `app.json`, `appearance.json`, `core-plugins.json`, `community-plugins.json`, `hotkeys.json`, `templates.json`, `types.json`, `daily-notes.json`, `workspaces.json` |
| `setup/templates/` | `demo/@templates/` | Sync native templates & user scripts |
| `setup/examples/@example/` | `demo/@example/` and `demo/setup/examples.json` | Bundle images under `@example/@attachments/`. Preserve personal files under `@example/custom/` and exclude them from distribution. |
| `engine/xpkm/{xpkm.py,mcp_server.py,xpkm_core/}` | `demo/setup/tools/xpkm/` | Copy Python runtime (excluding `__pycache__`, tests, eval) |
| `setup/skills/` & `setup/agents/` & `setup/installers/` | `demo/setup/{skills,agents,installers}/` | Sync companion distribution kit |
| `setup/guides/*.md` | `demo/setup/*.md` | Update only the corresponding guide files, preserving custom pages and navigation |

### Owned Directly in `demo/` (Editable Demo Content)

- Knowledge notes across `inbox/`, `infra/`, `life/`, `meta/`, `shared/`, `study/`, `work/`
- Curated guides: `demo/Home.md`, `demo/@INDEX.md`, `demo/SHOWCASE-GUIDE.md`, `demo/setup/@INDEX.md`, `demo/setup/obsidian-workstation-guide.md`
- Other demo attachments outside the example inventory, `demo/@config/`, `demo/@raw/` and `demo/@local/config.company-demo.yaml`

### Excluded from Git (`.gitignore`)

- `plugins/*/node_modules/`, `plugins/*/main.js`, `plugins/*/dist/`
- `**/__pycache__/`, `**/.pytest_cache/`
- `demo/@local/wiki.db*`, `demo/@local/.index.lock`, `demo/@local/.machine-id`, `demo/@local/obsidian-state.json`
- `demo/.obsidian/workspace.json`, `demo/.obsidian/workspace-mobile.json`, `**/*.sync-conflict*`

---

## 3. Automatic Local Assembly on Pull / Checkout

To fulfill the "auto-assemble latest theme and plugin builds into `demo/` whenever pulled" workflow:

1. Contributors run `python scripts/install_hooks.py` once after cloning.
2. This installs `.git/hooks/post-merge` and `.git/hooks/post-checkout` which invoke:
   ```bash
   python scripts/assemble_demo.py --skip-install
   ```
3. To bypass during rebase or batch operations, set `XPKM_SKIP_AUTO_ASSEMBLE=1`.
4. CI executes `python scripts/assemble_demo.py --check` on every push/PR to verify committed `demo/` runtime artifacts match the latest built sources.

---

## 4. Component Registration Invariants

Every publishable component must be registered in **all four places** (enforced by `scripts/validate.py`):

1. **Source directory** (`themes/<id>/`, `plugins/<id>/`, `engine/<id>/`, `setup/` or `demo/`) with a standalone `README.md`.
2. **`.github/catalog.json`** entry declaring `type`, `directory`, `workflow`, `display_name`, and `manifest` (if applicable).
3. **`versions.ini`** section `[<id>]` with a valid `X.Y.Z` semantic version.
4. **Atomic reusable workflow** `.github/workflows/<type>-<id>.yml` wired into `.github/workflows/release.yml`.
