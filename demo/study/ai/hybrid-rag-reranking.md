---
type: concept
status: current
created: 2026-12-10 14:06:19
updated: 2026-12-25 17:13:31
summary: XPKM 单文件 SQLite 混合检索与 d3-nano 决策精排原理：零 LLM 成本上下文抬头、CJK 短语分词、RRF 融合与原始分数低置信门控。
tags:
  - ai
  - rag
  - rerank
  - sqlite
  - xpkm
aliases:
  - 混合精排
  - rrf融合
---

# 单库混合检索（FTS5 + Vector + RRF）与 d3-nano 精排原理

个人知识库规模通常在百篇至数千篇 Markdown（数千个语义块），引入重型独立向量数据库不仅增加后台守护开销，还容易与文档文件状态脱节。本方案在**单个 SQLite 数据库（`@local/wiki.db`）**内闭环了全文、向量、图谱与精排（架构决策背景见 [ADR-001 统一知识库决策](../../shared/decisions/adr-001-unified-xpkm-vault.md)，底层推理端点见 [本地小模型服务架构](../../infra/ai-services/local-llm-architecture.md)，单写者事务模型对照 [设计数据密集型应用读书笔记](../reading/设计数据密集型应用-读书笔记.md)）。

![XPKM 单库混合检索与 d3-nano 精排流水线](../../@attachments/showcase/xpkm-retrieval-flow.svg)

## 一、零 LLM 成本确定性 Contextual Header

传统切块一旦脱离文档标题，类似“配置参数如下表”的孤立段落会导致向量塌缩。`chunker.py` 在不调用生成模型的前提下，确定性注入文件路径、各级标题路径、摘要与别名：

```text
[File: infra/home-lab/devices/nas-gateway.md | Section: NAS-Gateway > 核心系统服务 | Summary: ... | Aliases: 存储虚拟机, 存储网关 | Updated: 2026-12-23]
```

同一段带抬头的文本既用于生成 `qwen3-embedding-4b` 2560 维 L2 归一化向量，也在精排期直接送入 `d3-nano`，显著提升像 [nas-gateway.md](../../infra/home-lab/devices/nas-gateway.md) 与 [nsc-compute.md](../../infra/home-lab/devices/nsc-compute.md) 这类同名服务页面的消歧准确率。

## 二、RRF 融合与 `d3-nano` 单次前向决策门控

1. **双路召回与 RRF（`k=60`）**：
    - 字面通道：FTS5 `unicode61` 配合 `cjk_tokenize` 连续汉字短语加引号（防单字散落误配）、特殊符号安全转义（保护 `--fit-target 512` 与 `172.29.40.20:8088`）以及 `aliases.yaml` 阻尼扩展（`0.6x`）。
    - 向量通道：FP32 BLOB 精确点积（入库已 L2 归一化，点积即余弦相似度）。
    - 融合粗筛：按 `1 / (60 + rank)` 合并，且限制**单页最多进入 Top-20 候选 3 个分块**，防止超长路由表霸占全部精排席位。
2. **`d3-nano` 精排与低置信门控顺序**：
    - 调用 `/v1/systemone`（`output_tokens: 0` + `"criteria"` 分级评估）一次前向输出相关概率 `noul` 与匹配度 `score`（`0..2`）。
    - **关键工程修正**：先用**未乘 `status` 权重的原始 Top-1 分数**判定 `low_confidence`（`noul < 0.15` 且 `score < 0.80`），再对最终排序施加 `status` 乘子（`current: 1.0`、`draft: 0.9`、`stale: 0.85`、`deprecated: 0.65`），既能准确拒答库外无关提问，又不会把唯一命中的历史归档页误判为未收录。
