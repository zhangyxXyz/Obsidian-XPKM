# XPKM Knowledge Base Design Philosophy

**English** | [简体中文](philosophy.zh-CN.md)

This document explains the architectural principles behind **Obsidian-XPKM**—why it replaces sprawling plugin collections and brittle sync setups with a minimal, plain-text, AI-native, and privacy-first personal knowledge system.

---

## 1. Plain text, navigation and local search

XPKM follows the distinction between source data and derived views described in *Designing Data-Intensive Applications (DDIA)*.

- **Authoritative Layer (Synced)**: Pure UTF-8 Markdown files, relative links, YAML frontmatter, and attachments. Even if Obsidian and every plugin disappear tomorrow, every note remains 100% readable in any editor, Git diff, or terminal.
- **Local navigation.** Each device builds the folder pages and root overview from visible notes. Exclude `@INDEX.md`, `/Home.md`, `@local` and `_local` from both sync modes. Run `xpkm navigation --apply` to rebuild the views. Keep portable explanations in regular notes. See the [vault guide (Chinese)](../demo/setup/knowledge-architecture.md).
- **Local state** lives in `@local/`. The `xpkm index` command rebuilds `wiki.db` from the notes, skipping directory indexes. UI state lives separately in `obsidian-state.json`.

---

## 2. Standard Relative Markdown Links Over Proprietary Syntax

Proprietary `[[wikilinks]]` break outside Obsidian (GitHub, VS Code, static site generators, and many AI agents). XPKM enforces three `.obsidian/app.json` invariants via its installers:

- `"useMarkdownLinks": true`
- `"newLinkFormat": "relative"`
- `"alwaysUpdateLinks": true`

Every cross-note reference is a portable standard link such as `[Design Doc](../decisions/adr-001.md#section)`. Both humans browsing GitHub and AI tools reading raw files resolve the exact same graph without special adapters.

---

## 3. Zero-Bloat Frontend Convergence

Mature Obsidian vaults often accumulate 80–150 community plugins (> 150 MB inside `.obsidian/`), causing slow startup, broken updates, and recurring sync conflicts. XPKM converges the entire frontend into:

1. **One standalone theme (`XPKM`)** — calibrated dark/light palettes, rainbow outlines, custom Callouts, and layout helpers that work 100% even without `Style Settings`.
2. **One modular plugin (`XPKM Suite`)** — 12 orthogonal, toggleable modules + 5 core services with zero runtime third-party npm dependencies.
3. **Zero-install bundled typography (`.obsidian/fonts/*.woff2`)** — dynamically loaded on first frame so Windows, macOS, Linux, and mobile devices render identical typography without manual OS font installation.
4. **Minimal community baseline (only 2 optional plugins)** — `obsidian-style-settings` (live theme tuning) and `dataview` (ad-hoc queries).

---

## 4. Machine-Local State Isolation & Zero-Conflict Multi-Device Sync

Multi-device vault corruption almost always comes from syncing machine-volatile files (`workspace.json`, SQLite caches, or plugin `data.json` churn during daily reading). XPKM eliminates this structurally:

- **Single Machine-Local Directory (`@local/`)**: All per-device configs (`@local/config.yaml`), local search indexes (`@local/wiki.db`), and volatile UI state (`@local/obsidian-state.json` — cursor/scroll offsets, active track, collapse states, recent files) live inside `@local/`.
- **Clean Sync Boundary**:
  - **Mode A (Recommended)**: Exclude `@local/` and `.obsidian/` in your sync tool (e.g., NAS sync / Syncthing / Git). Because `setup/` is synced, running `install-obsidian.{ps1,sh}` initializes any new machine cleanly with zero conflict files ever.
  - **Mode B**: Exclude `@local/` plus active layout files (`workspace*.json`, `*.sync-conflict*`). Because `XPKM Suite` routes volatile UI state to `@local/obsidian-state.json`, `.obsidian/plugins/xpkm-suite/data.json` remains quiet during daily use.

---

## 5. Defense-in-Depth Privacy (`blocked_paths` + Fail-Closed)

A unified personal knowledge base often contains both work/engineering knowledge and private personal domains (`life/`, `infra/home-lab/`). On a work laptop, convenience must never compromise privacy:

1. **Physical Layer**: Exclude sensitive top-level directories in selective sync so private files never touch the disk.
2. **Logical Layer (`@local/config.yaml`)**: Configure `vault.blocked_paths`. Both the Python engine (`xpkm.py` / MCP) and the Obsidian plugin (`XPKM Suite`) enforce identical prefix & symlink-realpath blocking across search, read, dashboard KPIs, Brain grids, Todo tracks, Recent Files, and link copying.
3. **Fail-Closed Safety**: If `@local/config.yaml` exists with corrupt YAML syntax, XPKM refuses to silently fall back to "allow all"—it conservatively blocks content domains and alerts the user until fixed.

---

## 6. Dual-Audience Authoring (Human Clarity + AI Retrievability)

Notes in XPKM are designed to serve humans and LLM agents simultaneously without sacrificing readability for either:

- **Concise Frontmatter (`type`, `status`, `summary`, `tags`, `aliases`, `updated`)**: Gives both human dashboards and deterministic retrieval headers high-signal metadata with zero extra LLM indexing cost.
- **Timeline vs. Knowledge Separation**: Daily task logs (`type: timeline` / `type: diary`) are isolated from default technical knowledge search so fragmented daily checklists never crowd out architecture or SOP documents—yet remain one flag (`--type timeline`) away when recalling work history.
- **Explicit Lifecycle (`draft` → `current` → `stale` → `deprecated`)**: Draft captures enter `inbox/` rapidly with zero friction, then graduate into structured Brains once verified.
