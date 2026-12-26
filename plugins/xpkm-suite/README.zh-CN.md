# XPKM Suite Obsidian 插件

[English](README.md) | **简体中文**

**XPKM Suite** 是 [Obsidian-XPKM](../../README.zh-CN.md) 的工作台插件。12 个可独立开关的模块涵盖待办、速记、目录导航、编辑和检索。桌面端还可以编辑 Draw.io 插图、调用 XPKM Python 引擎。保存后的插图在移动端也能直接查看。

[下载插件](https://github.com/zhangyxXyz/Obsidian-XPKM/releases) · [安装方式](#安装方式) · [体验示例库](../../README.zh-CN.md#快速开始)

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
| **M2** | `todo-timeline` | 全平台 | 可折叠月历（`Wxx` 周数、状态标记、14 天完成趋势）、待办与速记快捷输入、多轨道日记分片（按月/季/年/平铺）、分页时间轴、速记列表与统计、三态复选框（`[ ]` → `[/]` → `[x]`）、未完成顺延、每日总结与按年归档（`archive/todo-YYYY.md`） |
| **M3** | `editing-toolbar` | 全平台 | 全程保选区的 5 分区毛玻璃排版工具条（支持状态栏画笔弹窗、悬浮 `Aa`、顶部/底部停靠四种形态），涵盖标题/块级/行内格式、5 色文字色与 5 色荧光高亮 |
| **M4** | `workspace-plus` | 全平台 | 状态栏工作区快速切换与管理弹窗，支持行内直编改名、按工作区独立设置 `locked`（锁定快照）或 `live`（实时同步）持久化模式、一键归档/重置快照及动态加载命令 |
| **M5** | `floating-toc` | 全平台 | 贴边停靠（左/右可选）毛玻璃悬浮目录：支持 `H1–H6` 角标、`Alt+F` 目录内检索、滚动追踪当前章节高亮、双视图跳转、固定/复制目录链接/折叠工具栏，时间轴页默认自动隐藏 |
| **M6** | `codeblock-lite` | 全平台 | 阅读/实时预览双态 macOS 风格代码块头栏、1–3 行无框紧凑模式、长代码块半折叠、行号槽子块折叠、悬浮作用域引导线、`Ctrl+点击` 复制行内代码、旧 `ad-*` Callout 兼容；同时内置 **`XpkmCodeView`** 直接在库内阅读/编辑 70+ 种代码与配置后缀（`.yaml`、`.toml`、`.json`、`.ini`、`.sh`、`.ps1`、`.py`、`.ts`、`.cpp`、`.hlsl`、`.uproject` 等） |
| **M7** | `xpkm-bridge` | 桌面端 | 安全 `execFile` 桥接本地 XPKM Python 引擎（`xpkm.py`）：混合精排检索弹窗（`FTS5 + Vector + d3-nano`、1-hop 图谱邻域、点击直跳行号）、`lint`、`doctor`、`index --incremental` 与状态栏隐私盾提示 |
| **M8** | `editor-qol` | 全平台 | 窄视口侧边栏自动折叠、`view-mode` 属性自动切视图、MOC 顶部导航栏、双击文件夹名打开 `@INDEX.md`、受控目录隐藏（`@local`、`@config`）、文件树自动定位、复制标准相对 `.md#anchor` 链接、三态复选框点击与光标/滚动位置记忆 |
| **M9** | `image-tools` | 全平台 | 粘贴或拖入图片时可重命名、归档并设置相对链接与排版。在阅读视图或实时预览中点击插图打开正文图片画廊，用缩略图、方向键或滑动切图，滚轮或双指缩放，拖动平移，工具栏可看原图、重置或旋转，Esc 关闭。**顶部横幅（Page Banners）**支持图库选择、渐变与纯色样式、悬停预览和 Shift 拖动调节焦点。 |
| **M10** | `frontmatter-touch` | 全平台 | 防抖刷新 `updated`，可选秒级精度与新建自动初始化。保留 `status: archived` 页已有的时间，跳过目录索引、模板、安装工具及随库指南。 |
| **M11** | `link-embeds` | 全平台 | 阅读与实时预览视图下的轻量网页预览卡片及原生视频/媒体嵌入（Bilibili、YouTube、Vimeo、X/Twitter） |
| **M12** | `recent-files` | 全平台 | 轻量级左侧边栏最近打开文件视图（`ItemView`），支持分页、忽略路径/标签过滤及可选排除书签项 |

启用 M8 后，在笔记属性中写入 `view-mode: preview`，打开时就会进入阅读视图。`live` 对应实时预览，`source` 对应源码模式。手动切换后，切换标签页会保留你的选择。从文件列表再次点击这篇笔记时，会重新应用笔记声明的模式。

### 主页快捷操作（M1）

- **刷新索引** 先由 M8 刷新各级 `@INDEX.md` 和根目录 `Home.md`。桌面端 M7 可用时会继续执行 `index --incremental`，按库配置更新全文与向量索引。提示中会说明是否还有待生成的向量。
- 右上角的 **↻** 用于重新加载配置和刷新工作台显示，不执行索引命令。
- 点击 **今日速记** 或 **今日待办**，日记输入框会预填时间戳和对应标签。任务看板与今日总结之间的 **速记** 区域按当前轨道显示最近记录，可分页、筛选待整理、转为待办或跳到原文。看板的已完成日期范围不影响速记。
- 手机端提供 **刷新目录** 和本地快搜。需要更新全文与向量索引时，在同步后使用桌面端的 **刷新索引**。

### 窄屏与触控

任务看板并排显示时，三列按最高一列的内容一起伸缩，高度在 144–360 px 之间。面板宽度不超过 660 px 时，各列上下排列、独立适应内容，最高 420 px。超过上限时只滚动对应列的任务列表，标题和计数保持可见。

首页「今日总结」可阅读全文。正文和编辑框随内容增减高度，宽屏最高 240 px，面板宽度不超过 660 px 时最高 200 px。长文可在卡片内滚动，标题和操作按钮始终可见。

主页、动态时间轴和日历侧栏按各自的面板宽度排列。时间轴的统计标签独占一行，空间不足时自动换行。手机上依次点按标签即可多选，再次点按取消。选择「全部标签」可清除筛选。桌面使用 Ctrl 或 Cmd 加单击多选。

### 日记中的待办、速记和总结（M2）

在按日分片的轨道中，侧栏和动态时间轴共用当日 Markdown。把 `#todo` 和 `#memo` 分别写在章节标题下的独立一行。时间戳前无需列表符号。

```markdown
## 📋 待办清单

#todo

2026-12-24 09:00:00 #xpkm

- [ ] 核对日记模板

## 💡 MEMO

#memo

2026-12-24 11:30:00 #idea #待整理

- 给资料卡增加来源链接
- 同时保留记录日期

## 每日总结
```

这篇日记有一项待办和一条待整理速记。一个时间戳下的多行速记合并显示。空行只影响排版。下一时间戳沿用章节标签，清空上一组的 `#idea` 等局部标签。旧版 `- 09:15 #todo` 仍可用作时间分组。单独的时间、标签和空复选框都不会生成任务。

- **快捷输入**　点击「待办」或「速记」插入带 `#todo` 或 `#memo` 的时间戳，点 `#` 添加分类，按 `Ctrl+Enter` 提交。插件在对应章节末尾追加记录，缺少章节时自动创建。写入时去掉章节已有的重复标签。下方的彩色标签只筛选列表。
- **省略时间**　输入框只比较目标章节最后一组的分类标签。标签一致（含双方都无分类）就续写，标签不同则自动加上所选日期和当前时间。空章节允许直接写入无时间列表。
- **回看与整理**　日历用紫点标出有速记的日期。打开「速记」页签，按日期、标签筛选，或在动态时间轴搜索正文。只有 `#待整理` 计入待整理数，速记不影响任务完成率和跨日顺延。点「转为待办」保留速记原文，移除 `#待整理` 并标记 `#已转待办`，避免重复转换。

### 目录导航与自动维护（M8）

单击文件夹沿用 Obsidian 原生展开和折叠。双击文件夹名可打开本级 `@INDEX.md`，在维护范围内缺页时会即时生成。Topic 和日记分期也有各自的目录页。每页只列直属文档和下一级入口，例如 `- [材质](materials.md)` 和 `- [渲染](rendering/@INDEX.md)`。日记分期和日期按时间倒序显示。

在已配置 XPKM 的库中，「自动维护本机目录和总览」（`autoMaintainIndexes`）默认启用。工作区和隐私配置就绪后，插件检查各级 `@INDEX.md` 与根目录 `Home.md`，缺页时自动生成。新建、移动、改名、删除笔记或修改标题和摘要后，插件会合并短时间内的变化，只写入内容有变化的页面。移动端和没有 Python 的桌面端也能使用。离线编辑后可运行 **刷新知识库目录 @INDEX.md**（`xpkm-suite:refresh-indexes`）手动刷新。

同步时排除 `@INDEX.md`、`/Home.md` 和 `@local`。各设备按本机可见范围生成导航，管理根目录及以下三级目录，`meta/` 与 `setup/` 仅处理直属笔记。已有手工目录保留可用入口的中文名、导读和顺序，失效条目会清理。启用 `blocked_paths` 后，插件按可见内容重建目录，避免旧导读泄露受限信息。改写旧手工目录和旧版生成的总览前，插件会把原文备份到 `@local/backups/navigation/`。自定义的 `Home.md` 不会自动改写。全新设备只能从本机笔记和目录名生成导航，需要多端保留的说明请存入普通笔记。

桌面端同时启用 M7 和 M8 时，插件在启动或笔记变更后等待约 12 秒空闲，再用本机 Python 运行 `index --incremental --no-embed`，自动维护 `@local/wiki.db` 中的全文和链接索引，不调用模型。自动任务只运行与插件配套或通过本机 Setup 安装记录校验的 `setup/tools/xpkm` 引擎。需要向量时使用 **刷新索引**。可在 M8 中关闭自动维护，双击导航单独控制。

在新生成的目录页中，如果只想手改链接名称或顺序，请先删去属性中的 `xpkm-local: true`，避免下次重建时被自动排序和标题覆盖。如需完全自定义 `Home.md`，请替换标题下方的自动生成提示。

### 桌面高级检索（M7）

按 `Ctrl+Alt+K`（macOS 用 `Cmd+Option+K`）打开高级搜索。插件优先使用本机设置中指定的 CLI 脚本，其次依次查找当前库的 `setup/tools/xpkm/xpkm.py` 和根目录的 `xpkm.py`。相对路径从当前库解析，使用库外脚本需明确填写可信的绝对路径。插件将查询绑定到当前打开的库，自动探测不会访问相邻工程。未找到可用入口时仍可快搜。

高级检索将正文双向链接和语义推荐分开展示。当引擎返回 `related_pages` 时，可分别查看同专题和同领域推荐。悬停在推荐项上可查看路径和查询相似度。

向量不可用时，高级检索可结合全文和逐级 `@INDEX.md` 排序，结果栏显示 `fts5+tree`。缺少可用数据库时，引擎也能沿目录检索本地 Markdown。零命中或低置信度时，若有目录候选，提示下方最多列出三个可点击的「目录线索 · 请核对原文」。点击打开正文，线索不计入直接命中条数。受限路径会被过滤，隐私配置改变后需重新查询。

### 共享服务

1. **原生动态模板与用户脚本引擎（`TemplateScriptEngine`）**：内置 `<% tp.* %>` 动态模板求值（Moment 风格日期格式化、交互输入框、候选选择器、光标落点）及 `@templates/scripts/` 自定义 JS 脚本执行，彻底摆脱 Templater 依赖。
2. **零安装库内字体加载器（`VaultFontLoader`）**：首帧通过 `adapter.getResourcePath()` 动态加载 `.obsidian/fonts/*.woff2`（`local(...)` 本地优先 + `woff2` 回退），并内置桌面端符号链接越界防护，跨设备开箱即获一致中英混排与连字效果。
3. **Fail-Closed 隐私隔离服务（`LocalConfigService`）**：解析 `@local/config.yaml` 中的 `blocked_paths`，在主页看板、待办轨道、最近文件、快速搜索、链接复制与 CLI 桥接中全链路隐身屏蔽；当配置文件 YAML 语法损坏时自动触发保守阻断并弹窗提示。
4. **本机易变状态隔离（`LocalStateService`）**：将光标/滚动位置、当前激活轨道、月历折叠态、TOC 固定态与最近文件记录写入 `@local/obsidian-state.json`，避免日常阅读编辑频繁改写 `.obsidian/plugins/xpkm-suite/data.json` 引发多端同步冲突。
5. **统一时间轴存储层（`TimelineStoreService`）**：同时兼容单文件时间轴与按日分片目录（`work/diary/YYYY-MM/YYYY-MM-DD.md`）、缩进子任务指纹回写与按年分卷归档。
   日记按章节和时间段分别解析待办和速记。带正文的普通列表仍可在 `#todo` 范围内作为待办。
6. **目录维护**由 `directory-index.ts` 更新 `@INDEX.md` 中的链接，`IndexRefresh` 协调目录与桌面检索索引的刷新。
7. **日记写入**通过 `diary-scope.ts` 和 `diary-writer.ts` 区分待办与速记章节，保留时间戳分组。

---

## 环境要求

- **Obsidian**：`1.8.0+`（已在 `1.12.x` 验证，桌面端与移动端通用）
- 开发时推荐使用 Node.js 22.x 的最新补丁版本和 npm 10 或更高版本。测试通过 `node --test` 直接运行 TypeScript。
- **可选 `xpkm-bridge`（`M7`）**：Python `3.10+` 及本地 XPKM CLI 引擎（`xpkm.py`）

---

## 插图与资料采集

### 粘贴与拖入图片

M9 默认把图片放进 `@attachments/` 下与笔记同路径的目录，去掉末尾的 `.md`。例如 `study/cs/ue/actors.md` 对应 `@attachments/study/cs/ue/actors/`。没有 Topic 时直接用文章名，根笔记和日记遵循相同规则。新粘贴到示例页的图片默认放在 `@example/custom/@attachments/` 下，独立于官方配图。

确认框的「本文」「共享」「根目录」可切换位置。默认基准下「共享」对应 `@attachments/shared/`。文件名有含义时沿用原名并清理不兼容字符。普通剪贴板截图和数字名改用 `actors-01.png`、`actors-02.png` 等，日期型笔记使用 `image-01.png`。可直接改名并查看最终相对链接。批量粘贴会避开重名，保留 `.drawio.svg` 双扩展名。

在图片附件设置里关闭确认框仍会使用相同规则。可设置固定子目录、`{brain}/screenshots` 等模板，或保留同级 `assets/` 模式。调整设置只影响后续操作。

### Draw.io 和资料卡片

在「设置 → XPKM Suite → Draw.io」管理 SVG 保存目录、默认插入宽度、配色、双击行为与离线资源。[双主题示例](../../demo/@example/07-drawio.md)提供两张可编辑的图。

在桌面端运行「插入或新建 Draw.io 图」。双击插图或运行「编辑 Draw.io 图」即可打开内置编辑器，保存时把可编辑数据与预览写回同一份 SVG。手机可直接阅读。

支持深浅配色的普通 `.svg` 插图会在笔记和画廊中跟随 Obsidian 主题，打印时使用浅色。Draw.io 的配色设置仅作用于 `.drawio.svg`。只有一套配色的图片保留原色。

首次编辑按提示获取 [diagrams.net 网页资源](https://github.com/jgraph/drawio)，也可用「管理 Draw.io 离线编辑器」导入指定版本的原始 ZIP。插件校验安装包与解压后的文件。同一系统用户的各库共用 `~/.xpkm/drawio/` 下的版本缓存和本机临时端口，关闭最后一个编辑窗口后停服。无需其他 Obsidian 插件。上游编辑器独立下载，保留其许可。

「采集书影音卡片」默认手填，点「联网预填」才按 ISBN 或豆瓣条目查询。「更新阅读或观影状态」维护卡片标签。另有白板选中文本复制、表格导出 CSV 和 Copilot 分屏。详见[工作台命令](../../setup/guides/workspace-tools.md)。

## 安装方式

### 使用编译产物手动安装

1. 在[发布页](https://github.com/zhangyxXyz/Obsidian-XPKM/releases)下载 `xpkm-suite-*.zip`。把包内的 `xpkm-suite/` 文件夹解压到库的 `.obsidian/plugins/` 下。确认以下目录直接包含 `manifest.json`、`main.js` 和 `styles.css`。
   ```text
   <你的知识库>/.obsidian/plugins/xpkm-suite/
   ```
2. 打开 Obsidian **设置 → 第三方插件**，刷新列表并启用 **XPKM Suite**。
3. 在 **设置 → XPKM Suite** 顶部可直接打开中英文使用说明。升级时保留原有的 `data.json`。

### 一键脚本部署

要一起安装主题、插件、字体、模板和检索工具，请参考[新库安装步骤](../../README.zh-CN.md#快速开始)。安装器支持在写入知识库前预览变更。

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
npm ci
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
│   ├── drawio*.ts             # 插图编辑器、SVG 格式与离线资源
│   ├── reading*.ts            # 图书和影视卡片
│   ├── workspace-tools*.ts    # 白板、CSV 导出与 Copilot 命令
│   ├── services/              # 日记、时间轴、目录索引、模板、字体和本机状态
│   ├── modules/               # 12 个可独立开关的模块、代码视图和图片画廊
│   └── utils/                 # markdown / module-logic / thino-composer / ui
└── tests/                     # Node 原生 node:test 单元测试套件
```
