# XPKM Suite Obsidian 插件

[English](README.md) | **简体中文**

专为 [**Obsidian-XPKM**](https://github.com/zhangyxXyz/Obsidian-XPKM) 打造的轻量级、模块化、零运行时第三方依赖工作台插件（插件 ID：`xpkm-suite`，桌面端与移动端通用）。将日常知识管理高频能力收敛为 **12 个可独立开关的功能模块**、内置 **代码与配置文件直开视图** 与 **5 大底层服务**，彻底取代臃肿的社区插件堆砌，并消除多端同步时的 `.obsidian/` 配置冲突。

---

## 核心功能预览

| XPKM Home 看板（`M1`）与月历侧栏（`M2`） | 动态聚合时间轴（`M2`） |
| :---: | :---: |
| ![主页看板](../../themes/xpkm/screenshots/03-home-dashboard-dark.png) | ![动态聚合时间轴](../../themes/xpkm/screenshots/05-dynamic-timeline-dark.png) |

| 每日日记、原生 `<% tp.* %>` 模板与顶部横幅（`M9`） | 悬浮目录（`M5`）、代码块（`M6`）与网页卡片（`M11`） |
| :---: | :---: |
| ![日记与侧栏](../../themes/xpkm/screenshots/01-diary-timeline-dark.png) | ![阅读与悬浮目录](../../themes/xpkm/screenshots/07-knowledge-editorial-dark.png) |

---

## 架构概览

### 12 个可独立开关的功能模块

所有模块均可在 **设置 → XPKM Suite** 中按需单独启用或关闭：

| 模块 | ID | 适用平台 | 核心能力 |
| :-: | --- | :-: | --- |
| **M1** | `home-dashboard` | 全平台 | 原生 `XPKM Home` 指挥看板（`ItemView`）：顶部 KPI 指标栏、快捷搜索、多轨道三列任务看板、内嵌今日总结卡（`> [!summary]`）、零硬编码动态 Brain 网格与最近笔记 |
| **M2** | `todo-timeline` | 全平台 | 可折叠右侧边栏月历（`Wxx` 周数槽、4 状态微圆点、14 天纯 CSS 完成趋势柱状图）、实时预览时间轴速记卡与大面板弹窗、多轨道与每日日记分片（按月/季/年/平铺）、分页动态时间轴聚合页、三态复选框流转（`[ ]` → `[/]` → `[x]`）、未完成顺延、今日总结生成与按年归档（`archive/todo-YYYY.md`） |
| **M3** | `editing-toolbar` | 全平台 | 全程保选区的 5 分区毛玻璃排版工具条（支持状态栏画笔弹窗、悬浮 `Aa`、顶部/底部停靠四种形态），涵盖标题/块级/行内格式、5 色文字色与 5 色荧光高亮 |
| **M4** | `workspace-plus` | 全平台 | 状态栏工作区快速切换与管理弹窗，支持行内直编改名、按工作区独立设置 `locked`（锁定快照）或 `live`（实时同步）持久化模式、一键归档/重置快照及动态加载命令 |
| **M5** | `floating-toc` | 全平台 | 贴边停靠（左/右可选）毛玻璃悬浮目录：支持 `H1–H6` 角标、`Alt+F` 目录内检索、滚动追踪当前章节高亮、双视图跳转、固定/复制目录链接/折叠工具栏，时间轴页默认自动隐藏 |
| **M6** | `codeblock-lite` | 全平台 | 阅读/实时预览双态 macOS 风格代码块头栏、1–3 行无框紧凑模式、长代码块半折叠、行号槽子块折叠、悬浮作用域引导线、`Ctrl+点击` 复制行内代码、旧 `ad-*` Callout 兼容；同时内置 **`XpkmCodeView`** 直接在库内阅读/编辑 70+ 种代码与配置后缀（`.yaml`、`.toml`、`.json`、`.ini`、`.sh`、`.ps1`、`.py`、`.ts`、`.cpp`、`.hlsl`、`.uproject` 等） |
| **M7** | `xpkm-bridge` | 桌面端 | 安全 `execFile` 桥接本地 XPKM Python 引擎（`xpkm.py`）：混合精排检索弹窗（`FTS5 + Vector + d3-nano`、1-hop 图谱邻域、点击直跳行号）、`lint`、`doctor`、`index --incremental` 与状态栏隐私盾提示 |
| **M8** | `editor-qol` | 全平台 | 窄视口侧边栏自动折叠、`view-mode` 属性自动切视图、MOC 顶部导航栏、受控目录隐藏（`@local`、`@config`）、文件树自动定位、复制标准相对 `.md#anchor` 链接、三态复选框点击与光标/滚动位置记忆 |
| **M9** | `image-tools` | 全平台 | 图片粘贴/拖拽交互式归档重命名弹窗（按深度自动计算相对路径写入 `@attachments/` 或局部目录，并支持对齐/宽度修饰符）、阅读视图缩放平移灯箱，以及**原生顶部横幅（Page Banners）**（支持图库选择、渐变/纯色样式、悬停预览横幅与 Shift 拖拽调节焦点） |
| **M10** | `frontmatter-touch` | 全平台 | 防抖自动刷新已有 `updated` 时间戳（可选秒级精度与新建文件自动初始化），内置重入保护避免写循环 |
| **M11** | `link-embeds` | 全平台 | 阅读与实时预览视图下的轻量网页预览卡片及原生视频/媒体嵌入（Bilibili、YouTube、Vimeo、X/Twitter） |
| **M12** | `recent-files` | 全平台 | 轻量级左侧边栏最近打开文件视图（`ItemView`），支持分页、忽略路径/标签过滤及可选排除书签项 |

### 5 大核心底层服务

1. **原生动态模板与用户脚本引擎（`TemplateScriptEngine`）**：内置 `<% tp.* %>` 动态模板求值（Moment 风格日期格式化、交互输入框、候选选择器、光标落点）及 `@templates/scripts/` 自定义 JS 脚本执行，彻底摆脱 Templater 依赖。
2. **零安装库内字体加载器（`VaultFontLoader`）**：首帧通过 `adapter.getResourcePath()` 动态加载 `.obsidian/fonts/*.woff2`（`local(...)` 本地优先 + `woff2` 回退），并内置桌面端符号链接越界防护，跨设备开箱即获一致中英混排与连字效果。
3. **Fail-Closed 隐私隔离服务（`LocalConfigService`）**：解析 `@local/config.yaml` 中的 `blocked_paths`，在主页看板、待办轨道、最近文件、快速搜索、链接复制与 CLI 桥接中全链路隐身屏蔽；当配置文件 YAML 语法损坏时自动触发保守阻断并弹窗提示。
4. **本机易变状态隔离（`LocalStateService`）**：将光标/滚动位置、当前激活轨道、月历折叠态、TOC 固定态与最近文件记录写入 `@local/obsidian-state.json`，避免日常阅读编辑频繁改写 `.obsidian/plugins/xpkm-suite/data.json` 引发多端同步冲突。
5. **统一时间轴存储层（`TimelineStoreService`）**：同时兼容单文件时间轴与按日分片目录（`work/diary/YYYY-MM/YYYY-MM-DD.md`）、缩进子任务指纹回写与按年分卷归档。

---

## 环境要求

- **Obsidian**：`1.8.0+`（已在 `1.12.x` 验证，桌面端与移动端通用）
- **源码构建与单元测试** *（仅二次开发需要）*：Node.js `v22.6+`（使用原生 TypeScript 类型剥离运行 `node --test`）与 npm `10+`
- **可选 `xpkm-bridge`（`M7`）**：Python `3.10+` 及本地 XPKM CLI 引擎（`xpkm.py`）

---

## 安装方式

### 使用编译产物手动安装

1. 从 [GitHub Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) 下载（或在 [`plugins/xpkm-suite/`](https://github.com/zhangyxXyz/Obsidian-XPKM/tree/main/plugins/xpkm-suite) 本地构建后复制）`manifest.json`、`main.js` 和 `styles.css` 到你的知识库路径：
   ```text
   <你的知识库>/.obsidian/plugins/xpkm-suite/
   ```
2. 打开 Obsidian **设置 → 第三方插件**，刷新列表并启用 **XPKM Suite**。

### 一键脚本部署

运行仓库提供的跨平台安装脚本（`install-obsidian.ps1` / `install-obsidian.sh`），一次性完成 `XPKM` 主题、`XPKM Suite` 插件、内置字体栈及 `.obsidian/` 强制相对链接基线配置。

---

## 常用命令面板指令

- **看板与检索**：打开主页（`open-home-dashboard`）、打开最近文件视图（`open-recent-files`）、打开搜索面板（`open-search`）、打开 XPKM 混合精排搜索（`query`）
- **时间轴与日记**：打开日历时间轴（`open-todo-calendar-sidebar`）、打开动态时间轴聚合页（`open-dynamic-timeline-page`）、顺延昨日未完成任务（`rollover-unfinished-todos`）、生成/刷新今日总结草稿（`generate-today-summary`）、归档往年记录（`archive-past-years-todos`）
- **排版与工作区**：展开/收起排版工具条（`toggle-editing-toolbar`）、打开工作区管理弹窗（`open-workspace-plus`）、归档/重置当前工作区快照（`archive-current-workspace` / `reset-current-workspace`）、搜索悬浮目录（`search-floating-toc`）、插入秒级标准时间戳（`insert-standard-timestamp`）、复制相对 Markdown 链接（`copy-relative-markdown-link`）
- **横幅、代码视图与隐私**：选择/移除顶部横幅（`choose-note-banner` / `remove-note-banner`）、切换代码/配置视图阅读与编辑模式（`toggle-code-view-read-edit`）、切换显示/隐藏受控目录（`toggle-hidden-explorer-dirs`）、重载 `@local/config.yaml` 隐私配置（`reload-privacy-config`）
- **XPKM 引擎桥接（桌面端）**：`xpkm-lint`、`xpkm-doctor`、`xpkm-index-incremental`

---

## 本地开发与测试

```bash
cd plugins/xpkm-suite
npm install
npm run typecheck   # 运行 tsc --noEmit 类型检查
npm test            # 运行 Node 原生单元测试（tests/*.test.ts）
npm run build       # 类型检查 + esbuild 生产压缩构建 main.js
npm run dev         # 启动监听模式进行本地热开发
```

### 源码目录结构

```text
plugins/xpkm-suite/
├── manifest.json
├── package.json
├── esbuild.config.mjs
├── tsconfig.json
├── styles.css
├── src/
│   ├── main.ts                # 插件生命周期、视图/命令注册与隐私守卫
│   ├── context.ts             # 模块共享宿主接口定义
│   ├── types.ts               # 配置 Schema、模块 ID 与多轨道归一化
│   ├── settings-tab.ts        # 完整交互式设置面板
│   ├── services/              # font-loader / local-config / local-state / template-engine / timeline-store
│   ├── modules/               # 12 个可独立开关模块 + code-view
│   └── utils/                 # markdown / module-logic / thino-composer / ui
└── tests/                     # Node 原生 node:test 单元测试套件
```
