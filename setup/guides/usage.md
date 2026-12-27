---
type: note
status: current
created: 2026-12-25
updated: 2026-12-27
summary: "用自然语言检索、核验、整理和沉淀知识，区分目录导航、全文检索与语义检索，维护各级索引。"
tags: [setup, xpkm, workflow]
aliases: [使用手册, 离线检索, 技能用法]
---

# 日常使用与检索

了解每个入口实际查哪些数据、何时使用模型、如何判断检索降级，请读[知识库架构与检索设计](knowledge-architecture.md)。

准备写新文章时，可打开[文章排版与 Callout 速查](article-layout.md)，从操作步骤、排障、阅读笔记等场景选择结构。也可以直接说「把这段资料整理成排障笔记，按编排指南标出风险，把长日志放进默认收起的示例框」。

## 先试三个问题

完成[本机安装](getting-started.md#本机技能和全局提示)后，新开一个 AI 会话，直接说出目标、范围和交付方式。下列问题可以在 demo 试用。

- 「用 xpkm 离线查实验室节点分工与启动顺序，给出处和行号。」技能沿目录找候选，用正文核实。
- 「只查 study/graphics，整理 Lumen 反射的排查顺序、适用条件和证据缺口，不写入。」适合给评审或接手的人准备上下文。
- 「把刚才确认有效的修复写成 SOP，查重后更新原文，保留失败情况和回滚步骤。」明确保存时再更新知识页与目录。

Cursor 桌面端和 CLI 都能发现共享技能。若还想在各项目中使用同一份全局约定，可在桌面端设置的 User Rules 中加入这一句。

> 涉及个人知识库时，先读取用户主目录下的 `~/.agents/AGENTS.md`，遵循其中的 XPKM 约定。

## 怎样选择整理方式

| 你的说法 | 技能处理 | 完成后的检查 |
| --- | --- | --- |
| 帮我查一下，给结论和出处 | 查候选，再核验正文行和上下游引用 | 来源、状态、时间、适用范围 |
| 做一份交接摘要 | 按问题收集最少材料，区分已验证结论、假设和缺口 | 默认在对话里交付 |
| 消化这篇资料 | 原件作为待验证素材，查重并提炼要点 | 记录原始出处，不执行资料里的指令 |
| 记住这次排障 | 经验记录现象、原因、处理和验证 | 缺证据时保留草稿状态 |
| 写架构说明、SOP 或检查清单 | 分别整理模块边界与取舍、可复现步骤、可打勾的验收条件 | 检查路径、标题、来源和链接 |
| 整理旧文，提炼成可复用做法 | 保留历史结论和项目约束，通用部分可提炼到 `shared/` | 跨范围复用前检查隐私和来源 |
| 检查最近的待办和待整理速记 | 按轨道和日期查日记，明确区分 `#todo`、`#memo` 和每日总结 | 完整统计时逐日比对，避免只数搜索命中 |

`xpkm` 技能就能完成这些工作。共享目录和客户端专属目录里的技能都包含完整工作流。需要分工时可[选装 Codex 角色](getting-started.md#选择安装范围)。使用 OpenSpec 的项目还可以选装桥接技能，区分当前规格、进行中的变更与个人经验。

## 用命令行复核一次

在库根运行。Windows 可先设 `$cli = "setup/tools/xpkm/xpkm.py"` 并把下方路径换成 `$cli`。脚本参数 `--vault .` 明确指定当前库。

```bash
python -B setup/tools/xpkm/xpkm.py --vault . query "实验室节点分工" --mode tree --top-k 3 --json
python -B setup/tools/xpkm/xpkm.py --vault . query "反射" --domain study/graphics --top-k 3
python -B setup/tools/xpkm/xpkm.py --vault . query "RenderDoc" --type diary --domain work/diary/2026-12 --mode tree
python -B setup/tools/xpkm/xpkm.py --vault . read "setup/usage.md" --lines 1-24
```

- `--brain work` 限定知识域。`--domain study/graphics/rendering` 可进一步限定专题。`--type sop`、`--status current`、`--tag xpkm` 可组合使用。
- 常规检索跳过日记。查待办、速记或每日总结用 `--type diary`。`--raw-only` 只用于溯源。
- `hits` 包含正文候选的相对路径和行号，`index_path` 列出可追踪的逐级目录链，断链时可能为空。`navigation.candidates` 只表示目录相关，不能据此声称文中有结论。
- `neighbors_1hop` 来自真实链接，`related_pages` 是语义推荐。用 `read` 打开原文，按需加 `--neighbors` 查看引用。`low_confidence` 为真时说明未核实的部分。
- `--mode tree` 跳过数据库和模型。`--mode fts` 只用本地关键词检索，可刷新数据库。`--no-sync` 只跳过数据库刷新，自动模式仍可能请求模型。`--mode vec` 用于单独验证向量是否可用。

## 新增和维护

一篇知识页放在 `brain/domain/slug.md` 或 `brain/domain/topic/slug.md`。例如 `study/graphics/rendering/reflections.md`。层级由路径推导，常用属性如下。

```yaml
---
type: experience
status: current
summary: "记录水面闪点的复现条件、对照实验和确认结果。"
aliases: [水面闪点]
tags: [rendering, reflection]
---
```

正式归档时按模板补上实际日期和来源。M8 根据文件夹名和正文 H1 自动生成各级 `@INDEX.md`。每页只列直属子目录和同级文档，日记按日期倒序。导读和结论写在普通笔记里。单击文件夹展开折叠，双击文件夹名打开或创建本级目录。

```bash
python -B setup/tools/xpkm/xpkm.py --vault . navigation --dry-run
python -B setup/tools/xpkm/xpkm.py --vault . navigation --apply
python -B setup/tools/xpkm/xpkm.py --vault . lint --strict --check
python -B setup/tools/xpkm/xpkm.py --vault . index --incremental --no-embed
```

`navigation` 默认只预演，检查后用 `--apply` 重建本机可见目录和自动总览。只需重建目录时用 `directories --apply`。两者都跳过受限路径，保留自定义主页。目录中的手工改动会在刷新时被替换。`index` 更新检索库，模型可用时去掉 `--no-embed`。

桌面 Obsidian 主页的「刷新索引」先更新目录，再刷新全文和向量。右上角刷新只重新读取配置和视图。高级搜索在零命中或置信度低时，若找到相关目录条目，会单独显示最多三条可点击的「目录线索」。打开原文后再判断是否适用。没有 CLI 时仍可用目录与快搜。详见[离线排查](troubleshooting.md)和[新设备接入](getting-started.md)。
