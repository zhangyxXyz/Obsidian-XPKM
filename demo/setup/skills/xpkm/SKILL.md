---
name: xpkm
description: XPKM（Personal Knowledge Manager）统一个人知识库核心技能。触发场景：检索个人知识（query/搜索/查设备/查SOP）、消化外部素材（ingest/剪藏/整理URL或文档）、沉淀会话结论（capture/保存经验/归档决策）、跨页综合总结（summary/专题汇总）、以及知识库维护（lint/fix/rename/home/index/doctor/migrate）。
---

# XPKM — 个人知识库核心技能

> **唯一事实来源**：库内可读 Markdown 正文（英文目录骨架 + 中英混合页面 slug + 标准相对 `.md` 链接）。  
> **派生与索引层**：`Home.md` 与 `@local/wiki.db`（FTS5 + 2560 维 Embedding + `d3-nano` 精排 + 双向 1-hop 图谱）均可随时确定性重建。

## 一、安全红线（`blocked_paths` 物理 + 逻辑硬约束）

1. **严禁绕过 `xpkm.py` 直扫隐私目录**：本机 `@local/config.yaml` 可能配置 `vault.blocked_paths`（如公司机阻断 `["life", "infra/home-lab"]`，个人机阻断 `["work"]`）。**Agent 与子代理严禁用 `rg`、`grep`、`Get-ChildItem` 或 `read_file` 直接扫描/读取被 `xpkm` 返回 exit code `3` 拒绝的路径**。
2. **禁止间接泄露**：
   - 私人或敏感项目同义词仅写入本机 `@local/aliases.yaml`（绝不写入共享 `@config/aliases.yaml`）；
   - `@logs/log.md` 仅记录重大结构与决策变更，禁写被阻断目录明细；
   - 若本机启用了 `blocked_paths` 且原同步 `Home.md` 含有被阻断 Brain 段落，`xpkm home --apply` 会自动拒绝覆盖（exit code `3`），请勿强行手改抹除。
3. **`@local/` 单目录隔离**：所有本机独占状态（`wiki.db`、`@local/config.yaml`、`@local/aliases.yaml`、`.machine-id`、`.index.lock`、`backups/`、`obsidian-state.json`）统一收敛于 `<XPKM_ROOT>/@local/`，飞牛同步或 Git 仅需排除 `@local/`。

## 二、知识库定位与 CLI 调用

按 4 级优先级自动定位 `<XPKM_ROOT>`（不兼容旧 `XCONTEXT_ROOT`）：
1. CLI 显式 `--vault <path>`
2. 进程环境变量 `XPKM_ROOT`
3. 桌面兜底：Windows 用户级环境变量 `XPKM_ROOT`；macOS / Linux `~/.config/xpkm/root`
4. 脚本所在路径向上自动探测（`<XPKM_ROOT>/setup/tools/xpkm/xpkm.py`）

```bash
# Windows 用 python，macOS / Linux 用 python3
python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" <command> [args] --json
```

> **统一退出码**：`0` 正常 · `1` `lint`/`doctor` 发现 error · `2` 参数/配置/入口缺失 · `3` 命中 `blocked_paths` 拒绝 · `4` 锁超时或强制依赖不可用。

## 三、自然语言意图路由（不单设 `commands/`，按需加载对应 workflow）

| 用户自然语言意图 | 触发模式 | 必读 Workflow |
| --- | --- | --- |
| 查阅个人设备、网络、云资源、既有 SOP/经验 | **查询（`query`）** | [workflows/query.md](workflows/query.md) |
| 把 URL、外部文档、旧笔记、文件消化整理入库 | **外部消化（`ingest`）** | [workflows/write.md](workflows/write.md) |
| 把当前对话排障结论、新方案、决策沉淀入库 | **对话沉淀（`capture`）** | [workflows/write.md](workflows/write.md) |
| 跨多篇已有知识页做专题对比、全景综合或导读 | **跨页综合（`summary`）** | [workflows/write.md](workflows/write.md) |
| 断链体检、机械修复、改名搬迁、刷新索引/主页 | **维护体检（`maintain`）** | [workflows/maintain.md](workflows/maintain.md) |

单一明确的维护动作可直接执行 CLI，无需预载完整 workflow：
- 增量更新索引：`xpkm index --incremental`
- 全链路自检：`xpkm doctor`
- 确定性体检：`xpkm lint [--strict] --check`
- 刷新派生主页：`xpkm home --apply`

## 四、`xpkm.py` 13 命令速查

| 命令 | 核心用途与安全默认 |
| --- | --- |
| `init` | 幂等补齐骨架、`@config/`、6 个 Brain、`@local/` 与 `.machine-id` |
| `index` | 建库 / `--incremental` 快检增量与补齐 `pending_vectors` / `--no-embed` 纯 FTS5 |
| `query` | 四档降级混合检索（`FTS5` + `Vector` + `RRF` + `d3-nano` + 1-hop 邻页）；默认过滤 `type: timeline`（查待办传 `--type timeline`）；`--raw-only` 隔离搜 `@raw/` |
| `read` | 受 `blocked_paths` 保护的按行读取（`--lines a-b`、`--neighbors`、`--raw`）并附带 `status`/过期告警 |
| `clip` | 静态 HTTP(S)（`5 MiB`/`20s`）或本地文件去重剪藏至 `@raw/`，自动标 `untrusted: true` |
| `lint` | 11 项体检（断链含资源、跨/同文件 GFM 锚点、未索引页、同步冲突、硬编码路径、过期、孤儿页、slug、未转换 wikilink，及 `strict` 4 层深度与 Hub 漏链） |
| `fix` | 默认 `--dry-run`；白名单机械修复（行尾空白、EOF 换行、反斜杠链接、多余空行），保留原 CRLF/LF |
| `rename` | 默认 `--dry-run`；移动单页 / `--with-children` Hub / `--from-domain --to-domain`，重写全库入链、重算自身出链与资源路径并生成 `@local/backups/` 回滚清单 |
| `migrate` | 默认 `--dry-run`；副本迁移、噪声排除、`[[wikilink]]`/`![[embed]]` 转相对链接、旧 `ad-icon`/`ad-flex` 转原生 Callout |
| `home` | 生成或校验根目录纯文本 `Home.md`（防 `blocked_paths` 误覆盖） |
| `log` | 向 `@logs/log.md` 原子追加重大结构或决策变更记录 |
| `status` | 查看各 Brain 页数、`chunks`、`pending_vectors`、数据库体积与锁状态 |
| `doctor` | 检查 `XPKM_ROOT` 来源、配置合并、`blocked_paths`、`wiki.db`、`19292` 模型延迟与备援端点 |

## 五、配套参考与模板（按需查阅）

- 目录命名、链接与 Frontmatter 规范：[reference/conventions.md](reference/conventions.md)
- 来源追踪与会话摘要内嵌规范：[reference/source-tracking.md](reference/source-tracking.md)
- 页面类型指南（`sop` / `experience` / `decision` / `checklist` / `index` / `timeline`）：[reference/type-guides.md](reference/type-guides.md)
- 渐进式输出与变更授权边界：[reference/progressive-output.md](reference/progressive-output.md)
- 标准 Markdown 模板：`templates/`
