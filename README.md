# Obsidian-XPKM

**English** | [简体中文](README.zh-CN.md)

**Obsidian-XPKM** is a full-stack, lightweight, AI-native Personal Knowledge Management (PKM) workspace for Obsidian. It combines a calibrated standalone theme, a 12-module zero-bloat workspace plugin, a local hybrid search & MCP engine (SQLite FTS5 + Vector + reranking), user-facing vault setup skills/agents, and a complete ready-to-open demo vault—governed by independent `versions.ini` versioning and atomic GitHub Actions pipelines.

![Obsidian-XPKM Dual Theme Preview](themes/xpkm/screenshot.png)

---

## Visual Showcase

| Dark Mode | Light Mode |
| :---: | :---: |
| ![Home Dashboard Dark](themes/xpkm/screenshots/03-home-dashboard-dark.png)<br/>*Native XPKM Home Dashboard, 3-Column Kanban & Brain Grid* | ![Home Dashboard Light](themes/xpkm/screenshots/04-home-dashboard-light.png)<br/>*Home Dashboard (Light Mode)* |
| ![Daily Diary & Sidebar Dark](themes/xpkm/screenshots/01-diary-timeline-dark.png)<br/>*Daily Diary Banner, Calendar Sidebar & Live-Preview Composer* | ![Daily Diary & Sidebar Light](themes/xpkm/screenshots/02-diary-timeline-light.png)<br/>*Daily Diary & Calendar Sidebar (Light Mode)* |
| ![Dynamic Timeline Dark](themes/xpkm/screenshots/05-dynamic-timeline-dark.png)<br/>*Paginated Multi-Track Dynamic Timeline* | ![Dynamic Timeline Light](themes/xpkm/screenshots/06-dynamic-timeline-light.png)<br/>*Dynamic Timeline (Light Mode)* |
| ![Knowledge Editorial Dark](themes/xpkm/screenshots/07-knowledge-editorial-dark.png)<br/>*Callout Matrix, Floating TOC, Codeblocks & Web Cards* | ![Knowledge Editorial Light](themes/xpkm/screenshots/08-knowledge-editorial-light.png)<br/>*Knowledge Editorial (Light Mode)* |

---

## Components

| Component | Type | Directory | Documentation | Releases |
| --- | --- | --- | --- | --- |
| **XPKM Theme** | Obsidian Theme | [`themes/xpkm/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/themes/xpkm) | [English](themes/xpkm/README.md) · [简体中文](themes/xpkm/README.zh-CN.md) | [Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) |
| **XPKM Suite** | Obsidian Plugin (12 modules + 5 services) | [`plugins/xpkm-suite/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/plugins/xpkm-suite) | [English](plugins/xpkm-suite/README.md) · [简体中文](plugins/xpkm-suite/README.zh-CN.md) | [Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) |
| **XPKM Engine** | Local Python CLI & MCP Server | [`engine/xpkm/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/engine/xpkm) | [English](engine/xpkm/README.md) · [简体中文](engine/xpkm/README.zh-CN.md) | [Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) |
| **Companion Setup Kit** | Fonts, Base Configs, Templates, Vault Skills & Agents | [`setup/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/setup) | Deployed via [`setup/installers/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/setup/installers) | Bundled |
| **Demo Vault** | Ready-to-open Showcase Obsidian Vault | [`demo/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/demo) | [SHOWCASE-GUIDE.md](demo/SHOWCASE-GUIDE.md) | [Bundle Zip](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) |

## Architecture & Design Documents

- **Knowledge Base Philosophy**: [docs/philosophy.md](docs/philosophy.md) · [中文版](docs/philosophy.zh-CN.md)
- **Query & Taxonomy Design**: [docs/query-and-taxonomy.md](docs/query-and-taxonomy.md) · [中文版](docs/query-and-taxonomy.zh-CN.md)
- **Repository Self-Iteration & Agent Guide**: [AGENTS.md](AGENTS.md) · [`.agents/architecture.md`](.agents/architecture.md) · [`.agents/release-playbook.md`](.agents/release-playbook.md)

---

## Repository Layout

```text
Obsidian-XPKM/
├── .agents/               # Repo self-iteration playbooks & maintainer skill (for developing THIS repo)
├── .github/               # Component catalog, atomic workflows, release orchestrator & run cleanup
├── docs/                  # Deep-dive philosophy and query/taxonomy design documents
├── themes/xpkm/           # Standalone XPKM theme source + README
├── plugins/xpkm-suite/    # Modular TypeScript plugin source + unit tests + README
├── engine/xpkm/           # Zero-dependency Python hybrid retrieval CLI & MCP server + tests
├── setup/                 # User-facing vault companion kit (fonts, base configs, templates, skills, agents, installers)
├── demo/                  # Complete ready-to-open Obsidian demo vault (assembled & committed)
├── scripts/               # Demo assembly, Git auto-assemble hooks, versions.ini & release scripts
└── versions.ini           # Single source of truth for component & bundle versions
```

---

## Quick Start

### 1. Open the Demo Vault Immediately

```bash
git clone https://github.com/zhangyxXyz/Obsidian-XPKM.git
cd Obsidian-XPKM
```

Open `demo/` directly in Obsidian (**Open folder as vault**). All theme files, built plugin artifacts, bundled `.woff2` fonts, templates, and showcase notes are pre-assembled. Prebuilt packages are also published on [GitHub Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases).

### 2. Auto-Assemble Latest Builds on Pull

After cloning, install the local Git hooks once so every `git pull` / `git checkout` automatically compiles and assembles the latest theme, plugin, and engine builds into `demo/`:

```bash
python scripts/install_hooks.py
```

Or run assembly manually anytime before committing `demo/`:

```bash
python scripts/assemble_demo.py
python scripts/assemble_demo.py --check   # Verify zero drift between sources and demo/
```

### 3. Deploy to Your Own Obsidian Vault

```powershell
# Windows (PowerShell)
.\setup\installers\install-obsidian.ps1 -VaultPath "D:\MyVault"
```

```bash
# macOS / Linux
./setup/installers/install-obsidian.sh --vault "/path/to/MyVault"
```

---

## Versioning & Release Pipelines

- **Default Branch**: `main` (regular pushes and PRs run `check` mode only—tests, repo validation, and `demo/` sync verification).
- **Version Source of Truth**: [`versions.ini`](versions.ini) defines independent versions for `[bundle]`, `[xpkm]`, `[xpkm-suite]`, and `[xpkm-engine]`.
- **Explicit Release Tag Triggers**:
  - Full combined release (all components + `Obsidian-XPKM-demo-vX.Y.Z.zip`): push tag `v<X.Y.Z>` (e.g. `v1.0.0`) matching `[bundle]`.
  - Single component release: push tag `<component>/v<X.Y.Z>` (e.g. `xpkm/v1.0.0`, `xpkm-suite/v1.0.0`, `xpkm-engine/v1.0.0`).
  - Arbitrary combinations: trigger [**Actions → Obsidian-XPKM → Run workflow**](https://github.com/zhangyxXyz/Obsidian-XPKM/actions/workflows/release.yml) (`targets`: `all` or comma-separated names; `mode`: `check` or `publish`).
- **Transactional Draft Publishing**: Releases upload SHA-256 verified packages into temporary Draft Releases first; only when every selected atomic pipeline succeeds are they published atomically (otherwise temporary drafts are rolled back automatically).
- **Automated Run Retention**: `.github/workflows/delete-old-workflow-runs.yml` runs weekly to retain each workflow's 6 newest runs plus all runs from the last 30 days.

---

## Acknowledgements

Special thanks to [**Blue Topaz for Obsidian**](https://github.com/pkm-er/Blue-Topaz_Obsidian-css) (`https://github.com/pkm-er/Blue-Topaz_Obsidian-css`). A substantial portion of the CSS source code and styling in `themes/xpkm/`—including workspace backgrounds, custom Callouts, rainbow outlines, colorful file-tree styling, and layout `cssclasses`—is directly referenced and adapted from Blue Topaz. Full credit to the original authors and contributors.

## License

Released under the [MIT License](LICENSE).
