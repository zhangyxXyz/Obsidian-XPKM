# XPKM Suite Plugin for Obsidian

**English** | [简体中文](README.zh-CN.md)

**XPKM Suite** is the workspace plugin for [Obsidian-XPKM](../../README.md). Its 12 configurable modules cover daily tasks, memos, folder navigation, editing and search. On desktop, you can also edit Draw.io diagrams and connect to the XPKM Python engine. Mobile readers can view the saved diagrams directly.

[Download the plugin](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) · [Installation](#installation) · [Try the demo](../../README.md#quick-start)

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
| **M2** | `todo-timeline` | All | Collapsible calendar (`Wxx` weeks, activity markers, 14-day trend), task and memo composer, daily notes by track (`month`/`quarter`/`year`/`flat`), paginated timeline, memo list and counts, three-state checkboxes (`[ ]` → `[/]` → `[x]`), rollover and daily summaries |
| **M3** | `editing-toolbar` | All | Selection-preserving 5-section frosted popover (`statusbar-brush`, `floating-aa`, `top-docked`, or `bottom-docked`) with heading/block/inline formatting, 5 text colors, and 5 highlight brushes |
| **M4** | `workspace-plus` | All | Status-bar workspace manager with in-place rename, per-workspace `locked` vs `live` persistence mode, archive/reset snapshot commands, and dynamic `Workspace: Load <name>` commands |
| **M5** | `floating-toc` | All | Edge-docked (left/right) frosted-glass Floating TOC with `H1–H6` badges, `Alt+F` heading search, scroll-spy active chapter highlight, dual-view jump, pin/copy-as-links/collapse bar, and auto-hide on timeline pages |
| **M6** | `codeblock-lite` | All | Dual-view macOS-style codeblock headers, borderless compact 1–3 line mode, long-block semi-collapse, gutter sub-block folding, hover scope guide line, `Ctrl+Click` inline code copy, legacy `ad-*` Callouts, plus built-in **`XpkmCodeView`** for viewing/editing 70+ code & config extensions (`.yaml`, `.toml`, `.json`, `.ini`, `.sh`, `.ps1`, `.py`, `.ts`, `.cpp`, `.hlsl`, `.uproject`, etc.) |
| **M7** | `xpkm-bridge` | Desktop | Safe `execFile` bridge to the local XPKM Python engine (`xpkm.py`): hybrid search modal (`FTS5 + Vector + d3-nano` rerank, 1-hop graph neighbors, line jump), `lint`, `doctor`, `index --incremental`, and status-bar privacy shield |
| **M8** | `editor-qol` | All | Narrow-viewport sidebar auto-collapse, `view-mode` frontmatter switching, MOC navigation bar, double-click folder names to open `@INDEX.md`, controlled explorer folder hiding (`@local`, `@config`), file-tree auto-reveal, relative `.md#anchor` link copy, 3-state checkbox click, and cursor/scroll memory |
| **M9** | `image-tools` | All | Paste/drop and rename images with relative links and layout modifiers. In Reading view and Live Preview, click an illustration to open the note gallery. Use thumbnails, arrow keys or a swipe to navigate, scroll or pinch to zoom, drag to pan, and use the toolbar for actual size, reset and rotation. Press Esc to close. **Native Page Banners** support a folder picker, gradient/solid styles, popover preview and Shift-drag focal positioning. |
| **M10** | `frontmatter-touch` | All | Debounced `updated` timestamps with optional auto-init and second-level precision. Preserves existing timestamps on `status: archived` pages. Skips directory indexes, templates, installed tools and bundled guides. |
| **M11** | `link-embeds` | All | Rich web preview cards and native video/media embeds (Bilibili, YouTube, Vimeo, X/Twitter) in Reading and Live Preview modes |
| **M12** | `recent-files` | All | Lightweight left-sidebar Recent Files view (`ItemView`) with pagination, omitted paths/tags filtering, and optional bookmark exclusion |

With M8 enabled, add `view-mode: preview` to a note’s frontmatter to open it in Reading view. Use `live` for Live Preview or `source` for Source mode. A manual mode switch persists when you change tabs. Clicking the note again in File Explorer reapplies its declared mode.

### Home shortcuts (M1)

- **Refresh indexes** updates the folder pages (`@INDEX.md`) and the root overview (`Home.md`) through M8. On desktop, M7 then runs `index --incremental` for full-text and vector search over eligible notes when the CLI is available. The notification reports pending vectors.
- The **↻** button in the top corner reloads configuration and dashboard data without running an index command.
- The task and memo shortcuts prefill the timestamp and matching tag on diary tracks. The **Memos** section between the task board and daily summary shows the current track's entries, newest first. Browse older pages, filter pending memos, create a task or jump to the original entry. The completed-task date range does not filter memos.
- Mobile offers **Refresh directories** and local quick search. Once the notes have synced, use **Refresh indexes** on desktop to update full-text and vector search.

### Narrow panes and touch

The three task columns share the height of the tallest list, between 144 and 360 px. In panes up to 660 px wide, they stack and size independently up to 420 px each. Only overflowing task lists scroll, keeping their headings and counts visible.

Home shows the full daily summary. Its preview and editor grow and shrink with the text up to 240 px, or 200 px in panes up to 660 px wide. Longer text scrolls inside the card while the heading and controls stay visible.

Home, Timeline and the calendar sidebar adapt to their own pane widths. Timeline statistics wrap independently below the controls. On mobile, tap tags to select multiple filters and tap again to remove a filter. **All tags** clears the selection. On desktop use Ctrl-click or Cmd-click to select multiple tags.

### Tasks, memos and daily summaries (M2)

The sidebar and timeline read the same daily note. The default tracks use `work/diary/`, `life/diary/` and `study/diary/`. Each track stores one file per day, grouped by month by default. You can also use quarterly or yearly folders, or keep files directly in the track directory.

Put `#todo` and `#memo` on separate lines under their respective headings. Write timestamps on their own lines without a bullet.

```markdown
## 📋 待办清单

#todo

2026-12-24 09:00:00 #xpkm

- [ ] Check the diary template

## 💡 MEMO

#memo

2026-12-24 11:30:00 #idea #待整理

- Add source links to reference cards
- Keep the capture date as well

## 每日总结
```

This example produces one task and one memo flagged for review. All lines under one memo timestamp belong to the same entry. A new timestamp keeps section tags and clears local tags such as `#idea`. Blank lines simply separate paragraphs. A timestamp, tags or an empty checkbox alone never produces a task.

- For **quick entry**, choose 待办 (task) or 速记 (memo) to insert a timestamp and the corresponding mode tag. Use `#` to add categories, then press `Ctrl+Enter`. The plugin appends to the appropriate section, creating it if missing, and omits tags already declared there. The tag chips below the composer only filter the list.
- For **untimed submissions**, the composer compares category tags with the last group in the target section. Matching tags, including two empty sets, continue that group. A mismatch starts a new group using the selected diary date and current time. An empty section can start with an untimed list.
- To **review memos**, look for a purple dot on the calendar. Open 速记 to filter by date or tag, or search the text on the timeline page. Only entries marked `#待整理` count as pending review. Memos are excluded from task progress and rollover. 转为待办 creates a task, keeps the original memo, removes `#待整理` and adds `#已转待办` to prevent duplicate conversion.

### Directory navigation and maintenance (M8)

A single click keeps Obsidian’s native expand/collapse behavior. Double-click a managed folder name to rebuild and open its `@INDEX.md`. Missing descendant indexes are created on demand, including Topics and diary periods. Each directory lists its immediate subfolders first, then Markdown files in that directory. For example, `- [rendering](rendering/@INDEX.md)` uses the folder name and `- [Materials](materials.md)` uses the first visible H1 in the article. A missing H1 falls back to the filename without `.md`. Entries sort by path, newest first for diary months and dates.

In a configured XPKM vault, `autoMaintainIndexes` is on by default. Once the workspace and privacy policy are ready, M8 rebuilds missing `@INDEX.md` pages and the root `Home.md` locally. It batches file changes and metadata updates and writes only changed pages. This works on mobile and on desktops without Python. Run **刷新知识库目录 @INDEX.md** (`xpkm-suite:refresh-indexes`) to refresh manually after an offline edit.

Exclude `@INDEX.md`, `/Home.md` and `@local` from sync. Each device builds navigation from visible notes up to three levels deep and only direct notes in `meta/` and `setup/`. The optional `@example/@INDEX.md` lists numbered examples and leaves `@example/custom/` alone. A generated page contains standard display properties, a heading and the list of links. The root heading is `知识库目录`. Other headings match the folder name. Keep descriptions, banners and reading guides in regular notes. On refresh the plugin backs up handwritten indexes and legacy generated overviews in `@local/backups/navigation/` before replacing them. A failed backup leaves the original content intact. A custom `Home.md` stays untouched.

With M7 and M8 enabled on desktop, the plugin waits for about 12 idle seconds after opening the vault or editing notes. It runs `index --incremental --no-embed` to maintain full-text search and links in `@local/wiki.db` without calling a model. Before running the engine in `setup/tools/xpkm` automatically, the plugin verifies it against the bundled checksum or the local Setup receipt. Use **Refresh indexes** for vectors. You can disable automatic maintenance and double-click navigation separately in Editor QoL.

Each refresh rebuilds folder links and their order even if you remove `xpkm-local: true`. To keep a custom `Home.md`, replace the generated notice below the title.

### File explorer and blocked paths

Set `vault.blocked_paths` in `@local/config.yaml` separately for each vault on each device. `@local/config.company-demo.yaml` is an example only. The dashboard and status bar reflect the active vault’s effective policy.

XPKM skips blocked paths during indexing and search. The plugin also hides those files and folders in the explorer, even when manual hiding is off. Manual hiding only changes the view. Hidden items can still appear in Obsidian’s native search and other plugins. Use filesystem permissions or sync exclusions to control access to the files themselves.

### Desktop advanced search (M7)

Press `Ctrl+Alt+K` (`Cmd+Option+K` on macOS) to open advanced search. The bridge tries the configured local script first, then `setup/tools/xpkm/xpkm.py` and `xpkm.py` in the active vault. Relative overrides resolve from that vault. To use a trusted external script, specify its absolute path. The bridge passes the active vault through `--vault` and strips inherited vault selectors. If a script rejects the explicit paths, the request stops. Discovery skips sibling workspaces. Quick search remains available when no suitable script is found.

Advanced search displays explicit links separately from semantic recommendations. The latter are grouped by Topic and Domain when the engine returns `related_pages`. Hover over a recommendation to see its path and query similarity.

When vectors are unavailable, the engine can use the `@INDEX.md` hierarchy to rank full-text matches. The results header then shows `fts5+tree`. When no usable database is available, it can also search local Markdown through that hierarchy. For empty or low-confidence results, up to three eligible directory hints appear under the notices. Click a hint to check the original note. Hints are excluded from the direct hit count. The bridge filters blocked paths and requires a fresh query after a policy change.

### Shared services

1. **Native Dynamic Template & User-Script Engine (`TemplateScriptEngine`)**: Evaluates `<% tp.* %>` dynamic templates (Moment-style date formatting, prompts, suggesters, cursor placement) and custom scripts under `@templates/scripts/` without requiring Templater.
2. **Zero-Install Vault Font Loader (`VaultFontLoader`)**: Dynamically resolves `.obsidian/fonts/*.woff2` on first frame via `adapter.getResourcePath()` (`local(...)` priority + `woff2` fallback) with desktop symlink realpath boundary checks.
3. **Local privacy policy (`LocalConfigService`)** applies the current vault’s rules to the file explorer, dashboard, task lists, recent files, quick search, link copying and CLI bridge. Malformed YAML blocks access through XPKM until corrected.
4. **Machine-Local Volatile State (`LocalStateService`)**: Writes high-churn UI state (cursor/scroll offsets, active track, calendar collapse, TOC pin, recent file list) to `@local/obsidian-state.json` instead of `.obsidian/plugins/xpkm-suite/data.json`, preventing multi-device sync conflicts.
5. **Timeline store (`TimelineStoreService`)** reads daily notes such as `work/diary/YYYY-MM/YYYY-MM-DD.md` and saves changes to the corresponding note, including edits to nested tasks. The timeline groups tasks and memos by date, section and timestamp.
6. **Directory maintenance** uses `directory-index.ts` to update links in `@INDEX.md`. `IndexRefresh` coordinates the directory and desktop search updates.
7. **Diary entries** use `diary-scope.ts` and `diary-writer.ts` to separate task and memo sections and preserve timestamp groups.

---

## Requirements

- **Obsidian**: `1.8.0+` (tested on `1.12.x`, desktop & mobile)
- For development, use the latest Node.js 22.x patch release and npm 10 or later. The tests rely on native TypeScript support in `node --test`.
- **Optional `xpkm-bridge` (`M7`)**: Python `3.10+` with the XPKM CLI engine (`xpkm.py`)

---

## Diagrams and reading cards

### Pasting and dropping images

By default M9 mirrors the note path below `@attachments/` and drops the final `.md`. For example, `study/cs/ue/actors.md` uses `@attachments/study/cs/ue/actors/`. This works with or without a topic, for root notes and for diaries. New images pasted into example notes default to `@example/custom/@attachments/` to keep personal images separate from the official kit.

Blocking a folder or note in `@local/config.yaml` also protects its mirrored M9 folder in XPKM. For example, blocking `study/cs/ue/actors.md` covers `@attachments/study/cs/ue/actors/`. Move private images out of shared locations or block those paths explicitly. Obsidian’s native embeds, other plugins and sync clients have their own access to files on disk.

The dialog lets you switch between the note folder, a shared folder (`@attachments/shared/` by default), and the base folder. Descriptive filenames survive cleanup. Clipboard screenshots and numeric names use `actors-01.png`, `actors-02.png` and so on, or `image-01.png` for a date-only note. Edit the suggestion to preview the final relative link. Batch pastes reserve unique names and preserve `.drawio.svg` extensions.

These rules also apply when confirmation is disabled. Settings still support fixed subfolders, templates such as `{brain}/screenshots`, and a sibling `assets/` folder. Changes affect future pastes and drops only.

### Draw.io and reading cards

Settings → XPKM Suite → Draw.io controls the SVG folder, embed width, appearance, double-click behavior and offline resources. Try the [editable diagrams](../../demo/@example/07-drawio.md).

Use `drawio-insert` to embed or create an editable SVG. Double-click an embedded diagram or run `drawio-edit` on desktop. Save writes the preview and editable model to the same file. Mobile readers can view the SVG directly.

Embedded `.svg` images with light and dark palettes follow the Obsidian theme, including in the gallery. Printing uses the light palette. The Draw.io appearance setting applies only to `.drawio.svg`. Single-palette images keep their original colors.

The built-in editor loads the official [diagrams.net web app](https://github.com/jgraph/drawio) offline. Use `drawio-client` to download the pinned ZIP or import it from disk. The plugin verifies the package and extracted files. Vaults using the same version share `~/.xpkm/drawio/` and one temporary loopback port per OS user. Closing the last editor stops the service. No additional Obsidian plugin is required. The upstream editor is downloaded separately under its own license.

Use `reading-capture` for an offline card or explicitly fetch public metadata by ISBN or Douban URL. The `reading-status` command updates progress tags. The command palette also includes `canvas-copy-selection`, `table-export-csv` and `copilot-split`.

## Installation

### From Release / Built Artifacts

1. Download `xpkm-suite-*.zip` from the [release page](https://github.com/zhangyxXyz/Obsidian-XPKM/releases). Extract the included `xpkm-suite/` folder into your vault's `.obsidian/plugins/` directory. The following folder should directly contain `manifest.json`, `main.js` and `styles.css`.
   ```text
   <your-vault>/.obsidian/plugins/xpkm-suite/
   ```
2. Open Obsidian **Settings → Community Plugins**, reload plugins, and enable **XPKM Suite**.
3. Open **Settings → XPKM Suite** for links to the Chinese and English guides. Keep your `data.json` when upgrading.

### Automated Vault Setup

To install the theme, plugin, fonts, templates and search tools together, follow the [vault setup instructions](../../README.md#quick-start). The installer can preview changes before writing to your vault.

---

## Selected Command Palette Actions

- **Dashboard & Navigation**: Open Home Dashboard (`open-home-dashboard`), Open Recent Files (`open-recent-files`), Open XPKM Search (`open-search`), Open XPKM Hybrid Search (`query`)
- **Timeline & Diary** · Open Todo Calendar Sidebar (`open-todo-calendar-sidebar`), Open Dynamic Timeline Page (`open-dynamic-timeline-page`), Rollover Unfinished Todos (`rollover-unfinished-todos`), Generate Today Summary (`generate-today-summary`)
- **Editing & Workspace**: Toggle Editing Toolbar (`toggle-editing-toolbar`), Open Workspace Plus (`open-workspace-plus`), Archive / Reset Current Workspace (`archive-current-workspace` / `reset-current-workspace`), Search Floating TOC (`search-floating-toc`), Insert Standard Timestamp (`insert-standard-timestamp`), Copy Relative Markdown Link (`copy-relative-markdown-link`)
- **Banners, Code View & Privacy**: Choose / Remove Note Banner (`choose-note-banner` / `remove-note-banner`), Toggle Code View Read/Edit Mode (`toggle-code-view-read-edit`), Toggle Hidden Explorer Dirs (`toggle-hidden-explorer-dirs`), Reload `@local/config.yaml` Privacy Config (`reload-privacy-config`)
- **XPKM Engine Bridge (Desktop)**: `xpkm-lint`, `xpkm-doctor`, `xpkm-index-incremental`

---

## Development & Testing

```bash
cd plugins/xpkm-suite
npm ci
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
│   ├── drawio*.ts             # Diagram editor, SVG format and offline resources
│   ├── reading*.ts            # Book and film cards
│   ├── workspace-tools*.ts    # Canvas, CSV export and Copilot commands
│   ├── services/              # Diary, timeline, directory indexes, templates, fonts and local state
│   ├── modules/               # 12 toggleable modules, code view and image gallery
│   └── utils/                 # markdown, module-logic, ui
└── tests/                     # Node native node:test unit test suites
```
