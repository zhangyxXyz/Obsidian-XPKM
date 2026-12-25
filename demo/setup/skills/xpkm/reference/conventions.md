# XPKM 目录、命名、链接与 Frontmatter 规范

## 一、四层主题归属与目录边界

1. **6 大标准 Brain（顶层场景层）**：
   - `infra/`：基建与工具环境（`home-lab` / `setup-guides` / `ai-services` / `dev-tools`）
   - `study/`：系统学习与读书（`graphics` / `reading` / `cs` / `ai`）
   - `work/`：工作项目与工程沉淀（个人电脑可按需配置 `blocked_paths: ["work"]`）
   - `life/`：日常与私人档案（公司电脑必配 `blocked_paths: ["life"]` + 同步排除）
   - `shared/`：跨场景全局约定与决策（`decisions` / `conventions` / `topics`）
   - `inbox/`：未归类暂存草稿（`status: draft`，定期晋升清理）
2. **物理深度硬上限 4 段**（含文件名）：
   - 独立单页：`{brain}/{domain}/{slug}.md`（3 段）
   - 专题正文为 `{brain}/{domain}/{topic}/{slug}.md`（4 段）。Topic 可省略，日记的月份目录占 Topic 的位置。
   - 每级知识目录都维护大写 `@INDEX.md`，包括根、Brain、Domain、Topic 和日记分期。只列直属子目录的 `@INDEX.md` 和本级普通 Markdown 文档。每个目标列一次，跳过自身。禁止在上级递归列出后代文档或生成同名导航页。
3. **系统与派生目录（不计入正式知识页）**：
   - `Home.md`（派生总览）、`@INDEX.md`（各级精确大写导航，供目录检索与 `lint`、`rename` 使用，不切块当作正文证据）
   - `@raw/{clips,files,legacy}/`（来源隔离层，仅 `--raw-only` 可搜）
   - `@example/` 为可选官方示例，根目录只链接它的 `@INDEX.md`。个人示例、练习图和改版放 `@example/custom/`，由用户自行管理。示例不进入正文检索。参见[维护示例](../workflows/maintain.md#维护示例)。
   - 正式页专属插图在 `@attachments/` 下复用文章的相对路径，去掉末尾的 `.md` 作为目录。`brain/domain/slug.md` 对应 `@attachments/brain/domain/slug/`，带 Topic 时原样保留该段。附件路径不受知识页四段限制。正文用相对链接，`banner` 与 `cover_local` 写库根路径。
   - 跨篇共享图片可放在 `@attachments/shared/`，需要一起隔离的同域资料放在 `@attachments/{brain}/shared/`。不要把受限内容自动搬入共享目录。横幅保留 `@attachments/banners/`。官方示例配图只用 `@example/@attachments/`，个人示例的插图放在 `@example/custom/@attachments/`。
   - `@logs/log.md`（重大结构与决策审计日志）
   - `@config/`（随库同步的共享配置与公共非敏感同义词）
   - **`@local/`（唯一本机独占排除目录：`wiki.db`、`@local/config.yaml`、`@local/aliases.yaml`、`.machine-id`、`.index.lock`、`backups/`、`obsidian-state.json`）**

### 逐级导航示例

| 本级索引 | 本页普通 Markdown 列表中的条目 |
| --- | --- |
| `@INDEX.md` | `- [学习](study/@INDEX.md)` |
| `study/@INDEX.md` | `- [计算机图形学](graphics/@INDEX.md)` |
| `study/graphics/@INDEX.md` | `- [光照模型](shading/@INDEX.md)` 与 `- [渲染概览](overview.md)` |
| `study/graphics/shading/@INDEX.md` | `- [材质基础](materials.md)` |
| `work/diary/@INDEX.md` | `- [2025 年 4 月](2025-04/@INDEX.md)` |
| `work/diary/2025-04/@INDEX.md` | `- [2025-04-05](2025-04-05.md)`，按日期倒序 |

导航页参照[含子目录的模板](../templates/domain-index.md)或[仅有文档的模板](../templates/topic-index.md)。替换示例标题、说明及链接，删去空栏目。使用不带计数的中文标题和默认展开的普通列表，保留原有别名、顺序、段落和链接后的说明。重要结论及来源另存正式知识页。

M8 的 `autoMaintainIndexes` 默认开启。单击文件夹展开或折叠，双击文件夹名打开本级 `@INDEX.md`，缺失时即时生成。插件离线或未涵盖本次改动时，先用 `xpkm directories --json` 预演，按[导航维护流程](../workflows/maintain.md)补齐。本级索引的 H1、上级条目名和说明应互相对应。比如 `study/graphics/shading/` 下已经确认收录材质和反射模型，可以用“材质与光照模型”作为中文标题和入口名，保留真实英文术语和现有说明。遵守隐私及系统目录排除规则，勿将 `@local/`、`@raw/`、模板和工具目录纳入知识导航。

## 二、命名与标准相对链接

1. **英文骨架 + 中英混合页面 slug**：
   - `brain/`、`domain/`、`topic/` 目录名使用英文 `lower-kebab-case`（`^[a-z0-9]+(?:-[a-z0-9]+)*$`）。
   - 独立单页与叶子页文件名 `{slug}.md` 允许中英混合（小写拉丁字母、数字、点号、连字符 `-` 与简体汉字，如 `git-分支管理.md`、`local-llama-swap.md`），**严禁空格、大写英文、括号 `()（）`、书名号 `《》` 及其他全角标点**；建议长度 ≤ 40 字符。
2. **强制标准相对 Markdown 链接**：
   - 跨页与图片使用相对当前文件的标准 Markdown 链接（如 `[现网转发表](../../architecture/home-network-access.md#ddns)`、`![架构图](../../@attachments/study/cs/architecture/overview.png)`），**不使用 `[[wikilink]]` 或 `![[embed]]`**。
   - 标题锚点遵循 GitHub Flavored Markdown（GFM）slug 规则（去标点、小写、空格转 `-`、同名标题依次追加 `-1`、`-2`）。
3. **去单机硬编码路径**：
   - 面向多设备的通用手册不得写死单台工作站用户名或盘符（如 `C:\Users\<具体用户名>\...`）；统一写 `~` / `$HOME`（macOS/Linux）与 `%USERPROFILE%`（Windows），可执行路径给 `Get-Command` / `command -v` 动态查询命令。家庭固定服务器或云主机的系统路径不受此限。

## 三、轻量 Frontmatter 契约

引擎从相对路径推导 `page_id`、`brain`、`domain`、`topic`。正文标题优先用 H1。普通页默认 `note`，有明确用途时选择更具体的类型。

```yaml
---
type: sop                 # note | sop | experience | decision | checklist | architecture | concept | timeline | diary
summary: 一句话概括页面核心职责与检索命中要点
updated: 2026-12-23       # 推荐：YYYY-MM-DD
status: current           # 可选（缺省默认 current）：current | draft | stale | deprecated | archived
created: 2026-12-23       # 按需保留
tags: [inference, llm]    # 跨目录筛选
source: []                # 原始出处或核验依据
aliases: [本地推理]        # 按需（私人敏感别名放 @local/aliases.yaml）
review_after: 2027-06-23  # 按需：时效性强的内容设复查提醒日
---
```

- `type: diary`、`type: timeline` 和 `status: archived` 的页面保留历史日期。体检、阅读和检索不按 `updated` 的年龄提醒这些记录。显式设置的 `review_after` 到期后体检仍会提醒。已归档的笔记仍可检索，结果中会提示归档状态。
- **Obsidian 行内杂讯剥离契约**：切块与建库自动剥离正文外的 `%% ... %%` 行内注释（如 `%% [id::...] [timelineType::TODO] %%`）及 `[timelineN::timeline]` 年度进度标记，防止随机 hex ID 污染检索词表。
