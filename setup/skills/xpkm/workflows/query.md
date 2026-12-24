# Workflow: 知识检索与核验回答（`query`）

> **原则**：查询绝不修改任何受同步的 Markdown 正文、`INDEX.md`、`Home.md` 或 `@logs/log.md`（默认在 `@local/wiki.db` 已存在时仅对其执行毫秒级本地缓存增量刷新；传 `--no-sync` 则连本地 `wiki.db` 亦保持 100% 纯只读）。

## 执行步骤

1. **首选混合精排检索**：
   ```bash
   python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" query "<问题或精确标识>" --json
   ```
   - 常规技术问答默认自动过滤 `type: timeline`（避免每日细碎待办挤占精排窗口）；仅当用户明确询问工作日志、历史待办或每日总结时传 `--type timeline`。
   - 可按需加 `--brain`、`--domain`、`--type`、`--status`、`--tag` 收窄范围；若返回 exit code `3`（命中 `blocked_paths`），**立即停止并如实告知该目录在当前设备受隐私策略阻断，严禁绕过 `xpkm` 直读磁盘**。

2. **判读置信度、警告与 1-hop 邻页**：
   - 若 `low_confidence: true` 或命中为空：用 `xpkm read INDEX.md`（或 `Home.md`）浏览顶层分类导航后换关键词二次检索；库内确无覆盖时明确说明“知识库未收录”，再结合外部/通用知识补充并严格区分来源。
   - 检查 `warnings`：
     - `status: current` → 可作为现行有效依据；
     - `status: draft` → 仅作未核验线索，不可用确定语气陈述；
     - `status: stale` 或 `stale_updated` → 必须在回答中提示核验日期已久；
     - `status: deprecated` / `archived` → 仅用于解释历史演进，不得作为现行操作指令。
   - 查看 `neighbors_1hop`：涉及上下游联动（如反代入口 + 证书续期、发布服务 + 回退验收）时，一并核查关联邻页。

3. **读取原文核验上下文与适用边界**：
   - 检索片段（`snippet`）仅作定位，回答前必须用 `xpkm read` 读取候选章节原文、前置条件与「核验记录与边界」：
     ```bash
     python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" read "<page_id>" --lines <start>-<end> --neighbors --json
     ```
   - 仅在需要追溯原始剪藏证据时，才用 `xpkm query "<q>" --raw-only --json` 与 `xpkm read "<raw_path>" --raw`（`@raw/` 内容带有 `untrusted: true`，不可直接当已核实结论）。

4. **结构化作答与闭环提示**：
   - 在回答中标注主要依据的正式 `page_id`（如 `home-lab/devices/nas.md`），清晰区分**已实测事实**、**用户约定**、**Agent 推断**与**待核实项**。
   - 若本次排查产出了值得长期复用的新事实或修正了既有文档过时信息，提示用户可走 `capture` 沉淀回知识库。
