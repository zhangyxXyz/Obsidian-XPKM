# XPKM Theme for Obsidian

**English** | [简体中文](README.zh-CN.md)

A lightweight, calibrated standalone Obsidian theme (`manifest.json` + single `theme.css`) designed for the [**Obsidian-XPKM**](https://github.com/zhangyxXyz/Obsidian-XPKM) personal knowledge workspace. Works 100% out of the box in both Dark and Light modes—even **without** `Style Settings` installed—while exposing 20 structured customization sections when paired with `obsidian-style-settings`.

![XPKM Theme Cover](screenshot.png)

The [cover](screenshot.png) shows the same diary entry in dark and light mode in the [demo vault](../../demo/).

---

## Gallery (Dark & Light)

| Dark Mode | Light Mode |
| :---: | :---: |
| ![Daily Diary Dark](screenshots/01-diary-timeline-dark.png)<br/>*Daily Diary, Banner, Calendar Card & Right Sidebar* | ![Daily Diary Light](screenshots/02-diary-timeline-light.png)<br/>*Daily Diary (Light Mode)* |
| ![Home Dashboard Dark](screenshots/03-home-dashboard-dark.png)<br/>*XPKM Home Dashboard & 16-Color File Tree* | ![Home Dashboard Light](screenshots/04-home-dashboard-light.png)<br/>*XPKM Home Dashboard (Light Mode)* |
| ![Dynamic Timeline Dark](screenshots/05-dynamic-timeline-dark.png)<br/>*Continuous Two-Column Dynamic Timeline* | ![Dynamic Timeline Light](screenshots/06-dynamic-timeline-light.png)<br/>*Dynamic Timeline (Light Mode)* |
| ![Knowledge Editorial Dark](screenshots/07-knowledge-editorial-dark.png)<br/>*Callouts, tags and floating table of contents* | ![Knowledge Editorial Light](screenshots/08-knowledge-editorial-light.png)<br/>*Reading view in light mode* |
| ![Draw.io in dark mode](screenshots/09-drawio-dark.png)<br/>*Draw.io diagrams in a note* | ![Draw.io in light mode](screenshots/10-drawio-light.png)<br/>*The same SVGs in light mode* |

---

## Highlights

- **Calibrated Dual-Mode Palette**: Low-fatigue obsidian charcoal dark surfaces and crisp high-legibility light surfaces, with customizable primary accent, warm secondary accent, and active TOC chapter color.
- **Workspace Layout & Atmospheric Backgrounds**: Seamless default layout or opt-in separated rounded bubble-card panes, Chrome-style tabs, hover-only thin scrollbars, Waves / Mountain / custom workspace wallpapers, and subtle notebook paper textures (grid / dot / ruled).
- **16-Color File Explorer**: Automatic 16-color folder title palette with subfolder inheritance, built-in SVG folder & file icons, rounded active file highlight, hover full-title reveal, and auto-collapsing explorer toolbar.
- **Reading, code and file tree fonts.** XPKM defaults to the open-source `0xProto Nerd Font Mono` with `GenSenMaruGothic TW TTF` for Chinese text. XPKM Suite can load both fonts from `.obsidian/fonts/`. Use **Style Settings → XPKM → 7. Body Fonts & Paragraph Layout** to set separate reading and monospace font stacks. The settings stay in your vault when the theme updates. You can leave `theme.css` unchanged.
- **Reading and links.** Headings have `H1–H6` gutter badges. Quotes use translucent marks, internal links have coral icons and external links show domain-specific icons.
- **Rainbow Outlines, Tags & GTD Tasks**: 6-level rainbow outline vertical guides with multi-step rounded `╰──` hover connectors, 5-color rainbow pill tags (plus semantic micro-icons on `#todo` / `#工作日志`), 4-level rounded rainbow highlights, and multi-state GTD checkboxes (`[ ]`, `[/]`, `[x]`, `[!]`, `[?]`, `[-]`).
- **Dual-Theme Codeblocks & Inline Code**: Borderless slim inline code, pure-CSS editor line numbers, and harmonious hover band & selection styling across Reading and Live Preview views.
- **Timeline, Custom Callouts & Layout Helpers**:
  - Continuous two-column daily timeline (`.timeline` / `[!timeline]`) and warm-amber daily summary (`[!summary]`).
  - Full custom Callout suite (`cloze`, `kanban`, `ad-kanban`, `hibox`, `infobox`, `bookinfo`, `stickies`, `timeline`, floating width & grid modifiers).
  - Image alt layout modifiers (`|left`, `|right`, `|center`, `|100%`, `|px`) with hold-to-zoom preview.
  - Built-in `cssclasses` layouts: `moc-index`, `gridlist`, `kanban`, `cards`, `zettelkasten`, `list2table`, `noyaml`.
  - In Reading View, `moc-index` arranges top-level internal link lists in responsive columns. Keep the list expanded under a Chinese heading. Use `- [Folder](folder/INDEX.md)` for immediate child indexes and `- [Note](note.md)` for local notes. Optional descriptions can follow the links.
  - `[!example|grid]` and `[!example|nowrap]` clear preceding floats. Use `> [!blank|wideTable centerAlign]` around a Markdown table for a full-width centered table in Reading View and Live Preview.
  - Clean `@media print` export rules and accessible focus rings.

---

## Requirements & Compatibility

| Item | Requirement |
| --- | --- |
| **Obsidian** | `1.12.0+` (desktop & mobile) |
| **Style Settings (`obsidian-style-settings`)** | **Optional** — all baseline visuals work without it; install to unlock live UI controls |
| **Companion Plugin (`XPKM Suite`)** | **Optional but recommended** — adds vault `.obsidian/fonts/` auto-loading, custom local wallpaper picker, Floating TOC, Home Dashboard, and Todo Timeline views consuming `--xpkm-*` tokens |

---

## Installation

### Option 1: Manual Installation

1. Download `xpkm-theme-*.zip` from the [release page](https://github.com/zhangyxXyz/Obsidian-XPKM/releases). Extract it so that `manifest.json` and `theme.css` sit directly in this folder.
   ```text
   <your-vault>/.obsidian/themes/XPKM/
   ```
2. Open Obsidian **Settings → Appearance → Themes** and select **XPKM**.

For manual installs, Obsidian 1.16.2 uses the theme manifest's `repo` and `screenshot` fields to load the repository README and cover from GitHub. To refresh these fields while keeping custom CSS, replace just the theme manifest and restart Obsidian.

### Option 2: Automated XPKM Setup

Use the repository installer (`install-obsidian.ps1` on Windows or `install-obsidian.sh` on macOS/Linux) to install the `XPKM` theme, `XPKM Suite` plugin, bundled fonts, and baseline `.obsidian/` settings in one step.

---

## Style Settings Sections (20 Groups)

When [`obsidian-style-settings`](https://github.com/mgmeyers/obsidian-style-settings) is installed, **Style Settings → XPKM** exposes 20 organized panels:

| # | Section | Key Controls |
| :-: | --- | --- |
| 1 | **Workspace Pane Layout** | Bubble-card panes, bubble left ribbon dock, hover thin scrollbars, Floating TOC blur |
| 2 | **Base Theme Palette & Accents** | Dark surface preset, primary/secondary accents, active TOC color |
| 3 | **Workspace Art Wallpaper** | Waves / Mountain / custom URL, silhouette tint, blur, opacity, brightness, saturation |
| 4 | **Notebook Paper Texture** | Grid / dot / ruled texture toggle and line tint |
| 5 | **File Tree Palette & Icons** | 16-color folder palette, subfolder inheritance, built-in SVG icons, root icon toggle |
| 6 | **File Tree Highlight & Indentation** | Active file shape, hover full-title reveal, auto-collapse toolbar, indent width (`ch`) |
| 7 | **Body Fonts & Paragraph Layout** | Reading font stack, monospace font stack, line height, paragraph spacing |
| 8 | **Headings Style (H1–H6)** | Left-gutter `H1–H6` badges, gradient fade lines, accent underlines, Live Preview transitions |
| 9 | **Rainbow Outlines & Nested Lists** | 6-level vertical guides, colorful bullets/rings, rounded `╰──` hover staircase |
| 10 | **GTD Task Checkboxes** | Multi-state rainbow checkboxes, completed task strikethrough & muted text |
| 11 | **Internal & External Link Icons** | Coral internal chain icon, domain/brand external SVG icons, hover URL hint |
| 12 | **Rainbow Tag Pills** | 5-color rainbow tags, pill appearance, semantic micro-icons |
| 13 | **Text Highlights & Horizontal Dividers** | 4-level rounded rainbow highlights, glowing blue gradient divider |
| 14 | **Blockquotes & Dialogue Bubbles** | Decorative quote styles, optional dialogue bubble rendering |
| 15 | **Codeblocks & Inline Code** | Pure-CSS editor line numbers, left accent border, inline code tint & border |
| 16 | **Tables & Dataview Cards** | Rounded card tables, full-width Markdown/Dataview tables, `cards` column width |
| 17 | **Image Layout Modifiers** | Alt-text alignment/width modifiers & hold-to-zoom preview |
| 18 | **Embedded Note Cards** | Borderless note embeds and max scroll height |
| 19 | **Callout Blocks & Daily Summary Color** | Full-width Callout option and daily summary accent color |
| 20 | **Two-Column Timeline Layout** | 2-column daily timeline spine, accent color, muted inline metadata, timestamp column width |

---

## Acknowledgements

Special thanks to [**Blue Topaz for Obsidian**](https://github.com/pkm-er/Blue-Topaz_Obsidian-css) (`https://github.com/pkm-er/Blue-Topaz_Obsidian-css`).  
A substantial portion of the XPKM theme's CSS source code, styling patterns, and design details—including the Waves & Mountain workspace backgrounds, custom Callout suite (`infobox`, `bookinfo`, `kanban`, `cloze`, `stickies`, etc.), rainbow outline guides, colorful file-tree styling, image modifiers, and layout `cssclasses`—is directly referenced and adapted from the Blue Topaz theme and its contributors. Full respect and credit go to the original authors.
