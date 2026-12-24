---
type: reading
status: current
created: 2026-11-12 15:26:07
updated: 2026-12-23
summary: 《游戏引擎架构》读书笔记：双缓冲帧竞技场内存分配、基于有向无环图的任务并行调度与资产序列化版本兼容。
tags:
  - reading
  - game-engine
  - memory
  - architecture
aliases:
  - 游戏引擎架构
  - 引擎读书笔记
---

# 《Game Engine Architecture》读书笔记

> [!infobox] 书籍档案
> | 属性 | 内容 |
> | --- | --- |
> | **书名** | *Game Engine Architecture (3rd Edition)* |
> | **作者** | Jason Gregory |
> | **重点关注** | 内存分配器模型 · 渲染与逻辑帧解耦 · 资产构建流水线 |
> | **关联实践** | [RDG 帧图调度实践](../graphics/rdg-frame-graph-practice.md) · [资产序列化门禁规范](../../work/project-aurora/asset-serialization-门禁规范.md) |

## 核心要点提炼

> [!quote] 帧生命周期决定分配器形态
> “在 16.6 毫秒的帧循环内高频调用通用堆 `malloc/free` 是缓存未命中与内存碎片的根源；按帧一次性线性复位（Double-Buffered Frame Arena）才能将分配开销压至指针加法级。”

- **在 GPU 帧图中的同构体现**：UE5 的 [RDG 瞬态资源分配器](../graphics/rdg-frame-graph-practice.md) 本质上就是显存侧的生命周期感知竞技场——编译期扫一遍 Pass 活跃区间即可零碎片复用大块 `Placed Resource` 堆。
- **在资产提交管线中的启示**：二进制资产与脚本参数强耦合时必须在提交前做双向引用校验，这一原则已直接固化进 [Project Aurora 资产序列化门禁规范](../../work/project-aurora/asset-serialization-门禁规范.md) 与 [架构总览](../../work/project-aurora/architecture-overview.md)。
