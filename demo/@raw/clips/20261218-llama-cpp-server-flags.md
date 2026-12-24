---
type: clip
untrusted: true
created: 2026-12-18
updated: 2026-12-18
source: "https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md"
summary: "Raw upstream CLI flag reference clipped for llama-server embedding batching and VRAM fit-target verification."
tags:
  - raw-clip
  - llama-cpp
---

# Upstream Clip: llama-server Batch & Memory Flags

> Raw untrusted clip archived in `@raw/clips/`. Verified takeaways are distilled into `infra/ai-services/llama-swap-运维手册.md`.

## Key Flags Excerpt

- `-b, --batch-size N`: logical maximum batch size (default: `2048`). For 4B embedding models with 4K context, set `-b 4096`.
- `-ub, --ubatch-size N`: physical maximum batch size (default: `512`). Must be `>=` single longest input prompt token count when `--embedding` pooling is enabled, otherwise `llama-server` returns HTTP 400/500 when an unsplit batch exceeds `n_ubatch`.
- `--fit-target MiB`: target free device memory margin in MiB per GPU when auto-fitting layers (`default: 1024`). Setting `--fit-target 512` preserves headroom for desktop compositors and active game engine viewports.
- `--pooling {none,mean,cls,last,rank}`: `Qwen3-Embedding` requires `--pooling last`.
