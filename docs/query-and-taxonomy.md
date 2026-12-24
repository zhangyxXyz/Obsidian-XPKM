# XPKM Query Architecture & Taxonomy Design

**English** | [简体中文](query-and-taxonomy.zh-CN.md)

This document details how **Obsidian-XPKM** structures knowledge directories (taxonomy & MOC topology) and executes high-precision local hybrid retrieval (`FTS5` + `Vector` + `RRF` + `1-hop Graph` + optional `d3-nano` reranking).

---

## Part 1: Taxonomy & Four-Layer Directory Model

XPKM enforces a strict **maximum depth of 4 path segments** (`Brain / Domain / Topic / Leaf`) so both humans and AI agents can predict file locations without deep folder labyrinths.

### 1.1 System Directories (`@`-prefixed & `setup/`)

System directories use the `@` prefix so they sort cleanly together and are excluded from content Brain grids and regular knowledge search:

| Directory | Synced? | Responsibility |
| --- | :-: | --- |
| `@local/` | **No** | Machine-local exclusive state: `wiki.db`, `config.yaml` (`blocked_paths`), `obsidian-state.json`, `.index.lock` |
| `@config/` | Yes | Vault-wide shared engine config (`config.yaml`) and synonym dictionary (`aliases.yaml`) |
| `@attachments/` | Yes | Deduplicated images, diagrams (`.svg`), and page banners (`@attachments/banners/`) |
| `@templates/` | Yes | Native templates and `@templates/scripts/` dynamic user scripts |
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

### 1.3 Four-Layer Hierarchy & MOC Topology

```text
Level 1 (Brain)  : infra/INDEX.md
Level 2 (Domain) : infra/home-lab/INDEX.md
Level 3 (Topic)  : infra/home-lab/devices.md            # Topic Hub (type: hub)
Level 4 (Leaf)   : infra/home-lab/devices/nas-gateway.md # Leaf page (hard depth cap = 4)
```

- **Domain MOC (`INDEX.md`)**: Every Brain and Domain maintains a lightweight `INDEX.md` (`cssclasses: [moc-index, noyaml]`) listing child domains and notes.
- **Topic Hub (`{topic}.md`)**: When a topic splits into multiple detail pages (e.g., 4 server nodes), `{topic}.md` serves as the comparison/disambiguation hub linking every leaf under `{topic}/`.
- **Frontmatter Schema**:
  - `type`: `architecture` | `sop` | `concept` | `experience` | `decision` | `hub` | `note` | `timeline` | `diary`
  - `status`: `current` (weight `1.0`) | `draft` (`0.9`) | `stale` (`0.85`) | `deprecated` (`0.65`)
  - `summary`: Single-sentence high-density abstract used in `Home.md` and retrieval headers
  - `aliases`: Disambiguation synonyms and abbreviations
  - `tags`: Concise lowercase topic tags
  - `created` / `updated`: ISO timestamps

---

## Part 2: Hybrid Retrieval & Query Pipeline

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
    Score --> Status["Apply status Multiplier<br/>& Expand 1-Hop Graph Neighbors"]
    Fallback --> Status
    Status --> Out["Ranked Hits + Exact Line Spans + Why"]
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
  - **Damped Alias Expansion**: Expands matched abbreviations from `@config/aliases.yaml` at `0.6x` weight so shorthand queries recall canonical pages without overwhelming exact hits.
- **Semantic Channel (FP32 BLOB Exact Dot Product)**:
  - Stores L2-normalized embedding vectors (e.g., 2560-dim `qwen3-embedding-4b`) directly inside SQLite as compact `FP32` BLOBs—no external vector database daemon or native C extension required. At typical personal vault scale (500–5,000 chunks), exact dot-product scoring completes in milliseconds.

### 2.3 Fusion, Reranking, Low-Confidence Gating & Graph Expansion

1. **RRF Fusion (`k=60`)**: Combines literal and semantic ranks via $\sum \frac{1}{60 + \text{rank}}$ while capping each page to at most 3 candidate chunks in the top-20 pool so one huge document cannot monopolize the reranker window.
2. **Decision Reranking & Correct Gating Order**:
   - When a local decision reranker (such as `d3-nano` via `/v1/systemone`, `output_tokens: 0`) is reachable, it scores each candidate in a single forward pass (`noul` relevance probability + `score` in `0..2`).
   - **Critical invariant**: `low_confidence` refusal (`noul < 0.15` and `score < 0.80`) is evaluated on the **raw unscaled top-1 score** *before* applying `status` multipliers (`current: 1.0`, `draft: 0.9`, `stale: 0.85`, `deprecated: 0.65`). This ensures out-of-corpus questions are cleanly refused while valid archived/stale hits are never falsely dropped.
3. **1-Hop Link Graph Expansion**: Returns `neighbors_1hop` (direct inbound/outbound relative Markdown links, filtered through `blocked_paths`) alongside each top hit so humans and AI agents can immediately traverse related Topic Hubs, ADRs, or SOPs.
4. **Timeline Isolation Contract**: Queries exclude `type: timeline` (and optionally daily task noise) by default; passing `--type timeline` specifically targets work/personal timeline entries.
