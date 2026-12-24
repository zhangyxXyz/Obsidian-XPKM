---
type: sop
status: current
created: 2026-12-09 09:54:08
updated: 2026-12-23 19:46:47
summary: "工作站本地 llama-swap (127.0.0.1:19292) 部署、三模型并存配置模板、Windows 普通权限无弹窗自启与故障排查手册。"
tags:
  - infra
  - sop
  - llama-swap
  - ops
aliases:
  - "llama-swap部署"
  - "19292运维"
---

# 本地部署与运维 llama-swap 手册

在个人工作站上使用 `llama-swap` 统一编排多个 `llama-server`（`llama.cpp`）GGUF 进程，对外暴露单一 `http://127.0.0.1:19292` 端点。分层架构与显存余量设计见 [本地小模型服务架构](local-llm-architecture.md#显存预算策略)。

## 一、标准目录结构与前置检查

### 1.1 独立本地数据目录

将推理二进制与模型权重放在同步盘之外的独立高速磁盘目录 `<LLAMA_SWAP_ROOT>`（避免日志滚动触发同步客户端扫描）：

- `<LLAMA_SWAP_ROOT>/bin/`：`llama-swap`、`llama-server` 及对应 `ggml-cuda` 动态库
- `<LLAMA_SWAP_ROOT>/models/`：`*.gguf` 模型权重文件
- `<LLAMA_SWAP_ROOT>/logs/`：按启动时间戳切分的 `stdout` / `stderr` 日志
- `<LLAMA_SWAP_ROOT>/llama-swap.yaml`：统一模型分组与 TTL 编排清单

### 1.2 平台可执行路径动态探测

遵循 [XPKM 知识库维护规范](../../meta/knowledge-conventions.md)，脚本中通过命令动态定位运行时，不写死单机用户名路径：
- Windows PowerShell 查询无窗口 Python：`Get-Command pythonw | Select-Object -ExpandProperty Source`
- macOS / Linux 查询 Python：`command -v python3`

## 核心配置模板

以下 `llama-swap.yaml` 配置 `swap: false` 与 `exclusive: false`，允许常驻翻译模型与按需拉起的 `qwen3-embedding-4b`、`d3-nano` 在同一组内并存（代码块超过 35 行，在 Obsidian 阅读视图下自动启用 `codeblock-lite` 半折叠与行号展示）：

```yaml
healthCheckTimeout: 180
globalTTL: 900
startPort: 19293
logToStdout: proxy,upstream

models:
  hy-mt3-1.8b:
    name: Hy-MT3 1.8B Local · Q4_K_M
    ttl: 0
    cmd: >-
      "<LLAMA_SWAP_ROOT>/bin/llama-server"
      --host 127.0.0.1 --port ${PORT} --alias ${MODEL_ID}
      -m "<LLAMA_SWAP_ROOT>/models/Hy-MT3-1.8B-Q4_K_M.gguf"
      -c 4096 -np 1 -fa on -b 512 -ub 512 --jinja
      --temp 0.7 --top-p 0.6 --top-k 20 --repeat-penalty 1.05
    proxy: http://127.0.0.1:${PORT}
    checkEndpoint: /health

  qwen3-embedding-4b:
    name: Qwen3-Embedding 4B Local · Q4_K_M
    ttl: 120
    cmd: >-
      "<LLAMA_SWAP_ROOT>/bin/llama-server"
      --host 127.0.0.1 --port ${PORT} --alias ${MODEL_ID}
      -m "<LLAMA_SWAP_ROOT>/models/Qwen3-Embedding-4B-Q4_K_M.gguf"
      --embedding --pooling last --fit-target 512
      -c 4096 -np 1 -b 4096 -ub 4096 -t 8 -tb 8
    proxy: http://127.0.0.1:${PORT}
    checkEndpoint: /health

  d3-nano:
    name: D3-Nano Judge 2.2B Local · Q8_0
    ttl: 120
    cmd: >-
      "<LLAMA_SWAP_ROOT>/bin/llama-server"
      --host 127.0.0.1 --port ${PORT} --alias ${MODEL_ID}
      -m "<LLAMA_SWAP_ROOT>/models/d3-nano-2.2b-q8_0.gguf"
      --fit-target 512 -c 4096 -np 1 -cram 0
    proxy: http://127.0.0.1:${PORT}
    checkEndpoint: /health

routing:
  router:
    use: group
    settings:
      groups:
        local-workstation:
          swap: false
          exclusive: false
          members:
            - hy-mt3-1.8b
            - qwen3-embedding-4b
            - d3-nano

hooks:
  on_startup:
    preload:
      - hy-mt3-1.8b
```

## 三、登录无弹窗自启与 CPU/CUDA 切换

### 3.1 环境变量后端解耦

#### 3.1.1 CUDA 日常加速模式
启动包装器注入 `LLAMA_ARG_DEVICE=CUDA0` 与 `LLAMA_ARG_N_GPU_LAYERS=auto`，配合 `--fit-target 512` 自适应装载显存层。

#### 3.1.2 纯 CPU 零显存抢占模式
当运行大型 3D 渲染压测（如 [Shader PSO 卡顿排查](../../work/engineering-sop/shader-pso-stutter-排查手册.md)）时，切换 `LLAMA_ARG_DEVICE=none` 与 `LLAMA_ARG_N_GPU_LAYERS=0`，彻底释放 GPU 显存。

### 3.2 Windows 任务计划程序注册脚本

刻意采用 `RunLevel: Limited` 普通用户权限注册登录自启，避免 UIPI 权限隔离导致非管理员终端无法优雅卸载模型：

```powershell
$pythonw = (Get-Command pythonw -ErrorAction Stop).Source
$swapRoot = "<LLAMA_SWAP_ROOT>"
$defaultBackend = "cuda"

$action = New-ScheduledTaskAction `
  -Execute $pythonw `
  -Argument "`"$swapRoot/Start-llama-swap-at-logon.pyw`" $defaultBackend" `
  -WorkingDirectory $swapRoot

$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$principal = New-ScheduledTaskPrincipal `
  -UserId "$env:USERDOMAIN\$env:USERNAME" `
  -LogonType Interactive `
  -RunLevel Limited

$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -MultipleInstances IgnoreNew `
  -StartWhenAvailable

Register-ScheduledTask -TaskName "llama-swap" `
  -Action $action `
  -Trigger $trigger `
  -Principal $principal `
  -Settings $settings `
  -Description "Starts local llama-swap inference router on 127.0.0.1:19292" `
  -Force
```

## 四、连通验收与故障排查

| 故障现象 | 根因定位 | 标准处置步骤 |
| --- | --- | --- |
| `xpkm doctor` 报 `19292` 连接拒绝 | 计划任务未触发或被手动停止 | 执行 `Start-ScheduledTask -TaskName 'llama-swap'`，再核查 `/v1/models` |
| 批量建库偶发 HTTP `400`/`500` | 单批合并 token 超过 `-ub 4096` 物理批上限 | `xpkm` `clients.py` 已内置 `max_batch_chars: 3200` + 二分拆批重试至 `batch=1` |
| 主动释放显存需求 | 准备启动高分辨率烘焙任务 | 调用 `POST http://127.0.0.1:19292/api/models/unload/qwen3-embedding-4b` 立即回收 |
