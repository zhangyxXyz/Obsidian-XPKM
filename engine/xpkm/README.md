# XPKM Engine (Local Python CLI & MCP Server)

**English** | [简体中文](README.zh-CN.md)

A zero-third-party-dependency Python 3.10+ knowledge engine powering [**Obsidian-XPKM**](https://github.com/zhangyxXyz/Obsidian-XPKM). It turns any plain-Markdown vault into a fast, locally indexed, privacy-isolated hybrid retrieval system (`SQLite FTS5` + `FP32 BLOB` dense vectors + `RRF` fusion + `1-hop` link graph + optional local reranker), exposed via both a CLI (`xpkm.py`) and an MCP server (`mcp_server.py`). Prebuilt archives are published on [GitHub Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases).

---

## Key Capabilities

- **Single-File SQLite Derived Index (`@local/wiki.db`)**: Pure-Markdown notes remain the sole source of truth; the derived index stores FTS5 CJK-aware full-text tokens, L2-normalized FP32 embedding vectors, and page link graphs—rebuildable at any time.
- **Deterministic Contextual Chunking (`xpkm_core/chunker.py`)**: Injects zero-LLM-cost contextual headers (`[File | Section | Summary | Aliases | Updated]`) into every chunk, protects Markdown tables by repeating headers across splits, and strips Obsidian inline `%% ... %%` comments outside code fences.
- **4-Stage Hybrid Retrieval (`xpkm_core/search.py`)**:
  1. FTS5 literal search with CJK phrase quoting, special-character escaping (`--fit-target 512`, `172.29.40.20:8088`), and `0.6x` damped `aliases.yaml` expansion.
  2. Exact FP32 BLOB dot-product vector search (OpenAI-compatible `/v1/embeddings` endpoint).
  3. Reciprocal Rank Fusion (`k=60`) with per-page diversity capping.
  4. Optional `d3-nano` reranking and confidence checks. `neighbors_1hop` contains explicit links. `related_pages` adds semantic matches from the same topic, then the same domain.
- **6-Layer Fail-Closed Privacy Isolation (`xpkm_core/safety.py`, `config.py`)**: Reads `@local/config.yaml` (`blocked_paths`), tracks `blocked_paths_hash` inside SQLite, and hard-blocks reads, searches, lint, rename, and `Home.md` generation for excluded folders.
- **Deterministic Vault Linter & Operations (`xpkm_core/lint.py`, `ops.py`)**: Broken link checks, orphan page checks, frontmatter hygiene, safe atomic `rename` with relative link rewriting, `home --apply`, `doctor`, and `migrate`.

---

## Search with or without models

Run these commands from the repository root. In an installed vault, replace `engine/xpkm/xpkm.py --vault demo` with `setup/tools/xpkm/xpkm.py --vault .`.

The CLI and MCP server use `--vault` first. When omitted, both read the absolute vault path from `~/.config/xpkm/root` on all platforms. They search upwards from the script only when that file is missing. An invalid default path raises an error. To switch vaults, pass `--vault` directly. No environment variable is required.

```bash
python engine/xpkm/xpkm.py --vault demo doctor --offline
python engine/xpkm/xpkm.py --vault demo query "NAS" --domain infra/home-lab/devices --mode tree --json
python engine/xpkm/xpkm.py --vault demo read infra/home-lab/devices/nas-gateway.md --lines 1-30
```

`doctor --offline` skips model and Obsidian CLI probes. Choose a query mode for the resources available on this device.

| `query --mode` | Behavior |
| --- | --- |
| `auto` (default) | Combines available full-text and vector scores with optional reranking. When vectors are unavailable, directory hints help rank FTS5 matches. Without a usable database or FTS5, it searches live Markdown. |
| `tree` | Reads local `@INDEX.md` links and checks notes directly. It can find unlisted notes when the directory results fall short. Requires neither models nor a database and makes no writes. |
| `fts` | Requests keyword search without model calls. Use `index --no-embed` to build the local full-text and link index. |
| `vec` | Requires compatible stored vectors and a working embedding service. Missing dependencies produce exit code 4. |

`--no-sync` skips database updates. `auto` and `vec` may still contact model endpoints. Use `tree` for a fully offline, read-only query.

To configure models for this device, use the [setup installer](../../setup/README.md) with `--interactive` or choose a `--model-mode` value. Use `keep` to retain the current selection, `config` to return to YAML settings, `offline` to disable models, `local` for a loopback service, or `remote` for a remote HTTPS service.

The device profile stays in `@local/models.json`. Supply API keys through environment variables for local and remote services. Remote mode requires the service URL, embedding model ID and vector dimension. Before enabling it, review which queries and note content may leave the device. See `setup/model-access.md` in the installed vault.

In JSON, `hits[].index_path` traces available directory links from the root. `navigation.candidates` suggests pages to inspect. For `low_confidence: true`, use `read` with the reported line range and verify the source before answering. All modes honor `blocked_paths`. See [query scope and fallback behavior](../../docs/query-and-taxonomy.md) for details.

## Automatic Obsidian link discovery

Use the existing `read --neighbors` command to inspect the original note and its links. From the repository root, try the demo guide.

```bash
python engine/xpkm/xpkm.py --vault demo read "setup/usage.md" --neighbors --json
```

If the effective `blocked_paths` list has any entries, XPKM skips all native CLI discovery and calls for the entire vault. Otherwise XPKM looks for `obsidian` on the system `PATH`. It merges native backlinks and outgoing links only when the desktop app is running and the open vault matches both the registered ID and path. The response sets `obsidian_links: true` when native links participate. Local results remain available.

Blocking a note directory also covers the matching tree in `@attachments/` and mirrored raw sources. For a single `topic/article.md` the attachment directory is `@attachments/topic/article/`. Place unrelated shared assets outside the restricted tree. The CLI refuses to treat `@local/` or `_local/` backups as notes on a restricted device. Sync history, marker directories (`.stversions/`, `.stfolder/`) and temporary copies such as `note.md.~#0` are excluded even without personal restrictions.

After changing the policy, run `navigation --apply` and `index --incremental` locally. The index rechecks visible pages and reuses embeddings only for unchanged projected chunks. `lint --strict --check` reports `blocked-reference` with the visible page and line, omitting the destination. Move or remove links across the boundary, including images, wiki embeds and YAML paths. Reads and search results omit affected lines without editing the file. Text copied into a visible note can still disclose information, so review its content as well.

`doctor` reports discovery status. Normal `query` and `query --mode tree` work independently of Obsidian CLI. For registration details, see `setup/obsidian-cli.md` in the installed vault and the [official Obsidian CLI instructions](https://obsidian.md/help/cli).

## Clip an article verified in a browser

If a static `clip` encounters an empty page, a JavaScript shell, or a login challenge, it exits with code 4. After verifying the article in an authorized browser, save your notes in a local UTF-8 `.md` or `.markdown` file. Start with an H1 for the title.

```bash
python engine/xpkm/xpkm.py --vault demo clip article.md --source-url "https://docs.example.org/articles/42" --slug reading-notes --note "Browser-verified notes" --dry-run --json
```

Remove `--dry-run` to save the clip under `@raw/clips/`. With a local Markdown input, `--source-url` records attribution without fetching the URL. XPKM removes URL credentials and fragments, redacts known secrets, and keeps only simple page identifiers from other query parameters. Check your Markdown and `--note` yourself for sensitive content. The clip records `capture_method: local-markdown` and `untrusted: true`. Duplicate bytes reuse the first clip without updating its metadata. Source and destination must pass `blocked_paths` checks.

## Quick Usage

Run `python engine/xpkm/xpkm.py --vault my-vault init` to create a vault. Running `init` again preserves existing articles by default and refreshes visible local navigation. XPKM Suite opens `view-mode: preview` in Reading view.

The root, Brains, [Domains](../../setup/skills/xpkm/templates/domain-index.md), [Topics](../../setup/skills/xpkm/templates/topic-index.md) and diary months each have a locally generated `@INDEX.md`. Its heading is the folder name or `知识库目录` at the root. Plain Markdown links list immediate subfolders first, then local articles by their first visible H1, falling back to the file stem. Diary entries follow descending path order. M8 refreshes these lists automatically. Click a folder to expand or collapse it and double-click its name to open the index.

Preview with `directories`. Run `directories --apply` to rebuild visible indexes or `navigation --apply` to also refresh the generated `Home.md`. Both work offline and honor local `blocked_paths`. Legacy handwritten indexes are backed up under `@local/backups/navigation/` before replacement. Keep reading guides, summaries and curated sequences in regular notes. Resolve any conflicting copies or unfinished edits flagged in the warnings. Strict lint reports missing, stale or customized indexes as `index-drift`.

Strict vaults use `brain/domain/[topic]/slug.md`. Preview a Topic move including its index with `rename --from-topic infra/home-lab/devices --to-topic infra/home-lab/nodes`. Back up legacy overviews before moving them separately with `rename old.md new.md --page-only`. Preserve their original knowledge in searchable notes and keep navigation in each folder's index.

Use `lint --strict --check` to verify local notes (`unindexed-page`) and child indexes (`unlinked-index`). Run `index --incremental` to update the local search database. It skips `@INDEX.md` at every level. Filter by path with `--domain infra/home-lab/devices` or use `--type diary --domain work/diary/2025-04` for one month.

`lint`, `read` and `query` skip age-based warnings for `type: diary` and `status: archived`. Keep their original dates. Lint still flags a past `review_after`, and reads and searches still identify archived pages. The `hardcoded-path` check recognizes `/home/git/data/backups` and its contents as a fixed GitLab container location.

Older vaults with an exact-case `INDEX.md` remain discoverable. Both navigation filenames stay out of search. Lowercase `index.md` remains a normal note. New vaults and strict navigation checks use `@INDEX.md`. When migrating to a new copy, the engine updates legacy index names and preserves existing link fragments.

```bash
# Health check (Python, SQLite FTS5, config, local inference endpoint)
python engine/xpkm/xpkm.py --vault demo doctor

# Preview directory changes, then apply the additions
python engine/xpkm/xpkm.py --vault demo directories
python engine/xpkm/xpkm.py --vault demo directories --apply

# Build or incrementally sync @local/wiki.db
python engine/xpkm/xpkm.py --vault demo index --incremental

# Hybrid search (returns structured JSON with --json)
python engine/xpkm/xpkm.py --vault demo query "hybrid search RRF" --json

# Strict deterministic vault lint
python engine/xpkm/xpkm.py --vault demo lint --strict --check

# Reconcile folder pages and the root overview locally, preserving a custom Home
python engine/xpkm/xpkm.py --vault demo navigation --dry-run
python engine/xpkm/xpkm.py --vault demo navigation --apply

# Explicitly regenerate the Home.md overview
python engine/xpkm/xpkm.py --vault demo home --apply

# Run MCP server (stdio)
python engine/xpkm/mcp_server.py --vault demo
```

---

## Running Unit Tests

```bash
python -m unittest discover -s engine/xpkm/tests -t engine/xpkm
```
