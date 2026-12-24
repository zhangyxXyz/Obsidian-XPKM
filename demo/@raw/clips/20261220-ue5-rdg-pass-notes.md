---
type: clip
untrusted: true
created: 2026-12-20
updated: 2026-12-20
source: "https://dev.epicgames.com/documentation/en-us/unreal-engine/render-dependency-graph-in-unreal-engine"
summary: "Raw excerpt on UE5 Render Dependency Graph async compute fences and transient allocator lifetimes."
tags:
  - raw-clip
  - ue5
  - rdg
---

# Upstream Clip: UE5 RDG Async Compute & Transient Resources

> Raw untrusted clip stored for provenance (`xpkm query --raw-only`). Synthesized engineering notes live in `study/graphics/rdg-frame-graph-practice.md`.

- `FRDGBuilder` compiles the full frame DAG before executing RHI command lists, automatically merging adjacent resource state transitions and aliasing transient heap memory across non-overlapping pass lifetimes.
- Passes flagged with `ERDGPassFlags::AsyncCompute` cannot read or write non-transient textures simultaneously mutated on the graphics pipe unless split by an explicit RDG producer/consumer edge.
- Use `RDG_EVENT_SCOPE` and `r.RDG.Debug.ResourceFilter` to inspect unnecessary split-barrier stalls during heavy G-Buffer -> Lumen screen-probe transitions.
