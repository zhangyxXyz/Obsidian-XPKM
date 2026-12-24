---
type: convention
status: current
created: 2026-11-20 16:03:11
updated: 2026-12-23
summary: XPKM 个人知识库唯一权威维护规范：四层 Brain/Domain/Topic 目录模型、中英混合 slug、标准相对链接与 @local 单目录隔离契约。
tags:
  - xpkm
  - convention
  - governance
aliases:
  - 维护规范
  - 写作约定
---

# XPKM 知识库维护规范

本页是统一个人知识库的唯一规范权威。架构选型背景见 [ADR-001 统一知识库决策](../shared/decisions/adr-001-unified-xpkm-vault.md)，新设备接入流程见 [跨平台接入指南](../setup/getting-started.md)。

## 一、四层目录模型与命名规范

1. **物理深度硬上限 4 层**（含文件名本身，即相对根目录最多 **4 段路径**）：
    - 独立知识页：`{brain}/{domain}/{slug}.md`（3 段）
    - 专题聚合 Hub：`{brain}/{domain}/{topic}.md`（3 段）
    - 专题下属叶子页：`{brain}/{domain}/{topic}/{leaf}.md`（4 段，例如 [nas-gateway.md](../infra/home-lab/devices/nas-gateway.md)）
2. **英文骨架 + 中英混合页面 slug**：
    - `brain/`、`domain/`、`topic/` 目录名（以及同名 Topic Hub `{topic}.md`）一律保持纯英文 `lower-kebab-case`（仅限 `a-z0-9` 与连字符 `-`）。
    - 独立单页与叶子页文件名 `{slug}.md` 允许中英混合（`a-z0-9`、连字符 `-` 与汉字），严禁出现空格、书名号、括号或全角标点，建议长度控制在 `40` 字符以内。
3. **逐级导航索引**：
    - 根目录与各 `brain/`、`domain/` 维护精确大写的 `INDEX.md`（不计入正文语义分块，但参与 `xpkm lint` 与 `xpkm rename` 全链路校验）。
    - 在 `strict` 模式下，独立页与 Topic Hub 必须登记在所属 `{domain}/INDEX.md`；4 段路径叶子页必须登记在对应的 `{topic}.md` Hub 页中。

## 二、标准相对链接与附件约定

- **全库强制标准相对 Markdown 链接**：跨页引用统一写作 `[显示文本](../domain/target.md)` 或带章节锚点 `[章节说明](../domain/target.md#核心架构)`；禁止在正式页面遗留未转换的 `` `[[wikilink]]` `` 或 `` `![[embed]]` `` 语法。
- **双向 1-hop 邻域连通**：每个正式知识页除被 `INDEX.md` 或 Topic Hub 收录外，应在正文中与高相关的上下游知识页建立有意义的相对链接，避免形成孤立节点（`orphan-page`）。
- **附件统一归口**：架构图与截图统一放入根目录 `@attachments/`，按当前文件深度以标准相对路径引用（例如 `![架构图](../../@attachments/local-llm-pipeline.svg)`）。
- **时间轴特殊类型契约**：每日工作与私人待办日志（如 [work/todo-timeline.md](../work/diary/INDEX.md)）统一声明 `type: timeline`——默认豁免 `orphan-page` 与 `hub-unlisted-leaf` 检查，且在常规 `xpkm query` 技术检索中默认过滤（传 `--type timeline` 时专门召回）。

## 三、轻量 Frontmatter 契约

Frontmatter 保持克制可读，`id` 一律由相对路径自动推导，不手写冗余 UUID：

```yaml
---
type: concept | sop | architecture | decision | reading | review | timeline
status: current | draft | stale | deprecated
created: 2026-12-01
updated: 2026-12-23
summary: "一句话概括本页解决的核心问题与适用边界，直接注入 Contextual Header 辅助检索精排。"
tags:
  - tag-a
aliases:
  - "常用简称或口语别名"
---
```

## 四、可移植路径与单目录隐私隔离

- **禁止硬编码单机个人路径**：通用手册与配置示例中不得写死个人工作站用户名或固定盘符；统一使用环境变量与占位符（Windows 写 `%USERPROFILE%`，macOS / Linux 写 `$HOME` 或 `~`，工具根目录写 `<XPKM_ROOT>` 或 `<LLAMA_SWAP_ROOT>`）。
- **唯一排除目录 `@local/`**：本机 SQLite 向量库 `@local/wiki.db`、设备专属覆盖配置 `@local/config.yaml`、私有同义词 `@local/aliases.yaml`、编辑器光标缓存 `@local/obsidian-state.json` 全部收敛在 `@local/`。多端同步规则详见 [跨设备同步与隐私阻断策略](../shared/conventions/cross-device-sync-policy.md)。
