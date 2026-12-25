---
type: concept
status: current
created: 2026-11-15 14:46:17
updated: 2026-12-25 17:13:31
summary: UE5 Nanite 虚拟微多边形渲染管线笔记：剖析 BVH/DAG 簇层级剔除、64位 Visibility Buffer 软硬光栅分流与材质 Shading Bin 着色合并。
tags:
  - graphics
  - ue5
  - nanite
  - rendering
aliases:
  - nanite管线
  - 虚拟微多边形
---

# UE5 Nanite 虚拟微多边形渲染管线笔记

#graphics #ue5 #nanite #rendering #optimization

本页梳理 Unreal Engine 5 Nanite 在 `1440p 60 FPS` 目标预算下的核心几何与着色解耦流水线，配套全局光照交互见 [Lumen GI 与反射调优](lumen-gi-反射调优.md)，帧图 Pass 编排见 [RDG 帧图调度实践](rdg-frame-graph-practice.md)，项目落地约束见 [Project Aurora 架构总览](../../work/project-aurora/architecture-overview.md)。

![Aurora RDG 帧图与异步计算管线](../../@attachments/showcase/aurora-frame-graph.svg)

## 一、几何与材质彻底解耦的核心思想

传统延迟渲染在超高面数场景下受限于小三角形 Quad Overdraw（`2×2` 像素块边缘浪费）与海量的顶点/索引状态切换。Nanite 通过以下四项机制重构了几何提交链路：

- **数据结构**：离线构建最大 128 三角形为一簇（Cluster）的简化有向无环图（DAG），支持**无裂缝连续 LOD 边界切换**；
- **可见性淘汰**：在 GPU Compute 上执行 **==实例级与簇级双阶段 HZB 遮挡剔除==**（Two-Pass Occlusion Culling），上一帧已可见物体先画，遮挡住的簇在当帧复核补画；
- **光栅化输出**：不直接写完整 G-Buffer，而是向 ==64-bit Visibility Buffer==（`VisBuffer64`：`Depth:32` + `VisibleClusterIndex:25` + `TriIndex:7`）原子写入最前端像素；
- **分桶延迟着色**：光栅完成后 ***==按材质 Shading Bin 合并全屏着色 DrawCall==***，每个屏幕可见像素仅执行一次材质求值，彻底消除几何 Overdraw 引起的材质放大效应。

> [!warning] 现场排障高频红线
> 若资产大规模开启 Masked 镂空材质（如多层叠合树叶）或使用 *==WPO 动态顶点偏移退化为软光栅或硬件光栅慢路径==*，簇包围盒膨胀会显著拉高 `Nanite::VisBuffer` 耗时。应优先使用 `Max World Position Offset Displacement` 显式收紧位移上界。

## 二、分层剔除与软/硬光栅分流

### 2.1 双阶段 HZB 遮挡剔除（Main Pass vs Post Pass）

#### 2.1.1 Main Pass（历史 HZB 快速放行）
利用上一帧深度重投影生成的 Hierarchical-Z 金字塔剔除实例与持久队列中的 Cluster 节点；未能证明被遮挡的节点落入候选缓冲等待本帧深度重验。

#### 2.1.2 Post Pass（当帧 HZB 精确补漏）
根据 Main Pass 刚写入的 `VisBuffer64` 刷新本帧 HZB，仅对上一帧被遮挡但本帧可能新露出的边缘簇补跑一次剔除与光栅化，彻底消除镜头急转时的遮挡闪烁（Pop-in）。

### 2.2 软光栅（Compute SW Raster）与硬光栅分界

当投影后三角形屏幕面积极小（亚像素至数像素级）时，传统硬件光栅化固定管线的 `2×2` Quad 填充率急剧下跌；Nanite 将微三角形路由至 Compute Shader 软光栅器（利用 `InterlockedMax` 写 64 位整型缓冲），而大面积近景三角形仍走硬件光栅通道。

## 三、Visibility Buffer 解包与导数重建示例

以下 HLSL 片段演示着色阶段如何从 `VisBuffer64` 还原重投影重心坐标并解析微分偏导数（代码块超过 28 行，展示阅读态半折叠与行号）：

```hlsl
// Synthetic educational HLSL snippet: VisBuffer64 unpack & analytic barycentrics
Texture2D<uint2> VisBuffer64 : register(t0);

struct FNanitePixelSample
{
    float  DeviceZ;
    uint   VisibleClusterIdx;
    uint   TriIdx;
    bool   bIsValid;
};

FNanitePixelSample UnpackVisBufferPixel(uint2 PixelPos)
{
    uint2 Raw = VisBuffer64.Load(int3(PixelPos, 0));
    FNanitePixelSample Out;
    // High 32 bits store reversed-Z depth; low 32 bits pack cluster & triangle ID
    Out.DeviceZ           = asfloat(Raw.y);
    Out.VisibleClusterIdx = (Raw.x >> 7) & 0x01FFFFFFu;
    Out.TriIdx            = Raw.x & 0x7Fu;
    Out.bIsValid          = (Out.VisibleClusterIdx != 0u);
    return Out;
}

float3 ComputeAnalyticBarycentrics(float4 Clip0, float4 Clip1, float4 Clip2, float2 PixelNDC)
{
    float3 InvW = rcp(float3(Clip0.w, Clip1.w, Clip2.w));
    float2 NDC0 = Clip0.xy * InvW.x;
    float2 NDC1 = Clip1.xy * InvW.y;
    float2 NDC2 = Clip2.xy * InvW.z;

    float InvDet = rcp(determinant(float2x2(NDC1 - NDC0, NDC2 - NDC0)));
    float2 Delta = PixelNDC - NDC0;
    float Interp1 = determinant(float2x2(Delta, NDC2 - NDC0)) * InvDet;
    float Interp2 = determinant(float2x2(NDC1 - NDC0, Delta)) * InvDet;
    float3 Persp = float3(1.0f - Interp1 - Interp2, Interp1, Interp2) * InvW;
    return Persp * rcp(Persp.x + Persp.y + Persp.z);
}
```

## 四、常用诊断控制台变量

- `` `r.Nanite.Visualize Overview` ``：同屏九宫格对比 Clusters、Triangles、Overdraw 与材质分桶复杂度。
- `` `r.Nanite.ComputeMaterials 1` ``：验证 Compute Shading Bin 路径与 PSO 预编译命中情况（卡顿排查见 [Shader PSO 卡顿排查手册](../../work/engineering-sop/shader-pso-stutter-排查手册.md)）。
