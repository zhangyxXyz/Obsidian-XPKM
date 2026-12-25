---
type: architecture
status: current
created: 2026-11-10 13:38:44
updated: 2026-12-24 22:46:19
summary: Project Aurora (UE5) 客户端整体架构总览：模块化 Gameplay 插件隔离、16.6ms 渲染与异步计算预算分配及工具链门禁闭环。
tags:
  - work
  - aurora
  - ue5
  - architecture
aliases:
  - 极光项目架构
  - aurora总览
---

# Project Aurora 客户端架构总览

`project-aurora` 是基于 Unreal Engine 5 构建的跨平台战术科幻动作项目，核心工程目标是在 `1440p` 分辨率下稳定维持 `60 FPS`（单帧硬预算 `16.6 ms`），同时保证多人竞技状态下的低延迟输入响应与资产提交零破损。

## 一、核心子系统分层与关联文档

| 子系统分层 | 关键机制 | 深度关联文档 |
| --- | --- | --- |
| **几何与全局光照层** | Nanite 双阶段簇剔除 + Lumen 半分辨率探针与异步计算重叠 | [UE5 Nanite 渲染管线笔记](../../study/graphics/ue5-nanite-渲染管线笔记.md) · [Lumen GI 与反射调优](../../study/graphics/lumen-gi-反射调优.md) |
| **帧图与自定义计算层** | 基于 `FRDGBuilder` 瞬态显存池挂载空间声学波前与屏幕后处理 | [RDG 帧图调度实践](../../study/graphics/rdg-frame-graph-practice.md) |
| **战术感知与交互层** | 视锥/脉冲遮挡声纹限流、载具巡航锁敌挂起与动态缩放小地图热区 | [战术瞄准与空间声纹优化方案](aiming-acoustics-优化方案.md) |
| **资产与构建稳定层** | 序列字节码双向门禁、Bundled PSO 预热与发布分支切割核查 | [资产序列化门禁规范](asset-serialization-门禁规范.md) · [版本发布核查清单](../engineering-sop/release-branch-checklist.md) |
| **外部代码检索底座** | C++/HLSL 代码树由 `CocoIndex` 索引，共享本机 `19292` Embedding | [代码仓语义索引边界](../../infra/dev-tools/code-semantic-indexing.md) |

## 二、16.6 ms 单帧 GPU 耗时预算红线

1. `Nanite VisBuffer + BasePass G-Buffer`：`<= 4.2 ms`（严格限制无界 WPO 与多层叠加 Masked 植被）。
2. `Lumen Indirect + Reflections`：`<= 3.8 ms`（通过 Async Compute 与声学波前/粒子模拟并行重叠）。
3. `Virtual Shadow Maps + Direct Lighting`：`<= 2.6 ms`（静态环境强制走缓存页池）。
4. `TSR Upscaling + PostProcess + Slate HUD`：`<= 2.4 ms`，预留 `>= 3.6 ms` 给极端战斗峰值与驱动调度余量（PSO 尖峰治理见 [Shader PSO 卡顿排查手册](../engineering-sop/shader-pso-stutter-排查手册.md)）。
