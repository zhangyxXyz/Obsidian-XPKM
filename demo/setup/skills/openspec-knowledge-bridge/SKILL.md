---
name: openspec-knowledge-bridge
description: 在项目 context、OpenSpec 和 XPKM 之间核对知识。用于初始化项目 OpenSpec、创建或检查变更、区分正式规格与提案、将已验证的变更提炼为长期经验。
---

# OpenSpec 与项目知识

沿用 KnowledgeManagement 的项目知识分层。先判断当前任务是在查已有行为、设计新变更，还是保存已验证的经验。

## 启动与取材

- 从目标项目根目录开始。若有 `context/project-meta/project-profile.md`，先了解项目范围，再从项目实际使用的 `context/INDEX.md` 或 `context/@INDEX.md` 找相关分类。项目侧保留现有目录约定。
- 只读已有文档无需初始化。确需执行 OpenSpec 工作流时，检查 `openspec --version`、项目内 `openspec/` 和已安装的工作流技能。按项目约定执行。缺少依赖时，可参考目标库中已有的 `setup/initialize-openspec.md` 或 [OpenSpec 官方安装说明](https://github.com/Fission-AI/OpenSpec/blob/main/docs/installation.md)。确认目标项目后才执行用户要求的初始化或更新。
- 需要个人积累、操作手册或过往经验时，按 `xpkm` 技能定位个人库。使用 `query` 和 `read` 核实，离线用 `query --mode tree`。严格遵守 `blocked_paths`，退出码 `3` 时停止访问该范围。缺少可信的知识库入口时继续核实项目侧证据，注明未覆盖的个人经验。

## 区分行为与来源

1. 现行要求查 `openspec/specs/<capability>/spec.md`。实际运行行为对照对应版本代码和测试。
2. 追溯动机、取舍或迁移边界时查 `openspec/changes/archive/`。
3. 进行中变更从 `openspec/changes/<change>/proposal.md` 识别范围，再按需看 `design.md`、`tasks.md` 和变更内的增量规格。
4. 正式要求、实际实现和计划中的改动有差异时分别描述，注明版本、验证情况和未决项。个人经验只提供方法线索。

## 写入位置

- 变更动机和范围写入 `proposal.md`，方案与取舍写入 `design.md`，可验收的行为写入规格，待执行项写入 `tasks.md`。
- 项目长期知识按项目约定进入 `context/`。用户要求写回个人库时，通过 `xpkm` 查重、提炼、核对逐级 `@INDEX.md`。提案与归档中的关键依据转为页内摘要，保留核验日期与适用边界。
- 个人和项目两个范围分别授权。避免把内部项目细节同步到更宽的可见范围，也不要将私人资料写入公共提案。
