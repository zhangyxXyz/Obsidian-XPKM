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
  4. 可选单次前向精排（`d3-nano` `/v1/systemone`）、原始分低置信拒答门控与 `1-hop` 邻域页扩展。
- **6 层 Fail-Closed 隐私隔离（`xpkm_core/safety.py`、`config.py`）**：基于 `@local/config.yaml` 的 `blocked_paths` 与库内 `blocked_paths_hash` 校验，在建库、检索、读取、体检、重命名与 `Home.md` 刷新全链路执行硬阻断。
- **确定性体检与运维工具链（`xpkm_core/lint.py`、`ops.py`）**：死链检测、孤岛页检查、Frontmatter 规范核查、安全原子重命名并重写相对链接、`home --apply`、`doctor` 与迁移工具。

---

## 常用命令

```bash
# 全链路环境自检（Python、SQLite FTS5、配置与本地推理端点）
python engine/xpkm/xpkm.py --vault demo doctor

# 构建或增量刷新 @local/wiki.db
python engine/xpkm/xpkm.py --vault demo index

# 执行混合检索（传 --json 输出结构化结果）
python engine/xpkm/xpkm.py --vault demo query "混合检索 RRF 精排" --json

# 严格确定性体检
python engine/xpkm/xpkm.py --vault demo lint --strict --check

# 刷新派生总览页 Home.md
python engine/xpkm/xpkm.py --vault demo home --apply

# 启动标准 stdio MCP 服务
python engine/xpkm/mcp_server.py --vault demo
```

---

## 运行单元测试

```bash
python -m unittest discover -s engine/xpkm/tests -t engine/xpkm
```
