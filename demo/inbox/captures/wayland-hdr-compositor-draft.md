---
type: note
status: draft
created: 2026-12-20 13:00:24
updated: 2026-12-22 18:33:38
summary: "待核实草稿：Wayland color-management-v1 协议下 Vulkan HDR10 PQ 与线性 scRGB 后处理输出曲线对照。"
tags:
  - inbox
  - draft
  - hdr
  - graphics
---

# Wayland HDR10 与线性 scRGB 交换链调研草稿

> **暂存状态（`status: draft`）**：待在测试机完成 Vulkan `VK_EXT_swapchain_colorspace` 实机截帧验证后，归并晋升至 [RDG 帧图调度实践](../../study/graphics/rdg-frame-graph-practice.md) 的后处理输出章节。同批待整理草稿见 [SQLite BLOB 向量基准测试草稿](sqlite-vec-vs-blob-benchmark-draft.md)。

## 待实测核验项

- [ ] 核对合成器在混合 SDR Slate UI 图层与 `1000 nits` 峰值游戏视口时的 Paper White 亮度映射系数。
- [ ] 验证开启 TSR 时间超分（参考 [UE5 Nanite 渲染管线笔记](../../study/graphics/ue5-nanite-渲染管线笔记.md)）时，色调映射前负色域值的钳制边界。
