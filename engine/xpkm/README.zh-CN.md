# XPKM Engine（本地 Python CLI 与 MCP 知识引擎）

[English](README.md) | **简体中文**

[**Obsidian-XPKM**](https://github.com/zhangyxXyz/Obsidian-XPKM) 的零第三方依赖 Python 3.10+ 知识引擎。以纯文本 Markdown 为唯一事实源，为知识库构建可随时重建的单文件 SQLite 派生索引（`FTS5` 全文 + `FP32 BLOB` 向量 + `RRF` 融合 + `1-hop` 链接图谱 + 可选本地精排），同时提供命令行（`xpkm.py`）与标准 MCP 服务（`mcp_server.py`）双入口。预打包版本见 [GitHub Releases](https://github.com/zhangyxXyz/Obsidian-XPKM/releases)。

---

## 核心特性

- **单文件 SQLite 派生索引（`@local/wiki.db`）**：正文 Markdown 永远是唯一真相，索引层集中管理 CJK 友好 FTS5 词项、L2 归一化 FP32 语义向量与页间链接图谱，不随多端同步、随时可无损重建。
- **零 LLM 成本确定性上下文切块（`xpkm_core/chunker.py`）**：自动为每个分块注入 `[File | Section | Summary | Aliases | Updated]` 上下文抬头；跨块切分长表格时自动重复表头；剥离代码块外的 Obsidian `%% ... %%` 行内注释。
- **四段式混合精排检索（`xpkm_core/search.py`）**：
  1. FTS5 字面召回：连续汉字短语引号保护、特殊字符（如 `--fit-target 512`、`172.29.40.20:8088`）安全转义，以及 `aliases.yaml` 0.6 倍阻尼同义词扩展；
  2. FP32 BLOB 精确点积向量召回（兼容标准 OpenAI `/v1/embeddings` 接口）；
  3. 倒数排名融合（RRF `k=60`）与单页分块上限控制；
  4. 可选 `d3-nano` 精排与低置信度检查。`neighbors_1hop` 返回正文直接链接，`related_pages` 按同专题、同领域顺序补充语义相关页。
- **6 层 Fail-Closed 隐私隔离（`xpkm_core/safety.py`、`config.py`）**：基于 `@local/config.yaml` 的 `blocked_paths` 与库内 `blocked_paths_hash` 校验，在建库、检索、读取、体检、重命名与 `Home.md` 刷新全链路执行硬阻断。
- **确定性体检与运维工具链（`xpkm_core/lint.py`、`ops.py`）**：死链检测、孤岛页检查、Frontmatter 规范核查、安全原子重命名并重写相对链接、`home --apply`、`doctor` 与迁移工具。

---

## 有无模型都能检索

以下命令在原工程根目录执行。若已进入安装好的知识库根目录，将 `engine/xpkm/xpkm.py --vault demo` 替换为 `setup/tools/xpkm/xpkm.py --vault .`。

CLI 和 MCP 优先使用 `--vault`。省略时，两者在各平台都读取 `~/.config/xpkm/root` 中的默认库绝对路径。仅当文件缺失时才从脚本所在位置向上寻找知识库。默认路径无效时会报错。切换库可显式传入 `--vault`，无需设置环境变量。

```bash
python engine/xpkm/xpkm.py --vault demo doctor --offline
python engine/xpkm/xpkm.py --vault demo query "NAS" --domain infra/home-lab/devices --mode tree --json
python engine/xpkm/xpkm.py --vault demo read infra/home-lab/devices/nas-gateway.md --lines 1-30
```

`doctor --offline` 跳过模型和 Obsidian CLI 探测。按当前设备的可用条件选择查询模式。

| `query --mode` | 检索方式 |
| --- | --- |
| `auto`（默认） | 融合可用的全文与向量结果，按配置精排。向量不可用时，用目录线索辅助 FTS5 命中排序。数据库或 FTS5 不可用时，直接查本地 Markdown。 |
| `tree` | 逐级读取 `@INDEX.md` 并核对笔记。目录召回不足时也能找到漏收的页面。只读，无需模型和数据库。 |
| `fts` | 按关键词搜索，不调用模型。用 `index --no-embed` 创建本机全文与链接索引。 |
| `vec` | 需要匹配的已建向量和可用的嵌入服务。缺少依赖时返回退出码 4。 |

`--no-sync` 跳过数据库更新。`auto` 和 `vec` 仍可能访问模型端点。要完全离线、只读查询，用 `tree`。

为本机配置模型时，可用[安装器](../../setup/README.md)的 `--interactive` 交互选择，或用 `--model-mode` 指定模式。用 `keep` 保留当前选择，`config` 恢复按 YAML 配置，`offline` 禁用模型，`local` 连接本机回环地址，`remote` 连接远程 HTTPS 服务。

本机配置保存在 `@local/models.json`，本机与远程模式的密钥通过环境变量提供。远程模式需要服务地址、嵌入模型 ID 和向量维度。启用前确认哪些查询与笔记内容可以发送到设备外。详见安装后库内的 `setup/model-access.md`。

JSON 中的 `hits[].index_path` 记录从根目录到命中页的目录链，`navigation.candidates` 仅提供待核实的线索。遇到 `low_confidence: true`，先用 `read` 回读命中行或候选页，核实后再回答。所有模式均遵守 `blocked_paths`。详见[查询范围与降级逻辑](../../docs/query-and-taxonomy.zh-CN.md)。

## 自动补充 Obsidian 双向链接

沿用 `read --neighbors` 查看原文和一跳链接。在原工程根目录试读 demo 库的使用手册。

```bash
python engine/xpkm/xpkm.py --vault demo read "setup/usage.md" --neighbors --json
```

只要有效 `blocked_paths` 非空，整个库跳过原生 CLI 探测和调用。否则 XPKM 从系统 `PATH` 自动探测 `obsidian`。仅当桌面端已运行、目标库已打开且登记 ID 与路径均匹配时，才合并原生入链和出链。返回 `obsidian_links: true` 表示原生链接已参与。本地结果保留。

`doctor` 报告发现情况。普通 `query` 和 `query --mode tree` 均无需 Obsidian CLI。注册方法见安装后库内的 `setup/obsidian-cli.md` 和 [Obsidian CLI 官方说明](https://obsidian.md/help/cli)。

## 剪藏在浏览器中核实过的文章

静态 `clip` 遇到空页、JavaScript 空壳或登录验证提示时返回退出码 4。在已获授权的浏览器中核实正文，将整理过的内容保存为本地 UTF-8 `.md` 或 `.markdown` 文件。首行可用一级标题。

```bash
python engine/xpkm/xpkm.py --vault demo clip article.md --source-url "https://docs.example.org/articles/42" --slug reading-notes --note "已在浏览器中核对正文" --dry-run --json
```

去掉 `--dry-run` 后写入 `@raw/clips/`。`--source-url` 只配合本地 Markdown 使用，仅登记来源，不访问网页。引擎会移除网址中的账号密码和片段，遮盖已知敏感参数，其余查询参数只保留简单页面标识。请自行检查素材正文与 `--note` 中的敏感信息。剪藏带有 `capture_method: local-markdown` 和 `untrusted: true`。相同字节内容复用首份剪藏，保留其原有元数据。读写两端都遵守 `blocked_paths`。

## 常用命令

新建库可用 `python engine/xpkm/xpkm.py --vault my-vault init`。再次执行 `init` 默认保留已有正文，并重建可见的本机导航。XPKM Suite 按 `view-mode: preview` 以阅读模式打开目录页。

根目录、Brain、[Domain](../../setup/skills/xpkm/templates/domain-index.md)、[Topic](../../setup/skills/xpkm/templates/topic-index.md) 和日记月份的 `@INDEX.md` 由本机代码生成。根标题为「知识库目录」，其余标题用目录原名。普通 Markdown 列表先列直属子目录，再列同级笔记。笔记显示正文第一个可见的一级标题，缺失时用文件名。日记按文件路径倒序。M8 默认自动刷新，单击文件夹展开或折叠，双击打开索引。

`directories` 预演重建，`directories --apply` 写入目录页，`navigation --apply` 一并刷新系统生成的 `Home.md`。这些命令离线运行，遵循本机 `blocked_paths`。旧手写目录原稿在覆盖前备份到 `@local/backups/navigation/`。导读、摘要或自定义顺序请写入普通笔记。出现冲突副本或未完成的编辑时先处理警告。严格检查用 `index-drift` 提示缺失、过时或带手写说明的目录。

严格模式按 `brain/domain/[topic]/slug.md` 校验。`rename --from-topic infra/home-lab/devices --to-topic infra/home-lab/nodes` 预演专题及索引的迁移。先备份旧同名页，可用 `rename old.md new.md --page-only` 单独迁移，保留可检索的正文，将导航链接放回各自的目录索引。

用 `lint --strict --check` 核对本级文档（`unindexed-page`）和子目录入口（`unlinked-index`）。`index --incremental` 更新本机检索库，跳过所有层级的 `@INDEX.md`。用 `--domain infra/home-lab/devices` 限定专题，用 `--type diary --domain work/diary/2025-04` 限定日记月份。

日记（`type: diary`）和归档页（`status: archived`）保留原日期。`lint`、`read` 和 `query` 跳过这些页面的 `updated` 超龄提醒。体检仍会提示已过期的 `review_after`，读取和检索仍会标明归档状态。`hardcoded-path` 将 `/home/git/data/backups` 及其下的文件识别为 GitLab 容器的固定备份路径。

旧库根目录的 `INDEX.md` 仍可用于定位知识库。两种目录页都排除在正文检索之外，小写 `index.md` 仍是普通笔记。新建库和严格检查统一使用 `@INDEX.md`。迁移到新副本时，引擎更新旧目录页文件名，并保留链接中的标题锚点。

```bash
# 全链路环境自检（Python、SQLite FTS5、配置与本地推理端点）
python engine/xpkm/xpkm.py --vault demo doctor

# 预览目录变更，确认后补齐
python engine/xpkm/xpkm.py --vault demo directories
python engine/xpkm/xpkm.py --vault demo directories --apply

# 构建或增量刷新 @local/wiki.db
python engine/xpkm/xpkm.py --vault demo index --incremental

# 执行混合检索（传 --json 输出结构化结果）
python engine/xpkm/xpkm.py --vault demo query "混合检索 RRF 精排" --json

# 严格确定性体检
python engine/xpkm/xpkm.py --vault demo lint --strict --check

# 在本机重建各级目录和总览，保留自定义主页
python engine/xpkm/xpkm.py --vault demo navigation --dry-run
python engine/xpkm/xpkm.py --vault demo navigation --apply

# 显式重建 Home.md 总览
python engine/xpkm/xpkm.py --vault demo home --apply

# 启动标准 stdio MCP 服务
python engine/xpkm/mcp_server.py --vault demo
```

---

## 运行单元测试

```bash
python -m unittest discover -s engine/xpkm/tests -t engine/xpkm
```
