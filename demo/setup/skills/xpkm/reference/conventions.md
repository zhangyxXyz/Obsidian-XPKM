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
   - 主题枢纽（Topic Hub）：`{brain}/{domain}/{topic}.md`（`type: index`，链接全部直接叶子）
   - 主题叶子页：`{brain}/{domain}/{topic}/{leaf}.md`（4 段，**禁止继续向下嵌套第 5 段**）
3. **系统与派生目录（不计入正式知识页）**：
   - `Home.md`（派生总览）、`INDEX.md`（各级精确大写导航，不入检索切块但参与 `lint`/`rename`）
   - `@raw/{clips,files,legacy}/`（来源隔离层，仅 `--raw-only` 可搜）
   - `@attachments/`（统一本地图片附件，≤ 5 MiB）
   - `@logs/log.md`（重大结构与决策审计日志）
   - `@config/`（随库同步的共享配置与公共非敏感同义词）
   - **`@local/`（唯一本机独占排除目录：`wiki.db`、`@local/config.yaml`、`@local/aliases.yaml`、`.machine-id`、`.index.lock`、`backups/`、`obsidian-state.json`）**

## 二、命名与标准相对链接

1. **英文骨架 + 中英混合页面 slug**：
   - `brain/`、`domain/`、`topic/` 目录名及同名 Topic Hub `{topic}.md` 必须采用纯英文 `lower-kebab-case`（`^[a-z0-9]+(?:-[a-z0-9]+)*$`）。
   - 独立单页与叶子页文件名 `{slug}.md` 允许中英混合（小写拉丁字母、数字、点号、连字符 `-` 与简体汉字，如 `git-分支管理.md`、`local-llama-swap.md`），**严禁空格、大写英文、括号 `()（）`、书名号 `《》` 及其他全角标点**；建议长度 ≤ 40 字符。
2. **强制标准相对 Markdown 链接**：
   - 跨页与图片一律使用相对当前文件的标准 Markdown 链接（如 `[现网转发表](../../architecture/home-network-access.md#ddns)`、`![架构图](../../@attachments/arch.png)`），**不使用 `[[wikilink]]` 或 `![[embed]]`**。
   - 标题锚点遵循 GitHub Flavored Markdown（GFM）slug 规则（去标点、小写、空格转 `-`、同名标题依次追加 `-1`、`-2`）。
3. **去单机硬编码路径**：
   - 面向多设备的通用手册不得写死单台工作站用户名或盘符（如 `C:\Users\<具体用户名>\...`）；统一写 `~` / `$HOME`（macOS/Linux）与 `%USERPROFILE%`（Windows），可执行路径给 `Get-Command` / `command -v` 动态查询命令。家庭固定服务器或云主机的系统路径不受此限。

## 三、轻量 Frontmatter 契约

`id` 直接由库内相对路径推导，不写冗余 `id/parent/role`：

```yaml
---
type: sop                 # 推荐：sop | experience | decision | checklist | architecture | concept | index | timeline
summary: 一句话概括页面核心职责与检索命中要点
updated: 2026-12-23       # 推荐：YYYY-MM-DD
status: current           # 可选（缺省默认 current）：current | draft | stale | deprecated | archived
created: 2026-12-23       # 按需保留
tags: [home-lab, llm]     # 按需
aliases: [本地推理]        # 按需（私人敏感别名放 @local/aliases.yaml）
review_after: 2027-06-23  # 按需：时效性强的内容设复查提醒日
---
```

- **Obsidian 行内杂讯剥离契约**：切块与建库自动剥离正文外的 `%% ... %%` 行内注释（如 `%% [id::...] [timelineType::TODO] %%`）及 `[timelineN::timeline]` 年度进度标记，防止随机 hex ID 污染检索词表。
