---
type: decision
status: current
created: 2026-12-16 09:29:37
updated: 2026-12-23
summary: ADR-001：将分散的跨端技术笔记与结构化 LLM Wiki 合并为唯一一套 XPKM 个人知识库，采用单文件 SQLite 承载 FTS5、2560维向量与 1-hop 图谱。
tags:
  - shared
  - adr
  - architecture
  - xpkm
aliases:
  - adr-001
  - 二合一架构决策
---

# ADR-001：统一 XPKM 个人知识库与单 SQLite 混合精排架构

## 一、背景与痛点

原先同时维护两套笔记体系：一套侧重无格式包袱的跨设备纯文本手册，另一套侧重 Obsidian 重度可视化与结构化索引。双库并行导致同一技术主题（如本地模型部署、网络网关配置）经常两头记录、版本失步，且缺少统一的本地混合精排能力。

## 二、核心决策

1. **二合一为唯一统一个人 Wiki（`XPKM`）**：
    - 采用四层严格主题归属（`{brain}/{domain}/{topic}/{leaf}.md`），英文目录骨架配合中英混合页面 slug，全库强制标准相对 `.md` 链接（详细规范固化于 [XPKM 知识库维护规范](../../meta/knowledge-conventions.md)）。
2. **零新增依赖 + 单文件 SQLite 同库装向量**：
    - 不部署独立向量数据库守护进程；在 `@local/wiki.db` 单库内同时维护 `pages`、`pages_fts`、`chunks(embedding)`、`links` 与 `build_meta` 五张表（理论依据对照 [设计数据密集型应用读书笔记](../../study/reading/设计数据密集型应用-读书笔记.md)）。
    - 直连本机 `127.0.0.1:19292` 上的 `qwen3-embedding-4b` 与 `d3-nano` 完成混合精排（算法细节见 [单库混合检索与精排原理](../../study/ai/hybrid-rag-reranking.md)，核心概念定义见 [核心术语对照表](../glossary/core-terminology.md)）。
3. **前端工作台同步瘦身**：配套桌面阅读体验统一由 [ADR-002 Obsidian 轻量前端收敛方案](adr-002-obsidian-lightweight-suite.md) 承接。
