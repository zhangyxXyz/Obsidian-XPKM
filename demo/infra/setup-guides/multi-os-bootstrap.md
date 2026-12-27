---
type: sop
status: current
created: 2026-11-28 10:50:07
updated: 2026-12-24 00:12:36
summary: Windows、macOS 与 Linux 开发工作站基础软件栈、用户级环境变量与 SSH 配置标准化初始化清单。
tags:
  - infra
  - bootstrap
  - cross-platform
aliases:
  - 装机初始化
  - 多平台开发环境
---

# 多平台工作站标准化初始化清单

为新开发机建立统一、无硬编码路径约束的命令行与知识库运行基线。完成系统基础组件安装后，继续按 [新设备跨平台接入指南](../../setup/getting-started.md) 接入 XPKM 知识库。

## 一、基础运行时要求

| 组件 | 最低版本 | 用途与校验命令 |
| --- | --- | --- |
| Python | `3.10+`（含 `sqlite3` FTS5 扩展） | 运行 `xpkm.py` 零第三方依赖核心引擎：`python3 -c "import sqlite3; print(sqlite3.sqlite_version)"` |
| Git | `2.40+` | 代码仓协同与行尾换行符保护（设置 `core.autocrlf=false` 交由编辑器与 `xpkm` 保留原文件 EOL） |
| Node.js（可选） | `22+` | 仅二次构建 `XPKM Suite` 插件源码或运行单测时需要；日常使用 Obsidian 现成构建产物无需安装 |

## 二、用户目录与 SSH 别名约定

- Windows 的 SSH 配置保存在 `%USERPROFILE%\.ssh\config`，macOS 和 Linux 使用 `~/.ssh/config`。
- XPKM 在三个平台都用 `~/.config/xpkm/root` 保存默认库路径。临时查询其他库时显式传入 `--vault`。
- SSH `Host` 别名统一与设备页短名对齐（`nsc-compute` → `172.29.40.10`、`nas-gateway` → `172.29.40.20`），外网漫游时借助 [Headscale 异地组网](headscale-derp-组网指南.md) 无感复用同一套别名。
