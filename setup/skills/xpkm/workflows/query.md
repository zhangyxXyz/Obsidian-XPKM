# 查阅与核验

只读问题在答复中给出结果。不要修改笔记、目录、主页或日志。主体流程是定位候选、核对原文、回答并注明证据。

## 选检索方式

以下示例在 **demo 库根** 运行。换库时改为该库实际的主题和路径。脚本无法定位、配置出错或遭到访问拒绝时，按[技能入口](../SKILL.md)处理。

| 场景 | 选择 |
| --- | --- |
| 日常查阅 | `query` 默认自动选择。检查 `mode`、`warnings` 和 `pending_vectors`，按实际使用的检索方式判读 |
| 仅允许读取本地 Markdown，模型或数据库不可用 | `query --mode tree`，从逐级 `@INDEX.md` 找方向、核正文。可直接使用，不需要先启动服务或运行建库 |
| 有本机全文索引，按报错、命令、配置名查找 | `query --mode fts`，不想刷新本机缓存时另加 `--no-sync` |
| 专门诊断向量通路 | `query --mode vec`，缺依赖时会失败。普通查阅不强制使用 |
| 已知准确页名和路径 | 直接 `read` 指定正文，按需读上下文 |

```bash
python -B setup/tools/xpkm/xpkm.py --vault . query "Lumen 反射" --domain study/graphics --top-k 3 --json
python -B setup/tools/xpkm/xpkm.py --vault . query "Lumen 反射" --mode tree --domain study/graphics --top-k 3 --json
python -B setup/tools/xpkm/xpkm.py --vault . read "study/graphics/lumen-gi-反射调优.md" --lines 17-34 --json
```

- 查一类资料用 `--brain study --domain graphics`，查专题用 `--domain infra/home-lab/devices`。可加 `--type sop`、`--status current` 或 `--tag ue5` 等元数据筛选。先保留用户指定的范围，主动增加的筛选过严时再放宽。
- 常规检索排除日记和时间轴。用 `--type timeline` 查两类历史记录，或 `--type diary --domain work/diary/2026-12` 查单月日记。正文中的 `#todo`、`#memo` 与 YAML 标签有不同用途，汇总按[日记规则](../reference/diary.md)核对原文。
- `--no-sync` 仅避免查询刷新 `wiki.db`，并不禁用模型。本地 Markdown 模式下用 `read` 即可，避免为补邻接关系额外使用数据库。

日常检索无需 Obsidian CLI。使用 [`read --neighbors`](../reference/cli.md#核对关联页) 时，若没有阻断项、Obsidian 已运行且打开的库 ID 和路径均匹配，引擎可自动补充原生入链和出链。`obsidian_links: true` 表示原生链接已参与。只要 `blocked_paths` 非空，全库跳过原生发现与调用，只用 XPKM 本地结果。引用前逐页核验正文。

## 判断实际走了哪条路径

优先看返回的 `mode` 和可选的 `navigation.strategy`。自动检索中，向量不可用而全文索引可用时，`fts5+tree` 表示用目录辅助全文排序。没有可用数据库或显式选择 `tree` 时，先按目录候选找正文。若目录不完整或候选不足，可能退到 `tree+grep` 或 `grep`，由引擎在允许的范围内补查 Markdown。不要额外运行系统搜索。向量是否完整应以可信的 `status` 或建库报告为准。

在 demo 中，第二条命令的目标页是 `study/graphics/lumen-gi-反射调优.md`。可用 `index_path` 检查它能否从根、`study/`、`study/graphics/` 的三级目录到达。第三条命令核对章节和参数表。

## 从命中读到证据

1. 按 `page_id` 合并同一页的命中。参考 `heading_path`、`start_line` 和 `end_line` 定位，用 `read` 读取对应行段和前置条件，必要时扩到整节。行号从 1 开始，包含首尾行。若文件刚更新，先重定位标题。
2. `hits[].index_path` 记录从根到本级实际连通的目录路径。即使使用 `tree`，正文未被收录或中间缺级时也可能是空列表 `[]`。遇空结果、`low_confidence`、`stale_warning` 或资料冲突时，查看 `navigation.candidates` 或最近的可见 `@INDEX.md`。每个候选只有 `page_id` 和 `index_path`，只能提示方向。沿直属子目录和文档标题找到相关笔记，用别名或标识再查，并用 `read` 核验目标正文。缺索引时可直接读取已知的可访问页，记录缺口。
3. 仍需关联证据时，看 `neighbors_1hop` 中的明确入链和出链，或按需 `read <page_id> --neighbors`。同域的 `related_pages` 是语义建议，`via` 标明推荐依据，引用前逐页核实。仅追溯剪藏时用 `query "<关键词>" --raw-only` 和 `read "<原始路径>" --raw`，对 `untrusted` 来源独立求证。
4. 用 `status`、`updated` 和核验记录判定适用性。`current` 仍要匹配场景，`draft` 仅作线索，`stale` 或 `stale_updated` 提示时间风险，`deprecated` 和 `archived` 用于解释历史。按来源和适用版本陈述矛盾。明确访问拒绝时停止该范围，不借其他目录或底层文件绕过。

最后给出结论、来源页与章节或行段、适用条件和必要的缺口。区分实测、用户约定、推断和待核实项。没有充分依据时说明“在此次可访问范围内未找到”，避免断言全库不存在。需要交接时再用[上下文包](collect-context.md)。
