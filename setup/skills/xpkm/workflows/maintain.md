# Workflow: 知识库体检、修复与重构维护（`maintain`）

## 一、日常体检与全链路诊断

1. **全链路环境自检**：
   ```bash
   python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" doctor --json
   python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" status --json
   ```
   核对 `XPKM_ROOT` 来源、生效 `blocked_paths`、`.machine-id` 一致性、`wiki.db` `quick_check`、同步冲突文件及 `127.0.0.1:19292` 模型连通延迟。
2. **11 项确定性体检**：
   ```bash
   python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" lint --check --json
   # 已切换 4 层 Brain 严格布局的库加 --strict：
   python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" lint --strict --check --json
   ```
   - 优先清零 `error` 级问题（`broken-link`、`broken-anchor`、`sync-conflict`、`depth-limit`）；
   - 若发现 `*.sync-conflict*` 或 `@local/.machine-id` 跨机误同步：先人工比对保留正本、删除冲突副本，并在飞牛同步客户端确认排除 `@local/`，再跑 `xpkm index` 自动净化重建本地索引。

## 二、安全机械修复（`fix`）

- 先预览后应用（严格跳过代码块与 `blocked_paths`，并保留各文件原本 CRLF / LF 换行符）：
  ```bash
  python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" fix --dry-run --json
  python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" fix --apply --json
  ```

## 三、页面改名与目录搬迁（`rename`）

- **严禁手改文件名导致全库断链**；移动单页、Topic Hub 或整域一律走 `xpkm rename`：
  ```bash
  # 1. 先 dry-run 预览受影响入链、自身出链与资源路径重算结果
  python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" rename "<old.md>" "<new.md>" --dry-run --json
  # 2. Topic Hub 连同子目录一起搬迁须加 --with-children
  python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" rename "<old-hub.md>" "<new-hub.md>" --with-children --apply --json
  # 3. 批量迁移整个 Domain（高影响操作，须先获用户授权）
  python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" rename --from-domain "<src>" --to-domain "<dst>" --apply --json
  ```
- `--apply` 会自动在 `@local/backups/rename-*.json` 生成回滚清单，随后运行 `xpkm lint --check` 确认 `0 broken-link` 并用 `xpkm log` 记录结构调整。

## 四、旧库副本演练与迁移（`migrate`）

- 迁移旧 Obsidian 库（如含 `[[wikilink]]`、`![[embed]]`、示例模板噪声与旧 ```` ```ad-icon / ```ad-flex ```` 代码块）时，**必须输出到全新独立副本目录**（`migrate` 硬性拒绝原地覆盖 `--source`）：
  ```bash
  python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" migrate --source "<old_vault>" --to "<staging_vault>" --dry-run --json
  python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" migrate --source "<old_vault>" --to "<staging_vault>" --apply --json
  ```
- 在 `<staging_vault>` 执行 `xpkm lint --check` 验证 `0 broken-link` 后再正式合流。
