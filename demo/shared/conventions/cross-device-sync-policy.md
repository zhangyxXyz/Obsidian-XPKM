---
type: convention
status: current
created: 2026-12-12 11:55:53
updated: 2026-12-27 01:07:38
summary: 共享文章和附件，每台设备独立维护目录、总览和数据库。按设备设置文件排除和 blocked_paths。
tags:
  - shared
  - sync
  - privacy
  - security
aliases:
  - 同步策略
  - 隐私阻断规范
---

# 跨设备同步与 `blocked_paths` 隐私硬阻断策略

本策略适用于通过飞牛同步服务端（承载于 [nas-gateway.md](../../infra/home-lab/devices/nas-gateway.md)）或 Git 在多台桌面与移动设备间协同维护同一套 XPKM 知识库。目录规范基线见 [XPKM 知识库维护规范](../../meta/knowledge-conventions.md)，新机实操命令见 [新设备跨平台接入指南](../../setup/getting-started.md)。

## 本机数据与导航

各设备分别忽略 `@INDEX.md`、`/Home.md`、`_local` 和 `@local`。参考[本机同步模板](../../setup/syncthing.stignore)和[检索架构](../../setup/knowledge-architecture.md)。目录和主页可以用 `xpkm navigation --apply` 重建。需要在设备间保留的导读写入正文。`@local/` 保存以下内容。

- `@local/wiki.db`（及 `-wal` / `-shm`）：本机 SQLite FTS5 与 2560 维向量数据库；
- `@local/config.yaml` 与 `@local/aliases.yaml`：本机专属 `blocked_paths` 覆盖与私人同义词；
- `@local/.machine-id` 与 `@local/.index.lock`：防误同步主机指纹与单写者并发锁；
- `@local/obsidian-state.json`：`XPKM Suite` 笔记光标滚动记忆与面板折叠状态（见 [ADR-002](../decisions/adr-002-obsidian-lightweight-suite.md)）。

### Obsidian `.obsidian/` 的两种同步模式

1. 独立安装 Obsidian 配置的设备再排除 `.obsidian/`。
2. 共享插件和偏好的设备只额外排除 `.obsidian/` 下的 `workspace.json`、`workspace-mobile.json`、`workspaces.json`。

## 6 层 `blocked_paths` 全链路硬阻断

当办公设备在 `@local/config.yaml` 配置 `blocked_paths: ["life", "infra/home-lab"]`（参考 `@local/config.company-demo.yaml`）时，系统在 6 个层面同时执行零信任拦截：

1. **路径归一化防绕过**：解析软链/Junction（`resolve()`），统一斜杠并在 Windows NTFS 上执行大小写无关前缀匹配（`Life/` 同样命中 `life`）。
2. **本机导航和索引更新**。设置生效后，旧快照不再可信。生成目录与总览时只使用可见页面。下一次成功写入索引时，清理受阻页面及其分块、全文记录和链接。只读查询不会清除磁盘上的旧数据。
3. **查询、读取与兜底拦截**：`FTS5`、`Vector`、Tier-0 `grep`、`--raw-only`、双向 1-hop 邻页与 `xpkm read` 全部硬拦截，显式访问受阻断前缀直接返回退出码 **`3`**。
4. **批处理与 `Home.md` 防覆写泄露**：若本机启用了 `blocked_paths` 且原同步 `Home.md` 含有受阻断 Brain 段落，`xpkm home --apply` 拒绝覆盖并告警。
5. **Obsidian `XPKM Suite` Fail-Closed 联动**：`local-config.ts` 解析异常时采取保守阻断；Home 看板、私人时间轴轨道与最近更新列表自动隐去受阻断目录。
6. **同步范围**。首次同步前，在受限设备上排除受控目录及其附件。XPKM 的路径规则无法限制 Obsidian 原生搜索、其他软件或操作系统读取已有文件。其他可见笔记中复制的内容、历史备份和已有副本需要另行检查。
