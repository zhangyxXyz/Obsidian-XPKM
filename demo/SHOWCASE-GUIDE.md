# XPKM & XPKM Obsidian 全景演示导览（SHOWCASE GUIDE）

在 Obsidian 中打开解压后的 `Obsidian-XPKM-demo/` 或源码仓库内的 `demo/`。确认来源可信后，启用 XPKM Suite。可以先看主页上的待办与速记，再从侧栏打开一篇日记，最后试试离线检索。

---

## 一、3 分钟快速打开与体验路径

### 1. 浏览工作台
- **首屏自动锁定 `XPKM Home` 看板（`M1`）**：
    - 顶部指挥栏实时展示全库笔记数、未完成待办、今日完成进度、连续打卡天数、`inbox/` 待整理草稿数（3 篇 `status: draft`）与当前工作区。
    - **三列看板**分别显示待办、进行中和近期已完成的任务。切换「工作」「私人」「研学」查看不同轨道的日记。下方的速记区可以筛选 `#待整理`，也可以把速记转为待办。
    - 底部 **动态 Brain 导航网格**：零硬编码扫描 6 大 Brain（`infra` / `study` / `work` / `life` / `shared` / `inbox`）及最近更新笔记。
- **右侧栏「月历 & Todo 时间轴」与实时预览速记卡（`M2`）**：
    - 在月历中选择 2026 年 12 月 23 日查看示例。月历下方显示本月完成率和近 14 天趋势，输入框可以在「待办」和「速记」之间切换。打开[工作日记](work/diary/2026-12/2026-12-23.md)对照原文。
- **页内毛玻璃悬浮目录 `Floating TOC`（`M5`）**：
    - 打开 `infra/ai-services/llama-swap-运维手册.md` 或 `study/graphics/ue5-nanite-渲染管线笔记.md`（深层 `H1–H4` 标题），鼠标移至页面右侧边缘细横杠（可在插件设置中切换左/右停靠；时间轴页默认自动隐藏防干扰）即可展开毛玻璃目录卡片（含 `H1–H4` 角标、`#FF8000` 滚动实时高亮与顶部 📌 固定 / 🔍 搜索 / ⇈ / ⇊ / ❐ 复制目录 / ⌄ 折叠 6 按钮）。
- **内置波浪曲线背景与本地图片壁纸选择器**：
    - `XPKM` 主题默认采用低饱和深邃曜石炭黑底色 + 经典波浪曲线（Waves）+ 20px 方格纸底纹（无 `style-settings` 亦 100% 生效，所有 `Style Settings` 开关均为正向「开启…」开关），并可在 `XPKM Suite` 设置中通过「选择本地背景图片…」直接选取本机壁纸。
- **状态栏 `🧹` 排版弹窗（`M3`）、`📁` 工作区行内改名（`M4`）与智能代码块（`M6`）**：
    - 底部状态栏右侧橙色 `🧹` 按钮点击展开 **5 分区毛玻璃排版面板**（插件/快捷键入口、标题与块格式、行内格式、5 色 `A` 文字色与 5 色画笔高亮，全程保选区不失焦）；旁边的金色 `📁` 按钮打开工作区管理并支持 `✎` / `Ctrl+Enter` 行内直编改名。
    - 阅读视图下 `1–3` 行短命令自动呈现无框紧凑模式，`>= 4` 行长代码块展示 macOS 三色圆点栏、无框图标按钮、整行悬浮高亮条（与玫瑰色文本选区零冲突）及底部毛玻璃渐变 `⌄`/`⌃` 展开收起帘；`Ctrl + 点击` 无框粉红行内代码即可一键复制。
- **随库自带 `.obsidian/fonts/` 跨设备零安装开源字体栈**：
    - 库内 `.obsidian/fonts/` 直接内置 6 个 SIL OFL 1.1 开源 `.woff2` 字体文件（`0xProto Nerd Font Mono` Regular/Bold/Italic + `GenSenMaruGothic TW TTF` Regular/Medium/Bold，详见 `setup/obsidian-base/fonts/LICENSES.md`），由 `XPKM Suite` 首帧动态注入 `@font-face`（`local(...)` 优先 + `woff2` 回退），在任何新电脑或移动设备上无需手动装字体即可呈现一致的中英混排与编程连字效果（如需使用自购商业字体，可装在本机系统后于 `Style Settings → 7. Body Fonts & Paragraph Layout` 中指定）。

### 2. 重点特色展示页速查表

从[排版与交互示例](@example/@INDEX.md)进入七个主题。想练习插图，可以先看 [02 · 图片与媒体](@example/02-media-images-and-codeview.md)，再试 [07 · Draw.io 插图](@example/07-drawio.md)。

| 想要体验的特性 | 推荐打开的展示页面 |
| --- | --- |
| **多媒体网页/视频嵌入（`M11`）、图片 `\|left\|100%\|数字` 排版、粘贴确认重命名弹窗（`M9`）、标题微缩 `#tag` 与纯文本代码直开** | `shared/conventions/feature-test-bench.md` |
| **日记中的待办、速记与 `[!summary]` 总结** | [工作日记](work/diary/2026-12/2026-12-23.md) · [私人日记](life/diary/2026-12/2026-12-23.md) · [研学日记](study/diary/2026-12/2026-12-23.md) |
| **跨月浏览与缩进子任务** | [8 月的计划](work/diary/2025-08/2025-08-14.md) · [11 月的子任务](work/diary/2025-11/2025-11-18.md) · [12 月的提交检查](work/diary/2025-12/2025-12-13.md) · [12 月的项目记录](work/diary/2025-12/2025-12-23.md) |
| **复盘中的 `ad-icon` SVG 日历头、`ad-flex`、`[!infobox]`、`[timeline357::timeline]` 动态年度进度条、`dataview` / `dataviewjs`、4 级多彩高亮 & 5 色彩虹标签** | `work/engineering-sop/sprint-review-2026-w52.md` · `life/personal-reviews/2026-年度个人复盘.md` |
| **干净 Callout 读书笔记模板（零豆瓣脚本/零外链图依赖）** | `study/reading/认知觉醒-读书笔记.md` · `study/reading/设计数据密集型应用-读书笔记.md` |
| **全系列自定义 Callout（`cloze` / `kanban` / `ad-kanban` / `hibox` / `infobox` / `bookinfo` / `stickies` 便签 / `timeline` 康奈尔双栏 / 浮动宽度与 `grid` 画廊）+ 6 层彩虹大纲线** | `shared/conventions/callout-与彩虹大纲样式展示.md` |
| **专题目录与设备消歧** | [实验室](infra/home-lab/@INDEX.md) → [设备专题](infra/home-lab/devices/@INDEX.md) → [节点职责与启动顺序](infra/home-lab/devices/node-roles.md) |
| **日记按月导航** | [工作日记](work/diary/@INDEX.md) → [2026 年 12 月](work/diary/2026-12/@INDEX.md) → [12 月 23 日](work/diary/2026-12/2026-12-23.md) |
| **超 1600 字符大表格跨块自动补表头 + 精确 IP/端口检索** | `infra/home-lab/network-access-matrix.md` |
| **深层 `H1–H4` 标题树 + `>25` 行代码块半折叠 + SVG 架构图相对引用** | `infra/ai-services/llama-swap-运维手册.md` · `study/graphics/ue5-nanite-渲染管线笔记.md` |

---

## 二、在库根目录试用离线检索

发布包不含本机的 `@local/wiki.db`。使用 Python 3.10 或更高版本运行以下命令。`--mode tree` 从各级 `@INDEX.md` 找到笔记，再返回匹配的原文位置，无需模型或数据库。

```powershell
# 查看图形学笔记的命中片段与行号
python -B setup/tools/xpkm/xpkm.py --vault . query "Lumen" --mode tree --top-k 2

# 限定工作日记的月份
python -B setup/tools/xpkm/xpkm.py --vault . query "RenderDoc" --type diary --domain work/diary/2026-12 --mode tree

# 查看指定的原文行
python -B setup/tools/xpkm/xpkm.py --vault . read "work/diary/2026-12/2026-12-23.md" --lines 20-42
```

更多选项见[日常使用与检索](setup/usage.md)和[模型接入](setup/model-access.md)。

---

## 三、在演示库副本中试用目录限制

在刚解压的演示库副本中运行下面的 PowerShell 命令。示例配置将 `life/` 和 `infra/home-lab/` 加入 XPKM 的 `blocked_paths`。它只限制 XPKM 的访问，文件本身仍可从磁盘打开。

> **同步 `Home.md` 防泄露提示**：若 `Home.md` 随库跨设备同步到受限办公电脑，建议在共享配置 `@config/config.yaml` 中设置 `home.exclude_brains: ["life"]`（配合 `xpkm read Home.md` 与 `xpkm home --apply` 的受阻断章节拒绝机制，从源头避免私密 Brain 标题写入共享总览页）。

```powershell
if (Test-Path -LiteralPath './@local/config.yaml') { throw '已有本地配置，请换用新解压的演示库副本。' }
Copy-Item -LiteralPath './@local/config.company-demo.yaml' -Destination './@local/config.yaml' -ErrorAction Stop
try {
    # 预期 XPKM 拒绝读取此文件
    python -B setup/tools/xpkm/xpkm.py --vault . read life/health/annual-fitness-log.md
} finally {
    Remove-Item -LiteralPath './@local/config.yaml'
}
```
