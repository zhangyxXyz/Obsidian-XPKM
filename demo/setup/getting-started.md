---
type: sop
status: current
created: 2026-12-01
updated: 2026-12-27
summary: "在 Windows、macOS 和 Linux 接入已有知识库或创建空白库，先离线验证，再选配 Obsidian、Skill 和混合检索。"
tags: [setup, xpkm, onboarding]
aliases: [新设备接入, 快速上手]
---

# 新设备接入与空白库初始化

只想体验时，直接用 Obsidian 打开 `demo/`。要建自己的库，请从原工程或 demo 运行安装器，目标选一个空目录。Setup 自动在本机维护各级 `@INDEX.md`、根目录 `Home.md` 和离线检索库。新设备仅凭正文和共享配置就能重建。已有库保留自定义主页，迁移前的目录备份在 `@local/backups/navigation/`。详见[架构与检索设计](knowledge-architecture.md)。

## 从 GitHub 按需获取组件

使用 Python 3.10+，从[发布页](https://github.com/zhangyxXyz/Obsidian-XPKM/releases)取最新的 `xpkm-setup-*.zip`，解压后进入 `xpkm-setup/`。新建库可选 `personal` 并加 `--init`，已有库只写目标组件。先预演，确认目标后去掉 `--dry-run`。

```bash
python -B setup/installers/install_xpkm.py --github --components personal --vault ../MyVault --init --dry-run
python -B setup/installers/install_xpkm.py --github --components xpkm-suite,xpkm-engine --vault ../MyVault --dry-run
python -B setup/installers/install_xpkm.py --github --components all --vault ../MyVault --demo-dir ../Demo --dry-run
```

`personal` 包含 `xpkm`、`xpkm-suite`、`xpkm-engine`、`xpkm-setup`。单选 `xpkm-demo` 时把 `--vault` 指向空目录或此前由 GitHub 模式安装的 Demo。与其他组件组合时单独指定 `--demo-dir`。这种方式保留用户笔记、配置和启用列表，首次安装后需手动启用主题或插件。冲突时会停止，先核对本地修改。旧库接管与备份规则见[独立 Setup 指南](https://github.com/zhangyxXyz/Obsidian-XPKM/blob/main/setup/README.md)。

GitHub 模式只更新库内文件。想让本机 AI 默认查询这个库，请在个人库根目录继续[安装本机工具](#同步后的库安装本机工具)。

## 已有库先查一篇

在库根目录打开终端，使用 Python 3.10 或更高版本。macOS 和 Linux 可将 `python` 换成 `python3`。

```bash
python -B setup/tools/xpkm/xpkm.py --vault . doctor --offline
python -B setup/tools/xpkm/xpkm.py --vault . query "知识库" --mode tree --top-k 3
python -B setup/tools/xpkm/xpkm.py --vault . read "@INDEX.md"
```

第二条命令直接读 Markdown。查询结果带路径和行号，目录链接只用于定位笔记。空库可以先读 `meta/knowledge-conventions.md`。如果同时打开多个库，保留 `--vault .`，防止环境变量指向另一个库。

## 跨设备同步

- 每台设备排除 `@local`、`_local`、各级 `@INDEX.md` 和根目录 `/Home.md`。Setup 检测到 Syncthing 时合并这些规则。首次共享前可加 `--syncthing`，其他规则参考[完整模板](syncthing.stignore)。已有 Git 跟踪记录不会自动移除。
- 独立维护 Obsidian 时也排除 `.obsidian/`。选择同步它时，至少排除窗口状态 `workspace*.json`，避免设备互相改变布局。
- 受限设备先在同步客户端排除不能落盘的目录，再把下面的示例合并进本机 `@local/config.yaml`。保留原有受限范围。`blocked_paths` 约束 XPKM，其他文件读取工具仍可能看到已同步文件。

```yaml
vault:
  blocked_paths: ["work/private", "@attachments/work/private", "@raw/work/private"]
```

按实际目录替换示例。权限范围变化后，用 `navigation` 预演，再用 `navigation --apply` 与 `index --incremental` 刷新本机视图，用 `lint --strict --check` 核对可见页的跨界引用。详见[阻断范围与旧数据](knowledge-architecture.md#阻断一个目录后旧数据怎么办)。

## 安装或更新

下列命令在原工程或 demo 根目录执行，`../MyVault` 是示例目标。先预演，确认目标和文件列表后再去掉预演参数。已有库省略 `-InitVault` 或 `--init`。仅使用命令行时也可以省略安装 Obsidian 的参数。

### Windows PowerShell

```powershell
.\setup\installers\install-xpkm.ps1 -VaultRoot ..\MyVault -InitVault -InstallObsidian -DryRun
.\setup\installers\install-xpkm.ps1 -VaultRoot ..\MyVault -InitVault -InstallObsidian
```

### macOS 与 Linux

```bash
bash setup/installers/install-xpkm.sh --vault ../MyVault --init --install-obsidian --dry-run
bash setup/installers/install-xpkm.sh --vault ../MyVault --init --install-obsidian
```

### 同步后的库安装本机工具

在目标库根目录执行。兼容旧库的 `setup/install_xpkm.py` 和新库的 `setup/installers/install_xpkm.py`。

```powershell
$kit = if (Test-Path -LiteralPath setup/installers/install_xpkm.py) { "setup/installers/install_xpkm.py" } else { "setup/install_xpkm.py" }
python -B $kit --vault . --dry-run
python -B $kit --vault .
```

```bash
kit=setup/installers/install_xpkm.py
[ -f "$kit" ] || kit=setup/install_xpkm.py
python3 -B "$kit" --vault . --dry-run
python3 -B "$kit" --vault .
```

默认只向 `~/.agents/skills/xpkm/` 安装一份共享技能，登记本机默认库，并刷新目录、总览和全文索引。Codex 和 Cursor 共用这份技能。无需专用角色，助手也能直接完成检索、整理和维护。重开终端和 AI 会话后使用。安装器不改全局 `AGENTS.md`。

需要分工时可选装三个 Codex 角色，分别负责核验、整理和维护，写入 `~/.codex/agents/`。项目已经使用 OpenSpec 时，可单独选装桥接技能 `openspec-knowledge-bridge`，用来对照项目规格和个人经验。桥接技能不会安装 OpenSpec CLI 或初始化项目。

| 需要 | PowerShell | Bash / Python |
| --- | --- | --- |
| 只部署库内工具，保持用户环境 | `-SkipUser` | `--skip-user` |
| 安装技能，保留原默认库 | `-SkipEnvPersist` | `--skip-persist` |
| 选装 Codex 角色 | `-WithAgents` | `--with-agents` |
| 选装 OpenSpec 桥接技能 | `-WithOpenSpec` | `--with-openspec` |
| 显式指定技能目标，例如仅装到 Cursor | `-Clients cursor` | `--clients cursor` |
| 安装或更新官方示例 | `-WithExamples` | `--with-examples` |
| 本次跳过示例，保留已有文件 | `-WithoutExamples` | `--without-examples` |
| 检查将要更改的文件 | `-DryRun` | `--dry-run` |
| 接管旧版工具，保留模板、指南和默认库 | `-OverwriteTools` | `--overwrite-tools` |

`--clients` 只控制技能目录。`agents`、`codex`、`cursor` 分别对应 `~/.agents/skills/`、`~/.codex/skills/`、`~/.cursor/skills/`，可用逗号组合。常规安装省略此项即可。更新前用 `--dry-run` 检查旧副本的处理计划，详见[升级和恢复](troubleshooting.md#升级时保护本机修改)。如需从零安装前端，请保留一份原工程或完整 demo 作为资源来源。

## 选择排版与交互示例

首次交互安装可选择是否加入 `@example/`，默认跳过。选装后，从新版原工程或完整 demo 升级时会按 `setup/examples.json` 更新。仅在目标库运行自己的安装器无法取回新版内容。

从原工程或完整 demo 预演安装，确认路径后去掉 `--dry-run`。下面的命令保持用户级工具和默认库不变。

```bash
python -B setup/installers/install_xpkm.py --vault ../MyVault --with-examples --skip-user --dry-run
```

从根目录打开自动生成的 `@example/@INDEX.md`，先读 `00-guide.md`，再浏览七个示例。横幅、示意图和 Draw.io 图都随示例安装到 `@example/@attachments/`。升级保留库根 `@attachments/` 中的文件，其他笔记可以继续引用它们。官方同名笔记在更新前备份到 `@local/backups/`，已有冲突配图会保留。

把练习、改版和要改的配图副本放进 `@example/custom/`。安装和发布都跳过这个目录。运行 `lint --strict --check` 可以检查示例缺失、错误引用、偏离清单和个人文件放错位置等问题。

## 选择检索能力

首次在交互终端安装时，向导会按本机配置询问模型接入方式。可保留当前配置、只用离线检索、接入本机服务或指定可信远端。已有设备重选时加 `--interactive`，脚本部署时加 `--non-interactive`。各平台的搭建、命名、授权和验证见[模型服务的选择与接入](model-access.md)。

无需为 Obsidian CLI 额外做选择。没有阻断路径时，关联页读取可[自动发现已打开的桌面库](obsidian-cli.md)。有阻断路径时，XPKM 只查本机索引和 Markdown。

| 使用环境 | 首次准备 | 日常使用 |
| --- | --- | --- |
| 只有同步来的 Markdown | 无需建库 | `query "问题" --mode tree` |
| 本机有 SQLite FTS5 | `index --no-embed` | `query "问题" --mode fts` |
| 已配置可信的向量服务 | `doctor`，然后 `index --incremental` | `query "问题"` |

在库根运行 `python -B setup/tools/xpkm/xpkm.py --vault .` 并接上表中的参数。向量服务可用后增量建库即可补齐缺失向量。常用提问、写作与日记操作见[日常使用](usage.md)。
