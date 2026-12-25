# XPKM 配套工具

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
| 旧库首次升级工具，保留已有指南和模板 | `python -B setup/installers/install_xpkm.py --vault ../MyVault --overwrite-tools --dry-run` |

先核对目标和冲突，再移除 `--dry-run`。默认安装会设置用户级默认库。请勿将演示库注册为个人默认库。新库默认带工具、模板和指南，安装前端需显式选择 `--install-obsidian`。可选社区插件单独安装。

旧库首次升级前请先对比自定义脚本和技能。`--overwrite-tools` 会备份并替换冲突的工具文件，同时保留默认库设置。只更新库内副本时再加 `--skip-user`。之后常规更新可去掉 `--overwrite-tools`，按安装记录识别本地编辑。

- [新设备接入](guides/getting-started.md)包含 Windows、macOS、Linux 命令和本机隐私设置。
- [模型服务的选择与接入](guides/model-access.md)说明本机搭建、远端授权和回到 YAML 的方法。首次终端安装可按提示选择，已有设备可用 `--interactive`，批量安装可用 `--non-interactive --model-mode offline`。
- [Obsidian CLI 自动发现](guides/obsidian-cli.md)说明关联页读取与阻断策略。无需额外配置开关。
- [插图、阅读卡片与工作台命令](guides/workspace-tools.md)介绍 Draw.io、书影音、Canvas、CSV 和 Copilot 的使用条件。
- [从 NAS 按需取回知识库](guides/nas-retrieval.md)介绍如何定位库根，按原路径下载和离线核对。
- [日常使用](guides/usage.md)提供自然语言示例、检索参数和维护流程。
- [检索排查与升级恢复](guides/troubleshooting.md)解释冲突、备份和返回码。
- [核心技能](skills/xpkm/SKILL.md)按需选择查阅、写入、交接、整理或维护流程。[OpenSpec 桥接](skills/openspec-knowledge-bridge/SKILL.md)用于项目变更与长期经验对照。

## 可选示例

首次交互安装可选装 `@example/`。在原工程或完整 demo 运行 `python -B setup/installers/install_xpkm.py --vault ../MyVault --with-examples --skip-user --dry-run` 预演，去掉 `--dry-run` 生效。已选装的库后续升级自动更新，`--without-examples` 跳过一次且保留原文件。PowerShell 对应 `-WithExamples` 和 `-WithoutExamples`。

官方笔记统一维护在 `examples/@example/`，配图在其下的 `@attachments/`。组装器生成 demo 的对应文件与 `setup/examples.json`。升级保留目标库根目录的附件。个人示例保存在目标库 `@example/custom/`，安装和打包均跳过。详见[选择排版与交互示例](guides/getting-started.md#选择排版与交互示例)。

## 维护分发源

修改 `guides/`、`skills/`、`agents/`、`templates/`、`installers/` 或 `../engine/xpkm/` 后，在原工程执行 `python scripts/assemble_demo.py` 和 `python scripts/assemble_demo.py --check`。通用指南发布到目标库的 `setup/`。演示库的手写目录、工作台说明和个人库的独有指南单独维护。
