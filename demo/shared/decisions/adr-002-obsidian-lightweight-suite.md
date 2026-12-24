---
type: decision
status: current
created: 2026-12-19 09:21:35
updated: 2026-12-23
summary: ADR-002：针对旧库 .obsidian 目录膨胀至 184MB 及多端同步损坏痛点，收敛为独立主题 XPKM + 模块化插件 XPKM Suite + 仅 2 个社区插件。
tags:
  - shared
  - adr
  - obsidian
  - xpkm-suite
aliases:
  - adr-002
  - obsidian瘦身决策
---

# ADR-002：Obsidian 轻量前端收敛（主题 `XPKM` + 插件 `XPKM Suite`）

## 一、背景诊断

历史笔记库的 `.obsidian/` 目录体积曾膨胀至 `184.25 MB`（占全库 `62%`），启用了百余个相互重叠的社区插件、40 个含超大 base64 字体的 CSS 片段与三套打架的主页方案，在多端同步下频繁丢失 `manifest.json` 并产生 `data.json` 冲突副本。

## 二、决策内容

1. **独立主题 `XPKM`（`< 60 KB`）**：零 base64 大字体/图片、零外链 `@import`；所有视觉基线采用反向关闭类名 `body:not(.xpkm-off-<feature>)`，确保**即使不安装 `obsidian-style-settings` 也能 100% 呈现完整方格纸、彩虹标签、多彩高亮与 CSS Grid 双栏时间轴**。
2. **单一模块化插件 `XPKM Suite`（10 模块）**：
    - `onload()` 首帧同步注册 `xpkm-home-view` 与 `xpkm-todo-board`，杜绝启动白屏；
    - 所有任务勾选通过 `app.vault.process` + 块 ID/行号/文本指纹重定位原子回写；
    - 光标位置、当前工作/私人轨道、目录固定状态全部写入本机独占 `@local/obsidian-state.json`，绝不污染同步配置。
3. **社区插件严格封顶 2 个**：仅保留干净安装的 `obsidian-style-settings` 与 `dataview`，整体 `.obsidian/` 体积永久控制在 **`< 2.5 MB`**（部署步骤见 [Obsidian 轻量工作台部署指南](../../setup/obsidian-workstation-guide.md)，同步策略见 [跨设备同步与隐私阻断策略](../conventions/cross-device-sync-policy.md)，主架构对齐 [ADR-001](adr-001-unified-xpkm-vault.md)）。
