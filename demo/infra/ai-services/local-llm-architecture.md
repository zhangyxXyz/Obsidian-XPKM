---
type: architecture
status: current
created: 2026-12-03 16:17:41
updated: 2026-12-25 17:13:31
summary: 个人工作站本地小模型分层编排架构：区分 3425 聚合网关与 19292 llama-swap 单端口推理层，协同托管翻译、2560维向量与 d3-nano 精排模型。
tags:
  - infra
  - ai
  - llama-swap
  - embedding
  - rerank
aliases:
  - 本地小模型架构
  - 19292推理底座
---

# 本地小模型服务架构与显存生命周期设计

记录个人开发工作站（16 GiB 桌面独显，日常与 Unreal Engine 编辑器并行运行）托管高频、低延迟 AI 小服务的整体分层、端口边界与显存保护策略。部署配置与登录自启脚本详见 [llama-swap-运维手册.md](llama-swap-运维手册.md#核心配置模板)。

![本地小模型推理管线](../../@attachments/showcase/local-llm-pipeline.svg)

## 一、分层架构与端口边界（修正历史端口混用）

- **上层聚合网关（`prism-gw`，监听 `127.0.0.1:3425`）**：面向桌面划词翻译、IDE 补全插件提供多上游路由聚合与统一本地 Key。
- **底层推理编排层（`llama-swap`，监听 `127.0.0.1:19292`）**：直接管理 `llama-server` 子进程（内部端口自 `19293+` 自动分配）。**`xpkm` 引擎与 `XPKM Suite` 直连 `http://127.0.0.1:19292`**，跳过中间网关转发损耗，并严格串行请求适配 `-np 1`。

## 二、三模型协同基线（实测延迟与职责）

| 模型 ID | 接口端点 | 生命周期 | 显存增量 | 实测耗时 | 核心用途与关键调用约束 |
| --- | --- | --- | --- | --- | --- |
| `hy-mt3-1.8b` (`Q4_K_M`) | `/v1/chat/completions` | 常驻（`ttl: 0`） | `~1.26 GiB` | 首字 `< 40ms` | 102 语种日常实时翻译，启用 `--jinja` 模板 |
| `qwen3-embedding-4b` (`Q4_K_M`) | `/v1/embeddings` | 按需（`ttl: 120`） | `+438 MiB`（动态层拟合） | 冷 `5.4s` / 热 `0.05s` | 2560 维语义向量；Query 加 `Instruct:`，Document 不加；客户端须做动态字符预算分批（`max_batch_chars: 3200`）防爆 `-ub 4096` |
| `d3-nano` (`Q8_0`, 2.21B) | `/v1/systemone` | 按需（`ttl: 120`） | `+699 MiB` | 冷 `2.3s` / 热 `0.03s` | 单次前向决策精排（`output_tokens: 0`），判分字段名为 **`"criteria"`**；检索融合算法见 [混合检索与精排原理](../../study/ai/hybrid-rag-reranking.md) |

## 显存预算策略

个人工作站显卡同时承担 UE5 视口渲染（见 [UE5 Nanite 渲染管线笔记](../../study/graphics/ue5-nanite-渲染管线笔记.md)），绝不能让后台模型常驻吃满显存：

1. **常驻封顶**：仅 < 2 GiB 的秒级高频小模型进 `preload`，常驻总权重严格控制在 `2.5 GiB` 以内。
2. **按需释放 + 余量护栏**：`qwen3-embedding-4b` 与 `d3-nano` 统一配置 `ttl: 120` 秒空闲自动卸载，并传入 `--fit-target 512` 强制为桌面与引擎预留至少 `512 MiB` 显存缓冲（底层 KV-Cache 显存推算见 [LLM KV-Cache 显存优化](../../study/ai/llm-kv-cache-显存优化.md)）。
3. **本机 vs 实验室服务器分工**：单机低延迟隐私检索与外部代码库语义索引（见 [代码仓语义索引边界](../dev-tools/code-semantic-indexing.md)）走本机 `19292`；多终端 7×24 共享模型走实验室宿主机 [nsc-compute.md](../home-lab/devices/nsc-compute.md) 上的 `Ollama`。
