---
type: convention
status: current
created: 2026-11-20 16:03:11
updated: 2026-12-27 03:04:23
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
    - 专题下属叶子页：`{brain}/{domain}/{topic}/{leaf}.md`（4 段，例如 [nas-gateway.md](../infra/home-lab/devices/nas-gateway.md)）
2. **英文骨架 + 中英混合页面 slug**：
    - `brain/`、`domain/`、`topic/` 目录名一律保持纯英文 `lower-kebab-case`（仅限 `a-z0-9` 与连字符 `-`）。
    - 独立单页与叶子页文件名 `{slug}.md` 允许中英混合（`a-z0-9`、连字符 `-` 与汉字），严禁出现空格、书名号、括号或全角标点，建议长度控制在 `40` 字符以内。
3. **逐级导航索引**：
    - 根目录、Brain、Domain 和可选的 Topic 各有一份由本机生成的 `@INDEX.md`。先列直属子目录，再列本级文档。目录用文件夹原名，文章优先显示正文第一个一级标题，缺失时使用文件名。导读、使用方法和注意事项放在普通笔记中。含文件名最多四段。
    - 例如 [实验室目录](../infra/home-lab/@INDEX.md) 列出 [设备专题](../infra/home-lab/devices/@INDEX.md)，专题里再列设备文档。日记的月份占用 Topic 位置，[工作日记](../work/diary/@INDEX.md) 列出 [2026 年 12 月](../work/diary/2026-12/@INDEX.md)，月份里按日期倒序列单日日记。
    - XPKM Suite 的 M8 模块默认自动维护目录。单击文件夹展开或折叠，双击文件夹名打开本级 @INDEX.md，缺失时自动创建。批量导入或插件停用期间的改动可用 `xpkm-suite:refresh-indexes` 补齐，再运行 `xpkm lint --check` 校验。导航页参与链接和改名检查，检索时只对正文分块。

## 二、标准相对链接与附件约定

- **全库强制标准相对 Markdown 链接**：跨页引用统一写作 `[显示文本](../domain/target.md)` 或带章节锚点 `[章节说明](../domain/target.md#核心架构)`；禁止在正式页面遗留未转换的 `` `[[wikilink]]` `` 或 `` `![[embed]]` `` 语法。
- **双向 1-hop 邻域连通**：每个正式知识页除被对应的 `@INDEX.md` 收录外，应在正文中与高相关的上下游知识页建立有意义的相对链接，避免形成孤立节点（`orphan-page`）。
- **附件统一归口**：架构图与截图统一放入根目录 `@attachments/`，按当前文件深度以标准相对路径引用（例如 `![架构图](../../@attachments/showcase/local-llm-pipeline.svg)`）。
- 常规检索跳过日记。用 `--type diary` 查待办、速记和每日总结。工作、私人、研学默认使用 `work/diary/`、`life/diary/`、`study/diary/`。每条轨道每天一篇，按月分目录，也可按季度、按年分目录或平铺。参见[工作日记](../work/diary/@INDEX.md)。

## 三、轻量 Frontmatter 契约

Frontmatter 保持克制可读，`id` 一律由相对路径自动推导，不手写冗余 UUID：

```yaml
---
type: note  # 也可按用途选择 concept、sop、architecture、experience、decision、diary 等
status: current  # draft、stale、deprecated、archived 也可用
created: 2026-12-01
updated: 2026-12-23
summary: "一句话概括本页解决的核心问题与适用边界，直接注入 Contextual Header 辅助检索精排。"
tags:
  - tag-a
aliases:
  - "常用简称或口语别名"
source: []
---
```

## 四、可移植路径与单目录隐私隔离

- **禁止硬编码单机个人路径**：通用手册与配置示例中不得写死个人工作站用户名或固定盘符；统一使用环境变量与占位符（Windows 写 `%USERPROFILE%`，macOS / Linux 写 `$HOME` 或 `~`，工具根目录写 `<XPKM_ROOT>` 或 `<LLAMA_SWAP_ROOT>`）。
- **设备独立维护导航和索引**。同步文章和附件，各端排除 `@INDEX.md`、`/Home.md`、`@local` 和旧的 `_local`。`@local/` 存放本机数据库、配置、私人同义词、工作台状态和备份。参见[知识库架构与检索设计](../setup/knowledge-architecture.md)和[跨设备同步与隐私阻断策略](../shared/conventions/cross-device-sync-policy.md)。

## 导航与检索的配合

普通笔记默认 `type: note`，按内容填写结论摘要、别名、跨目录标签、来源与日期。路径提供 Brain、Domain、Topic 和页面标识。`@INDEX.md` 只用于导航。比较、操作顺序和核验依据保存在普通正文里，使用相对链接衔接相关知识。

`--domain brain/domain/topic` 可限定专题。明确的双向链接见 `neighbors_1hop`，同专题或同领域的语义候选见 `related_pages`。引用结论前要核对原文。
