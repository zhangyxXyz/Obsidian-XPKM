<div align="center">

<img src="docs/assets/xpkm.svg" alt="XPKM" width="88" height="88">

# Obsidian-XPKM

在 Obsidian 里写日记、管理待办，离线检索 Markdown 笔记。

[English](README.md) · **简体中文**

[![最新版本](https://img.shields.io/github/v/release/zhangyxXyz/Obsidian-XPKM?style=flat-square&label=release&color=3978de)](https://github.com/zhangyxXyz/Obsidian-XPKM/releases/latest)
[![开源协议](https://img.shields.io/github/license/zhangyxXyz/Obsidian-XPKM?style=flat-square&color=168572)](LICENSE)

</div>

![日记与日历侧栏的深浅主题预览](themes/xpkm/screenshot.png)

## v1.0.3 更新

- **本机生成目录和总览**。同步笔记和附件后，各设备按能看到的内容生成各级 `@INDEX.md` 和根目录 `Home.md`。旧目录修改前有本机备份，自定义主页保持原样。
- **离线建库**。Setup 在安装或升级时维护导航、全文索引和链接。桌面端可以增量更新本机 `wiki.db`，无需先配置模型。详情见知识库原文[《XPKM 知识库架构与检索设计》](demo/setup/knowledge-architecture.md)和[同步模板](setup/syncthing.stignore)。
- **按需安装和升级**。从[发布页](https://github.com/zhangyxXyz/Obsidian-XPKM/releases)下载独立 Setup，选择主题、插件、引擎、配套工具或 Demo，安装器会核对每个包的版本和 SHA-256。
- **保护已有库**。先预览变更。安装器保留笔记、模板和个人配置，遇到本地改过的程序文件会暂停。Demo 使用独立目录。

## 在示例库里试试

- **离线查找原文**。双击文件夹名打开本级 `@INDEX.md`。目录检索沿链接查找原文，返回文件路径和行号，无需数据库或模型。
- **每条轨道每天一篇日记**。工作、私人和研学分别写入 `work/diary/`、`life/diary/` 和 `study/diary/`，默认按月分目录。参见[单日日记示例](setup/examples/@example/06-diary-and-timeline.md)。
- **在主页整理速记**。筛选带 `#待整理` 的条目，一键转成待办，原始速记仍保留在日记里。
- **浏览插图与记录阅读进度**。用画廊翻看整篇笔记的插图，在桌面端编辑 Draw.io 图，用卡片记录阅读或观影进度。可从[七组示例](demo/@example/@INDEX.md)开始体验。

---

## 界面预览

| 暗色模式（Dark） | 亮色模式（Light） |
| :---: | :---: |
| ![主页看板暗色](themes/xpkm/screenshots/03-home-dashboard-dark.png)<br/>*主页概览、三列任务看板与最近速记* | ![主页看板亮色](themes/xpkm/screenshots/04-home-dashboard-light.png)<br/>*主页看板（亮色模式）* |
| ![日记时间轴暗色](themes/xpkm/screenshots/01-diary-timeline-dark.png)<br/>*日记横幅、撕页日历头、侧栏月历与实时预览速记卡* | ![日记时间轴亮色](themes/xpkm/screenshots/02-diary-timeline-light.png)<br/>*日记与月历侧栏（亮色模式）* |
| ![动态聚合时间轴暗色](themes/xpkm/screenshots/05-dynamic-timeline-dark.png)<br/>*按月/季分页的多轨道动态聚合时间轴* | ![动态聚合时间轴亮色](themes/xpkm/screenshots/06-dynamic-timeline-light.png)<br/>*动态聚合时间轴（亮色模式）* |
| ![知识排版暗色](themes/xpkm/screenshots/07-knowledge-editorial-dark.png)<br/>*自定义 Callout 与悬浮目录* | ![知识排版亮色](themes/xpkm/screenshots/08-knowledge-editorial-light.png)<br/>*知识阅读排版（亮色模式）* |
| ![Draw.io 插图暗色](themes/xpkm/screenshots/09-drawio-dark.png)<br/>*笔记中的 Draw.io 流程图* | ![Draw.io 插图亮色](themes/xpkm/screenshots/10-drawio-light.png)<br/>*同一组 SVG 随主题切换配色* |

---

## 核心组件一览

| 组件 | 主要功能 | 使用文档 | [发布页](https://github.com/zhangyxXyz/Obsidian-XPKM/releases)中的文件 |
| --- | --- | --- | --- |
| [XPKM 主题](themes/xpkm/) | Obsidian 亮色与暗色主题 | [English](themes/xpkm/README.md) · [简体中文](themes/xpkm/README.zh-CN.md) | `xpkm-theme-*.zip` |
| [XPKM Suite](plugins/xpkm-suite/) | 12 个可独立开关的模块，另有插图和阅读卡片工具 | [English](plugins/xpkm-suite/README.md) · [简体中文](plugins/xpkm-suite/README.zh-CN.md) | `xpkm-suite-*.zip` |
| [XPKM Engine](engine/xpkm/) | Python CLI 与 MCP 服务，支持目录检索、SQLite FTS5 全文检索及可选的向量检索和精排 | [English](engine/xpkm/README.md) · [简体中文](engine/xpkm/README.zh-CN.md) | `xpkm-engine-*.zip` |
| [配套工具](setup/) | 字体、配置、模板、安装脚本、共享技能及可选的 Codex 角色和 OpenSpec 桥接 | [安装与升级](setup/README.md) | `xpkm-setup-*.zip` |
| [示例库](demo/) | 含示例笔记的完整 Obsidian 库 | [示例导览](demo/SHOWCASE-GUIDE.md) | `Obsidian-XPKM-demo-v*.zip` |

## 架构与设计专题文档

- [安装与升级入口](setup/README.md) · [日常检索与写作](setup/guides/usage.md) · [离线排查](setup/guides/troubleshooting.md)
- [本机搭建与远端模型接入](setup/guides/model-access.md) · [Obsidian CLI 自动发现](setup/guides/obsidian-cli.md)
- [插图、阅读卡片与工作台命令](setup/guides/workspace-tools.md) · [从 NAS 按需取回知识库](setup/guides/nas-retrieval.md)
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

### 1. 用 Obsidian 打开示例库

到[发布页](https://github.com/zhangyxXyz/Obsidian-XPKM/releases)下载最新版 `Obsidian-XPKM-demo-v*.zip` 并解压。在 Obsidian 中选择「打开本地仓库」，选中包含 `Home.md` 和 `.obsidian/` 的 `Obsidian-XPKM-demo/` 文件夹。若插件未启用，在「设置 → 第三方插件」中启用 **XPKM Suite**。

也可以用 Git 克隆仓库，再打开其中的 `demo/` 文件夹。两种方式都已包含编译好的插件、主题、字体和模板。

```bash
git clone https://github.com/zhangyxXyz/Obsidian-XPKM.git
cd Obsidian-XPKM/demo
```

单击文件夹展开或折叠，双击文件夹名打开本级 `@INDEX.md`，缺失时即时生成。XPKM Suite 按可见内容自动生成目录，只列直属子目录和本级文档。子目录沿用原名，文档优先取正文 H1，缺失时用文件名。需要保留的说明写入普通笔记。详见[导航与检索指南](docs/query-and-taxonomy.zh-CN.md)。

[排版与交互示例](demo/@example/@INDEX.md) 包含七个主题，其中有[图片与媒体](demo/@example/02-media-images-and-codeview.md)和 [Draw.io 插图](demo/@example/07-drawio.md)。第 05 页的实时查询需要在 Obsidian 中安装并启用 Dataview，分区统计还需要开启 JavaScript 查询。组装脚本保留本机安装的 Dataview 和 Style Settings，发布包仅包含它们的默认配置。

### 2. 试一次离线检索

在解压后的示例库根目录或克隆仓库的 `demo/` 下，用 Python 3.10 或更高版本执行以下命令。macOS 和 Linux 可将 `python` 换成 `python3`。

```bash
python -B setup/tools/xpkm/xpkm.py --vault . query "Lumen" --mode tree --top-k 2
```

结果会列出图形学笔记中关于 Lumen 反射调优的原文段落，以及从根目录到该笔记的导航路径。进阶用法见[模型接入](setup/guides/model-access.md)和 [Obsidian CLI 自动发现](setup/guides/obsidian-cli.md)。

### 3. 新建自己的知识库

在解压后的示例库根目录或克隆仓库的根目录预演安装。如果刚才在克隆仓库的 `demo/` 下试查过，请先执行 `cd ..`。将 `../MyVault` 换成独立的空目录。

```bash
python -B setup/installers/install_xpkm.py --vault ../MyVault --init --install-obsidian --skip-user --dry-run
```

检查目标路径和冲突后，去掉 `--dry-run` 再运行。新库包含主题、插件、字体、模板和工具，示例日记和任务留在示例库里。保留 `--skip-user` 可避免更改用户环境和默认库。升级已有 XPKM 库时省略 `--init`，详见[升级指南](setup/README.md)。

让本机 AI 使用这个库时，去掉 `--skip-user`。各平台的 Setup 都使用 `~/.config/xpkm/root` 保存默认库路径，将共享技能安装到 `~/.agents/skills/xpkm/`。检索 CLI 优先采用 `--vault`，其次读取默认库文件。仅在文件不存在时从脚本位置向上查找，已登记的路径失效时会报错。

需要专属安装的客户端也能获得完整技能。识别到客户端后，Setup 将 XPKM 全局约定集中写在 `~/.agents/AGENTS.md`，按需在客户端中加入一句引用。详见[各端目录与安装选项](setup/guides/getting-started.md#本机技能和全局提示)。加 `--skip-rules` 可保持全局规则原样。

已有 Codex 配置目录时，加 `--with-agents` 可选装三个分工角色。项目已使用 OpenSpec 时，可独立选装 `--with-openspec` 桥接技能。

加上 `--with-examples` 可安装[官方示例](setup/examples/@example/)，以后随新版示例源本地升级。`--without-examples` 跳过本次更新。官方配图放在 `@example/@attachments/`，个人练习放在 `@example/custom/`。详见[安装与更新](setup/guides/getting-started.md#选择排版与交互示例)。

### 4. 从 GitHub 安装或更新指定组件

解压最新版 `xpkm-setup-*.zip`，在 `xpkm-setup/` 目录运行。下面的命令只预览主题和插件的变更，去掉 `--dry-run` 才会写入。

```bash
python -B setup/installers/install_xpkm.py --github --components xpkm,xpkm-suite --vault ../MyVault --dry-run
```

把组件列表换成 `personal` 可更新主题、插件、引擎和配套工具。选 `all` 时还需指定独立的 `--demo-dir ../Demo`。GitHub 模式必须指定 `--vault`，只更新库内组件。已选装的[官方示例](setup/README.md#可选示例)需在最新解压目录单独更新。最后在目标库根目录执行 `python -B setup/installers/install_xpkm.py --vault .`，登记默认库并安装共享技能。选项和备份说明见[安装与升级](setup/README.md)。

### 参与开发

克隆仓库后可安装 Git 钩子，在合并或切换分支后自动重新组装 `demo/`。

```bash
python scripts/install_hooks.py
```

提交 `demo/` 前也可以手动组装并校验一致性。

```bash
python scripts/assemble_demo.py
python scripts/assemble_demo.py --check   # 校验 demo/ 与最新源码构建零漂移
```

---

## 版本管理与发布

向 `main` 推送或提交 PR 时，工作流会运行仓库校验、测试和示例库组装检查。根目录的 [`versions.ini`](versions.ini) 分别记录总包和各组件的版本。

- 全量发布（如 `v1.0.3`）把五个 ZIP 和一份 SHA-256 校验文件放在同一条 Release。
- 推送组件标签（如 `xpkm-suite/v1.0.3`），只发布该组件。
- 在 [GitHub Actions](https://github.com/zhangyxXyz/Obsidian-XPKM/actions/workflows/release.yml) 选择 `mode=publish` 和 `targets=xpkm-suite,xpkm-demo`，即可分别发布插件和 Demo。任选五项中的一到四项会分别发布，填 `all` 或选五项会合并发布。默认清理已被新版取代的 Release，保留最新全量包和 Git 标签。

工作流先把产物上传到临时草稿，等所选构建全部通过并核对 SHA-256 后再发布。详见[发布指南](.agents/release-playbook.md)。

[每周清理任务](.github/workflows/delete-old-workflow-runs.yml)保留每个工作流最近 6 次运行和 30 天内的全部记录。

---

## 致谢

特别致谢 [**Blue Topaz for Obsidian**](https://github.com/pkm-er/Blue-Topaz_Obsidian-css)（`https://github.com/pkm-er/Blue-Topaz_Obsidian-css`）。`themes/xpkm/` 中有相当一部分 CSS 源码与样式实现（包括工作区氛围背景、自定义 Callout 体系、彩虹大纲、彩色文件树及多项布局 `cssclasses`）均直接参考和改编自 Blue Topaz 项目，谨向原作者与社区贡献者致谢。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
