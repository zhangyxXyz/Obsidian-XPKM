---
type: concept
status: current
created: 2026-12-06 10:07:19
updated: 2026-12-23
summary: 本地推理场景下 Transformer KV-Cache 显存占用公式、GQA/MLA 压缩收益及 llama.cpp --fit-target 桌面显存共存预算计算。
tags:
  - ai
  - llm
  - vram
  - kv-cache
aliases:
  - 显存计算
  - kv缓存优化
---

# LLM 推理期 KV-Cache 显存占用与桌面共存优化

在个人工作站上同时开启游戏引擎视口与本地推理服务（见 [本地小模型服务架构](../../infra/ai-services/local-llm-architecture.md#显存预算策略)）时，显存峰值不仅取决于 GGUF 静态权重大小，还受上下文窗口 `-c` 与物理批大小 `-ub` 共同决定。

## 一、KV-Cache 显存速算公式

对于层数 $L$、键值注意力头数 $H_{kv}$（GQA 下显著小于查询头数 $H_q$）、单头维度 $D_h$、上下文长度 $C$、每元素字节数 $B$ 的单并发（`-np 1`）服务：

$$\text{VRAM}_{KV} = 2 \times L \times H_{kv} \times D_h \times C \times B$$

- **限制并发槽位（`-np 1`）**：`llama-server` 若默认开多并发槽位，KV-Cache 会按槽位数线性翻倍；对于单人工作站串行检索流水线（见 [混合检索与精排原理](hybrid-rag-reranking.md)），固定 `-np 1 -c 4096` 可立省 `50%–75%` 动态缓存。
- **零上下文驻留精排（`-cram 0`）**：`d3-nano` 采用单次前向无自回归解码模式（`output_tokens: 0`），每次判分完毕立即复用缓冲，配合 `ttl: 120` 秒自动卸载，实测峰值显存增量仅约 `+699 MiB`。

## 二、后续实验与验证清单 

#todo #ai
- [/] 实测 `q8_0` vs `q4_0` KV-Cache 量化在 `4096` 窗口下的检索余弦退化曲线
	- [x] 采集 `qwen3-embedding-4b` 210 块基线向量样本 ✅ 2026-12-23
	- [/] 对比 `--cache-type-k q8_0 --cache-type-v q8_0` 显存差值
- [!] 压测 UE5 编辑器 `1440p` 视口与 `llama-swap` 并发峰值显存余量
- 补充 MLA（多头潜在注意力）低秩联合压缩推导卡片
- 归档 `--fit-target 512` 在双显示器高刷桌面下的驱动预留实测表
- [x] 验证 `-np 1 -cram 0` 单槽位串行精排零显存碎片驻留 ✅ 2026-12-23
