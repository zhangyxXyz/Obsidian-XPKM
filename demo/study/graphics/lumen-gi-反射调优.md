---
type: concept
status: current
created: 2026-11-19 10:27:36
updated: 2026-12-23
summary: UE5 Lumen 全局光照与反射调优笔记：解析 Surface Cache 辐射缓存、Screen Probe 采样及软/硬光追质量与帧耗时权衡。
tags:
  - graphics
  - ue5
  - lumen
  - gi
aliases:
  - lumen调优
  - 全局光照笔记
---

# Lumen 全局光照与反射调优笔记

Lumen 在不依赖离线烘焙 Lightmap 的前提下提供实时漫反射间接光与粗糙度反射。几何输入与可见性缓冲前置流程见 [UE5 Nanite 渲染管线笔记](ue5-nanite-渲染管线笔记.md)，异步计算队列重叠策略见 [RDG 帧图调度实践](rdg-frame-graph-practice.md)。

## 一、混合追踪三层阶梯

1. **屏幕空间追踪（Screen Traces）**：优先利用当前帧深度与历史颜色缓冲解决高频近场接触间接光，成本最低但无法命中屏幕外遮挡物。
2. **软件光线追踪（Mesh SDF + Global SDF）**：近距离查询逐网格有向距离场，远距离回退全局体素距离场，命中点直接从 **Surface Cache（6 向 Mesh Cards 图集）** 读取预评估辐射率。
3. **硬件光线追踪（HWRT Hit Lighting / Surface Cache）**：支持硬件光追的中高端桌面显卡启用后可显著改善薄壁漏光与镜面反射精度，但须同步纳入 [Shader PSO 卡顿排查手册](../../work/engineering-sop/shader-pso-stutter-排查手册.md) 预热范围。

## 二、60 FPS 画质与耗时平衡参数表

| 控制台变量（CVar） | 竞技高帧率档 | 桌面均衡高画质档 | 耗时影响与调优说明 |
| --- | --- | --- | --- |
| `r.Lumen.ScreenProbeGather.DownsampleFactor` | `32` | `16` | 控制屏幕探针网格密度，从 `16` 放宽至 `32` 可节省约 `1.1 ms` |
| `r.Lumen.Reflections.DownsampleFactor` | `2` | `1` | 半分辨率反射追踪配合时空降噪，对中粗糙度金属几乎无肉眼落差 |
| `r.LumenScene.SurfaceCache.CardTexelDensity` | `80` | `120` | 限制复杂室内资产挤爆 Surface Cache 物理页池 |
| `r.Lumen.HardwareRayTracing` | `0` | `1` | 软光追保底中端硬件；桌面高配按需开启 HWRT |

## 三、专题调优跟进事项 #todo #graphics

- [x] 对比走廊半分辨率反射在粗糙度 `0.35` 金属表面的时空降噪残影 ✅ 2026-12-21
- 采样复杂室内 120 盏动态局部点光源下的 Surface Cache 页池淘汰率
- [ ] 整理硬件光追 Hit Lighting 与软件 SDF 切换门限速查卡片
