# Obsidian-XPKM

**English** | [简体中文](README.zh-CN.md)

**Obsidian-XPKM** brings daily tasks, quick notes and reference material together in an Obsidian vault. Browse the Markdown files by folder or search them offline with Python. The theme, workspace plugin and search engine are also available separately.

**[Download the demo vault](https://github.com/zhangyxXyz/Obsidian-XPKM/releases/latest)** · [Quick start](#quick-start) · [All release packages](https://github.com/zhangyxXyz/Obsidian-XPKM/releases)

## What's new in v1.0.3

- **Local navigation.** Each device builds its own `@INDEX.md` pages and root `Home.md` from visible notes. Updates back up legacy navigation and preserve custom home pages.
- **Offline search on first use.** Setup builds local full-text and link indexes. Desktop maintenance can update `wiki.db` without calling a model. See the [search architecture guide in the vault (Chinese)](demo/setup/knowledge-architecture.md) and the [Syncthing template](setup/syncthing.stignore).

- **Install only what you need.** Download Setup from [Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) and select any combination of the five components. Setup checks each package version and SHA-256 digest.
- **Preview updates to an existing vault.** Setup preserves personal notes, settings and templates, stops on locally modified code and keeps the demo in a separate folder.

## Try it in the demo

- **Find a note offline.** Double-click a folder to open its `@INDEX.md`. Tree search follows these links and returns matching passages with file paths and line numbers, even without a database or model.
- **Keep one note per track per day.** Work, personal and study diaries live under `work/diary/`, `life/diary/` and `study/diary/`, grouped by month by default. See the [daily note example](setup/examples/@example/06-diary-and-timeline.md).
- **Review memos on Home.** Filter entries marked `#待整理` and turn a memo into a task while keeping the original entry in your diary.
- **Work with illustrations and reading cards.** Browse a note's images in a gallery, edit Draw.io diagrams on desktop and track reading and viewing progress. Try the [seven examples](demo/@example/@INDEX.md).

![Obsidian-XPKM Dual Theme Preview](themes/xpkm/screenshot.png)

---

## Visual Showcase

| Dark Mode | Light Mode |
| :---: | :---: |
| ![Home Dashboard Dark](themes/xpkm/screenshots/03-home-dashboard-dark.png)<br/>*Home, task board and recent memos* | ![Home Dashboard Light](themes/xpkm/screenshots/04-home-dashboard-light.png)<br/>*Home Dashboard (Light Mode)* |
| ![Daily Diary & Sidebar Dark](themes/xpkm/screenshots/01-diary-timeline-dark.png)<br/>*Daily Diary Banner, Calendar Sidebar & Live-Preview Composer* | ![Daily Diary & Sidebar Light](themes/xpkm/screenshots/02-diary-timeline-light.png)<br/>*Daily Diary & Calendar Sidebar (Light Mode)* |
| ![Dynamic Timeline Dark](themes/xpkm/screenshots/05-dynamic-timeline-dark.png)<br/>*Paginated Multi-Track Dynamic Timeline* | ![Dynamic Timeline Light](themes/xpkm/screenshots/06-dynamic-timeline-light.png)<br/>*Dynamic Timeline (Light Mode)* |
| ![Callouts and outline in dark mode](themes/xpkm/screenshots/07-knowledge-editorial-dark.png)<br/>*Callouts and floating table of contents* | ![Callouts and outline in light mode](themes/xpkm/screenshots/08-knowledge-editorial-light.png)<br/>*Reading view in light mode* |
| ![Draw.io in dark mode](themes/xpkm/screenshots/09-drawio-dark.png)<br/>*Draw.io diagrams in a note* | ![Draw.io in light mode](themes/xpkm/screenshots/10-drawio-light.png)<br/>*The same SVGs in light mode* |

---

## Components

| Component | What it provides | Documentation | Package in [Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) |
| --- | --- | --- | --- |
| [XPKM Theme](themes/xpkm/) | Light and dark styles for Obsidian | [English](themes/xpkm/README.md) · [简体中文](themes/xpkm/README.zh-CN.md) | `xpkm-theme-*.zip` |
| [XPKM Suite](plugins/xpkm-suite/) | 12 configurable modules, diagrams and reading cards | [English](plugins/xpkm-suite/README.md) · [简体中文](plugins/xpkm-suite/README.zh-CN.md) | `xpkm-suite-*.zip` |
| [XPKM Engine](engine/xpkm/) | Python CLI and MCP server with tree search, SQLite FTS5, optional vectors and reranking | [English](engine/xpkm/README.md) · [简体中文](engine/xpkm/README.zh-CN.md) | `xpkm-engine-*.zip` |
| [Setup kit](setup/) | Fonts, settings, templates, a shared skill, optional Codex roles and OpenSpec bridge, and installers | [Installation and upgrades](setup/README.md) | `xpkm-setup-*.zip` |
| [Demo vault](demo/) | A complete vault with sample notes | [Showcase guide](demo/SHOWCASE-GUIDE.md) | `Obsidian-XPKM-demo-v*.zip` |

## Architecture & Design Documents

See the Chinese guides for [Draw.io, reading cards and workspace commands](setup/guides/workspace-tools.md) and [one-time NAS retrieval](setup/guides/nas-retrieval.md).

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

### 1. Open the demo in Obsidian

Download the newest `Obsidian-XPKM-demo-v*.zip` from [Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases), extract it and choose **Open folder as vault**. Select the `Obsidian-XPKM-demo/` folder containing `Home.md` and `.obsidian/`. Enable **XPKM Suite** under **Settings → Community plugins** if prompted.

If you prefer Git, clone the repository and open its `demo/` folder. Both options include the built plugin, theme, fonts and templates.

```bash
git clone https://github.com/zhangyxXyz/Obsidian-XPKM.git
cd Obsidian-XPKM/demo
```

Click a folder to expand or collapse it. Double-click the name to open its `@INDEX.md` or create it if missing. XPKM Suite generates each list from immediate subfolders and local notes. Folder links use the folder name. Note links use the first H1 or the filename if no H1 exists. Put reading guides in regular notes. See [navigation and search](docs/query-and-taxonomy.md).

The [layout and interaction examples](demo/@example/@INDEX.md) cover seven topics, including [images and media](demo/@example/02-media-images-and-codeview.md) and [Draw.io diagrams](demo/@example/07-drawio.md). The live queries in example 05 require Dataview. Enable JavaScript queries for the section counts. Assembly preserves local installations of Dataview and Style Settings. Release packages include only their default settings.

### 2. Try offline search

With Python 3.10 or later, run this from the extracted vault root or from `demo/` in a checkout. Use `python3` if needed on macOS or Linux.

```bash
python -B setup/tools/xpkm/xpkm.py --vault . query "Lumen" --mode tree --top-k 2
```

The results point to the graphics note on Lumen reflections and show the directory links that led to it. For more options, see [model settings](setup/guides/model-access.md) and [Obsidian CLI discovery](setup/guides/obsidian-cli.md).

### 3. Create your own vault

From the extracted demo or the root of a cloned repository, preview installation into a separate, empty folder. If you ran the search from the clone's `demo/` folder, run `cd ..` first. Replace `../MyVault` with your target path.

```bash
python -B setup/installers/install_xpkm.py --vault ../MyVault --init --install-obsidian --skip-user --dry-run
```

Review the paths and conflicts, then remove `--dry-run` to install. The new vault includes the theme, plugin, fonts, templates and tools. Demo diaries and tasks stay in the demo. Keep `--skip-user` to leave your user profile and default vault unchanged. For an existing XPKM vault, omit `--init` and consult the [upgrade guide](setup/README.md).

To use this vault with a local assistant, omit `--skip-user`. On every platform, Setup saves the default vault path in `~/.config/xpkm/root` and installs the shared skill in `~/.agents/skills/xpkm/`. The CLI honors `--vault` first, then reads the default path. It searches upward from the script only if the file is absent. An invalid saved path stops the command.

Clients that need their own installation get the full skill. For detected clients, Setup keeps the XPKM rules in `~/.agents/AGENTS.md` and adds a short reference where needed. See [client paths and options](setup/guides/getting-started.md#本机技能和全局提示). Use `--skip-rules` to leave global rules unchanged.

Add `--with-agents` for three optional roles in an existing Codex profile. If your project uses OpenSpec, you can independently add the bridge with `--with-openspec`.

Add `--with-examples` to install the [example pack](setup/examples/@example/) and receive updates from subsequent local kits. Use `--without-examples` to skip one update. Official images live under `@example/@attachments/`. Keep personal examples in `@example/custom/`. The installer and release builder leave this folder alone.

### 4. Install or update selected components from GitHub

Extract the latest `xpkm-setup-*.zip`. From inside `xpkm-setup/`, preview the theme and plugin update. Remove `--dry-run` to apply it.

```bash
python -B setup/installers/install_xpkm.py --github --components xpkm,xpkm-suite --vault ../MyVault --dry-run
```

Use `personal` for the theme, plugin, engine and setup kit. Use `all` with a separate `--demo-dir ../Demo` for all five. GitHub mode requires `--vault` and updates only vault components. Use the latest extracted installer to pick up new guides. If you use the example pack, [update it separately](setup/README.md#可选示例) from the extracted kit. Then run the [local installer](setup/guides/getting-started.md#同步后的库安装本机工具) from the target vault to set the default and install the shared skill. See the [upgrade guide](setup/README.md) before adopting legacy files.

### For contributors

After cloning, you can install local Git hooks to rebuild `demo/` after merges and checkouts.

```bash
python scripts/install_hooks.py
```

You can also build and verify `demo/` manually before committing.

```bash
python scripts/assemble_demo.py
python scripts/assemble_demo.py --check   # Verify zero drift between sources and demo/
```

---

## Versioning & Release Pipelines

Pushes and pull requests to `main` run validation, tests and demo assembly checks. [`versions.ini`](versions.ini) sets the bundle and component versions independently.

- A full release such as `v1.0.3` has one download page with five ZIPs and one SHA-256 checksum file.
- Push a component tag such as `xpkm-suite/v1.0.3` to release just that component.
- To release the plugin and demo together, [run the workflow](https://github.com/zhangyxXyz/Obsidian-XPKM/actions/workflows/release.yml) with `mode=publish` and `targets=xpkm-suite,xpkm-demo`. Any subset gets one release per selected component. Selecting all five or `all` produces one bundle. Cleanup removes superseded releases and retains the latest full bundle and Git tags.

The workflow stages packages as drafts, verifies SHA-256 checksums and publishes after all selected builds pass. See the [release guide](.agents/release-playbook.md) for details.

The [weekly cleanup](.github/workflows/delete-old-workflow-runs.yml) keeps each workflow's six newest runs and all runs from the last 30 days.

---

## Acknowledgements

Special thanks to [**Blue Topaz for Obsidian**](https://github.com/pkm-er/Blue-Topaz_Obsidian-css) (`https://github.com/pkm-er/Blue-Topaz_Obsidian-css`). A substantial portion of the CSS source code and styling in `themes/xpkm/`—including workspace backgrounds, custom Callouts, rainbow outlines, colorful file-tree styling, and layout `cssclasses`—is directly referenced and adapted from Blue Topaz. Full credit to the original authors and contributors.

## License

Released under the [MIT License](LICENSE).
