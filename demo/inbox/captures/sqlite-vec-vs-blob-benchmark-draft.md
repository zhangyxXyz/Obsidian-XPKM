---
type: note
status: draft
created: 2026-12-21 14:14:27
updated: 2026-12-22 17:17:31
summary: "待核实草稿：个人知识库 500–3000 语义块量级下，Python struct/memoryview FP32 BLOB 精确点积与 C 扩展加载开销对比。"
tags:
  - inbox
  - draft
  - sqlite
  - benchmark
---

# SQLite FP32 BLOB 精确点积与扩展插件开销对比草稿

> **暂存状态（`status: draft`）**：待补齐 `5,000` 块合成规模在冷盘与热缓存下的 P95 曲线后，合入 [单库混合检索与精排原理](../../study/ai/hybrid-rag-reranking.md)。同批待分拣草稿见 [分流 DNS 自动拨测构想](mesh-dns-split-horizon-idea.md)。

## 初步实测观察

1. 在 `400–1,200` chunks（`2560` 维 L2 归一化 FP32 BLOB）规模下，单次 SQLite 全表扫描顺序读取仅 `~4–12 MiB` 连续内存，纯标准库点积耗时 `< 12 ms`，远低于本机 `19292` 模型单次 Query Embedding 的 `~50 ms`。
2. 放弃第三方动态库扩展（如 `sqlite-vec.dll` / `.so`）的最大工程收益是**彻底规避 Windows / macOS Python 内置 `sqlite3` 默认禁用 `enable_load_extension` 的跨平台兼容陷阱**（契合 [ADR-001 统一知识库决策](../../shared/decisions/adr-001-unified-xpkm-vault.md) 零新增安装原则）。
