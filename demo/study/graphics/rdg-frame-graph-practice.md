---
type: concept
status: current
created: 2026-11-24 12:19:49
updated: 2026-12-23
summary: Unreal Engine 5 Render Dependency Graph (RDG) 瞬态资源内存别名复用、显式生产者消费者依赖与异步计算屏障排障笔记。
tags:
  - graphics
  - ue5
  - rdg
  - async-compute
aliases:
  - rdg帧图
  - 渲染依赖图
---

# UE5 RDG（Render Dependency Graph）帧图调度实践

`FRDGBuilder` 将整帧渲染构建为声明式有向无环图（DAG），在提交底层 RHI 命令前自动推导资源生命周期、合并屏障（Split Barrier）并执行瞬态显存池复用（Transient Resource Aliasing）。上游管线衔接见 [UE5 Nanite 渲染管线笔记](ue5-nanite-渲染管线笔记.md) 与 [Lumen GI 与反射调优](lumen-gi-反射调优.md)，业务端自定义声学与后处理挂载见 [Project Aurora 架构总览](../../work/project-aurora/architecture-overview.md)。

## 一、自定义 Async Compute Pass 标准声明模式

```cpp
// Synthetic UE5 RDG Async Compute Pass declaration example (>25 lines)
BEGIN_SHADER_PARAMETER_STRUCT(FAcousticWavefieldPassParameters, )
    SHADER_PARAMETER_RDG_TEXTURE_SRV(Texture2D<float>, SceneDepthTexture)
    SHADER_PARAMETER_RDG_BUFFER_SRV(StructuredBuffer<FAcousticEmitter>, EmitterBuffer)
    SHADER_PARAMETER_RDG_TEXTURE_UAV(RWTexture2D<float4>, OutWavefieldUAV)
    SHADER_PARAMETER(FVector4f, ViewportInvSizeAndTime)
    SHADER_PARAMETER(uint32, ActiveEmitterCount)
END_SHADER_PARAMETER_STRUCT()

void AddAcousticWavefieldPass(
    FRDGBuilder& GraphBuilder,
    FRDGTextureRef SceneDepth,
    FRDGBufferRef EmitterBuffer,
    FRDGTextureRef& OutWavefieldTexture,
    FIntPoint Resolution,
    uint32 EmitterCount)
{
    FRDGTextureDesc WaveDesc = FRDGTextureDesc::Create2D(
        Resolution,
        PF_FloatRGBA,
        FClearValueBinding::None,
        TexCreate_ShaderResource | TexCreate_UAV);

    OutWavefieldTexture = GraphBuilder.CreateTexture(WaveDesc, TEXT("Aurora.AcousticWavefield"));

    auto* PassParams = GraphBuilder.AllocParameters<FAcousticWavefieldPassParameters>();
    PassParams->SceneDepthTexture = GraphBuilder.CreateSRV(SceneDepth);
    PassParams->EmitterBuffer     = GraphBuilder.CreateSRV(EmitterBuffer);
    PassParams->OutWavefieldUAV   = GraphBuilder.CreateUAV(OutWavefieldTexture);
    PassParams->ActiveEmitterCount = EmitterCount;

    TShaderMapRef<FAcousticWavefieldCS> ComputeShader(GetGlobalShaderMap(GMaxRHIFeatureLevel));
    FComputeShaderUtils::AddPass(
        GraphBuilder,
        RDG_EVENT_NAME("Aurora::AcousticWavefield (AsyncCompute %dx%d)", Resolution.X, Resolution.Y),
        ERDGPassFlags::AsyncCompute,
        ComputeShader,
        PassParams,
        FComputeShaderUtils::GetGroupCount(Resolution, FIntPoint(8, 8)));
}
```

## 二、常见陷阱与排障守则

- **严禁在 Lambda 执行体内捕获外部裸 RHI 指针做隐式写入**：所有读写目标必须进入 `BEGIN_SHADER_PARAMETER_STRUCT`，否则 RDG 裁剪无引用 Pass（Cull Unused Passes）时会误删该阶段或漏插 UAV Barrier。
- **善用瞬态显存池**：通过 `GraphBuilder.CreateTexture` 创建的临时纹理切勿无故调用 `ConvertToExternalTexture`，保持瞬态属性即可让帧前段阴影缓冲与帧末段后处理缓冲共享同一段物理显存（底层原理亦可对照 [游戏引擎架构读书笔记](../reading/game-engine-architecture-notes.md) 中的帧内存竞技场模型）。
