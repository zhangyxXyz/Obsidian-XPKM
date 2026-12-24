---
type: architecture
status: current
created: 2026-12-05 13:38:21
updated: 2026-12-22 21:21:28
summary: "明确外部多语言代码仓语义索引（CocoIndex + CodeGraph）与个人 Markdown 知识库（XPKM）的架构分工，共享本机 19292 qwen3-embedding-4b 模型底座。"
tags:
  - infra
  - dev-tools
  - code-indexing
  - xpkm
aliases:
  - "代码语义索引"
  - "cocoindex配置"
---

# 本地代码仓语义索引与 XPKM 职责边界

在日常研发（如 [Project Aurora 架构总览](../../work/project-aurora/architecture-overview.md)）中，**数百万行 C++/HLSL 代码仓**与**个人长期经验 Markdown 知识库**具有截然不同的切块与更新特性，按 [ADR-001 统一知识库决策](../../shared/decisions/adr-001-unified-xpkm-vault.md) 实行双引擎解耦、单模型共享：

## 一、职责边界对比

| 维度 | `XPKM`（个人 Markdown 知识库） | `CocoIndex + CodeGraph`（外部代码仓） |
| --- | --- | --- |
| **处理对象** | `<XPKM_ROOT>` 下的几十至上千篇精炼 `.md` 文档 | 独立 Git/Perforce 代码树（`.cpp` / `.h` / `.ush` / `.ts`） |
| **切分策略** | `H1–H3` 自然节 + 表格表头重复 + 确定性 `Contextual Header` | Tree-sitter AST 函数/类边界切分 + 调用图符号边 |
| **精排机制** | FTS5 CJK 短语 + 2560 维余弦 + `d3-nano` 决策精排 + 双向 1-hop 链接 | AST 符号精确定义跳转 + 向量近邻混合 |
| **共享推理层** | 直连本机 `http://127.0.0.1:19292`（见 [本地小模型服务架构](../ai-services/local-llm-architecture.md)） | 复用同一个 `127.0.0.1:19292` 上的 `qwen3-embedding-4b`，零重复显存开销 |

## 二、代码仓共享 `19292` 向量配置示例

```toml
# 示例：<PROJECT_ROOT>/.code-index/config.toml（不纳入 XPKM 知识库同步）
[embedding]
provider = "openai-compatible"
base_url = "http://127.0.0.1:19292/v1"
model = "qwen3-embedding-4b"
dimensions = 2560
max_batch_size = 8
max_batch_tokens = 2800
timeout_seconds = 120

[indexing]
include_extensions = [".h", ".hpp", ".cpp", ".inl", ".usf", ".ush", ".py", ".ts"]
exclude_globs = [
  "Intermediate/**",
  "Saved/**",
  "DerivedDataCache/**",
  "Binaries/**",
  "node_modules/**"
]
respect_gitignore = true

[graph]
enable_call_hierarchy = true
enable_include_edges = true
```
