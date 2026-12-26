---
type: architecture
status: current
created: 2026-12-27
updated: 2026-12-27
summary: "从 Obsidian 快搜到全文、向量、混合检索和离线目录检索。说明每个入口使用的数据、排序方法、降级条件，以及新设备如何从 Markdown 重建本机导航和数据库。"
tags: [xpkm, architecture, search, obsidian, sqlite]
aliases: [知识库架构设计, 检索原理, 搜索方式, 目录检索与混合检索]
---

# XPKM 知识库架构与检索设计

假设要查「上次 GPU 失去响应是怎么处理的」。如果还记得错误码，就搜 `VK_ERROR_DEVICE_LOST`。只记得现象时，可以直接在高级搜索里输入整句话。新电脑刚同步完，尚未建立数据库，也能先查 Markdown 原文。

以下以 XPKM 1.0.3 为准。命令里的 `xpkm` 代表在库根目录运行 `python -B setup/tools/xpkm/xpkm.py --vault .`。macOS 和 Linux 可把 `python` 换为 `python3`。

## 一篇笔记产生哪些数据

正文、文章属性、链接和附件是长期保留的资料。每台设备根据本机可见的 Markdown 生成导航和检索数据。只含子文件夹的目录也能生成导航。

```text
Markdown 笔记、YAML 属性、相对链接
├── Obsidian 元数据缓存 → 快搜
├── 文件夹和文章标题 → 各级 @INDEX.md → 浏览、离线查找
├── 文章标题、摘要、更新时间 → 根目录 Home.md → 阅读总览
└── Markdown 解析、分块 → @local/wiki.db
    ├── pages / pages_fts → 条件筛选、全文检索
    ├── chunks → 原文片段、行号和可选向量
    ├── links → 入链和出链
    └── build_meta → 当前设备、路径及索引版本校验
```

例如把这篇笔记放在 `study/graphics/rendering/device-lost.md`。

```markdown
---
type: experience
status: current
summary: 记录 Vulkan 提交失败时如何区分设备丢失与驱动超时。
aliases: [GPU Hang, 设备丢失]
tags: [graphics, vulkan]
---

# Vulkan 设备丢失排查

## 先保存现场

遇到 VK_ERROR_DEVICE_LOST 时，先记录失败调用和对应的驱动日志。
```

快搜能匹配别名 `GPU Hang`。全文检索能定位正文里的错误码。向量检索可用「显卡执行过程中失去响应」寻找意思相近的段落。命中后检查章节和原文行号，确认调用、平台和驱动版本是否适用。

## 怎么选搜索入口

| 你记得什么 | 入口或命令 | 读取的数据与排序方式 |
|---|---|---|
| 文件名、路径或标签 | 首页输入时的下拉列表，或搜索面板的「快搜」 | Obsidian 文件列表和元数据缓存。标题优先，其次是路径、别名、标签与摘要，同分时最近修改的靠前 |
| 错误码、配置名、原文措辞 | `xpkm query "VK_ERROR_DEVICE_LOST" --mode fts` | SQLite FTS5 对路径、标题、摘要、别名、章节和正文做 BM25 排序，再定位分块。技术标识符精确命中有额外权重 |
| 现象或意思 | `xpkm query "显卡执行过程中失去响应" --mode vec` | 把问题转换成向量，与允许访问且模型和维度匹配的正文分块向量计算点积。缺模型或可用向量时会明确报错 |
| 关键词和问题背景 | `xpkm query "Vulkan 设备丢失排查" --mode hybrid` | 综合全文与向量两份排名，优先返回两边都靠前的片段 |
| 需要筛选最相关的段落 | `xpkm query "Vulkan 设备丢失排查" --mode rerank` | 在混合候选上启用可选精排。精排不可用时保留融合排名 |
| 只想离线查文件 | `xpkm query "设备丢失" --mode tree` | 根据目录标题和链接决定先读哪些文章，从正文和文章属性验证。命中不足时扩大到其他允许访问的 Markdown |
| 未整理的剪藏 | `xpkm query "GPU Hang" --raw-only` | 只扫描 `@raw/` 下的 Markdown 和文本文件。剪藏需要另行核验来源 |

快搜按空格拆词，单个词命中标题加 6 分，命中其他元数据加 3 分。可见笔记不超过 250 篇时，元数据没有命中的笔记还会做正文补查，全部词都出现才加 2 分。最多展示 8 条。桌面开启 CLI 桥接后，在首页按 Enter 进入高级搜索。在快搜面板用 Tab 切换模式。

## 高级搜索和 AI 检索如何工作

桌面高级搜索、CLI 的 `query` 和 MCP 的 `xpkm_query` 共用一套引擎。默认 `auto` 先检查访问范围和索引状态，再根据可用数据选择检索方式。

1. **限定范围。** 按路径、知识域、类型、状态和标签过滤。普通查询默认跳过日记。目录页和根目录总览不作为正文证据。
2. **查关键词。** FTS5 的默认字段权重依次为标题 5、摘要 3.5、别名和章节 3、路径 2、正文 1。引擎也会展开同义词并检查技术标识符的边界。
3. **找相近段落。** 分块时为正文补充路径、章节、摘要、别名和更新时间。向量保存在本机 SQLite 中，查询时由 Python 计算相似度。更换模型或维度后需要重新生成对应向量。
4. **合并排名。** 倒数排名融合（RRF）默认让每个命中的通道贡献 `1 / (60 + 排名)`。同一篇文章默认最多选 3 个片段，避免长文挤满结果。
5. **可选精排。** 启用模型且向量可用时，默认取最多 20 个候选给精排模型，结合文章状态和原排序返回前 6 个片段。实际数量由配置和 `--top-k` 决定。
6. **回到原文。** `hits` 给出路径、章节、起止行号和片段。`index_path` 给出导航路径。低置信度时，目录线索可以引导下一次查阅，仍需核对文章原文。

例如先限定搜索范围，再按返回的实际行号读取证据。

```bash
xpkm query "设备丢失" --domain study/graphics --tag vulkan --top-k 3 --json
xpkm read "study/graphics/rendering/device-lost.md" --lines 1-30 --neighbors
xpkm query "渲染优化" --type diary --domain work/diary/2026-12
```

查待办、速记和每日总结用 `--type diary`。按月存放时可用 `--domain` 指定月份。`read` 直接读取磁盘原文。加上 `--neighbors` 后优先从可信的链接表查询一跳入链和出链，必要时从文件解析。在允许的环境中还会用 Obsidian 补充链接。结果里的 `related_pages` 是相似文章推荐，引用关系以 `neighbors_1hop` 为准。

## 如何判断是否降级

| 运行条件 | 默认查询的实际行为 |
|---|---|
| 精排服务不可用 | 保留全文与向量的融合结果 |
| 有全文索引，向量不可用 | 使用全文检索。已命中的文章可按目录线索最多加权 30% |
| 数据库未生成，或只读查询发现快照不可信 | 直接读取 Markdown，目录优先 |
| 目录缺失或未收录某篇文章 | 在允许范围内继续检索其他笔记 |

执行 `xpkm query "关键词" --json`，查看 `mode`、`navigation.strategy`、`warnings`、`pending_vectors` 和 `low_confidence`。其中 `tree` 表示目录候选足够，`tree+grep` 表示又扫描了其他文章，`grep` 表示直接扫描文件。指定 `--mode fts` 时也要检查实际返回模式。

如需严格离线且只读，用 `--mode tree`。若只想读取已有全文库，用 `--mode fts --no-sync`。`--no-sync` 只禁止刷新数据库，单独使用时仍可能调用已配置的模型。远端模型可能收到问题和笔记片段，使用前请检查[模型接入设置](model-access.md)。

## 新设备和搬迁后的重建

Setup 会在本机生成导航并建立离线全文和链接索引。启用 XPKM Suite 自动维护后，启动和笔记变更会更新本机导航。桌面端有受支持的 Python 和配套引擎时可以增量维护数据库。移动端可直接使用目录和快搜。

```bash
xpkm navigation --dry-run --json
xpkm navigation --apply --json
xpkm index --incremental --no-embed --json
xpkm status --json
```

`snapshot_trusted` 应为 `true`。搬迁后出现 `vault_root_mismatch`，可用上面的索引命令按新路径重建。离线维护不会主动调用模型。要补齐向量，确认模型可用后运行 `xpkm index --incremental`，检查 `pending_vectors`。数据库中有可读的正文片段，按私人资料保管。

每台设备分别排除 `@local`、`_local`、各级 `@INDEX.md` 和根目录 `/Home.md`。以库根为同步根时可参考 [Syncthing 模板](syncthing.stignore)。在受限设备上，首次接入前先排除不能落盘的正文和附件，再设置本机 `blocked_paths`。忽略规则不会清除已有副本。

每个受管理的 `@INDEX.md` 都从可见文件重新生成。根标题为“知识库目录”，其他目录沿用文件夹名称。链接列表先列直属子目录，再列同级文档。子目录显示原名，文档优先取正文 H1，缺失时取文件名。日记月份和每日条目按日期倒序。目录不需要 AI、翻译表或额外配置。

旧手写目录首次被替换前会备份到 `@local/backups/navigation/`。需要长期保存的导读、适用范围和结论写进普通笔记。`directories --apply` 只重建目录，`navigation --apply` 还会刷新自动总览，保留自定义 `Home.md`。

## 阻断一个目录后，旧数据怎么办

在每台设备上分别编辑当前库的 `@local/config.yaml`，把受限路径合并到 `vault.blocked_paths`，保留其他设置。`@local/config.company-demo.yaml` 仅供参考，修改它不会生效。可在 XPKM 首页和状态栏核对当前库的阻断状态。

把具体设备、地址表、转发关系和截图放在受限目录。可见手册只讲通用步骤，用参数代替现场值。受限笔记可链接通用手册，可见页不要回链受限资料。迁移前在有权整理的设备上检查正文、附件、原稿、别名、封面、链接与摘录。下面的配置同时列出正文、附件和原稿路径，方便不同版本使用相同范围。

```yaml
vault:
  blocked_paths:
    - work/private
    - "@attachments/work/private"
    - "@raw/work/private"
```

例如 `work/public.md` 仍可访问。共享别名和本机别名都参与检索，专用词表可放在受限目录内的普通笔记中。

| 环节 | 对 `work/private/` 的处理 |
|---|---|
| 文件树 | XPKM Suite 自动隐藏受阻的文件和文件夹。关闭手动隐藏也不会显示受阻项 |
| 本机导航 | 跳过该子树，从上级目录和自动生成的总览中移除入口。原目录内已存在的文件保持原样 |
| XPKM 搜索 | 快搜和目录检索跳过该路径。旧数据库的访问范围与当前配置不一致时，只读查询回退到允许访问的原文，指定向量模式则拒绝使用旧库 |
| 建库或增量更新 | 成功更新后，受阻页面、全文记录、分块、向量和相关链接不再保留在当前索引中。解除限制后再更新即可恢复可见页面和链接 |

先预演 `navigation`，再运行 `navigation --apply` 和 `index --incremental`。仅生成本机全文索引时加 `--no-embed`。用 `status`、`home --check` 与 `lint --strict --check` 验收。出现 `blocked-reference` 时，从给出的可见页和行号检查跨界引用。目录与总览都在本机生成，排除同步后各设备独立刷新。

手动隐藏只改变文件树外观，XPKM 仍会索引和检索这些笔记。XPKM 的阻断规则不限制 Obsidian 原生搜索、其他插件、同步客户端或操作系统。只读搜索不会清理旧数据库。已落盘的副本、备份和可见笔记中的摘录仍需单独管理。

固定属性 `xpkm-local: true` 标记本机生成的目录。删除标记也不能保留手工编排。改变文档显示名称时，编辑对应笔记的 H1 后刷新目录。

继续阅读[新设备接入](getting-started.md)、[日常使用与检索](usage.md)或[检索排查与升级恢复](troubleshooting.md)。
