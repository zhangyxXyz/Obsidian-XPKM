---
type: sop
status: current
created: 2026-12-02 16:03:13
updated: 2026-12-23
summary: Project Aurora 演出序列 Timeline 字节码与关联 .uasset 序列化引用表原子提交门禁规范，杜绝半提交导致主干解包崩溃。
tags:
  - work
  - aurora
  - pipeline
  - serialization
aliases:
  - 资产提交门禁
  - timeline提交检查
---

# 资产序列化与 Timeline 字节码提交门禁规范

在 `project-aurora` 过场演出与技能动作时间轴（Timeline）编辑工作流中，编译器会将轨道参数导出为紧凑二进制字节码（`.tlbin`），同时在宿主 `.uasset` 内记录外部蒙太奇、特效与音频资产的软引用偏移表。整体引擎内存与序列化理论对照见 [游戏引擎架构读书笔记](../../study/reading/game-engine-architecture-notes.md)。

## 一、历史故障根因

开发者在编辑器内保存了技能轨道并触发了字节码重生成，但在提交版本库时**仅勾选了字节码文件而漏交对应的宿主 `.uasset`（或反之）**，导致夜间打包机 [nsc-compute.md](../../infra/home-lab/devices/nsc-compute.md)（`bld-win01`）在反序列化时出现符号表哈希失配。

## 二、Pre-Commit 双向一致性硬门禁

1. **正向反查**：暂存区每出现一个 `*.tlbin` 变更，脚本自动解析其头部 `ManifestHash` 并强制核验同名宿主 `.uasset` 是否处于同一提交事务或磁盘哈希已对齐。
2. **反向反查**：宿主 `.uasset` 发生 `TimelineTrackVersion` 升级时，若关联字节码产物 `mtime` 早于宿主资产且哈希未刷新，直接阻断提交并输出一键重编译命令。
3. **发布封板联动**：该检查已纳入 [里程碑版本发布分支核查清单](../engineering-sop/release-branch-checklist.md) 的必过阻塞项。
