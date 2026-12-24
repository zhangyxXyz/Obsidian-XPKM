# Obsidian-XPKM

[English](README.md) | **简体中文**

**Obsidian-XPKM** 是一套全栈、轻量、AI 原生的 Obsidian 个人知识管理（PKM）工程套件。仓库整合了独立主题、12 模块零膨胀工作台插件、本地混合检索与 MCP 引擎（SQLite FTS5 + 向量 + 精排）、面向知识库用户的 `setup/` 配套套件，以及开箱即用的完整 `demo/` 示例工程；全仓库采用 `versions.ini` 统一版本管理与原子化 GitHub Actions 流水线。

![Obsidian-XPKM 明暗双主题预览](themes/xpkm/screenshot.png)

---

## 界面预览

| 暗色模式（Dark） | 亮色模式（Light） |
| :---: | :---: |
| ![主页看板暗色](themes/xpkm/screenshots/03-home-dashboard-dark.png)<br/>*原生 XPKM Home 指挥看板、三列任务看板与动态 Brain 导航* | ![主页看板亮色](themes/xpkm/screenshots/04-home-dashboard-light.png)<br/>*主页看板（亮色模式）* |
| ![日记时间轴暗色](themes/xpkm/screenshots/01-diary-timeline-dark.png)<br/>*日记横幅、撕页日历头、侧栏月历与实时预览速记卡* | ![日记时间轴亮色](themes/xpkm/screenshots/02-diary-timeline-light.png)<br/>*日记与月历侧栏（亮色模式）* |
| ![动态聚合时间轴暗色](themes/xpkm/screenshots/05-dynamic-timeline-dark.png)<br/>*按月/季分页的多轨道动态聚合时间轴* | ![动态聚合时间轴亮色](themes/xpkm/screenshots/06-dynamic-timeline-light.png)<br/>*动态聚合时间轴（亮色模式）* |
| ![知识排版暗色](themes/xpkm/screenshots/07-knowledge-editorial-dark.png)<br/>*自定义 Callout 矩阵、悬浮目录、代码块与网页预览卡* | ![知识排版亮色](themes/xpkm/screenshots/08-knowledge-editorial-light.png)<br/>*知识阅读排版（亮色模式）* |

---

## 核心组件一览

| 组件 | 类型 | 源码目录 | 独立文档 | 发布包 |
| --- | --- | --- | --- | --- |
| **XPKM 主题** | Obsidian 独立主题 | [`themes/xpkm/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/themes/xpkm) | [English](themes/xpkm/README.md) · [简体中文](themes/xpkm/README.zh-CN.md) | [Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) |
| **XPKM Suite** | Obsidian 插件（12 模块 + 5 底层服务） | [`plugins/xpkm-suite/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/plugins/xpkm-suite) | [English](plugins/xpkm-suite/README.md) · [简体中文](plugins/xpkm-suite/README.zh-CN.md) | [Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) |
| **XPKM Engine** | 本地 Python CLI & MCP 知识引擎 | [`engine/xpkm/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/engine/xpkm) | [English](engine/xpkm/README.md) · [简体中文](engine/xpkm/README.zh-CN.md) | [Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) |
| **配套分发套件** | 字体栈、底座配置、模板、库内 Skill 与 Agents | [`setup/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/setup) | 通过 [`setup/installers/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/setup/installers) 部署 | 随总包分发 |
| **Demo 示例工程** | 开箱即用的完整 Obsidian 示例库 | [`demo/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/demo) | [SHOWCASE-GUIDE.md](demo/SHOWCASE-GUIDE.md) | [Demo 压缩包](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) |

## 架构与设计专题文档

- **知识库整体设计哲学**：[docs/philosophy.zh-CN.md](docs/philosophy.zh-CN.md) · [English](docs/philosophy.md)
- **查询与分类体系设计**：[docs/query-and-taxonomy.zh-CN.md](docs/query-and-taxonomy.zh-CN.md) · [English](docs/query-and-taxonomy.md)
- **仓库自我迭代与 Agent 维护指南**：[AGENTS.md](AGENTS.md) · [`.agents/architecture.md`](.agents/architecture.md) · [`.agents/release-playbook.md`](.agents/release-playbook.md)

---

## 仓库目录结构

```text
Obsidian-XPKM/
├── .agents/               # 【面向本仓库自我迭代】架构红线、发版 SOP 与仓库维护 Skill
├── .github/               # 组件注册表 catalog.json、原子流水线、总编排流水线与旧运行清理
├── docs/                  # 独立深度设计文档（设计哲学、查询与分类体系）
├── themes/xpkm/           # XPKM 主题源码 + 独立双语 README
├── plugins/xpkm-suite/    # 模块化 TypeScript 插件源码 + 单元测试 + 独立双语 README
├── engine/xpkm/           # 零第三方依赖 Python 混合检索 CLI 与 MCP 服务 + 单元测试
├── setup/                 # 【面向知识库用户】内置字体、底座配置、原生模板、库内 Skill、Agents 与安装脚本
├── demo/                  # 完整可开箱打开的 Obsidian 示例库（整体提交，由组装脚本同步最新产物）
├── scripts/               # Demo 自动组装、Git 钩子安装、versions.ini 版本同步与流水线编排脚本
└── versions.ini           # 组件与总包版本的单一事实来源
```

---

## 快速开始

### 1. 直接打开 Demo 示例库体验

```bash
git clone https://github.com/zhangyxXyz/Obsidian-XPKM.git
cd Obsidian-XPKM
```

直接使用 Obsidian 选择 **打开本地仓库（Open folder as vault）** 打开 `demo/` 目录即可体验全部主题视觉、12 模块插件功能、跨端内置字体与脱敏示例笔记。各组件独立安装包与完整 Demo 压缩包也可直接从 [GitHub Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) 下载。

### 2. 拉取后自动组装最新构建到 `demo/`

克隆仓库后执行一次钩子安装，此后每次 `git pull` 或切换分支都会自动编译最新的主题、插件与引擎并装配进 `demo/`：

```bash
python scripts/install_hooks.py
```

也可以随时手动执行组装与一致性校验（提交 `demo/` 前推荐执行）：

```bash
python scripts/assemble_demo.py
python scripts/assemble_demo.py --check   # 校验 demo/ 与最新源码构建零漂移
```

### 3. 一键部署到自己的 Obsidian 知识库

```powershell
# Windows (PowerShell)
.\setup\installers\install-obsidian.ps1 -VaultPath "D:\MyVault"
```

```bash
# macOS / Linux
./setup/installers/install-obsidian.sh --vault "/path/to/MyVault"
```

---

## 版本管理与原子化编译流水线

- **默认分支**：`main`（日常 `push` 与 `PR` 仅运行 `check` 模式：单测、合规校验与 `demo/` 组装一致性检查，不触发发布）。
- **版本单一事实来源**：根目录 [`versions.ini`](versions.ini) 统一管理 `[bundle]`、`[xpkm]`、`[xpkm-suite]`、`[xpkm-engine]` 版本。
- **显式标签触发编译发布**：
  - **全量组合发布**（全部组件 + `Obsidian-XPKM-demo-vX.Y.Z.zip`）：推送与 `[bundle]` 一致的标签 `v<X.Y.Z>`（如 `v1.0.0`）。
  - **单组件独立发布**：推送 `<组件名>/v<X.Y.Z>`（如 `xpkm/v1.0.0`、`xpkm-suite/v1.0.0`、`xpkm-engine/v1.0.0`）。
  - **手动任意组合**：在 [GitHub Actions → Obsidian-XPKM](https://github.com/zhangyxXyz/Obsidian-XPKM/actions/workflows/release.yml) 手动触发工作流（`targets` 支持 `all`、单选或逗号组合；`mode` 可选 `check` 或 `publish`）。
- **事务性草稿发布**：构建产物先带 SHA-256 校验上传至临时 Draft Release，仅当所有选中原子流水线全绿时才统一转正发布；任一失败自动清理临时草稿与临时标签。
- **旧 Workflow 运行自动清理**：`.github/workflows/delete-old-workflow-runs.yml` 每周定时清理，默认保留每个工作流最新 6 次运行及 30 天内全部记录。

---

## 致谢

特别致谢 [**Blue Topaz for Obsidian**](https://github.com/pkm-er/Blue-Topaz_Obsidian-css)（`https://github.com/pkm-er/Blue-Topaz_Obsidian-css`）。`themes/xpkm/` 中有相当一部分 CSS 源码与样式实现（包括工作区氛围背景、自定义 Callout 体系、彩虹大纲、彩色文件树及多项布局 `cssclasses`）均直接参考和改编自 Blue Topaz 项目，谨向原作者与社区贡献者致谢。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
