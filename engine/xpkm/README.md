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
  4. Optional single-forward decision reranking (`d3-nano` `/v1/systemone`) with raw-score low-confidence gating and `1-hop` graph neighbor expansion.
- **6-Layer Fail-Closed Privacy Isolation (`xpkm_core/safety.py`, `config.py`)**: Reads `@local/config.yaml` (`blocked_paths`), tracks `blocked_paths_hash` inside SQLite, and hard-blocks reads, searches, lint, rename, and `Home.md` generation for excluded folders.
- **Deterministic Vault Linter & Operations (`xpkm_core/lint.py`, `ops.py`)**: Broken link checks, orphan page checks, frontmatter hygiene, safe atomic `rename` with relative link rewriting, `home --apply`, `doctor`, and `migrate`.

---

## Quick Usage

```bash
# Health check (Python, SQLite FTS5, config, local inference endpoint)
python engine/xpkm/xpkm.py --vault demo doctor

# Build or incrementally sync @local/wiki.db
python engine/xpkm/xpkm.py --vault demo index

# Hybrid search (returns structured JSON with --json)
python engine/xpkm/xpkm.py --vault demo query "hybrid search RRF" --json

# Strict deterministic vault lint
python engine/xpkm/xpkm.py --vault demo lint --strict --check

# Regenerate derived Home.md overview
python engine/xpkm/xpkm.py --vault demo home --apply

# Run MCP server (stdio)
python engine/xpkm/mcp_server.py --vault demo
```

---

## Running Unit Tests

```bash
python -m unittest discover -s engine/xpkm/tests -t engine/xpkm
```
