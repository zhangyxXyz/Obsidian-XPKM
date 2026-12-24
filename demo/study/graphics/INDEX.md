---
cssclasses:
  - moc-index
  - noyaml
view-mode: preview
tags:
  - moc
---

# Graphics · 实时图形渲染与引擎管线

- **[graphics · UE5 实时渲染机制与调优](../INDEX.md)**
	- **几何光栅与全局光照**
		- [UE5 Nanite 虚拟微多边形渲染管线笔记](ue5-nanite-渲染管线笔记.md) — BVH/DAG 簇层级剔除、64 位可见性缓冲与 WPO 位移上界红线
		- [Lumen 全局光照与反射调优笔记](lumen-gi-反射调优.md) — 屏幕追踪、SDF 软光追与硬件光追 60 FPS 参数对照表
	- **现代帧图架构与项目实践**
		- [UE5 RDG 帧图调度实践](rdg-frame-graph-practice.md) — 声明式 Pass 依赖、瞬态资源池复用与异步计算重叠
		- [Shader PSO 编译卡顿排查与预热手册](../../work/engineering-sop/shader-pso-stutter-排查手册.md) — DX12 / Vulkan 首发卡顿采集与预热闭环
