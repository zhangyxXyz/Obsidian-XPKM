# XPKM 配套工具

## 本机导航与检索

从 v1.0.3 起，已有 `@config/config.yaml` 的同步副本即使缺少导航页也能接入。安装或更新引擎及配套工具时，Setup 在目标设备依次运行 `navigation --apply` 和 `index --incremental --no-embed`。预演不写入。每个 `@INDEX.md` 只列直属子目录与同级文档，名称取文件夹名和正文 H1。旧手写目录替换前备份到 `@local/backups/navigation/`，自定义 `Home.md` 保持原样。需要保留的说明请写入普通笔记。

检测到 Syncthing 时，Setup 把 `@INDEX.md`、`/Home.md`、`@local` 和 `_local` 合并到该设备的忽略规则，也可在首次共享前使用 `--syncthing`。在每台设备单独设置。参见[完整模板](syncthing.stignore)。已有个人 Git 库会合并本机排除项，已跟踪的文件仍由 Git 管理。发布工程内保留经过编排的 Demo 入口，方便在线阅读和开箱使用。

在库内打开 [XPKM 知识库架构与检索设计](guides/knowledge-architecture.md)，了解快搜、全文检索、语义检索与离线降级。

## 用独立 Setup 从 GitHub 安装和更新

从[全部发布](https://github.com/zhangyxXyz/Obsidian-XPKM/releases)下载版本最高的 `xpkm-setup-*.zip`，解压后进入 `xpkm-setup/`。需要 Python 3.10+，不需要克隆仓库。请保留包内的 `engine/`，它是安装器自带的运行环境。以下示例均为预演。先核对路径和冲突，再去掉 `--dry-run` 执行。

```bash
# 新建个人库，安装四个非 Demo 组件
python -B setup/installers/install_xpkm.py --github --components personal --vault ../MyVault --init --dry-run

# 升级已有个人库，包含新增的指南和库内安装器
python -B setup/installers/install_xpkm.py --github --components personal --vault ../MyVault --dry-run

# 只升级插件，或组合升级主题和插件
python -B setup/installers/install_xpkm.py --github --components xpkm-suite --vault ../MyVault --dry-run
python -B setup/installers/install_xpkm.py --github --components xpkm,xpkm-suite --vault ../MyVault --dry-run

# 单独安装或更新 Demo
python -B setup/installers/install_xpkm.py --github --components xpkm-demo --vault ../Demo --dry-run

# 同时更新个人库和独立 Demo
python -B setup/installers/install_xpkm.py --github --components all --vault ../MyVault --demo-dir ../Demo --dry-run
```

| 组件 ID | GitHub 模式写入的位置 |
| --- | --- |
| `xpkm` | `.obsidian/themes/XPKM/` 的主题文件和封面 |
| `xpkm-suite` | `.obsidian/plugins/xpkm-suite/` 中的程序文件，保留 `data.json` |
| `xpkm-engine` | `setup/tools/xpkm/` 下的 CLI、MCP 和核心代码 |
| `xpkm-setup` | 库内安装器、私有运行环境、指南、技能和角色模板，补充缺少的笔记模板、字体与 CSS 片段 |
| `xpkm-demo` | 完整示例库，仅允许空目录或此前由 GitHub 模式安装的 Demo |

用逗号组合任意组件。只选 Demo 时，`--vault` 指向独立示例库。与其他组件一起选时，`--demo-dir` 和 `--vault` 必须互不包含。手工解压的 Demo 没有安装记录，请先选空目录。安装不更改本机默认库、用户级技能或已有 Obsidian 启用列表。首次安装后，在 Obsidian 设置中手动选择主题、启用插件。

PowerShell 可运行 `./setup/installers/install-xpkm.ps1 -GitHub -Components xpkm,xpkm-suite -VaultRoot ../MyVault -DryRun`，指定 Demo 用 `-DemoDir`。Bash 入口 `bash setup/installers/install-xpkm.sh` 接受相同的 Python 参数。

GitHub 模式必须指定 `--vault`。在最新解压目录更新 `xpkm-setup` 组件可获取安装器、技能和指南。已选装[官方示例](#可选示例)的库在这里另跑一次本地示例更新。最后在目标库根目录执行 `python -B setup/installers/install_xpkm.py --vault .` 完成本机安装。

## 让本机 AI 使用个人库

在个人库根目录运行[本机安装](guides/getting-started.md#同步后的库安装本机工具)，省略 `--github`。各平台都只用 `~/.config/xpkm/root` 保存默认库的绝对路径。Setup 默认将技能安装到 `~/.agents/skills/xpkm/`，并刷新本机目录、总览和全文索引。库内的 `setup/skills/` 和 `setup/agents/` 供各设备安装时取用。

本机安装省略 `--vault` 时只选择安装器所在的库。从库外运行独立安装器且未指定目标时，仅部署用户工具。检索 CLI 则优先用 `--vault`，其次读取默认库文件，文件不存在时才从脚本位置向上查找。默认路径失效时会报错，请在正确的库根重新登记。

全局约定集中在 `~/.agents/AGENTS.md`。DeepSeek Harness 默认直接读取。Codex 和 Antigravity 在各自的配置目录里引用它，Cursor 可在 User Rules 中自行引用。技能通过客户端原生目录发现，专属安装也会写入完整文件。若 DeepSeek Harness 的 `DSH_AGENTS_HOME` 指向其他目录，Setup 还会将完整技能安装到 `DSH_HOME/skills/`。`--skip-persist` 只保留原默认库，跳过指令需加 `--skip-rules`。详见[本机目录与安装范围](guides/getting-started.md#本机技能和全局提示)。

| 需要 | 本机安装选项 | 安装结果 |
| --- | --- | --- |
| 查笔记、写作、整理和维护 | 无需额外参数 | 助手按[共享技能](skills/xpkm/SKILL.md)中的工作流完成 |
| 在 Codex 中按角色分工 | `--with-agents` | 仅在已有 Codex 配置目录下安装核验、整理、维护三个角色，默认路径为 `~/.codex/agents/` |
| 项目已使用 OpenSpec，需要对照规格与个人经验 | `--with-openspec` | [桥接技能](skills/openspec-knowledge-bridge/SKILL.md)跟随 `xpkm` 的安装位置，默认在 `~/.agents/skills/openspec-knowledge-bridge/`，不装 OpenSpec CLI，也不初始化项目 |

两个选项可单独使用，也可组合。常规更新保留已安装的角色、桥接技能和客户端副本。仅在客户端需要专属路径时用 `--clients` 显式指定技能目标。安装器会检查已有规则及共享引用，避免重复追加。更新前用 `--dry-run` 核对变更，详见[升级与恢复](guides/troubleshooting.md#升级时保护本机修改)。

### 更新规则与恢复

- Setup 查询正式发布，按每个 ZIP 自己的版本号比较单发包与全量包，拒绝降级。它只下载选中的 ZIP 和校验文件，先核验 SHA-256，再检查目标。匿名 API 限流时会尝试使用标准安装位置已登录的 GitHub CLI 查询列表，未登录可稍后重试。
- GitHub 模式保留笔记、现有模板、插件设置、`@config/` 和 `@local/` 中的个人配置。主题和插件安装在 `.obsidian/` 下。未登记的工具文件与发布包冲突时，用 `--overwrite-tools` 可在备份后替换。遇到被本地改过的受管代码或主题 CSS，整批更新仍会暂停。先对比并另存改动。
- `@local/backups/github-components.json` 记录已安装版本，`install-state.json` 记录文件校验值。替换前的副本与恢复清单在 `@local/backups/install-*/`。发生写入错误时安装器会尝试回滚。请保留这些记录并提前备份个人库。

## 从源码或完整 Demo 离线安装

以下使用本地资源。`--install-obsidian` 需要完整仓库或完整 Demo 中的主题与插件。独立 Setup 请使用上面的 `--github` 方式安装前端。

在仓库根目录用 Python 3.10+ 试查 demo。无需安装 Obsidian、建库或启动模型服务。

```bash
python -B engine/xpkm/xpkm.py --vault demo query "Lumen 反射" --mode tree --top-k 2
python -B engine/xpkm/xpkm.py --vault demo directories
```

## 选一条接入路径

| 目标 | 在原工程根目录执行 |
| --- | --- |
| 体验完整工作台 | 用 Obsidian 打开 `demo/` |
| 创建自己的空白库，同时预览 Obsidian 安装 | `python -B setup/installers/install_xpkm.py --vault ../MyVault --init --install-obsidian --dry-run` |
| 只更新已有库内的工具和指南 | `python -B setup/installers/install_xpkm.py --vault ../MyVault --skip-user --dry-run` |
| 更新库和本机技能，保留当前默认库 | `python -B setup/installers/install_xpkm.py --vault ../MyVault --skip-persist --dry-run` |
| 备份并替换冲突的工具，保留已有指南和模板 | `python -B setup/installers/install_xpkm.py --vault ../MyVault --overwrite-tools --dry-run` |

先核对目标和冲突，再移除 `--dry-run`。默认安装会设置用户级默认库。请勿将演示库注册为个人默认库。新库默认带工具、模板和指南，安装前端需显式选择 `--install-obsidian`。可选社区插件单独安装。

替换前请先对比自定义脚本和技能。`--overwrite-tools` 会备份并替换冲突的工具文件，同时保留默认库设置。只更新库内副本时再加 `--skip-user`。常规更新省略 `--overwrite-tools`，按安装记录识别本地编辑。

- [新设备接入](guides/getting-started.md)包含 Windows、macOS、Linux 命令和本机隐私设置。
- [模型服务的选择与接入](guides/model-access.md)说明本机搭建、远端授权和回到 YAML 的方法。首次终端安装可按提示选择，已有设备可用 `--interactive`，批量安装可用 `--non-interactive --model-mode offline`。
- [Obsidian CLI 自动发现](guides/obsidian-cli.md)说明关联页读取与阻断策略。无需额外配置开关。
- [插图、阅读卡片与工作台命令](guides/workspace-tools.md)介绍 Draw.io、书影音、Canvas、CSV 和 Copilot 的使用条件。
- [从 NAS 按需取回知识库](guides/nas-retrieval.md)介绍如何定位库根，按原路径下载和离线核对。
- [日常使用](guides/usage.md)提供自然语言示例、检索参数和维护流程。
- [检索排查与升级恢复](guides/troubleshooting.md)解释冲突、备份和返回码。

## 可选示例

首次交互安装可选装 `@example/`。已选装的库在使用新版示例源本地升级时自动更新。GitHub 组件升级和目标库内的安装器不会取回新版示例。请在最新 Setup 解压包、原工程或完整 demo 根目录单独预演，确认示例及库内工具变更后去掉 `--dry-run`。

```bash
python -B setup/installers/install_xpkm.py --vault ../MyVault --with-examples --skip-user --dry-run
```

`--without-examples` 跳过一次且保留原文件。PowerShell 对应 `-WithExamples` 和 `-WithoutExamples`。

官方笔记统一维护在 `examples/@example/`，`00-guide.md` 是示例说明，`@INDEX.md` 在本机生成。配图在其下的 `@attachments/`。组装器生成 demo 的对应文件与 `setup/examples.json`。升级保留目标库根目录的附件。个人示例保存在目标库 `@example/custom/`，安装和打包均跳过。详见[选择排版与交互示例](guides/getting-started.md#选择排版与交互示例)。

## 维护分发源

修改 `guides/`、`skills/`、`agents/`、`templates/`、`installers/` 或 `../engine/xpkm/` 后，在原工程执行 `python scripts/assemble_demo.py` 和 `python scripts/assemble_demo.py --check`。通用指南发布到目标库的 `setup/`。演示库和个人库按相同规则重建目录。工作台说明和个人库独有指南作为普通笔记单独维护。
