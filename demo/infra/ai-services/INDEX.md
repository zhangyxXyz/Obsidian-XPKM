---
cssclasses:
  - moc-index
  - noyaml
view-mode: preview
tags:
  - moc
---

# AI Services · 本地小模型推理编排

- **[ai-services · 工作站 19292 本地推理底座](../INDEX.md)**
	- **分层架构与显存预算**
		- [本地小模型服务架构与显存生命周期设计](local-llm-architecture.md) — `3425` 聚合网关与 `19292` `llama-swap` 职责分离、`--fit-target 512` 护显存
	- **部署配置与自启排障**
		- [本地部署与运维 llama-swap 手册](llama-swap-运维手册.md) — 三模型并存 `llama-swap.yaml`、普通权限计划任务无弹窗自启与故障速查
	- **上下游理论与协同**
		- [单库混合检索与 d3-nano 精排原理](../../study/ai/hybrid-rag-reranking.md) — 2560 维向量与 `/v1/systemone` 决策门控算法
		- [LLM 推理期 KV-Cache 显存占用与桌面共存优化](../../study/ai/llm-kv-cache-显存优化.md) — `-np 1` 与 GQA 键值缓存预算推导
