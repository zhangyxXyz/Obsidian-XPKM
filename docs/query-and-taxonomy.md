# XPKM Query Architecture & Taxonomy Design

**English** | [简体中文](query-and-taxonomy.zh-CN.md)

[Search walkthrough in the knowledge vault (Chinese)](../demo/setup/knowledge-architecture.md) · [Syncthing template](../setup/syncthing.stignore)

Since v1.0.3, each personal device generates its folder indexes, root overview and SQLite database locally. Run `xpkm navigation --apply` and `xpkm index --incremental --no-embed` for an offline rebuild.

**Obsidian-XPKM** uses directory indexes for navigation and builds a local search index directly from Markdown notes. Search combines FTS5, vectors, reciprocal rank fusion (RRF), optional `d3-nano` reranking, explicit links and related pages.

---

## Part 1: Taxonomy & Four-Layer Directory Model

In strict mode a knowledge note uses `brain/domain/[topic]/slug.md`. Topic is optional. The **four-segment limit** includes the filename. The engine derives `page_id`, `brain`, `domain` and `topic` from the relative path. Standalone notes have an empty Topic.

### 1.1 System Directories (`@`-prefixed & `setup/`)

The vault's `exclude_dirs` setting controls which directories regular search skips. Top-level setup guides can remain searchable while the runtime and companion tools are excluded.

| Directory | Synced? | Responsibility |
| --- | :-: | --- |
| `@local/` | **No** | Machine-local exclusive state: `wiki.db`, `config.yaml` (`blocked_paths`), `obsidian-state.json`, `.index.lock` |
| `@config/` | Yes | Vault-wide shared engine config (`config.yaml`) and synonym dictionary (`aliases.yaml`) |
| `@attachments/` | Yes | Deduplicated images, diagrams (`.svg`), and page banners (`@attachments/banners/`) |
| `@templates/` | Yes | Native templates and `@templates/scripts/` dynamic user scripts |
| `@example/` | Yes | Theme and plugin demonstrations excluded from regular search |
| `@raw/` | Yes | Untrusted external clips (`@raw/clips/`), raw exports, and reference snapshots (read-only evidence) |
| `@logs/` | Yes | Chronological maintenance & migration logs |
| `setup/` | Yes | Cross-device onboarding guides, installers, engine runtime, and vault companion skills/agents |

### 1.2 Content Brains (Zero-Hardcode Discovery)

Top-level business directories ("Brains") are discovered dynamically by both `XPKM Engine` and `XPKM Suite` (no hardcoded list):

| Brain | Scope & Typical Domains | Privacy Profile |
| --- | --- | --- |
| `inbox/` | Unverified captures (`status: draft`) awaiting triage | Shared |
| `work/` | Engineering SOPs, project architecture, work diaries (`work/diary/YYYY-MM/`), yearly archives | Work / Shared |
| `study/` | Deep technical notes (AI, graphics, systems), reading notes, study logs | Shared |
| `infra/` | Local AI services, dev tools, setup guides, lab topology (`infra/home-lab/`) | Partially isolatable |
| `life/` | Health baselines, personal reviews, personal diaries (`life/diary/YYYY-MM/`) | Private (blocked on work PCs) |
| `shared/` | Cross-cutting conventions, ADRs (`shared/decisions/`), global glossary | Shared |
| `meta/` | Vault-wide authoring conventions (`meta/knowledge-conventions.md`) | Shared |

### 1.3 One index per knowledge folder

```text
@INDEX.md
infra/@INDEX.md
infra/home-lab/@INDEX.md
infra/home-lab/network-access-matrix.md
infra/home-lab/devices/@INDEX.md
infra/home-lab/devices/nas-gateway.md
```

Root, Brain, Domain and Topic each have an `@INDEX.md`. Each index links only to immediate child indexes and notes in its own folder. Use Chinese headings without counts and ordinary lists that stay expanded by default. Preserve introductions, labels and descriptions.

The [Domain index](../setup/skills/xpkm/templates/domain-index.md) at `infra/home-lab/@INDEX.md` links to the devices folder and a standalone note.

```markdown
## 子目录

- [核心设备](devices/@INDEX.md) — 设备职责与启动顺序。

## 本级文档

- [网络访问](network-access-matrix.md) — 查询服务入口。
```

The [Topic index](../setup/skills/xpkm/templates/topic-index.md) at `infra/home-lab/devices/@INDEX.md` lists the device notes.

```markdown
## 核心设备与启动顺序

- [存储网关](nas-gateway.md)
- [计算宿主机](nsc-compute.md)
```

Monthly diaries follow the same rule. `work/diary/@INDEX.md` links to `2025-04/@INDEX.md`. The April index lists entries such as `2025-04-05.md` in reverse date order.

A single click expands or collapses a folder. Double-click the name to open its `@INDEX.md`, creating the file if missing. XPKM Suite's M8 module enables `autoMaintainIndexes` by default. It updates affected folders as you create, move, rename or delete notes. To fill gaps in an existing vault, use the command palette entry “刷新知识库目录 @INDEX.md” (`xpkm-suite:refresh-indexes`). For a new index you can also insert the [blank template](../setup/templates/folder-index.md) and give it a Chinese title.

For command-line maintenance, run `directories` to preview additions, then `directories --apply` to fill missing indexes and direct links from the bottom up. Existing labels, descriptions, order and stale links remain intact. The command skips ambiguous legacy names and sync conflicts and reports warnings. It respects `blocked_paths`, skips system directories and only lists direct guides under `setup/` and `meta/`. The XPKM skill can refine the Chinese names and reading order. Run `index --incremental` separately to update the local search database, or `index --no-embed` for full text and links alone.

Move navigation from legacy same-name pages or parent sections to the corresponding folder index. Keep original comparisons, decisions and other substantive Hub content in a normal searchable note. Link it to the relevant notes. The engine reads exact-case `@INDEX.md` for routing, link checks and renames. It excludes these pages from searchable chunks and evidence.

Run `lint --strict --check` to check each note's local listing (`unindexed-page`) and the link from each parent to its immediate child index (`unlinked-index`), including diary months. Preview a Topic move with `rename --from-topic infra/home-lab/devices --to-topic infra/home-lab/nodes`. It moves the folder and its index together. To move just a legacy overview while keeping its sibling folder, use `rename old.md new.md --page-only`.

### 1.4 Note frontmatter

| Field | Use |
| --- | --- |
| `type` | Start with `note` or choose a specific type such as `sop`, `concept`, `architecture`, `experience`, `decision` or `checklist`. Use `timeline` and `diary` for logs. |
| `status` | Ranking multipliers are `current` (default, 1.0), `draft` (0.9), `stale` (0.8), `deprecated` (0.65) and `archived` (0.6). |
| `summary`, `aliases` | Write one sentence with the conclusion and add common names or abbreviations. Both fields feed full-text retrieval and chunk headers. |
| `tags` | Cross-directory labels for exact tag filtering. |
| `source`, `created`, `updated`, `review_after` | Record provenance and dates. The chunk header includes `updated`. The optional `review_after` sets a lint reminder. |

Navigation pages use `cssclasses: [moc-index, noyaml]`, `view-mode: preview` and `tags: [moc]`. XPKM Suite uses the view mode to open them in Reading view.

---

## Part 2: Hybrid Retrieval & Query Pipeline

The diagram shows the indexed path. In the default `auto` mode, if vectors are unavailable, directory labels can boost matching full-text scores by up to 30%. If the database or FTS5 is unavailable, the engine can search Markdown directly.

```mermaid
flowchart LR
    Q["User / Agent Query"] --> Guard["Privacy Guard<br/>(blocked_paths_hash)"]
    Guard --> FTS["FTS5 Literal Channel<br/>CJK Phrase + Escaping + 0.6x Aliases"]
    Guard --> VEC["Vector Channel<br/>FP32 BLOB Cosine Dot Product"]
    FTS --> RRF["RRF Fusion (k=60)<br/>Per-Page Cap <= 3 Chunks"]
    VEC --> RRF
    RRF --> Rerank{"Local Reranker<br/>(d3-nano) Available?"}
    Rerank -- Yes --> Score["Single-Forward Decision Scoring<br/>Raw-Score Low-Confidence Gate"]
    Rerank -- No --> Fallback["Graceful RRF Fallback"]
    Score --> Status["Apply status multiplier"]
    Fallback --> Status
    Status --> Out["Ranked hits with line spans"]
    Out --> Links["Confident hits → explicit 1-hop links"]
    Links --> Related["Remaining slots → semantic Topic / Domain matches"]
```

### 2.1 Zero-LLM-Cost Deterministic Contextual Chunking

Before indexing or embedding, `xpkm_core/chunker.py` transforms each Markdown page into structure-aware chunks:

1. **Comment & Noise Stripping**: Strips Obsidian inline `%% ... %%` comments and `[timelineN::timeline]` markers outside fenced code blocks so internal IDs never pollute search tokens.
2. **Deterministic Contextual Header**: Prepends a compact header to every chunk:
   ```text
   [File: infra/home-lab/devices/nas-gateway.md | Section: NAS-Gateway > Core Services | Summary: ... | Aliases: ... | Updated: 2026-12-23]
   ```
   This prevents short paragraphs or table rows from losing entity identity during vector embedding and reranking.
3. **Table Header Repetition**: When a Markdown table exceeds the chunk length budget (`max_chars`), `chunker.py` splits on row boundaries and repeats the 2-line table header on every continuation chunk (`repeat_table_header: true`).

### 2.2 Dual-Channel Recall

- **Literal Channel (SQLite FTS5 `unicode61`)**:
  - **CJK Phrase Quoting**: Wraps contiguous Chinese/CJK spans in phrase quotes so multi-character terms match cohesively instead of scattering single characters across unrelated pages.
  - **Hostile Character Escaping**: Safely quotes CLI flags (`--fit-target 512`), `IP:Port` literals (`172.29.40.20:8088`), quotes, and SQL/FTS operators (`AND`, `OR`, `NOT`, `NEAR`) so syntax errors can never occur.
  - The engine expands abbreviations from shared `@config/aliases.yaml` and private `@local/aliases.yaml` at a default weight of `0.6x`. A note's `aliases` field describes names for that page.
- **Semantic Channel (FP32 BLOB Exact Dot Product)**:
  - Stores L2-normalized embedding vectors (e.g., 2560-dim `qwen3-embedding-4b`) directly inside SQLite as compact `FP32` BLOBs—no external vector database daemon or native C extension required. At typical personal vault scale (500–5,000 chunks), exact dot-product scoring completes in milliseconds.

### 2.3 Fusion, Reranking, Low-Confidence Gating & Graph Expansion

1. **RRF Fusion (`k=60`)**: Combines literal and semantic ranks via $\sum \frac{1}{60 + \text{rank}}$ while capping each page to at most 3 candidate chunks in the top-20 pool so one huge document cannot monopolize the reranker window.
2. **Decision Reranking & Correct Gating Order**:
   - When a local decision reranker (such as `d3-nano` via `/v1/systemone`, `output_tokens: 0`) is reachable, it scores each candidate in a single forward pass (`noul` relevance probability + `score` in `0..2`).
   - The engine checks the top raw decision before applying `status` weights. By default it flags `low_confidence` when both `noul < 0.15` and `score < 0.80`.
3. **Explicit links** get priority. For confident hits, `neighbors_1hop` lists direct incoming and outgoing Markdown links. Both link and semantic results respect `blocked_paths` and active query filters. `read --neighbors` follows explicit links only.
4. **Related pages** use any remaining slots in `retrieval.neighbors_limit` (default 8). The engine returns up to three additional pages in `related_pages`, preferring the same Brain, Domain and Topic, then other notes in the same Brain and Domain. It skips hits and explicit neighbors. Each page's best query-to-chunk cosine must reach `max(0.38, 0.75 × best query cosine)`. Within each group, the engine ranks by cosine times the status multiplier. `relation` is `topic` or `domain`, `via` identifies the originating hit and `similarity` is the raw cosine. This reuses query scores without another model call.
5. Low-confidence results, raw clips, timeline and diary searches, and searches without vectors return an empty `related_pages` list. Read the source note before citing a suggestion.

### 2.4 Query scope

```bash
python engine/xpkm/xpkm.py --vault demo query "NAS" --domain infra/home-lab/devices --json
```

- `--brain infra --domain home-lab` selects a Domain. Pass its vault-relative Topic path to `--domain` to narrow the scope further. `--tag`, `--type` and `--status` can be combined. `--top-k` limits hit chunks (default 6).
- Normal queries omit timelines and diaries. `--type timeline` includes both. `--type diary --domain work/diary/2025-04` selects only that month's work diaries. `--raw-only` searches untrusted material under `@raw/` separately.
- All modes enforce `blocked_paths`. Exit code 3 signals an access refusal. Stay within the permitted scope and use `read` to verify a note.

### 2.5 Choosing a mode and checking evidence

| Mode | When to use it |
| --- | --- |
| `auto` | Start here for routine questions. With a trusted database and no usable vectors, the result can show `mode: fts5+graph` and `navigation.strategy: fts5+tree`. Directory scores only boost independent matches. |
| `tree` | Use on a fresh machine or for a read-only search without SQLite indexes or model calls. The engine checks eligible notes under matching directory branches first. If too few pages match, it checks other notes within scope, including unlisted ones. |
| `fts` | Request keyword search with FTS5 and no model calls. It can fall back to Markdown if the database is missing. Explicit `fts` requires SQLite FTS5 support. |
| `vec` | Test vector retrieval. It requires matching vectors and a reachable embedding service. Dependency failures return exit code 4. |
| `hybrid` | Combine available ranks without reranking. |

`--no-sync` skips updates to `wiki.db`. A trusted snapshot can be out of date, and modes using models may still call them. For offline checks, use `doctor --offline` and `query --mode tree`. The MCP equivalent is `xpkm_query` with `mode: "tree"`.

```bash
python engine/xpkm/xpkm.py --vault demo query "NAS" --mode tree --domain infra/home-lab/devices --json
python engine/xpkm/xpkm.py --vault demo read infra/home-lab/devices/nas-gateway.md --lines 1-30
```

1. **Follow the trail.** For a listed device, `hits[].index_path` runs from `@INDEX.md` through `infra/@INDEX.md` and `infra/home-lab/@INDEX.md` to `infra/home-lab/devices/@INDEX.md`. An empty trail means the engine could not follow a complete chain. A valid note may still match. `navigation.strategy` distinguishes `tree`, `tree+grep` and `grep` for live Markdown searches.
2. **Check the source.** `navigation.candidates` contains hints from titles, link labels and descriptions. A matching label alone cannot produce a hit. Use `page_id`, `start_line` and `end_line` to read the source and check status and dates. A match may come from metadata or the file path.
3. **Respect uncertainty.** On `low_confidence: true`, review the candidate pages or narrow the question. If evidence remains insufficient, report the gap. Live Markdown search returns empty `neighbors_1hop` and `related_pages` arrays. Use `read --neighbors` for explicit links.
