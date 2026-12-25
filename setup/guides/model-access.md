---
type: sop
status: current
created: 2026-12-25
updated: 2026-12-25
summary: "为当前设备选择离线、本机或受信任的远端模型服务，核对模型 ID、向量维度和精排能力。"
tags: [setup, xpkm, embedding]
aliases: [模型接入, 本地模型搭建, 远端向量服务]
---

# 模型服务的选择与接入

每台设备单独选。只需要按目录、标题和关键词查资料时选离线。需要语义查找时，再选择本机或远端服务。模型文件和日志放在同步目录外。安装向导只配置 XPKM，不下载模型、启动服务或创建后台任务。

## 选择当前设备的方式

在已同步的库根运行。先加 `--dry-run` 预演，确认后去掉它再执行。`--skip-user` 保持默认库和本机技能不变。

```powershell
# Windows PowerShell
$kit = if (Test-Path setup/installers/install_xpkm.py) { "setup/installers/install_xpkm.py" } else { "setup/install_xpkm.py" }
python -B $kit --vault . --skip-user --interactive --dry-run
```

```bash
# macOS / Linux
kit=setup/installers/install_xpkm.py
[ -f "$kit" ] || kit=setup/install_xpkm.py
python3 -B "$kit" --vault . --skip-user --interactive --dry-run
```

首次在交互终端接入且没有已登记的安装或自定义模型配置时，安装器会主动询问。已有库可以随时用 `--interactive` 重选。批量部署用 `--non-interactive` 和 `--model-mode`。

| 选项 | 影响 |
| --- | --- |
| 0 · keep | 保留当前选择，按回车即选此项。初始 YAML 默认尝试本机服务 |
| 1 · offline | 停止模型请求，保留已有数据库，仍可用 Markdown、FTS5 和链接 |
| 2 · local | 连接回环地址，本机运行或已建立的本机端口转发均适用 |
| 3 · remote | 连接自己信任的 HTTPS 服务。需提供地址、Embedding ID 和维度，精排默认关闭 |
| 4 · config | 重新使用默认配置、共享 YAML 和本机 YAML 的合并结果 |

向导把选择写入 `@local/models.json`，请将整个 `@local/` 排除同步。选项 1–3 仅覆盖推理相关设置。`vault.blocked_paths`、私人别名和已有 YAML 保留。选项 4 可恢复手工配置的不同服务地址和精排协议。`keep` 不撤销先前的选择。

## 本机搭建或复用

先确认服务是否已经存在。已有 llama-swap 时复用统一入口，避免同一端口启动两份服务。新机器只要 Embedding 时可用 [llama.cpp 的 llama-server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) 配合兼容的 GGUF。多模型按需加载可参考 [llama-swap](https://github.com/mostlygeek/llama-swap)。

1. 在知识库以外准备 `bin/`、`models/`、`logs/`，分别放运行文件、模型和日志。若使用 llama-swap，入口配置为 `llama-swap.yaml`。
2. 区分显示名和请求 ID。显示名按 `模型名 Local · 量化` 命名，例如 `Qwen3-Embedding 4B Local · Q4_K_M`。量化名以实际文件为准。XPKM 填 `models:` 下的键或 `llama-server --alias` 对应的 ID，例如 `qwen3-embedding-4b`。
3. 核对实际输出维度。此处按 [Qwen3-Embedding 4B](https://huggingface.co/Qwen/Qwen3-Embedding-4B) 的 2560 维示例。若服务修改过维度，填写实际值。

| 系统 | 本机服务 | 日常启动建议 |
| --- | --- | --- |
| Windows | 选择和设备匹配的 CPU 或 CUDA 构建，保留同包依赖库。PowerShell 用 `Invoke-RestMethod http://127.0.0.1:19292/v1/models` 核对注册 ID | 先前台验证，再按需使用登录启动 |
| macOS | Apple Silicon 优先选择原生架构的 Metal 构建，用 `curl -fsS http://127.0.0.1:19292/v1/models` 核对 | 用户登录后常驻可用 LaunchAgent |
| Linux | 选择 CPU 或相应 GPU 后端，先确认驱动可用。用同一条 `curl` 命令核对 | 需要常驻时可用 `systemd --user` |

单模型启动示例。在上述数据目录运行，把文件名替换为实际 GGUF。已有统一入口时跳过。

```powershell
.\bin\llama-server.exe -m .\models\embedding.gguf --embedding --pooling last --alias qwen3-embedding-4b --host 127.0.0.1 --port 19292
```

```bash
./bin/llama-server -m ./models/embedding.gguf --embedding --pooling last --alias qwen3-embedding-4b --host 127.0.0.1 --port 19292
```

选 `local`，默认地址 `http://127.0.0.1:19292`。只有向量服务时精排填 `none`。另有兼容的 `d3-nano` 服务时才选它。单模型脚本只提供 Embedding。

## 远端服务

先确认允许哪些资料离开当前设备。建向量会发送可见知识页的文本分块。向量检索会发送查询，精排还会发送候选片段。端口转发也会让资料到达远端。只允许读取本地 Markdown 时使用 `query --mode tree`。

- Windows、macOS 和 Linux 使用同一套 HTTPS 参数。填写基础地址或带 `/v1` 的地址，省略 `/embeddings` 等具体接口。服务应提供 `/v1/models` 和兼容的 `/v1/embeddings`。精排为可选能力，按服务实际协议配置。
- 已有可信 SSH 通道时，也可以在本机空闲端口转发服务器的回环端口。例如 `ssh -N -L 127.0.0.1:19294:127.0.0.1:19292 user@server.example.org`。保留通道，选择 `local` 并填 `http://127.0.0.1:19294`。
- 通过系统凭据工具为运行 XPKM 的进程提供环境变量。远端使用 `XPKM_REMOTE_EMBEDDING_API_KEY` 和 `XPKM_REMOTE_JUDGE_API_KEY`，本机使用 `XPKM_LOCAL_EMBEDDING_API_KEY` 和 `XPKM_LOCAL_JUDGE_API_KEY`。无需鉴权时留空。避免把密钥放进 URL、命令行、笔记或共享配置。桌面进程也需要能读到对应变量。

以下仅预演参数，域名、模型名和维度需替换。非交互方式显式选 `remote` 即表示已确认传输范围。

```powershell
python -B $kit --vault . --skip-user --model-mode remote --model-url https://models.example.org/v1 --embedding-model qwen3-embedding-4b --embedding-dim 2560 --dry-run
```

## 验证与切换

```bash
python -B setup/tools/xpkm/xpkm.py --vault . doctor --offline
python -B setup/tools/xpkm/xpkm.py --vault . doctor
python -B setup/tools/xpkm/xpkm.py --vault . index --incremental
python -B setup/tools/xpkm/xpkm.py --vault . query "模型服务的选择与接入" --mode vec --top-k 1
```

第一条仅检查本机。其余三条用于允许访问服务的设备。`doctor` 核对注册情况，实际建索引和向量查询才能验证接口与维度。若更换了模型权重却沿用了同一 ID 和维度，应在确认资料范围后执行 `index --force-embed`，防止复用旧向量。只用离线模式时跳过服务验证，执行 `index --no-embed` 即可。

日常问题见[检索排查与升级恢复](troubleshooting.md)。
