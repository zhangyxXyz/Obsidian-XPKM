# XPKM 结构与治理审计日志

> 仅记录目录骨架变更、核心架构决策与安全边界落地，禁止记录日常流水账或 `blocked_paths` 受控目录中的私密明细。

- **2026-12-23 [structure]** 初始化六大 Brain 四层严格目录骨架（`infra` / `study` / `work` / `life` / `shared` / `inbox`），启用英文目录骨架 + 中英混合叶子页 slug 与全库标准相对 `.md` 链接规范。（关联：`meta/knowledge-conventions.md`、`shared/decisions/adr-001-unified-xpkm-vault.md`）
- **2026-12-23 [decision]** 锁定本地单库混合精排流水线：采用 SQLite FTS5（CJK 短语分词 + 精确标识保护）+ `qwen3-embedding-4b`（2560 维 L2 归一化 BLOB）+ RRF(`k=60`) + `d3-nano` (`/v1/systemone`) 精排与双向 1-hop 邻页扩展。（关联：`infra/ai-services/local-llm-architecture.md`、`study/ai/hybrid-rag-reranking.md`）
- **2026-12-23 [decision]** 收敛 Obsidian 前端基座为独立主题 `XPKM`（`< 60 KB`，无 `style-settings` 亦 100% 生效）+ 模块化自建插件 `XPKM Suite`（10 模块）+ 仅保留 `obsidian-style-settings` 与 `dataview` 两个社区插件，`.obsidian/` 总体积控制在 `< 2.5 MB`。（关联：`shared/decisions/adr-002-obsidian-lightweight-suite.md`、`setup/obsidian-workstation-guide.md`）
- **2026-12-23 [security]** 落地唯一本机独占目录 `@local/` 与 6 层 `blocked_paths` 隐私硬阻断机制，并将每日任务时间轴拆分为 `work/todo-timeline.md` 与受控轨道（`type: timeline` 默认不进入常规技术检索）。（关联：`shared/conventions/cross-device-sync-policy.md`）
