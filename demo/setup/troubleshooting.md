---
type: sop
status: current
created: 2026-12-25
updated: 2026-12-27
summary: "诊断查错库、模型不可用、目录断链与安装冲突，核对本机状态并恢复升级前文件。"
tags: [setup, xpkm, troubleshooting]
aliases: [升级和回滚, 离线自检]
---

# 检索排查与升级恢复

## 先确认在查哪个库

在目标库根运行。macOS 和 Linux 可将 `python` 替换为 `python3`。

```bash
python -B setup/tools/xpkm/xpkm.py --vault . status
python -B setup/tools/xpkm/xpkm.py --vault . doctor --offline
python -B setup/tools/xpkm/xpkm.py --vault . query "知识库" --mode tree --top-k 2
```

`status` 显示实际路径、数据库可信状态和待补向量数。要核对默认库，另跑一次 `python -B setup/tools/xpkm/xpkm.py status`。CLI 优先采用显式 `--vault`，其次读取 `~/.config/xpkm/root`，只有文件不存在时才从脚本位置向上查找。各平台查库均不读取环境变量或注册表。

默认文件需包含一行库根绝对路径，目标目录需有 `@config/config.yaml`。文件损坏、目录失效或缺少配置时，CLI 会报错并停止。迁移后在新库根目录[重新登记默认库](getting-started.md#同步后的库安装本机工具)，再对照两次 `status` 的库路径。临时指定配置或索引目录请用 `--config-dir` 或 `--local-dir`。分享诊断结果前，删去本机路径、受限范围和私有配置。

## 按症状处理

| 症状 | 先做什么 | 后续 |
| --- | --- | --- |
| 同名技能出现多次 | 在个人库运行[本机安装预演](getting-started.md#同步后的库安装本机工具)，省略 `--clients` | 核对准备清理的副本，保留有不同内容的版本，完成后重开 AI 会话 |
| 没有自动提示查库 | 核对 `~/.agents/AGENTS.md` 的 XPKM 段落，用 `--dry-run` 查看[已识别的客户端和引用位置](getting-started.md#本机技能和全局提示) | 首次启动客户端后重跑本机安装，重开 AI 会话。Cursor 可手动设置 [User Rules](usage.md#先试三个问题) |
| 有全局提示却找不到技能 | 核对客户端技能列表和[安装目录](getting-started.md#选择安装范围)，全局提示只引用共享约定 | 需要专属技能时，用 `--clients` 选择目标安装完整技能。改过 `DSH_AGENTS_HOME` 时检查 `DSH_HOME/skills/xpkm/` |
| 找不到 Codex 专用角色 | 直接用 `xpkm` 技能检索、写作和维护 | 需要分工时确认 `CODEX_HOME` 目录已存在，默认是 `~/.codex/`，再加 `--with-agents` 安装 |
| 模型离线或向量待补 | 直接用 `query "问题" --mode tree` | 有 FTS5 时可先 `index --no-embed`，服务恢复后 `index --incremental` |
| 修改 YAML 后仍连接旧服务 | 检查 `status` 中的 `models` 和本机 `@local/models.json` | [重新选择服务](model-access.md)，或用 `--model-mode config` 恢复 YAML |
| 原生链接未出现 | 检查 `blocked_paths` 和桌面端是否打开目标库 | [核对自动发现条件](obsidian-cli.md)，保留已有隐私规则 |
| 只有目录提示，没有正文命中 | 沿目录链接用 `read` 打开笔记，改用正文术语或别名再查 | 目录名和链接文字只能用于定位 |
| 目录缺项、标题不符或含旧说明 | 先核对实际文件和正文 H1，再运行 `directories` 预演 | 按需将旧说明存入普通笔记。执行 `directories --apply` 和 `lint --strict --check` |
| 原有链接失效或有两个同名目录页 | 对照旧 `INDEX.md`、`@INDEX.md` 和同步冲突副本 | 将独有知识合并到普通笔记，修链并重建目录后再次体检 |
| 找不到日记 | 核对日期、轨道目录和分期设置 | 使用 `--type diary`，按月存放时可加 `--domain work/diary/2026-12` |
| 权限拒绝或本机配置解析错误 | 停止访问相关范围，检查本机授权和 YAML | 保留原阻断设置，不能借另一个库或直接扫描绕过 |
| 多台设备报数据库归属不一致 | 停止同步 `@local/`，保留本机配置和备份 | 先用 `--mode tree`，再在本机重新建索引 |

退出码 `0` 表示正常执行，结果仍可能为空。`1` 表示体检发现错误，`2` 检查参数或配置，`3` 属于访问阻断，`4` 检查锁、数据库扩展或强制使用的模型。需要检查模型连通性时单独执行 `doctor`。

## 升级时保护本机修改

1. 从可信的原工程或完整示例包运行[安装预演](getting-started.md)，核对目标目录。只更新库内工具时加 `--skip-user`。只安装用户工具时可从已同步的库内运行。
2. `ADD` 表示新增，`UPDATE` 表示更新，`KEEP` 表示保留，`RETIRE` 表示备份后移除。默认更新只清理可确认与共享技能等价且未改动的客户端副本。遇到 `CONFLICT` 时先比较差异。需要保留两份修改时先手工合并，在副本验证。
3. 旧版没有安装记录时，先用 `--overwrite-tools --dry-run` 核对范围。确认后去掉 `--dry-run`，备份并更新所选工具。已安装的 Codex 角色和唯一一份 OpenSpec 桥接技能不会因省略选装参数而卸载。已有的指南、模板和默认库保持原样。PowerShell 对应 `-OverwriteTools`。若工具有定制内容，请先合并。另一个互斥选项 `--overwrite` 连定制模板和指南也会替换。
4. 全局规则备份只在 `~/.config/xpkm/backups/`，不会写入知识库。已有 XPKM 提示和手工修改会保留。`--skip-rules` 仅跳过本次写入。要撤下某个客户端的引用，先对照备份，确认后只移除 `<!-- xpkm:begin -->` 到 `<!-- xpkm:end -->` 的受管段落。若 `~/.gemini/config/rules/xpkm.md` 是 Setup 新建且未改过的专用文件，可单独移除。其他客户端仍在使用时保留共享约定。
5. 其他文件的备份见安装器打印的 `@local/backups/install-…/manifest.json`。其中 `destination` 是安装位置，`original` 对应备份文件名。恢复前先保存安装后的新编辑，按清单逐个还原。没有原件的新增文件先确认用途。不要把备份目录同步给其他设备。
6. 重新运行 `doctor --offline` 和一次实际查询。若切换过默认库，回到原库重新登记默认路径。桌面端更新插件后重新加载插件。

日常查阅与记录方式见[使用手册](usage.md)。
