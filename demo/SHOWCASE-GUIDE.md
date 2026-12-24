# XPKM & XPKM Obsidian 全景演示导览（SHOWCASE GUIDE）

欢迎验收 `xpkm_demo_vault`！本仓库是一个 **100% 彻底脱敏、开箱即用** 的全功能生产级展示知识库，完整覆盖 **XPKM 本地混合精排引擎** 与 **XPKM Obsidian 轻量工作台** 的每一项核心特性。

---

## 一、3 分钟快速打开与体验路径

### 1. 在 Obsidian 中直接打开本目录（`<vault-path>`）
- **首屏自动锁定 `XPKM Home` 看板（`M1`）**：
    - 顶部指挥栏实时展示全库笔记数、未完成待办、今日完成进度、连续打卡天数、`inbox/` 待整理草稿数（3 篇 `status: draft`）与当前工作区。
    - 中部 **三列任务流转看板**（待办 / 进行中 / 近 7 天已完成 + 今日 `[!summary]` 总结卡）：点击顶部 `[工作 | 私人]` 可在 `work/todo-timeline.md` 与 `life/todo-timeline.md` 双轨间即时切换，完整保留缩进子任务树。
    - 底部 **动态 Brain 导航网格**：零硬编码扫描 6 大 Brain（`infra` / `study` / `work` / `life` / `shared` / `inbox`）及最近更新笔记。
- **右侧栏「月历 & Todo 时间轴」与实时预览速记卡（`M2`）**：
    - 顶部内置无边框 **Timeline 实时预览速记卡片**（与正文一致的原生 Live Preview 实时渲染列表、复选框与彩虹标签，支持三态复选框点击流转 `[ ] → [/] → [x]`，`#` 标签 / `☑` 清单 / `📎` 引用 / `🕒` 顺延与归档菜单 / `⤢` 一键弹出大面板编辑 + `SUBMIT` 提交）；下方可折叠月历在过去 14 天（`2026-12-10` 至 `2026-12-23`）带有 🟠/🔵/🟢/✨ 状态微圆点与 **14 天纯 CSS 完成趋势柱状图**。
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

| 想要体验的特性 | 推荐打开的展示页面 |
| --- | --- |
| **多媒体网页/视频嵌入（`M11`）、图片 `\|left\|100%\|数字` 排版、粘贴确认重命名弹窗（`M9`）、标题微缩 `#tag` 与纯文本代码直开** | `shared/conventions/feature-test-bench.md` |
| **CSS Grid 双栏 `[!timeline]` + 暖琥珀 `[!summary]` + 缩进子任务** | `work/todo-timeline.md` · `life/todo-timeline.md` |
| **往年时间轴按年分卷归档 & 行内指纹元数据兼容** | `work/archive/todo-2025.md` |
| **旧日记 `ad-icon` SVG 日历头、`ad-flex`、`[!infobox]`、`[timeline357::timeline]` 动态年度进度条、`dataview` / `dataviewjs`、4 级多彩高亮 & 5 色彩虹标签** | `work/engineering-sop/sprint-review-2026-w52.md` · `life/personal-reviews/2026-年度个人复盘.md` |
| **干净 Callout 读书笔记模板（零豆瓣脚本/零外链图依赖）** | `study/reading/认知觉醒-读书笔记.md` · `study/reading/设计数据密集型应用-读书笔记.md` |
| **全系列自定义 Callout（`cloze` / `kanban` / `ad-kanban` / `hibox` / `infobox` / `bookinfo` / `stickies` 便签 / `timeline` 康奈尔双栏 / 浮动宽度与 `grid` 画廊）+ 6 层彩虹大纲线** | `shared/conventions/callout-与彩虹大纲样式展示.md` |
| **4 层 Topic Hub (`{topic}.md`) + Leaf + `d3-nano` 同名易混设备消歧** | `infra/home-lab/devices.md` → `devices/nas-gateway.md` vs `devices/nsc-compute.md` |
| **超 1600 字符大表格跨块自动补表头 + 精确 IP/端口检索** | `infra/home-lab/network-access-matrix.md` |
| **深层 `H1–H4` 标题树 + `>25` 行代码块半折叠 + SVG 架构图相对引用** | `infra/ai-services/llama-swap-运维手册.md` · `study/graphics/ue5-nanite-渲染管线笔记.md` |

---

## 二、XPKM CLI 与本地 `19292` 混合精排实测命令

本库已预构建 `@local/wiki.db`（含 SQLite FTS5 CJK 短语索引 + `qwen3-embedding-4b` 2560 维向量）并刷新 `Home.md`：

```powershell
# 1. 全链路健康自检与严格 11 项体检（0 error）
python setup/tools/xpkm/xpkm.py --vault . doctor
python setup/tools/xpkm/xpkm.py --vault . lint --strict --check
python setup/tools/xpkm/xpkm.py --vault . status

# 2. 同名服务消歧检索（检验 d3-nano 区分 nsc-compute 宿主机 vs nas-gateway 存储虚拟机）
python setup/tools/xpkm/xpkm.py --vault . query "Gitea 配套的 PostgreSQL 和 libvirt 跑在哪台设备上"
python setup/tools/xpkm/xpkm.py --vault . query "多端同步服务端和 WebDAV 8088 端口在哪台节点"

# 3. 精确 CLI 参数 / IP:Port 检索（检验 FTS5 特殊字符安全转义）
python setup/tools/xpkm/xpkm.py --vault . query "--fit-target 512 -ub 4096"
python setup/tools/xpkm/xpkm.py --vault . query "172.29.40.20:8088"

# 4. 时间轴默认隔离契约验证（默认不污染技术检索；显式传 --type timeline 召回工作日志）
python setup/tools/xpkm/xpkm.py --vault . query "声纹遮挡剔除与小地图动态缩放" --type timeline
```

---

## 三、6 层 `blocked_paths` 办公机隐私隔离一键体验

想验证办公电脑屏蔽 `life/` 与 `infra/home-lab/` 后的全链路硬阻断效果：

> **同步 `Home.md` 防泄露提示**：若 `Home.md` 随库跨设备同步到受限办公电脑，建议在共享配置 `@config/config.yaml` 中设置 `home.exclude_brains: ["life"]`（配合 `xpkm read Home.md` 与 `xpkm home --apply` 的受阻断章节拒绝机制，从源头避免私密 Brain 标题写入共享总览页）。

```powershell
# 1. 切换为办公机阻断配置（阻断 ["life", "infra/home-lab"]）
Copy-Item @local/config.company-demo.yaml @local/config.yaml -Force

# 2. 验证自动净化与硬阻断（无需手删 wiki.db，query/read 自动核验 blocked_paths_hash 并返回 exit code 3）
python setup/tools/xpkm/xpkm.py --vault . read life/health/annual-fitness-log.md
python setup/tools/xpkm/xpkm.py --vault . query "172.29.40.20"

# 3. 体验完毕后恢复全量展示配置并增量补齐索引
Set-Content -Path @local/config.yaml -Value "vault:`n  blocked_paths: []`n" -Encoding UTF8
python setup/tools/xpkm/xpkm.py --vault . index
```
