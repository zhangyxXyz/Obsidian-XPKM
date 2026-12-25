---
type: note
status: current
created: 2026-12-25
updated: 2026-12-25
summary: "了解 XPKM 何时自动补充 Obsidian 原生双向链接、受限设备如何跳过原生调用，以及各平台如何检查 CLI 注册。"
tags: [setup, xpkm, obsidian]
aliases: [Obsidian 原生 CLI, 原生双向链接]
---

# Obsidian 原生 CLI 的自动发现

平时照常提问即可。普通检索和 `query --mode tree` 都不需要桌面端。需要核对关联页时，Skill 可以使用原有的 `read --neighbors`。XPKM 先查本机链接，必要时从已打开的 Obsidian 补充出链和反向链接，包括桌面端解析出的双链。

## 有阻断目录的设备

只要当前库生效的 `vault.blocked_paths` 非空，XPKM 就跳过原生 CLI 的发现、探测和查询。即使目标笔记本身可以读取，它的反向链接也可能来自受限目录。此时继续由本机索引或 Markdown 解析器检查权限并查找关联页。

[原生 CLI](https://obsidian.md/help/cli) 的 `search` 可限定一个目录，`backlinks` 的 `path` 只指定目标文件。它们没有统一执行 XPKM 阻断列表的机制。独立启动的 Obsidian、第三方插件和手工运行的 CLI 不受这层保护。需要物理隔离时，请在同步客户端排除敏感目录，同时保留 XPKM 本机阻断配置。

## 未设置阻断时

XPKM 检查系统 `PATH`、进程和已打开库的登记信息，再用该库的 ID 核对真实路径。未找到程序、库没打开、路径不匹配、命令失败或超时时，继续使用本地结果。不会向桌面端发送全文查询，不通过原生命令写入笔记。

想启用原生补充时，在 Obsidian 的「设置 → 通用」启用命令行界面，按提示注册，重开终端。可按[官方安装说明](https://obsidian.md/help/cli)检查对应平台。

| 平台 | 注册后检查 |
| --- | --- |
| Windows | `Get-Command obsidian` 应找到安装目录的 `Obsidian.com` |
| macOS | `command -v obsidian`，检查 `/usr/local/bin/obsidian` 是否指向应用内的 CLI |
| Linux | `command -v obsidian`，确认 `~/.local/bin` 已在 `PATH` 中 |

## 检查是否生效

在库根执行，macOS 与 Linux 可以把 `python` 换为 `python3`。

```bash
python -B setup/tools/xpkm/xpkm.py --vault . read "setup/usage.md" --neighbors --json
```

`obsidian_links: true` 表示本次已合并原生结果。已有 20 条关联页、目标为隔离素材或未接入桌面端时，仍会返回本地结果。`doctor` 的 `obsidian_cli` 项可帮助排查；它也会按当前配置探测模型。`doctor --offline` 跳过这两类探测。
