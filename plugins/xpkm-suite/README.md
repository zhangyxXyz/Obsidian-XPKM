# XPKM Suite Plugin for Obsidian

**English** | [简体中文](README.zh-CN.md)

A lightweight, modular, zero-runtime-dependency Obsidian workspace plugin (`id: "xpkm-suite"`, desktop & mobile compatible) built for [**Obsidian-XPKM**](https://github.com/zhangyxXyz/Obsidian-XPKM). It consolidates daily knowledge workflows into **12 independently toggleable feature modules**, a built-in **Code & Config File View**, and **5 core platform services**—eliminating heavy community plugin bloat and multi-device `.obsidian/` sync conflicts.

---

## Feature Previews

| XPKM Home Dashboard (`M1`) & Calendar Sidebar (`M2`) | Dynamic Timeline Page (`M2`) |
| :---: | :---: |
| ![Home Dashboard](../../themes/xpkm/screenshots/03-home-dashboard-dark.png) | ![Dynamic Timeline](../../themes/xpkm/screenshots/05-dynamic-timeline-dark.png) |

| Daily Diary, Native `<% tp.* %>` Templates & Page Banner (`M9`) | Floating TOC (`M5`), Codeblocks (`M6`) & Web Cards (`M11`) |
| :---: | :---: |
| ![Diary & Sidebar](../../themes/xpkm/screenshots/01-diary-timeline-dark.png) | ![Editorial & TOC](../../themes/xpkm/screenshots/07-knowledge-editorial-dark.png) |

---

## Architecture Overview

### 12 Toggleable Feature Modules

Every module can be enabled or disabled independently in **Settings → XPKM Suite**:

| Module | ID | Platform | Key Capabilities |
| :-: | --- | :-: | --- |
| **M1** | `home-dashboard` | All | Native `XPKM Home` dashboard (`ItemView`) with KPI bar, quick search, multi-track 3-column task Kanban, inline Today Summary (`> [!summary]`), zero-hardcode dynamic Brain grid, and recent notes |
| **M2** | `todo-timeline` | All | Collapsible sidebar calendar (`Wxx` week gutter, 4 status micro-dots, 14-day pure-CSS trend chart), Live-Preview Timeline Composer card & popout modal, multi-track & daily diary sharding (`month`/`quarter`/`year`/`flat`), paginated dynamic timeline view, 3-state checkbox cycling (`[ ]` → `[/]` → `[x]`), rollover, daily summary draft, and yearly archiving (`archive/todo-YYYY.md`) |
| **M3** | `editing-toolbar` | All | Selection-preserving 5-section frosted popover (`statusbar-brush`, `floating-aa`, `top-docked`, or `bottom-docked`) with heading/block/inline formatting, 5 text colors, and 5 highlight brushes |
| **M4** | `workspace-plus` | All | Status-bar workspace manager with in-place rename, per-workspace `locked` vs `live` persistence mode, archive/reset snapshot commands, and dynamic `Workspace: Load <name>` commands |
| **M5** | `floating-toc` | All | Edge-docked (left/right) frosted-glass Floating TOC with `H1–H6` badges, `Alt+F` heading search, scroll-spy active chapter highlight, dual-view jump, pin/copy-as-links/collapse bar, and auto-hide on timeline pages |
| **M6** | `codeblock-lite` | All | Dual-view macOS-style codeblock headers, borderless compact 1–3 line mode, long-block semi-collapse, gutter sub-block folding, hover scope guide line, `Ctrl+Click` inline code copy, legacy `ad-*` Callouts, plus built-in **`XpkmCodeView`** for viewing/editing 70+ code & config extensions (`.yaml`, `.toml`, `.json`, `.ini`, `.sh`, `.ps1`, `.py`, `.ts`, `.cpp`, `.hlsl`, `.uproject`, etc.) |
| **M7** | `xpkm-bridge` | Desktop | Safe `execFile` bridge to the local XPKM Python engine (`xpkm.py`): hybrid search modal (`FTS5 + Vector + d3-nano` rerank, 1-hop graph neighbors, line jump), `lint`, `doctor`, `index --incremental`, and status-bar privacy shield |
| **M8** | `editor-qol` | All | Narrow-viewport sidebar auto-collapse, `view-mode` frontmatter switching, automatic MOC top navigation bar, controlled explorer folder hiding (`@local`, `@config`), file-tree auto-reveal, relative `.md#anchor` link copy, 3-state checkbox click, and cursor/scroll memory |
| **M9** | `image-tools` | All | Interactive image paste/drop archive & rename modal (generates depth-aware relative links into `@attachments/` or local assets with alignment/width modifiers), Reading-view zoom/pan lightbox, and **Native Page Banners** (folder picker, gradient/solid style, popover preview, Shift-drag vertical focal positioning) |
| **M10** | `frontmatter-touch` | All | Debounced frontmatter `updated` timestamp refresh (optional second-level precision & auto-init on file creation) with re-entrancy protection |
| **M11** | `link-embeds` | All | Rich web preview cards and native video/media embeds (Bilibili, YouTube, Vimeo, X/Twitter) in Reading and Live Preview modes |
| **M12** | `recent-files` | All | Lightweight left-sidebar Recent Files view (`ItemView`) with pagination, omitted paths/tags filtering, and optional bookmark exclusion |

### 5 Core Platform Services

1. **Native Dynamic Template & User-Script Engine (`TemplateScriptEngine`)**: Evaluates `<% tp.* %>` dynamic templates (Moment-style date formatting, prompts, suggesters, cursor placement) and custom scripts under `@templates/scripts/` without requiring Templater.
2. **Zero-Install Vault Font Loader (`VaultFontLoader`)**: Dynamically resolves `.obsidian/fonts/*.woff2` on first frame via `adapter.getResourcePath()` (`local(...)` priority + `woff2` fallback) with desktop symlink realpath boundary checks.
3. **Fail-Closed Privacy Isolation (`LocalConfigService`)**: Reads `@local/config.yaml` (`blocked_paths`) and hides sensitive folders across Home Dashboard, Todo tracks, Recent Files, Quick Search, Link Copy, and CLI Bridge; fails closed conservatively if YAML syntax is malformed.
4. **Machine-Local Volatile State (`LocalStateService`)**: Writes high-churn UI state (cursor/scroll offsets, active track, calendar collapse, TOC pin, recent file list) to `@local/obsidian-state.json` instead of `.obsidian/plugins/xpkm-suite/data.json`, preventing multi-device sync conflicts.
5. **Unified Timeline Store (`TimelineStoreService`)**: Supports both single-file timelines and sharded daily diary trees (`work/diary/YYYY-MM/YYYY-MM-DD.md`), indented subtask fingerprint writebacks, and yearly archive rollups.

---

## Requirements

- **Obsidian**: `1.8.0+` (tested on `1.12.x`, desktop & mobile)
- **Building & Unit Tests** *(source development only)*: Node.js `v22.6+` (uses native TypeScript type-stripping for `node --test`) and npm `10+`
- **Optional `xpkm-bridge` (`M7`)**: Python `3.10+` with the XPKM CLI engine (`xpkm.py`)

---

## Installation

### From Release / Built Artifacts

1. Download `manifest.json`, `main.js`, and `styles.css` from [GitHub Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) (or build from [`plugins/xpkm-suite/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/plugins/xpkm-suite)) into:
   ```text
   <your-vault>/.obsidian/plugins/xpkm-suite/
   ```
2. Open Obsidian **Settings → Community Plugins**, reload plugins, and enable **XPKM Suite**.

### Automated Vault Setup

Run the cross-platform installer (`install-obsidian.ps1` / `install-obsidian.sh`) from the repository root/setup directory to install `XPKM` theme, `XPKM Suite`, bundled fonts, and baseline `.obsidian/` settings together.

---

## Selected Command Palette Actions

- **Dashboard & Navigation**: Open Home Dashboard (`open-home-dashboard`), Open Recent Files (`open-recent-files`), Open XPKM Search (`open-search`), Open XPKM Hybrid Search (`query`)
- **Timeline & Diary**: Open Todo Calendar Sidebar (`open-todo-calendar-sidebar`), Open Dynamic Timeline Page (`open-dynamic-timeline-page`), Rollover Unfinished Todos (`rollover-unfinished-todos`), Generate Today Summary (`generate-today-summary`), Archive Past Years (`archive-past-years-todos`)
- **Editing & Workspace**: Toggle Editing Toolbar (`toggle-editing-toolbar`), Open Workspace Plus (`open-workspace-plus`), Archive / Reset Current Workspace (`archive-current-workspace` / `reset-current-workspace`), Search Floating TOC (`search-floating-toc`), Insert Standard Timestamp (`insert-standard-timestamp`), Copy Relative Markdown Link (`copy-relative-markdown-link`)
- **Banners, Code View & Privacy**: Choose / Remove Note Banner (`choose-note-banner` / `remove-note-banner`), Toggle Code View Read/Edit Mode (`toggle-code-view-read-edit`), Toggle Hidden Explorer Dirs (`toggle-hidden-explorer-dirs`), Reload `@local/config.yaml` Privacy Config (`reload-privacy-config`)
- **XPKM Engine Bridge (Desktop)**: `xpkm-lint`, `xpkm-doctor`, `xpkm-index-incremental`

---

## Development & Testing

```bash
cd plugins/xpkm-suite
npm install
npm run typecheck   # Run tsc --noEmit
npm test            # Run Node native test suites (tests/*.test.ts)
npm run build       # Typecheck + build minified production main.js via esbuild
npm run dev         # Watch mode for local development
```

### Project Layout

```text
plugins/xpkm-suite/
├── manifest.json
├── package.json
├── esbuild.config.mjs
├── tsconfig.json
├── styles.css
├── src/
│   ├── main.ts                # Plugin lifecycle, views, commands, privacy guard
│   ├── context.ts             # Shared host interface for modules
│   ├── types.ts               # Settings schema, module IDs, track normalization
│   ├── settings-tab.ts        # Full interactive settings UI
│   ├── services/              # font-loader, local-config, local-state, template-engine, timeline-store
│   ├── modules/               # 12 toggleable modules + code-view
│   └── utils/                 # markdown, module-logic, thino-composer, ui
└── tests/                     # Node native node:test unit test suites
```
