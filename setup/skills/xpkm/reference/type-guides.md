# 页面类型指南（用途驱动定型）

> **原则**：**按主题定物理目录（Brain / Domain / Topic），按读者使用目的定 `type`**。以下结构提示仅作语义覆盖核对，不强求生搬硬套空洞样板标题。

| `type` | 读者使用目的 | 推荐覆盖的核心要素 |
| --- | --- | --- |
| `sop` | **照着步骤执行操作** | 适用目标与前置条件、分步命令/配置（区分平台）、验收检查点、常见故障排查、回滚恢复路径、实测环境记录 |
| `experience` | **复盘排障教训与避坑** | 故障症状与触发条件、根因定位证据链、有效修复方案、关键边界（如换 IP/升级后如何维护）、对话/现场摘要 |
| `decision` | **查阅架构取舍与历史理由** | 背景与约束、最终锁定决策、备选方案对比与放弃原因、影响范围与迁移/回退条件 |
| `checklist` | **高风险操作前后逐项核对** | 触发场景、操作前必检项（备份/权限/回滚准备）、执行中红线、上线后逐项验收标准 |
| `architecture` | **理解系统全局拓扑与分工** | 分层架构图（优先 Mermaid，禁正文 ASCII 框图）、核心组件职责表、端口/域名/数据流转链路、上下游关联入口 |
| `concept` | **理解领域知识、设备档案或原理** | 核心定义/设备角色摘要、关键状态或原理拆解、对比表格、复查依据与适用边界 |
| `note` | **普通笔记与专题综述** | 结论、来源、边界及相关正文链接。本级 `@INDEX.md` 负责导航 |
| `diary` | **单日日记** | 按月归档，独立 `#todo`、`#memo` 与每日总结，见[日记规则](diary.md) |
| `timeline` | **每日 Todo 时间轴与工作总结** | `# YYYY-MM-DD` 日期节、`> [!timeline]` 待办树（支持缩进子任务）、`> [!summary]` 每日总结日志 |

## 选模板

优先读已有页面，新增文档时根据任务挑一份模板即可。填写真实的 `source`、`summary`、日期和 `status`。模板文字只提示结构，无法核验的内容保留为 `draft`，不要把示例或空标题写进知识库。正文完成核验后按实际情况改为 `current`。

- [普通笔记或概念](../templates/knowledge-note.md) · [排障经验](../templates/experience.md) · [手册](../templates/sop.md)
- [核对清单](../templates/checklist.md) · [系统架构](../templates/architecture.md) · [决策](../templates/decision.md)
- 目录由代码生成，以下文件仅用于核对输出格式。参见[含子目录的索引](../templates/domain-index.md)和[只有文档的索引](../templates/topic-index.md)。
- [上下文包](../templates/context-package.md)供交接，默认只返回给调用方。[原始剪藏](../templates/raw-clip.md)由 `clip` 负责归档，不能直接当作正式页。

## `type: timeline` 跨方案特殊契约

- `work/todo-timeline.md`、`life/todo-timeline.md` 及按年归档 `archive/todo-YYYY.md` 必须在 frontmatter 声明 `type: timeline`。
- 按月归档时，`diary/@INDEX.md` 链接 `YYYY-MM/@INDEX.md`，月索引按日期倒序链接本月日记。时间轴文件也登记在所在目录的 `@INDEX.md`。
- 常规检索过滤 `timeline` 和 `diary`，`--type timeline` 同时召回两者，`--type diary` 仅召回日记。可用 `--domain work/diary/2025-04` 进一步限定月份。
