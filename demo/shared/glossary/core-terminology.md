---
type: concept
status: current
created: 2026-12-08 11:04:42
updated: 2026-12-24 00:12:36
summary: XPKM 个人知识库核心术语对照表：界定四层目录模型、确定性上下文抬头、RRF 融合、d3-nano 决策判分字段与实验室同名节点边界。
tags:
  - shared
  - glossary
  - terminology
  - xpkm
aliases:
  - 术语表
  - 名词解释
---

# XPKM 核心术语与缩写对照表

架构背景见 [ADR-001 统一知识库决策](../decisions/adr-001-unified-xpkm-vault.md)，写作规则见 [XPKM 知识库维护规范](../../meta/knowledge-conventions.md)。

| 术语 / 缩写 | 标准定义与工程含义 |
| --- | --- |
| **Brain / Domain / Topic / Leaf** | `Brain` 为顶级领域（如 `infra`、`study`），`Domain` 为二级子域，`Topic` 为可选专题，`Leaf` 为正文。日记的月份占用 Topic 位置，含文件名最多四段。每级 `@INDEX.md` 只列本级正文与下一级目录。 |
| **Contextual Header** | 切块阶段零 LLM 成本注入的确定性抬头（含相对路径、`H1 > H2 > H3` 章节链、`summary`、`aliases` 与 `updated`），同时喂给向量模型与精排模型防止短块语义丢失。 |
| **RRF (`k=60`)** | Reciprocal Rank Fusion（倒数排名融合）：按 $\sum \frac{1}{60 + \text{rank}}$ 无量纲合并 FTS5 字面排名与 2560 维余弦向量排名（详见 [混合检索与精排原理](../../study/ai/hybrid-rag-reranking.md)）。 |
| **`d3-nano` (`noul` / `criteria`)** | 本地 `/v1/systemone` 单次前向决策精排模型（`output_tokens: 0`）：通过 `"criteria"` 准则数组一次前向返回相关性概率 `noul` 与分级得分 `score`（`0..2`）。 |
| **`type: timeline`** | 每日任务与总结时间轴专用文档类型：常规 `xpkm query` 默认过滤以防细碎待办挤占技术检索窗口，传 `--type timeline` 时专门检索，且豁免 `orphan-page` 检查。 |
| **`nsc-compute` vs `nas-gateway`** | 示例实验室最常被混淆的一对节点：`nsc-compute`（`172.29.40.10`）是底层 KVM 物理宿主机（跑 `libvirtd` / `Gitea` / `MinIO` / `Ollama`）；`nas-gateway`（`172.29.40.20`）是其上的存储虚拟机（跑多端同步 / `WebDAV` / `Nextcloud`），对照表见 [实验室服务部署导航](../../infra/home-lab/service-inventory.md)。 |
| **Inbox Draft Triage** | 快速收集在 [暂存草稿队列](../../inbox/captures/wayland-hdr-compositor-draft.md) 中的 `status: draft` 笔记，经实测核验后归并晋升至正式 Brain。 |
