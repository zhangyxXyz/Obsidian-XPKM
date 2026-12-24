---
type: sop
status: current
created: 2026-12-04 09:37:14
updated: 2026-12-23
summary: Unreal Engine 5 DX12 与 Vulkan 运行时 Pipeline State Object (PSO) 编译卡顿采集、漏录计算着色器变体定位与预热回归手册。
tags:
  - work
  - sop
  - rendering
  - pso
aliases:
  - pso卡顿排查
  - 着色器预热
---

# Shader PSO 编译卡顿（Stutter）排查与预热手册

在 DX12 与 Vulkan 显式图形 API 下，若某一材质或 Niagara 计算着色器变体未命中离线打包的 Bundled PSO Cache（或 UE5.4+ Driver PSO Precache），渲染线程或 RHI 线程会在首次绘制该特效的当帧同步触发驱动编译，造成 `15–120 ms` 的明显卡顿。前置渲染阶段参考 [UE5 Nanite 渲染管线笔记](../../study/graphics/ue5-nanite-渲染管线笔记.md) 与 [Lumen GI 与反射调优](../../study/graphics/lumen-gi-反射调优.md)。

## 一、自动化复现与 Trace 采集脚本

在干净测试机启动前必须**清空本机驱动级 Shader Cache**，否则二次运行会被显卡驱动缓存掩盖真实的首发玩家卡顿（代码块超过 24 行，阅读视图自动展示行号与折叠头）：

```powershell
# Synthetic clean-driver PSO hitch capture launcher (no hardcoded user paths)
param(
    [Parameter(Mandatory = $true)]
    [string]$StagedBuildDir,
    [string]$ReplayName = "Aurora_Arena16_CombatSmoke"
)

$ErrorActionPreference = "Stop"
$traceOutDir = Join-Path $env:TEMP "AuroraPSOCapture"
New-Item -ItemType Directory -Path $traceOutDir -Force | Out-Null
$utraceFile = Join-Path $traceOutDir ("pso-audit-{0}.utrace" -f (Get-Date -Format "yyyyMMdd-HHmmss"))

$exePath = Join-Path $StagedBuildDir "AuroraClient.exe"
$launchArgs = @(
    "-Replay=`"$ReplayName`"",
    "-dx12",
    "-NoVerifyGC",
    "-trace=default,cpu,gpu,rhicommands,loadtime",
    "-tracefile=`"$utraceFile`"",
    "-ExecCmds=`"r.PSOPrecaching 1, r.PSOPrecache.Validation 2, LogPSOPrecache Verbose`""
)

Write-Host "[PSO Audit] Launching clean replay capture -> $utraceFile"
$proc = Start-Process -FilePath $exePath -ArgumentList $launchArgs -Wait -PassThru
Write-Host "[PSO Audit] Process exited with code $($proc.ExitCode)"
```

## 二、漏录变体高频根因速查

| Unreal Insights 命中栈特征 | 典型根因 | 标准修复路径 |
| --- | --- | --- |
| `FNiagaraGpuComputeDispatch` 首次派发阻塞 | GPU 粒子模拟 Compute Shader 未进入传统 Graphics PSO 录制表 | 开启 `fx.Niagara.Shader.Precache` 并确认资产被关卡预加载清单显式引用 |
| `Nanite::DrawLumenMeshCapture` 尖峰 | 动态运行时拼装材质切换了 Static Switch 组合 | 收敛运行时材质变体，改用 Custom Primitive Data 驱动统一主材质 |
| 过场后首次切高画质反射卡顿 | HWRT RayGen / HitGroup 状态对象未随画质档位异步预编译 | 切档弹窗保持淡入过渡直至 `FShaderPipelineCache::NumPrecompilesRemaining() == 0`（纳入 [发布分支核查清单](release-branch-checklist.md)） |
