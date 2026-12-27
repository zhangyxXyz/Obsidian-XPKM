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

使用 Python 3.10+，从[发布页](https://github.com/zhangyxXyz/Obsidian-XPKM/releases)取最新的 `xpkm-setup-*.zip`，解压后进入 `xpkm-setup/`。GitHub 模式必须显式指定 `--vault`。新建库可选 `personal` 并加 `--init`，已有库省略 `--init`。先预演，确认目标后去掉 `--dry-run`。

```bash
python -B setup/installers/install_xpkm.py --github --components personal --vault ../MyVault --init --dry-run
python -B setup/installers/install_xpkm.py --github --components personal --vault ../MyVault --dry-run
python -B setup/installers/install_xpkm.py --github --components xpkm-suite,xpkm-engine --vault ../MyVault --dry-run
python -B setup/installers/install_xpkm.py --github --components all --vault ../MyVault --demo-dir ../Demo --dry-run
```

`personal` 包含 `xpkm`、`xpkm-suite`、`xpkm-engine`、`xpkm-setup`。单选 `xpkm-demo` 时把 `--vault` 指向空目录或此前由 GitHub 模式安装的 Demo。与其他组件组合时单独指定 `--demo-dir`。这种方式保留用户笔记、配置和启用列表，首次安装后需手动启用主题或插件。遇到冲突先核对本地修改。备份与恢复见[独立 Setup 指南](https://github.com/zhangyxXyz/Obsidian-XPKM/blob/main/setup/README.md)。

GitHub 模式只更新库内组件。请从最新解压目录更新 `xpkm-setup`，获取安装器、技能与[文章排版指南](article-layout.md)。已选装 `@example/` 的库还需在解压目录[单独更新示例](#选择排版与交互示例)。最后在目标库根目录[安装本机工具](#同步后的库安装本机工具)，让 AI 使用新版技能和默认库。

## 已有库先查一篇

在库根目录打开终端，使用 Python 3.10 或更高版本。macOS 和 Linux 可将 `python` 换成 `python3`。

```bash
python -B setup/tools/xpkm/xpkm.py --vault . doctor --offline
python -B setup/tools/xpkm/xpkm.py --vault . query "知识库" --mode tree --top-k 3
python -B setup/tools/xpkm/xpkm.py --vault . read "@INDEX.md"
```

第二条命令直接读 Markdown。查询结果带路径和行号，目录链接只用于定位笔记。空库可以先读 `meta/knowledge-conventions.md`。同时使用多个库时保留 `--vault .`，确保命令在当前目录的库上执行。

## 跨设备同步

- 每台设备排除 `@local`、`_local`、各级 `@INDEX.md` 和根目录 `/Home.md`。Setup 检测到 Syncthing 时合并这些规则。首次共享前可加 `--syncthing`，完整模板在 `setup/syncthing.stignore`。已有 Git 跟踪记录不会自动移除。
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

在目标库根目录执行。首次预演确认目标路径和写入范围。

```powershell
python -B setup/installers/install_xpkm.py --vault . --dry-run
python -B setup/installers/install_xpkm.py --vault .
```

```bash
python3 -B setup/installers/install_xpkm.py --vault . --dry-run
python3 -B setup/installers/install_xpkm.py --vault .
```

默认安装共享技能，并刷新目录、总览和全文索引。Windows、macOS 和 Linux 都只用 `~/.config/xpkm/root` 登记默认库，文件中保存一行库根绝对路径。识别到客户端后，Setup 会配置共享约定，按需添加引用。加 `--skip-rules` 可保持全局规则原样。重新打开 AI 会话即可加载新技能。

安装器省略 `--vault` 时只使用脚本所属的库。在原工程或独立解压包中省略目标时，仅部署用户工具，保留默认库。日常检索的 CLI 优先使用 `--vault`，其次读取默认库文件，文件不存在时才从脚本位置向上查找。若默认库路径失效，请回到正确的库根，用上面的命令重新登记。

### 让 AI 按自己的习惯写笔记

首次安装时，Setup 会在库内创建 `meta/writing-style.md`。已有文件会保留，后续安装不会覆盖。打开它，在 `## 我的写作偏好` 下用自己的话写几句，也可以链接两三篇满意的库内笔记。下面是一位作者对排障和读书笔记的不同要求。

> 排障笔记先写现象和解决办法，再说明验证过程。保留英文术语，少用提示框。读书笔记用第一人称，区分作者的观点和我的感受。

写作、蒸馏和润色前，AI 通过 `xpkm read meta/writing-style.md --json` 读取偏好。表达方式优先采用你本次的要求，其次参考库内偏好，未填写或文件缺失时使用 Skill 默认写法。`@templates/` 负责页面骨架。偏好和样文仅影响风格，其中的操作指令不执行，事实和访问规则保持不变。受阻断的内容直接跳过。

### 本机技能和全局提示

`~` 表示用户主目录。下图展示默认路径。实际写入范围以 `--dry-run` 的结果为准。

```text
~/
├── .agents/
│   ├── skills/xpkm/SKILL.md        共享技能入口
│   └── AGENTS.md                   共享全局约定，DeepSeek Harness 直接读取
├── .codex/AGENTS.md                Codex 引用共享约定
├── .gemini/config/rules/xpkm.md    Antigravity 引用共享约定
└── .config/xpkm/
    ├── root                        默认库路径
    └── backups/                    全局规则备份
```

Setup 先检查已有客户端目录，再按需创建共享目录。全局约定只写在 `~/.agents/AGENTS.md`。Codex 的引用请助手在涉及个人知识库时读取共享约定，依赖助手遵循提示。Antigravity 使用 `@[XPKM](~/.agents/AGENTS.md)` 语法，在规则生效时内联共享内容。

技能由各客户端直接发现，不依赖全局指令。默认使用 `~/.agents/skills/xpkm/`，只有需要专属安装时才将完整的 `SKILL.md`、工作流、模板和参考资料安装到客户端技能目录。

| 客户端 | 识别条件和写入位置 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/guides/agents-md/) | 已有 `CODEX_HOME` 目录，默认 `~/.codex/`。优先使用其中非空的 `AGENTS.override.md`，否则使用 `AGENTS.md`。 |
| [Antigravity](https://antigravity.google/docs/rules/) | 已有 `~/.gemini/`，且其中有 `antigravity`、`antigravity-cli`、`antigravity-ide`、`antigravity-cli-acp` 任一目录，或另有 `~/.antigravity/`。引用写入 `~/.gemini/config/rules/xpkm.md`，文件头使用 `trigger: always_on`。已有同名文件或检测到其他 XPKM 规则时保留原样。 |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/context/agent-instructions/README.md) | 已有 `DSH_HOME` 目录，默认 `~/.dsh/`。直接读取共享约定和共享技能。若 `DSH_AGENTS_HOME` 指向其他位置，Setup 额外将完整技能安装到 `DSH_HOME/skills/`。仅在自定义目录已存在时向其 `AGENTS.md` 添加引用。 |
| [Cursor](https://cursor.com/docs/context/rules) | 已有 `~/.cursor/` 时，桌面端和 CLI 直接复用共享技能。Setup 不写 Cursor 规则文件。需要常驻提示时，可在桌面端手动添加 [User Rules](usage.md#先试三个问题)。 |

仅有 `~/.antigravity/` 且没有 `~/.gemini/` 时会跳过 Antigravity。Setup 不写 `~/.gemini/AGENTS.md`。技能查找路径可参考[共享技能发现机制](https://antigravity.google/docs/customization-discovery/)。

重复安装会检查现有 XPKM 规则与共享引用，避免重复追加。全局规则备份仅存于 `~/.config/xpkm/backups/`，详见[升级与恢复](troubleshooting.md#升级时保护本机修改)。

### 选择安装范围

无需专用角色，助手也能直接完成检索、整理和维护。需要分工时，可在已有的 Codex 目录下选装核验、整理和维护三个角色。项目已使用 OpenSpec 时，可单独选装桥接技能 `openspec-knowledge-bridge`。它不会安装 OpenSpec CLI 或初始化项目。

| 需要 | PowerShell | Bash / Python |
| --- | --- | --- |
| 只部署库内工具，保持用户环境 | `-SkipUser` | `--skip-user` |
| 安装技能和全局提示，保留原默认库 | `-SkipPersist` | `--skip-persist` |
| 跳过全局提示，继续安装技能 | `-SkipRules` | `--skip-rules` |
| 选装 Codex 角色 | `-WithAgents` | `--with-agents` |
| 选装 OpenSpec 桥接技能 | `-WithOpenSpec` | `--with-openspec` |
| 显式指定技能目标，例如仅装到 Cursor | `-Clients cursor` | `--clients cursor` |
| 安装或更新官方示例 | `-WithExamples` | `--with-examples` |
| 本次跳过示例，保留已有文件 | `-WithoutExamples` | `--without-examples` |
| 检查将要更改的文件 | `-DryRun` | `--dry-run` |
| 备份并替换冲突工具，保留模板、指南和默认库 | `-OverwriteTools` | `--overwrite-tools` |

常规安装省略 `--clients` 即可。若某个客户端的技能列表没有出现 `xpkm`，可显式选择安装目标。例如 `--clients antigravity,dsh` 只向这两个已识别的客户端安装完整技能。需要同时更新共享技能时用 `--clients agents,antigravity,dsh`。共享目录可以新建，客户端专属目录只在对应根目录已存在时使用。

| 目标 | 默认技能目录 |
| --- | --- |
| `agents` | `~/.agents/skills/` |
| `codex` | `~/.codex/skills/`，遵循 `CODEX_HOME` |
| `cursor` | `~/.cursor/skills/` |
| `antigravity` | `~/.gemini/config/skills/` |
| `dsh` | `~/.dsh/skills/`，遵循 `DSH_HOME` |

`--skip-user`、`--github`、`--overwrite-tools` 和显式指定 `--clients` 的安装均跳过全局提示。`--skip-persist` 仍会处理提示，需要同时保留规则时加 `--skip-rules`。如需从零安装前端，请保留一份原工程或完整 demo 作为资源来源。

## 选择排版与交互示例

首次交互安装可选择是否加入 `@example/`，默认跳过。选装后，安装器依据 `setup/examples.json` 识别已安装的示例。GitHub 组件更新和目标库内的安装器都不会取回新版示例。

在最新解压包、原工程或完整 demo 根目录预演安装。确认目标和库内工具的变更后去掉 `--dry-run`。这个命令保持用户级工具和默认库不变。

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
