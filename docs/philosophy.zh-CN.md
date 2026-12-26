# XPKM 知识库整体设计哲学

[English](philosophy.md) | **简体中文**

本文系统阐述 **Obsidian-XPKM** 背后的核心设计哲学：为什么摒弃臃肿的插件堆砌与易冲突的多端同步方案，转向一套**纯文本为真相、极简零膨胀、AI 与人类双可读、默认隐私隔离**的个人知识管理系统。

---

## 一、正文、目录导航与本地检索

XPKM 采用《设计数据密集型应用（DDIA）》中区分源数据与派生视图的思路。

- **权威层（跨端同步）**：纯 UTF-8 Markdown 正文、标准相对路径链接、结构化 YAML Frontmatter 与附件。即便未来不再使用 Obsidian 或任何插件，所有知识在任意编辑器、Git Diff 或终端下依然 100% 可读、可迁、不锁定。
- **目录导航**在本机生成。各级 `@INDEX.md` 只列直属子目录入口和本级文档，根目录 `Home.md` 汇总可见文章。用 `xpkm navigation --apply` 一起刷新。跨设备使用的导读和结论写在普通文章中。参见[库内架构与检索设计](../demo/setup/knowledge-architecture.md)。
- **本机状态**集中在 `@local/`。`xpkm index` 根据正文重建 `wiki.db`，跳过各级目录索引。界面状态单独保存在 `obsidian-state.json`。

---

## 二、坚持标准相对 Markdown 链接，拒绝私有语法锁定

`[[wikilink]]` 属于工具私有语法，在 GitHub、VS Code、静态站生成器或多数外部 AI Agent 中均无法原生跳转。XPKM 通过初始化脚本强制固化三条 `.obsidian/app.json` 基线：

- `"useMarkdownLinks": true`
- `"newLinkFormat": "relative"`
- `"alwaysUpdateLinks": true`

每一条跨页引用都是标准可移植链接（如 `[架构决策](../decisions/adr-001.md#核心结论)`），人类在网页端直接点击与 AI 按路径读取完全共用同一套拓扑图。

---

## 三、前端极简收敛：用一套主题 + 一个模块化插件取代百个插件

长期使用的 Obsidian 知识库往往会膨胀到 80–150 个社区插件（`.obsidian/` 体积突破 150 MB），导致启动缓慢、版本升级互相踩踏、跨设备同步频发损坏。XPKM 将整个前端收敛为：

1. **单文件独立主题（`XPKM`）**：明暗校准配色、彩虹大纲、自定义 Callout 与排版增强，不装 `Style Settings` 也能 100% 生效。
2. **单一体模块化插件（`XPKM Suite`）**：12 个正交可开关模块 + 5 大底层服务，零第三方运行时 npm 依赖。
3. **随库自带无损字体栈（`.obsidian/fonts/*.woff2`）**：首帧动态加载，Windows / macOS / Linux / 移动端免装系统字体即可获得完全一致的中英混排与编程连字效果。
4. **最小社区插件基线（仅 2 个可选）**：`obsidian-style-settings`（主题实时微调）与 `dataview`（临时聚合查询）。

---

## 四、本机状态收口与零冲突多端同步

多端同步损坏的根源几乎都来自同步了“机器独占的易变状态”（如 `workspace.json`、SQLite 锁文件、以及阅读时频繁改写的插件 `data.json`）。XPKM 从架构上彻底根治：

- **唯一本机独占目录（`@local/`）**：所有机器相关配置（`@local/config.yaml`）、本地索引（`@local/wiki.db`）和日常高频变动的界面状态（`@local/obsidian-state.json`：光标/滚动位置、当前待办轨道、侧栏折叠态、最近打开记录）全部收口至 `@local/`。
- **清晰同步模式**：
  - **模式 A（推荐 · 零 `.obsidian` 冲突）**：同步工具排除 `@local/` 与 `.obsidian/`；由于 `setup/` 随库同步，新设备执行一次 `install-obsidian.{ps1,sh}` 即可复现完整环境，永不产生 `.obsidian` 同步冲突文件。
  - **模式 B（同步 `.obsidian/`）** 额外排除窗口和工作区文件，保留字体、主题和插件偏好。两种模式都排除 `@local/`、`_local/`、各级 `@INDEX.md` 与根目录 `/Home.md`。参考[同步模板](../setup/syncthing.stignore)。

---

## 五、纵深隐私隔离（`blocked_paths` + Fail-Closed 安全默认）

统一知识库往往同时承载工作技术沉淀与私人生活记录（如 `life/`、`infra/home-lab/`）。在办公设备上，便利绝不能凌驾于隐私之上：

1. **物理层**：在选择性同步中取消勾选敏感顶级目录，确保私人文件根本不落盘。
2. **逻辑层（`@local/config.yaml`）**：配置 `vault.blocked_paths`。Python 引擎（CLI / MCP）与 Obsidian 插件（`XPKM Suite`）执行完全一致的前缀与符号链接真实路径阻断，覆盖搜索、读取、主页 KPI、Brain 网格、待办轨道、最近文件与链接复制。
3. **Fail-Closed 故障闭环**：一旦本机 `@local/config.yaml` 存在但 YAML 语法损坏，系统绝不静默降级为“全部放行”，而是保守阻断全部内容域并弹窗告警，直到修复语法。

---

## 六、人类清晰度与 AI 可检索性兼得

XPKM 的写作与数据契约同时服务于人类大脑与大模型 Agent，不让任何一方迁就另一方：

- **高信噪比 Frontmatter（`type`、`status`、`summary`、`tags`、`aliases`、`updated`）**：既支撑看板与导航，又在切块阶段零 LLM 成本注入检索上下文抬头。
- **时间轴与知识沉淀天然分轨**：日常待办与流水账（`type: timeline` / `type: diary`）默认不进入常规技术检索窗口，防止零碎待办淹没架构/SOP 文档；需要回忆工作日志时只需显式切轨或加 `--type timeline`。
- **低阻力生命周期（`draft` → `current` → `stale` → `deprecated`）**：灵感先零负担落入 `inbox/`，经验证后再晋升为结构化正式知识页。
