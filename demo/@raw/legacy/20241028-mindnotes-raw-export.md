---
type: legacy
untrusted: true
created: 2024-10-28
updated: 2026-12-23
summary: Desensitized sample of a pre-migration legacy note archived in @raw/legacy/ for provenance comparison.
---

# Legacy Note Snapshot (Pre-XPKM Migration Archive)

Archived raw snapshot demonstrating how legacy vault notes mixed inline metadata, ad-hoc folder depths, and non-relative links prior to automated normalization by `xpkm migrate`.

- Legacy link style (pre-conversion): ``[[nsc-compute]]`` -> converted in active vault to relative Markdown link `[nsc-compute.md](../../infra/home-lab/devices/nsc-compute.md)`.
- Legacy timeline block metadata: `%% [id::a91c4e82b73019df] [type::TODO] %%` -> stripped from FTS5 & vector chunks during indexing while preserved for `XPKM Suite` fingerprint relocation.
