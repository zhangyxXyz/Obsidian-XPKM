---
type: convention
status: current
created: 2026-12-12 11:55:53
updated: 2026-12-23
summary: XPKM 多设备飞牛同步与隐私隔离规程：所有本机独占状态收敛至唯一 @local 目录，配合 6 层 blocked_paths 硬阻断实现公私物理与逻辑双保险。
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

## 单目录排除策略

所有“本机独占、可随时重建或含单机敏感状态”的文件全部收敛进根目录唯一排除文件夹 **`@local/`**：

- `@local/wiki.db`（及 `-wal` / `-shm`）：本机 SQLite FTS5 与 2560 维向量数据库；
- `@local/config.yaml` 与 `@local/aliases.yaml`：本机专属 `blocked_paths` 覆盖与私人同义词；
- `@local/.machine-id` 与 `@local/.index.lock`：防误同步主机指纹与单写者并发锁；
- `@local/obsidian-state.json`：`XPKM Suite` 笔记光标滚动记忆与面板折叠状态（见 [ADR-002](../decisions/adr-002-obsidian-lightweight-suite.md)）。

### Obsidian `.obsidian/` 的两种同步模式

1. **模式 A（推荐 · 100% 零冲突）**：在飞牛按目录选择性同步时同时取消勾选 `@local/` 与 `.obsidian/`；新设备通过受同步的 `setup/obsidian/install-obsidian.{ps1,sh}` 一键初始化干净 `.obsidian/`。
2. **模式 B（连同插件一并同步）**：目录级仅排除 `@local/`，并在同步客户端文件忽略规则中加入 `workspace.json`、`workspace-mobile.json`、`workspaces.json`。

## 6 层 `blocked_paths` 全链路硬阻断

当办公设备在 `@local/config.yaml` 配置 `blocked_paths: ["life", "infra/home-lab"]`（参考 `@local/config.company-demo.yaml`）时，系统在 6 个层面同时执行零信任拦截：

1. **路径归一化防绕过**：解析软链/Junction（`resolve()`），统一斜杠并在 Windows NTFS 上执行大小写无关前缀匹配（`Life/` 同样命中 `life`）。
2. **索引自愈净化**：`build_meta` 校验 `machine_id` 与 `blocked_paths_hash`，一旦变更立即从 `wiki.db` 清除受控行。
3. **查询、读取与兜底拦截**：`FTS5`、`Vector`、Tier-0 `grep`、`--raw-only`、双向 1-hop 邻页与 `xpkm read` 全部硬拦截，显式访问受阻断前缀直接返回退出码 **`3`**。
4. **批处理与 `Home.md` 防覆写泄露**：若本机启用了 `blocked_paths` 且原同步 `Home.md` 含有受阻断 Brain 段落，`xpkm home --apply` 拒绝覆盖并告警。
5. **Obsidian `XPKM Suite` Fail-Closed 联动**：`local-config.ts` 解析异常时采取保守阻断；Home 看板、私人时间轴轨道与最近更新列表自动隐去受阻断目录。
6. **物理层双保险**：配合飞牛选择性同步直接取消勾选受控目录，实现“磁盘无文件 + 引擎硬阻断”。
