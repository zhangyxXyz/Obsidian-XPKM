# XPKM 查询架构与知识分类体系设计

[English](query-and-taxonomy.md) | **简体中文**

[知识库原文《XPKM 知识库架构与检索设计》](../demo/setup/knowledge-architecture.md) · [Syncthing 模板](../setup/syncthing.stignore)

从 v1.0.3 起，各设备自行生成各级目录、根目录总览和 SQLite 数据库。离线重建使用 `xpkm navigation --apply` 和 `xpkm index --incremental --no-embed`。

**Obsidian-XPKM** 通过目录索引提供浏览入口，直接从 Markdown 知识页建立本地检索索引。查询结合 FTS5、向量、倒数排名融合（RRF）、可选的 `d3-nano` 精排、正文链接和关联推荐。

---

## 第一部分：知识分类体系与四层目录模型

严格模式下，知识页路径为 `brain/domain/[topic]/slug.md`。Topic 可省略，**含文件名最多 4 段**。引擎从相对路径推导 `page_id`、`brain`、`domain`、`topic`。独立知识页的 Topic 为空。

### 1.1 系统目录（`@` 前缀与 `setup/`）

知识库配置中的 `exclude_dirs` 控制常规检索跳过的目录。`setup/` 下的顶层指南可以参与检索，运行时和配套工具目录单独排除。

| 目录 | 是否同步 | 职责边界 |
| --- | :-: | --- |
| `@local/` | **否（本机独占）** | 本机派生索引 `wiki.db`、隐私配置 `config.yaml`（`blocked_paths`）、界面状态 `obsidian-state.json` 与锁文件 |
| `@config/` | 是 | 全库共享引擎配置（`config.yaml`）与同义词/缩写词典（`aliases.yaml`） |
| `@attachments/` | 是 | 去重后的图片、矢量架构图（`.svg`）与笔记横幅图库（`@attachments/banners/`） |
| `@templates/` | 是 | 原生笔记模板与 `@templates/scripts/` 动态用户脚本 |
| `@example/` | 是 | 主题与插件演示，排除出常规检索 |
| `@raw/` | 是 | 未加工的外部剪藏（`@raw/clips/`）、原始导出与快照证据（只读留痕） |
| `@logs/` | 是 | 知识库维护与迁移日志 |
| `setup/` | 是 | 跨设备接入指南、安装脚本、引擎运行时与面向知识库的配套 Skills / Agents |

### 1.2 内容域 Brain（零硬编码动态发现）

顶级业务目录（Brain）由 `XPKM Engine` 和 `XPKM Suite` 启动时动态扫描发现，支持按个人习惯自由增减：

| Brain | 收录范围与典型子域 | 隐私策略 |
| --- | --- | --- |
| `inbox/` | 待核实草稿与临时捕获（`status: draft`） | 共享 |
| `work/` | 工程 SOP、项目架构、工作轨日记（`work/diary/YYYY-MM/`）与年度归档 | 工作 / 共享 |
| `study/` | 深度技术笔记（AI、图形学、系统）、读书笔记、研学记录 | 共享 |
| `infra/` | 本地 AI 服务、开发工具链、初始化手册、实验室拓扑（`infra/home-lab/`） | 支持按子域隔离 |
| `life/` | 健康基线、年度复盘、私人轨日记（`life/diary/YYYY-MM/`） | 私人（办公机可一键阻断） |
| `shared/` | 跨领域规范、架构决策记录（ADR，`shared/decisions/`）、全局术语表 | 共享 |
| `meta/` | 知识库自身维护规范（`meta/knowledge-conventions.md`） | 共享 |

### 1.3 每个知识目录一页索引

```text
@INDEX.md
infra/@INDEX.md
infra/home-lab/@INDEX.md
infra/home-lab/network-access-matrix.md
infra/home-lab/devices/@INDEX.md
infra/home-lab/devices/nas-gateway.md
```

根、Brain、Domain、Topic 各自维护 `@INDEX.md`。每页只列直属子目录的索引和本级单页。中文标题不带计数，普通 Markdown 列表默认展开，保留原有导读、链接文字和说明。

`infra/home-lab/@INDEX.md` 是[领域索引](../setup/skills/xpkm/templates/domain-index.md)，链接设备专题入口和本级的独立文档。

```markdown
## 子目录

- [核心设备](devices/@INDEX.md) — 设备职责与启动顺序。

## 本级文档

- [网络访问](network-access-matrix.md) — 查询服务入口。
```

`infra/home-lab/devices/@INDEX.md` 是[专题索引](../setup/skills/xpkm/templates/topic-index.md)，列出本级设备档案。

```markdown
## 核心设备与启动顺序

- [存储网关](nas-gateway.md)
- [计算宿主机](nsc-compute.md)
```

日记也逐级导航。`work/diary/@INDEX.md` 链接 `2025-04/@INDEX.md`。该月索引按日期倒序列出 `2025-04-05.md` 等当月日记。

单击文件夹展开或折叠，双击文件夹名打开本级 `@INDEX.md`，缺失时即时生成。XPKM Suite 的 M8 默认开启「自动维护 @INDEX.md」（`autoMaintainIndexes`）。新建、移动、重命名或删除笔记时，插件会更新受影响的目录。已有库可在命令面板执行「刷新知识库目录 @INDEX.md」（`xpkm-suite:refresh-indexes`）补齐入口。手动新建目录页可插入[空白模板](../setup/templates/folder-index.md)，将标题改为目录中文名。

命令行维护时，先用 `directories` 预览，再用 `directories --apply` 自下而上补齐缺失的目录页与直属链接。已有标题、说明、顺序和旧链接都会保留。遇到旧索引命名歧义或索引同步冲突，命令会跳过并报告。维护遵守 `blocked_paths`，跳过系统目录，在 `setup/` 和 `meta/` 仅收录本级指南。XPKM Skill 可以协助整理中文名称和阅读顺序。另行执行 `index --incremental` 刷新本机检索库，或用 `index --no-embed` 仅构建全文与链接索引。

旧同名页或上级专题分组中的导航链接应迁入相应目录的索引。旧 Hub 独有的对比、决策与结论保留在可检索的普通知识页中，并链接相关正文。引擎读取各级精确大写的 `@INDEX.md` 来定位笔记、检查链接和处理重命名。目录页不参与正文切块，也不作为答复依据。

`lint --strict --check` 检查本级正文收录（`unindexed-page`）和父目录到直属子目录索引的链接（`unlinked-index`），含日记月份。执行 `rename --from-topic infra/home-lab/devices --to-topic infra/home-lab/nodes` 可预览专题目录连同索引的移动。若只移动旧综述页并保留同名文件夹，使用 `rename old.md new.md --page-only`。

### 1.4 知识页 Frontmatter

| 字段 | 用途 |
| --- | --- |
| `type` | 普通笔记用 `note`，按需选 `sop`、`concept`、`architecture`、`experience`、`decision` 或 `checklist`。日志使用 `timeline` 和 `diary`。 |
| `status` | 排序权重为 `current`（默认，1.0）、`draft`（0.9）、`stale`（0.8）、`deprecated`（0.65）、`archived`（0.6）。 |
| `summary`、`aliases` | 用一句话写出结论，补充常用名和缩写。两者均参与全文检索，并写入分块上下文。 |
| `tags` | 用跨目录标签精确筛选。 |
| `source`、`created`、`updated`、`review_after` | 记录来源和时间。分块上下文包含 `updated`，可选的 `review_after` 用于到期复查提醒。 |

导航页使用 `cssclasses: [moc-index, noyaml]`、`view-mode: preview` 和 `tags: [moc]`。XPKM Suite 根据视图设置默认以阅读模式打开这些页面。

---

## 第二部分：本地混合精排查询流水线

下图展示已建库的检索流程。默认 `auto` 模式下，向量不可用时，目录线索可将已有全文命中的分数最多提高 30%。数据库或 FTS5 不可用时，引擎可以直接检索 Markdown。

```mermaid
flowchart LR
    Q["用户 / Agent 查询"] --> Guard["隐私与配置守卫<br/>(blocked_paths_hash)"]
    Guard --> FTS["FTS5 字面召回通道<br/>CJK 短语 + 特殊符转义 + 0.6x 别名"]
    Guard --> VEC["向量语义召回通道<br/>FP32 BLOB 精确余弦点积"]
    FTS --> RRF["RRF 倒数排名融合 (k=60)<br/>单页候选上限 <= 3 块"]
    VEC --> RRF
    RRF --> Rerank{"本地精排服务<br/>(d3-nano) 可达?"}
    Rerank -- 是 --> Score["单次前向决策判分<br/>原始分低置信拒答门控"]
    Rerank -- 否 --> Fallback["无感降级返回 RRF 结果"]
    Score --> Status["按 status 加权"]
    Fallback --> Status
    Status --> Out["返回命中片段和行号"]
    Out --> Links["置信度足够时补充直接链接"]
    Links --> Related["剩余名额补充同专题或同领域的语义候选"]
```

### 2.1 零 LLM 成本确定性上下文切块

在建库与向量化前，`xpkm_core/chunker.py` 对每篇 Markdown 做结构感知切块：

1. **注释与噪声剥离**：剥离代码块外的 Obsidian 行内注释 `%% ... %%` 与 `[timelineN::timeline]` 进度标记，防止内部指纹 ID 污染全文索引。
2. **确定性上下文抬头**：无需调用大模型，为每个分块稳定注入抬头：
   ```text
   [File: infra/home-lab/devices/nas-gateway.md | Section: NAS-Gateway > 核心系统服务 | Summary: ... | Aliases: ... | Updated: 2026-12-23]
   ```
   确保短段落或表格片段在向量化与精排时不会丢失归属实体上下文，大幅提升同名服务（如宿主机 vs 存储虚拟机）的消歧准确率。
3. **长表格自动重复表头**：当 Markdown 表格超过分块长度上限（`max_chars`）时，严格按行边界切分，并在每个续块顶部自动补齐 2 行表头（`repeat_table_header: true`）。

### 2.2 双路召回细节

- **字面通道（SQLite FTS5 `unicode61`）**：
  - **CJK 连续短语加引号**：对连续汉字词组包裹短语引号，防止单字在全库散落误匹配；
  - **特殊字符安全转义**：保护 CLI 参数（如 `--fit-target 512`）、`IP:Port`（如 `172.29.40.20:8088`）、引号与 FTS 保留字（`AND`/`OR`/`NOT`/`NEAR`），杜绝语法报错；
  - 引擎按默认 `0.6x` 权重扩展共享词表 `@config/aliases.yaml` 与本机词表 `@local/aliases.yaml` 中的同义词。单页 `aliases` 用于记录该页的其他名称。
- **语义通道（FP32 BLOB 精确点积）**：
  - 将已 L2 归一化的向量（如 2560 维 `qwen3-embedding-4b`）直接以 `FP32` BLOB 存入单文件 SQLite，无需部署独立向量数据库或编译 C 扩展。在个人知识库典型规模（500–5,000 分块）下，精确点积毫秒级完成。

### 2.3 融合、精排、低置信拒答与 1-Hop 图谱扩展

1. **RRF 融合（`k=60`）**：按 $\sum \frac{1}{60 + \text{rank}}$ 无量纲融合双路排名，同时限制**单页最多占据 Top-20 候选中的 3 个分块**，避免单篇超长文档挤占全部精排席位。
2. **精排与正确的门控顺序**：
   - 本地决策精排模型（如 `d3-nano` `/v1/systemone`，`output_tokens: 0`）单次前向返回相关性概率 `noul` 与匹配度 `score`（`0..2`）。
   - 引擎先检查最高原始精排分，再按 `status` 加权。默认在 `noul < 0.15` 且 `score < 0.80` 时标记 `low_confidence`。
3. **直接链接优先**。置信度足够时，`neighbors_1hop` 列出命中页的直接 Markdown 入链和出链。链接与语义推荐均受 `blocked_paths` 和本次查询筛选条件约束。`read --neighbors` 只沿明确链接查找。
4. **语义推荐**使用 `retrieval.neighbors_limit`（默认 8）中的剩余名额。`related_pages` 最多补 3 页，先选同 Brain、Domain、Topic 的文档，再选同 Brain、Domain 的其他文档。跳过已有命中及直接邻页。每页最佳分块与查询的余弦相似度须达到 `max(0.38, 0.75 × 本次最高余弦相似度)`，组内按相似度乘以状态权重排序。`relation` 为 `topic` 或 `domain`，`via` 记录推荐所依据的命中页，`similarity` 为原始余弦相似度。整个过程复用查询分数，无需再次调用模型。
5. 低置信度、原始素材、时间轴、日记或无向量查询的 `related_pages` 为空。引用推荐页前应读取原文核验。

### 2.4 查询范围

```bash
python engine/xpkm/xpkm.py --vault demo query "NAS" --domain infra/home-lab/devices --json
```

- `--brain infra --domain home-lab` 限定领域。继续收窄到专题时，把专题相对库根的完整路径传给 `--domain`。可组合 `--tag`、`--type` 和 `--status` 筛选，`--top-k` 限制命中片段数（默认 6）。
- 常规查询排除时间轴和日记。`--type timeline` 同时检索两类，`--type diary --domain work/diary/2025-04` 仅检索该月工作日记。`--raw-only` 只搜索 `@raw/` 中尚未核验的原始素材。
- 所有模式均遵守 `blocked_paths`。退出码 3 表示拒绝访问。请仅在允许的范围内用 `read` 核验笔记。

### 2.5 选择模式与核实依据

| 模式 | 适用场景 |
| --- | --- |
| `auto` | 日常查询首选。有可信数据库但缺少可用向量时，结果可显示 `mode: fts5+graph`、`navigation.strategy: fts5+tree`。目录线索仅给已有全文命中加权。 |
| `tree` | 新设备或完全离线的只读查询，无需 SQLite 索引和模型调用。先检查匹配目录下的候选笔记。匹配页不足时，在允许范围内扩查其他笔记，包括目录漏收的页面。 |
| `fts` | 使用 FTS5 按关键词检索，不调用模型。缺少数据库时可以回退到 Markdown。显式指定 `fts` 要求 SQLite 支持 FTS5。 |
| `vec` | 单独验证向量检索。需要匹配的已建向量和可访问的嵌入服务，依赖不可用时返回退出码 4。 |
| `hybrid` | 融合可用通道的排名，跳过精排。 |

`--no-sync` 跳过对 `wiki.db` 的更新。可信快照仍可能过期，使用模型的模式仍可调用模型。离线自检和查询用 `doctor --offline`、`query --mode tree`。通过 MCP 查询时，在 `xpkm_query` 中传入 `mode: "tree"`。

```bash
python engine/xpkm/xpkm.py --vault demo query "NAS" --mode tree --domain infra/home-lab/devices --json
python engine/xpkm/xpkm.py --vault demo read infra/home-lab/devices/nas-gateway.md --lines 1-30
```

1. **查看目录链。** 已收录的设备页，其 `hits[].index_path` 从 `@INDEX.md` 经 `infra/@INDEX.md`、`infra/home-lab/@INDEX.md` 到 `infra/home-lab/devices/@INDEX.md`。空数组表示未找到完整目录链，笔记仍可命中。直接查 Markdown 时，`navigation.strategy` 会显示 `tree`、`tree+grep` 或 `grep`。
2. **核实原文。** `navigation.candidates` 仅提供来自目录标题、链接文字和说明的候选线索。仅目录文字匹配不会产生正文命中。使用 `page_id`、`start_line` 和 `end_line` 回读原文，核对状态和日期。关键词也可能命中元数据或文件路径。
3. **说明不确定性。** 遇到 `low_confidence: true`，先检查候选页或收窄问题。若仍缺少依据，说明缺口。直接检索 Markdown 时，`neighbors_1hop` 和 `related_pages` 返回空数组，查看显式链接可用 `read --neighbors`。
