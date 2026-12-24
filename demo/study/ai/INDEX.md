---
cssclasses:
  - moc-index
  - noyaml
view-mode: preview
tags:
  - moc
---

# AI · 混合检索精排与推理显存理论

- **[ai · 知识检索算法与本地推理优化](../INDEX.md)**
	- **检索与重排流水线**
		- [单库混合检索与 d3-nano 精排原理](hybrid-rag-reranking.md) — Contextual Chunk + FTS5 + 2560 维余弦 + RRF + `/v1/systemone` 决策精排
	- **显存预算与运行底座**
		- [LLM 推理期 KV-Cache 显存占用与桌面共存优化](llm-kv-cache-显存优化.md) — 单并发槽位 `-np 1` 与 `--fit-target 512` 显存推算
		- [本地小模型服务架构与显存生命周期设计](../../infra/ai-services/local-llm-architecture.md) — 工作站 `19292` 实测延迟与 TTL 卸载基线
