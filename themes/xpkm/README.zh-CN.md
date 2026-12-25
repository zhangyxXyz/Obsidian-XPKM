# XPKM Obsidian 主题

[English](README.md) | **简体中文**

专为 [**Obsidian-XPKM**](https://github.com/zhangyxXyz/Obsidian-XPKM) 个人知识库打造的轻量独立主题（仅包含 `manifest.json` 与单文件 `theme.css`）。在暗色与亮色模式下均可**零依赖开箱即用**——即便不安装 `Style Settings` 插件也能完整呈现 100% 基线视觉；安装 `obsidian-style-settings` 后则自动解锁 20 组结构化可视化调节项。

![XPKM 主题主封面](screenshot.png)

[封面](screenshot.png)展示[示例库](../../demo/)中同一篇日记的明暗两种外观。

---

## 明暗双色效果预览

| 暗色模式（Dark） | 亮色模式（Light） |
| :---: | :---: |
| ![日记与侧栏暗色](screenshots/01-diary-timeline-dark.png)<br/>*日记横幅、撕页日历头、彩虹标签与右侧时间轴* | ![日记与侧栏亮色](screenshots/02-diary-timeline-light.png)<br/>*日记与侧栏（亮色模式）* |
| ![主页看板暗色](screenshots/03-home-dashboard-dark.png)<br/>*XPKM 主页看板与 16 色文件树* | ![主页看板亮色](screenshots/04-home-dashboard-light.png)<br/>*XPKM 主页看板（亮色模式）* |
| ![动态时间轴暗色](screenshots/05-dynamic-timeline-dark.png)<br/>*连续双栏动态聚合时间轴* | ![动态时间轴亮色](screenshots/06-dynamic-timeline-light.png)<br/>*动态聚合时间轴（亮色模式）* |
| ![知识排版暗色](screenshots/07-knowledge-editorial-dark.png)<br/>*自定义 Callout、彩虹标签与悬浮目录* | ![知识排版亮色](screenshots/08-knowledge-editorial-light.png)<br/>*知识阅读排版（亮色模式）* |
| ![Draw.io 插图暗色](screenshots/09-drawio-dark.png)<br/>*笔记中的 Draw.io 流程图* | ![Draw.io 插图亮色](screenshots/10-drawio-light.png)<br/>*同一组 SVG 随主题切换配色* |

---

## 核心特性

- **低疲劳明暗双色调色盘**：深邃曜石炭黑暗色基底 + 清透高对比亮色模式，支持自定义主强调色、暖色副强调色与目录当前章节高亮色。
- **工作区布局与氛围背景**：支持默认无缝平铺与圆角气泡卡片分栏布局、Chrome 风格标签页、悬停细滚动条，内置波浪曲线（Waves）/ 山峦（Mountain）/ 自定义壁纸与方格/点阵笔记本纸纹。
- **16 色文件树与内置图标**：目录标题 16 色循环配色（支持子目录继承）、内置 SVG 文件夹与文件图标、圆角激活高亮、悬停展开完整长标题以及顶部操作栏自动折叠。
- **和谐排版与链接增强**：针对中英混排与代码阅读优化的字体栈，默认采用已确认可分发的 6 款 SIL OFL 1.1 开源内置字体（`0xProto Nerd Font Mono` + `GenSenMaruGothic TW TTF`，配合 `XPKM Suite` `.obsidian/fonts/*.woff2` 零安装加载），同时保留在 Style Settings / Obsidian 外观中自由指定本机自装或已购商业字体的完整能力；搭配简洁 `H1–H6` 左侧角标、半透明装饰引号、渐晕分割线、珊瑚色内链图标与外链品牌 SVG 图标。
- **六层彩虹大纲、标签与 GTD 复选框**：6 级彩虹大纲竖线与多级圆角 `╰──` 悬停阶梯引导线、5 色圆角胶囊标签（支持 `#todo` / `#工作日志` 语义微图标）、4 级圆角多彩高亮，以及多状态 GTD 彩虹复选框（`[ ]`、`[/]`、`[x]`、`[!]`、`[?]`、`[-]` 等）。
- **双态代码块与无框行内代码**：轻量精致的行内代码样式、纯 CSS 编辑器代码块行号，以及阅读视图与实时预览下和谐统一的悬浮行高亮和文本选区色彩。
- **时间轴、自定义 Callout 与排版增强**：
  - 连续双栏每日时间轴（`.timeline` / `[!timeline]`）与暖琥珀每日总结卡片（`[!summary]`）。
  - 完整自定义 Callout 套件（`cloze`、`kanban`、`ad-kanban`、`hibox`、`infobox`、`bookinfo`、`stickies`、`timeline` 及浮动宽度/网格修饰符）。
  - 图片 `alt` 排版修饰符（`|left`、`|right`、`|center`、`|100%`、`|px`）与按住缩放预览。
  - 内置 `cssclasses` 视图排版：`moc-index`、`gridlist`、`kanban`、`cards`、`zettelkasten`、`list2table`、`noyaml`。
  - 阅读视图中，`moc-index` 将顶层内部链接列表排成自适应分栏。中文标题下使用默认展开的普通列表。直属子目录写成 `- [子目录](folder/INDEX.md)`，本级单页写成 `- [文章](note.md)`，链接后可保留说明。
  - `[!example|grid]` 和 `[!example|nowrap]` 从浮动框下方开始。用 `> [!blank|wideTable centerAlign]` 包裹 Markdown 表格即可在阅读和实时预览中铺满并居中。
  - 完善的 `@media print` 打印导出规则与无障碍键盘焦点环。

---

## 环境要求与兼容性

| 项目 | 要求 |
| --- | --- |
| **Obsidian** | `1.12.0+`（桌面端与移动端通用） |
| **Style Settings (`obsidian-style-settings`)** | **可选** —— 不安装时全部默认视觉特性均直接生效；安装后可在设置面板实时微调 |
| **配套插件 (`XPKM Suite`)** | **可选但强烈推荐** —— 提供库内 `.obsidian/fonts/` 零安装字体加载、本地壁纸选择器、悬浮目录、主页看板与双栏时间轴视图，深度复用 `--xpkm-*` 设计变量 |

---

## 安装方式

### 方式一：手动安装

1. 从[发布页](https://github.com/zhangyxXyz/Obsidian-XPKM/releases/latest)下载 `xpkm-theme-1.0.1.zip`。解压后，确认下面的目录直接包含 `manifest.json` 和 `theme.css`。
   ```text
   <你的知识库>/.obsidian/themes/XPKM/
   ```
2. 打开 Obsidian **设置 → 外观 → 主题**，切换选择 **XPKM** 即可生效。

手动安装后，Obsidian 1.16.2 的主题管理页通过清单中的 `repo` 和 `screenshot` 从 GitHub 加载仓库说明与封面。已有自定义 CSS 时，更新这两个字段只需替换主题的 `manifest.json` 并重启 Obsidian。

### 方式二：一键脚本部署

使用仓库提供的跨平台安装脚本（Windows 运行 `install-obsidian.ps1`，macOS / Linux 运行 `install-obsidian.sh`），可一次性装配 `XPKM` 主题、`XPKM Suite` 插件、内置字体栈及 `.obsidian/` 强制相对链接基线配置。

---

## Style Settings 可调项概览（共 20 组）

安装 [`obsidian-style-settings`](https://github.com/mgmeyers/obsidian-style-settings) 后，在 **Style Settings → XPKM** 下可直接调节以下 20 个分组：

| 序号 | 分组名称 | 主要可调内容 |
| :-: | --- | --- |
| 1 | **Workspace Pane Layout** | 圆角气泡分栏、左侧气泡功能栏、悬停细滚动条、悬浮目录毛玻璃模糊度 |
| 2 | **Base Theme Palette & Accents** | 暗色表面预设、主/副强调色、悬浮目录当前章节高亮色 |
| 3 | **Workspace Art Wallpaper** | 波浪/山峦/自定义背景图 URL、剪影色调、模糊半径、透明度、亮度与饱和度 |
| 4 | **Notebook Paper Texture** | 方格/点阵/横线笔记本纸纹开关与线条色调 |
| 5 | **File Tree Palette & Icons** | 16 色文件夹调色盘、子目录继承模式、内置 SVG 图标、顶级目录图标隐藏 |
| 6 | **File Tree Highlight & Indentation** | 激活文件高亮形状、悬停长标题展开、顶部工具栏自动折叠、缩进宽度（`ch`） |
| 7 | **Body Fonts & Paragraph Layout** | 正文与等宽字体栈、行高与段落间距 |
| 8 | **Headings Style (H1–H6)** | `H1–H6` 左侧角标、H1 渐隐底线/分段下划线、H2 底线与实时预览平滑过渡 |
| 9 | **Rainbow Outlines & Nested Lists** | 6 层大纲竖线、多彩层级圆点/圆环、圆角 `╰──` 悬停连接阶梯 |
| 10 | **GTD Task Checkboxes** | 多状态 GTD 彩虹复选框、已完成任务删除线与弱化文字 |
| 11 | **Internal & External Link Icons** | 内链珊瑚色链节图标、外链品牌/域名 SVG 图标、悬停 URL 提示 |
| 12 | **Rainbow Tag Pills** | 5 色彩虹标签、胶囊外观样式、语义微图标开关 |
| 13 | **Text Highlights & Horizontal Dividers** | 4 级圆角彩虹高亮、蓝色渐变发光分割线 |
| 14 | **Blockquotes & Dialogue Bubbles** | 引用块视觉风格、可选对话气泡样式 |
| 15 | **Codeblocks & Inline Code** | 纯 CSS 编辑器代码块行号、左侧强调色条、行内代码底色与边框 |
| 16 | **Tables & Dataview Cards** | 圆角卡片表格、Markdown / Dataview 全宽表格、`cards` 卡片列宽 |
| 17 | **Image Layout Modifiers** | 图片 `alt` 排版修饰符与按住缩放预览 |
| 18 | **Embedded Note Cards** | 无边框笔记嵌入卡片与最大滚动高度 |
| 19 | **Callout Blocks & Daily Summary Color** | 全宽 Callout 开关与每日总结卡片强调色 |
| 20 | **Two-Column Timeline Layout** | 双栏每日时间轴布局、轴线强调色、行内元数据弱化显示、左侧时间列宽度 |

---

## 致谢

特别致谢 [**Blue Topaz for Obsidian**](https://github.com/pkm-er/Blue-Topaz_Obsidian-css)（`https://github.com/pkm-er/Blue-Topaz_Obsidian-css`）。  
XPKM 主题中有相当一部分 CSS 源码、样式实现与视觉细节——包括波浪与山峦工作区背景、自定义 Callout 体系（`infobox`、`bookinfo`、`kanban`、`cloze`、`stickies` 等）、彩虹大纲引导线、彩色文件树、图片排版修饰符及多项 `cssclasses` 布局样式——均直接参考与改编自 Blue Topaz 主题源码，谨向原作者及所有社区贡献者致以诚挚谢意。
