---
type: sop
status: current
created: 2026-12-25
updated: 2026-12-25
summary: "用 fnos-cli 从 NAS 一次性下载知识库，保留目录与附件关系，在独立目录验证可读性。"
tags: [setup, nas, fnos]
---

# 从 NAS 按需取回知识库

适用于临时设备查几篇资料，或在新设备上恢复一份离线副本。先在本机完成 NAS 授权，核对可读取的共享目录和本机不能取回的范围。

## 找到正确的库根

先运行 `fnos-cli --help` 和 `fnos-cli file --help`，查看本机版本的路径参数和下载子命令。按 `fnos-cli file search --help` 在已授权目录中查找 `setup/tools/xpkm/xpkm.py` 或一篇已知笔记，用 `fnos-cli file ls --help` 核对父目录。

从候选位置逐级往上，找到同时有 `@config/`、`setup/` 和各知识域的那一层。1.0.3 起，`@INDEX.md` 和 `Home.md` 在本机生成，远端没有这两个文件也可恢复。

## 取回需要的部分

1. 建立独立的空目录，确认剩余空间。按本机帮助选择文件或目录下载，保留从库根开始的相对路径，避免把同名索引扁平复制到一起。
2. 只取一个主题时，带上可读正文引用的 `@attachments/` 文件及需要的 `@raw/` 原稿。抽查一张图片和一条跨页链接。只下载了部分材料时，其他目录链接可能无法打开。
3. 整库恢复时也要排除 `@local/`、阻断目录及不适合带到该设备的凭据。用本机的配置建立索引。不复用其他设备的数据库、缓存和工作区状态。

## 在本机验证

先在本机配置好允许访问的范围。在完整副本根目录运行下列命令，macOS 或 Linux 可将 `python` 换为 `python3`。核对 `navigation` 预演后再应用。

```shell
python -B setup/tools/xpkm/xpkm.py --vault . doctor --offline
python -B setup/tools/xpkm/xpkm.py --vault . navigation
python -B setup/tools/xpkm/xpkm.py --vault . navigation --apply
python -B setup/tools/xpkm/xpkm.py --vault . lint --strict --check
python -B setup/tools/xpkm/xpkm.py --vault . query "一个已知主题" --mode tree --no-sync
```

替换最后一行的关键词，核对命中页和原文。缺少工具时参考[新设备接入](getting-started.md)。需要模型检索时再按[本机模型方案](model-access.md)配置。一次下载不会开启持续同步。下次取回前先比较本地改动，冲突文件另存核对。
