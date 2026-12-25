---
type: sop
status: current
created: 2026-12-10
updated: 2026-12-25 00:13:11
summary: XPKM Obsidian 轻量前端接入指南：独立主题 XPKM、十模块插件 XPKM Suite、强制相对链接基准与双社区插件配置。
tags:
  - obsidian
  - setup
  - xpkm-suite
aliases:
  - obsidian配置
  - 前端工作台
---

# Obsidian 轻量工作台部署指南

本知识库将 Obsidian 定位为**轻量、零包袱的桌面阅读与日常任务工作台**（`.obsidian/` 总体积严格 `< 2.5 MB`）。为什么要从百余个旧插件收敛为此架构，详见 [ADR-002 Obsidian 轻量前端收敛决策](../shared/decisions/adr-002-obsidian-lightweight-suite.md)。

## 一、一键初始化 `.obsidian/` 强制基准

在原工程或 demo 根目录使用下列命令，仅初始化前端。完整安装与更新预演见[新设备接入](getting-started.md)。旧库若保留了 `setup/obsidian/` 的资源与安装脚本，也可使用原目录。

```powershell
# Windows PowerShell
.\setup\installers\install-obsidian.ps1 -VaultPath ..\MyVault
```

```bash
# macOS / Linux
bash setup/installers/install-obsidian.sh --vault ../MyVault
```

脚本会自动写入并校验以下防退化基准（防止再次产生 `` `[[wikilink]]` `` 或散落附件）：
- `app.json`：强制 `"useMarkdownLinks": true`、`"newLinkFormat": "relative"`、`"alwaysUpdateLinks": true`、`"attachmentFolderPath": "@attachments"`。
- `core-plugins.json`：开启原生 `workspaces`、`bases`、`outline`、`templates`、`backlink`、`outgoing-link`、`properties`。
- 自动部署独立主题 `themes/XPKM/`（无 `style-settings` 亦 100% 默认生效，完整自定义 Callout 与六层彩虹大纲效果见 [Callout 与彩虹大纲样式展示](../shared/conventions/callout-与彩虹大纲样式展示.md)）与模块化插件 `plugins/xpkm-suite/`。

## 二、十大内置模块与仅有的 2 个社区插件

| 层级 | 组件名 | 核心职责 |
| --- | --- | --- |
| **独立主题** | `XPKM` | `simplicity-topaz` 深浅双色板、20px 纯 CSS 方格纸、粉红行内代码、彩虹胶囊标签、4 级圆角高亮、CSS Grid 双栏 `[!timeline]` 与暖琥珀 `[!summary]` 时间轴 |
| **自建插件 P0** | `M1`–`M5` (`XPKM Suite`) | 启动首标签锁定 `XPKM Home` 三列看板、侧栏折叠月历与 14 天趋势图、右下 `Aa` 展开式排版工具条、`Workspace Plus` 模糊切换、侧边毛玻璃 `Floating TOC`（`#FF8000` 滚动高亮） |
| **自建插件 P1/P2** | `M6`–`M10` (`XPKM Suite`) | 阅读态代码块行号/半折叠与旧日记 `ad-icon`/`ad-flex` 兼容渲染、桌面端 `xpkm.py` 检索体检桥接、窄屏收侧栏与光标记忆、粘贴图片相对路径自动重命名、防抖刷新 `updated` |
| **社区插件（仅 2 个）** | `obsidian-style-settings` · `dataview` | 驱动 `XPKM` 主题可视化调参面板；驱动周报聚合页面（如 [2026-W52 迭代复盘](../work/engineering-sop/sprint-review-2026-w52.md)）中的 DQL 与 `dataviewjs` 动态统计 |

## 三、高频状态防冲突设计

`XPKM Suite` 将光标滚动位置、当前选中的 `[工作 | 私人]` 任务轨道、浮动目录固定状态以及本机 CLI 路径全部写入本机独占文件 **`@local/obsidian-state.json`**，日常阅读与切换过程中绝不反复改写 `.obsidian/plugins/xpkm-suite/data.json`。配合 CLI 端接入流程（见 [新设备跨平台接入指南](getting-started.md)），多台工作站可零冲突协同。
