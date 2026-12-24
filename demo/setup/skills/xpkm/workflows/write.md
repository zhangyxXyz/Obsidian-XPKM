# Workflow: 知识写入（覆盖 `ingest` 外部消化 · `capture` 对话沉淀 · `summary` 跨页综合）

## 一、三种触发模式的输入准备

1. **`ingest`（外部素材消化）**：
   - 若输入是静态 URL 或外部文件，先用 `xpkm clip <url|file> [--slug ...] [--note "..."] --json` 剪藏至 `@raw/` 留存原始快照（带 `untrusted: true` 与 `sha256`）；遇 JS/登录墙报错再交由受信任浏览器工具提取。
   - 正式知识页必须**完全脱离 `@raw/` 独立可读**，把关键事实、适用边界、有效外链提炼进正式页，不把 `@raw/...` 当长期阅读依赖。
2. **`capture`（对话结论沉淀）**：
   - 盘点本次会话中已验证的根因、命令、配置与边界；未核验猜想标 `[待确认: ...]`。
   - 按 [reference/source-tracking.md](../reference/source-tracking.md) 在文档末尾内嵌 `## 对话摘要`（来源统一写 `来自对话（摘要已内嵌于本文#对话摘要）`，绝不引用临时会话缓存路径）。
3. **`summary`（跨页综合与专题重组）**：
   - 先通过 `xpkm query` + `xpkm read --neighbors` 读齐相关页面，识别重叠与缺口；
   - 若产出一篇跨领域架构总览或 Topic Hub（`type: index`），用标准相对 `.md` 链接串联各子页，避免把子页操作细节整段复制两遍。

## 二、写前查重与归属决策（Canonical Home）

1. **写前必查重**：运行 `xpkm query "<主题关键词>" --json` 并读取相近页面。
   - **默认优先 `update` 语义合并**：已有同职责文档时，原地融合新事实并保留仍有效的历史依据与原 `created` 日期，不为走流程强行新建碎片页；
   - 若素材仅具短期临时参考价值、不值得正式化，仅保留 `@raw/` 快照或 `no-op` 即可。
2. **目录与命名规范**（详见 [reference/conventions.md](../reference/conventions.md)）：
   - **主题定目录，用途定 `type`**：物理路径最多 **4 段**（`{brain}/{domain}/{slug}.md` 或 `{brain}/{domain}/{topic}/{leaf}.md`）；
   - `brain` / `domain` / `topic` 目录名及 Topic Hub `{topic}.md` 使用纯英文 `lower-kebab-case`；独立页与叶子页 `{slug}.md` 允许中英混合（禁空格/括号/全角标点）；
   - 跨设备通用手册严禁写死个人工作站用户名或盘符（用 `~` / `%USERPROFILE%` 与动态查询命令）。
3. **变更授权边界**（详见 [reference/progressive-output.md](../reference/progressive-output.md)）：
   - 低风险 `create` / `update` 可自主完成；
   - **拆分已有页（`split`）、合并多页（`merge`）、移动改名（`move`/`rename`）、删除正式页（`delete`）或覆盖重大 `decision`** 前，必须先向用户说明影响面并取得确认。

## 三、写后确定性闭环（每次落盘必跑）

1. **同步更新导航索引**：新建页面或职责变化时，同步更新所在目录 `INDEX.md`（或所属 Topic Hub `{topic}.md`）的相对链接表。
2. **体检与增量建库**：
   ```bash
   python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" lint --check --json
   python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" index --incremental --json
   ```
   修复所有 `error` 级断链或锚点错误。
3. **按隐私规则刷新 `Home.md`**：
   - 若本机无 `blocked_paths`（或已在共享配置 `home.exclude_brains` 排除敏感 Brain），运行 `xpkm home --apply`；若本机因 `blocked_paths` 返回 exit code `3` 拒绝覆盖，保持原 `Home.md` 不动。
4. **重大变更记审计日志**：
   - 若涉及目录重组、Hub 增删、重大 `decision` 落地或契约演进，运行：
     ```bash
     python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" log "<变更摘要>" --kind structure --links "<page_id>"
     ```
     （普通单页日常增补无需写 `@logs/log.md` 流水账。）
