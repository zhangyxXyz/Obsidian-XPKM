# XPKM 查询架构与知识分类体系设计

[English](query-and-taxonomy.md) | **简体中文**

本文详细说明 **Obsidian-XPKM** 的目录分类与 MOC 拓扑模型，以及本地单库混合精排检索引擎（`FTS5` + `Vector` + `RRF` + `1-hop 图谱` + 可选 `d3-nano` 精排）的具体工程设计。

---

## 第一部分：知识分类体系与四层目录模型

XPKM 强制约定**路径深度硬上限为 4 段**（`Brain / Domain / Topic / Leaf`），彻底避免深层嵌套迷宫，使人类浏览与 AI 定位都高度可预测。

### 1.1 系统目录（`@` 前缀与 `setup/`）

所有系统目录统一以 `@` 开头，在文件树中自然聚合，且自动排除出主页 Brain 网格与常规知识检索：

| 目录 | 是否同步 | 职责边界 |
| --- | :-: | --- |
| `@local/` | **否（本机独占）** | 本机派生索引 `wiki.db`、隐私配置 `config.yaml`（`blocked_paths`）、界面状态 `obsidian-state.json` 与锁文件 |
| `@config/` | 是 | 全库共享引擎配置（`config.yaml`）与同义词/缩写词典（`aliases.yaml`） |
| `@attachments/` | 是 | 去重后的图片、矢量架构图（`.svg`）与笔记横幅图库（`@attachments/banners/`） |
| `@templates/` | 是 | 原生笔记模板与 `@templates/scripts/` 动态用户脚本 |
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

### 1.3 四层层级与 MOC 索引拓扑

```text
第 1 层（Brain） : infra/INDEX.md
第 2 层（Domain）: infra/home-lab/INDEX.md
第 3 层（Topic） : infra/home-lab/devices.md             # 专题聚合 Hub（type: hub）
第 4 层（Leaf）  : infra/home-lab/devices/nas-gateway.md # 叶子详情页（路径深度硬上限 = 4）
```

- **领域 MOC（`INDEX.md`）**：每个 Brain 与 Domain 维护轻量 `INDEX.md`（配合 `cssclasses: [moc-index, noyaml]`），串联下属子域与正式页，并驱动插件顶部的自动 MOC 导航栏。
- **专题 Hub（`{topic}.md`）**：当同一专题拆分为多个同构叶子页（如多台节点、多个微服务）时，由 `{topic}.md` 承担总览对比与同名消歧入口，索引 `{topic}/` 下的全部叶子页。
- **标准 Frontmatter 契约**：
  - `type`：`architecture` | `sop` | `concept` | `experience` | `decision` | `hub` | `note` | `timeline` | `diary`
  - `status`：`current`（权重 `1.0`）| `draft`（`0.9`）| `stale`（`0.85`）| `deprecated`（`0.65`）
  - `summary`：一句话高密度摘要，同时供给 `Home.md` 与检索上下文抬头
  - `aliases`：消歧同义词与常用简称
  - `tags`：简洁小写主题标签
  - `created` / `updated`：标准时间戳

---

## 第二部分：本地混合精排查询流水线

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
    Score --> Status["施加 status 权重乘子<br/>+ 扩展 1-Hop 图谱邻域页"]
    Fallback --> Status
    Status --> Out["排序命中 + 精确行号区间 + 命理解释"]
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
  - **阻尼同义词扩展**：按 `@config/aliases.yaml` 以 `0.6x` 权重扩展缩写与别名，既提升召回又不会压过精确字面命中。
- **语义通道（FP32 BLOB 精确点积）**：
  - 将已 L2 归一化的向量（如 2560 维 `qwen3-embedding-4b`）直接以 `FP32` BLOB 存入单文件 SQLite，无需部署独立向量数据库或编译 C 扩展。在个人知识库典型规模（500–5,000 分块）下，精确点积毫秒级完成。

### 2.3 融合、精排、低置信拒答与 1-Hop 图谱扩展

1. **RRF 融合（`k=60`）**：按 $\sum \frac{1}{60 + \text{rank}}$ 无量纲融合双路排名，同时限制**单页最多占据 Top-20 候选中的 3 个分块**，避免单篇超长文档挤占全部精排席位。
2. **精排与正确的门控顺序**：
   - 本地决策精排模型（如 `d3-nano` `/v1/systemone`，`output_tokens: 0`）单次前向返回相关性概率 `noul` 与匹配度 `score`（`0..2`）。
   - **关键工程约定**：先基于**未乘 `status` 权重的原始 Top-1 分数**判定 `low_confidence`（`noul < 0.15` 且 `score < 0.80`），再施加 `status` 乘子重排——既能精准拒答库外提问，也不会误杀唯一命中的 `stale` / `deprecated` 历史归档页。
3. **1-Hop 链接图谱扩展**：每条高置信命中自动附带经 `blocked_paths` 过滤后的直接入链/出链邻域页（`neighbors_1hop`），方便人类与 Agent 一跳直达关联的 Topic Hub、ADR 或 SOP。
4. **时间轴默认隔离契约**：常规技术检索默认过滤 `type: timeline`（避免细碎待办挤占检索窗口）；需要检索工作/私人日志时显式传入 `--type timeline`。
