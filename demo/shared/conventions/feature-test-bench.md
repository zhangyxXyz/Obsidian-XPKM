---
type: guide
view-mode: preview
cssclasses:
  - noyaml
status: current
created: 2026-12-23 13:15:17
updated: 2026-12-25 17:13:31
banner: "@attachments/banners/pastel-retro-synth-poolside-collage.jpg"
banner_y: 0.44
banner_icon: 🧪
summary: XPKM Obsidian 多媒体嵌入（网页卡片与 Bilibili/YouTube 播放器）、图片 |left|100%|数字 排版、标题微缩标签、粘贴确认重命名及纯文本直开综合测试页。
tags:
  - conventions
  - obsidian
  - embed
  - showcase
---

# 多媒体嵌入、图片排版与交互增强综合测试页

可编辑流程图见 [Draw.io 插图与主题切换](../../@example/07-drawio.md)。

本页集中覆盖近期新增与调优的全部交互与渲染特性，可在 **实时预览（Live Preview）** 与 **阅读视图（Reading View）** 间切换对照验收（相关约定见 [Callout 全组件矩阵与六层彩虹大纲样式展示](callout-与彩虹大纲样式展示.md) 与 [跨设备同步与隐私硬阻断策略](cross-device-sync-policy.md)）。

---

## 一、标题内标签微缩胶囊比例测试 #todo #graphics #xpkm

标题行内的 `#tag` 在编辑态（`.HyperMD-header`）与阅读态均已锁定为紧凑微缩胶囊（`0.76rem`），不再随 `H1` / `H2` 字号膨胀。

### 1.1 三级标题与任务列表基线对照 #rendering #verified

- [x] 验证标题内 `#todo` 与 `#graphics` 胶囊高度、字号及垂直居中对齐 ✅ 2026-12-23
- [/] 点击左侧复选框体验三态流转（`[ ]` 待办 → `[/]` 进行中 → `[x]` 已完成）
- [!] 重要待办仅渲染单一红色感叹号复选框，无重复空白框

---

## 二、图片 `|left|100%`、数字像素与 `|diagram` 排版测试

同时兼容标准 Markdown 图片 `![说明|修饰符](路径)` 与双链嵌入 `![[文件名|修饰符]]`，支持任意顺序组合 `|left`、`|center`、`|right`、`|inlL`（左浮动环绕）、`|inlR`（右浮动环绕）、`|1%`–`|100%`、`|<像素宽>`、`|<宽>x<高>` 与 `|diagram`（浅蓝底衬托深色透明架构图）：

### 2.1 居左 `50%` 宽度（`|50%|left`，块级不挤压下方列表）

![混合精排检索流|50%|left](../../@attachments/showcase/xpkm-retrieval-flow.svg)

### 2.2 居中 `75%` 宽度（`|center|75%`）

![渲染帧图管线|center|75%](../../@attachments/showcase/aurora-frame-graph.svg)

### 2.3 居右固定数字像素 `320` + 浅蓝底（`|right|320|diagram`）

![本地推理服务拓扑|right|320|diagram](../../@attachments/showcase/local-llm-pipeline.svg)

### 2.4 固定小尺寸数字宽度与组合对齐（`|left|180`，同时兼容手动输入 `![[...|left|180]]`）

![读书封面卡片|left|180](../../@attachments/showcase/xpkm-book-cover.svg)

---

## 三、网页预览卡片与流媒体播放器嵌入（`M11`）

完整集成旧库 `simple-embeds` + `media-extended` 写法，统一使用百分比与像素数字（`|100%`、`|75%`、`|460`）搭配 `|left`、`|center`、`|right`，同时对齐 URL 文本行与下方卡片（光标位于该行编辑修饰符时下方卡片亦实时联动预览）：

### 3.1 OpenGraph 网页摘要卡片（`|embed` / `|center|75%` / `|right|460` / `|noembed`）

[Obsidian 官方插件发布库（默认居左）|embed](https://github.com/obsidianmd/obsidian-releases)

[SQLite FTS5 全文检索引擎文档（居中 75%）|embed|center|75%](https://www.sqlite.org/fts5.html)

[Python 标准库 unittest 文档（居右 460px）|embed|right|460](https://docs.python.org/3/library/unittest.html)

[普通外链单独居中对齐（不生成卡片）|noembed|center](https://obsidian.md)

### 3.2 Bilibili 与 YouTube 16:9 点击即播流媒体卡片（`|center|85%` / `|100%`）

![GAMES101 - 现代计算机图形学入门（闫令琪 · 居中 85%）|center|85%](https://www.bilibili.com/video/BV1X7411F744)

[YouTube 100% 满栏宽播放器嵌入演示|embed|100%](https://www.youtube.com/watch?v=C4sAUc_ZGMY)

---

## 四、同步盘安全图片粘贴 / 拖拽重命名实测区（`M9`）

> [!tip] 实测步骤（确认前零文件落盘，绝不污染同步盘）
> 1. 任意截一张图到剪贴板，在下方空白处按 `Ctrl + V`（或直接拖入本地图片）。
> 2. 弹出 **确认粘贴图片并归档** 毛玻璃弹窗（最外侧右上角边缘仅 hover 时显示小巧红色 `×`）：
>     - 默认预填规划名 `feature-test-bench-YYYYMMDD-HHmmss`（笔记文件名在前、时间戳在后），可手动改名，也可随时点 **`↺ 推荐命名`** 一键恢复；
>     - 可一键点选 `100%` / `75%` / `50%` / `居左 50%` / `居中 75%` 排版尺寸；
>     - 按 `Esc` 取消时 **`@attachments/` 目录零临时文件写入**；按 `Enter` 确认后才一次性以最终名字写入 `@attachments/` 并插入相对链接。

（请在此行下方按 `Ctrl + V` 体验图片粘贴弹窗 👇）


---

## 五、纯文本 / 配置 / 脚本文件标签页直开测试（`XpkmCodeView`）

点击下方任意非 Markdown 纯文本配置或脚本链接（或临时显示 `@config` 目录后在左侧目录树点击），均直接在 Obsidian 标签页内带行号与语法高亮打开，不再弹出系统外部程序提示框：

- **YAML 配置（点击下方链接直开，实时保存生效）**：[点击直开 `@config/config.yaml`](../../@config/config.yaml) · [点击直开 `@config/aliases.yaml`](../../@config/aliases.yaml)
- **Python / PowerShell / Shell 脚本**：[Python CLI](../../setup/tools/xpkm/xpkm.py) · [PowerShell 安装脚本](../../setup/installers/install-obsidian.ps1) · [Shell 安装脚本](../../setup/installers/install-obsidian.sh)
- **已支持 55+ 纯文本后缀**：`.yaml` / `.yml` / `.toml` / `.json` / `.jsonc` / `.jsonl` / `.ini` / `.conf` / `.cfg` / `.env` / `.xml` / `.csv` / `.txt` / `.log` / `.py` / `.ps1` / `.sh` / `.bat` / `.js` / `.ts` / `.css` / `.sql` / `.cpp` / `.h` / `.cs` / `.hlsl` / `.ush` / `.usf` / `.glsl` / `.uplugin` 等。

---

## 六、目录树隐藏 `@local` / `@config` 与独立 `[!summary]` 时间线连线

1. **目录树默认隐藏 `@local` 与 `@config`**：
    - 左侧文件树已默认隐藏 `@local` 与 `@config`（保留 `@attachments`、`@logs`、`@raw`）；
    - 按 `Ctrl + P` 执行 **`XPKM Suite: 切换显示 / 隐藏目录树受控目录 (@local, @config)`** 可一键临时显隐，也可在任意文件夹上 **右键 → 在目录树中隐藏此目录**。
2. **时间轴 `[!summary]` 左侧日期标签、圆点与竖线连线**：
    - 打开 [研学轨独立总结时间轴（仅含单条 `[!summary]`）](../../study/diary/2026-12/2026-12-23.md)、[工作轨时间轴](../../work/diary/2026-12/2026-12-23.md) 或 [私人轨时间轴](../../life/diary/2026-12/2026-12-23.md)，均可看到 `[!summary]` 左侧对齐的 `每日总结` 标签、琥珀色 `✨` 圆形节点与贯穿竖线，且 hover 不再出现灰色大外框。
