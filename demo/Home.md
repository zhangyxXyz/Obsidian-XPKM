# Home · XPKM 知识库总览

> 本机自动生成的知识库总览。编辑笔记后自动更新，也可运行 `xpkm navigation --apply` 刷新。

- **收录正式页**：`52` 篇（另含按月单日日记 `34` 篇） · **分类目录**：`9` 个
- **根目录入口**：[@INDEX.md](@INDEX.md)

## (root)（1）

| 页面 | 摘要 / 说明 | 更新日期 |
|---|---|---|
| [Obsidian-XPKM Demo](README.md) | Obsidian-XPKM Demo | — |

## inbox（3）

| 页面 | 摘要 / 说明 | 更新日期 |
|---|---|---|
| [Split-Horizon 分流 DNS 三视角自动拨测脚本构想](inbox/captures/mesh-dns-split-horizon-idea.md) | 待核实草稿：每次修改边缘网关 CoreDNS 分流规则后自动核验内网直连、Mesh 漫游与公网回源三视角解析一致性的拨测脚本构想。 | 2026-12-24 |
| [SQLite FP32 BLOB 精确点积与扩展插件开销对比草稿](inbox/captures/sqlite-vec-vs-blob-benchmark-draft.md) | 待核实草稿：个人知识库 500–3000 语义块量级下，Python struct/memoryview FP32 BLOB 精确点积与 C 扩展加载开销对比。 | 2026-12-24 |
| [Wayland HDR10 与线性 scRGB 交换链调研草稿](inbox/captures/wayland-hdr-compositor-draft.md) | 待核实草稿：Wayland color-management-v1 协议下 Vulkan HDR10 PQ 与线性 scRGB 后处理输出曲线对照。 | 2026-12-24 |

## infra（13）

| 页面 | 摘要 / 说明 | 更新日期 |
|---|---|---|
| [本地部署与运维 llama-swap 手册](infra/ai-services/llama-swap-运维手册.md) | 工作站本地 llama-swap (127.0.0.1:19292) 部署、三模型并存配置模板、Windows 普通权限无弹窗自启与故障排查手册。 | 2026-12-23 |
| [本地小模型服务架构与显存生命周期设计](infra/ai-services/local-llm-architecture.md) | 个人工作站本地小模型分层编排架构：区分 3425 聚合网关与 19292 llama-swap 单端口推理层，协同托管翻译、2560维向量与 d3-nano 精排模型。 | 2026-12-25 |
| [本地代码仓语义索引与 XPKM 职责边界](infra/dev-tools/code-semantic-indexing.md) | 明确外部多语言代码仓语义索引（CocoIndex + CodeGraph）与个人 Markdown 知识库（XPKM）的架构分工，共享本机 19292 qwen3-embedding-4b 模型底座。 | 2026-12-22 |
| [Edge-Relay-North · 云端 SNI 入口与组网中继节点](infra/home-lab/devices/edge-relay-north.md) | 虚构云端中继节点 edge-relay-north（198.51.100.42），承载公网 443 SNI 回源反代、Headscale 协调服务与自建 DERP 中继。 | 2026-12-24 |
| [NAS-Gateway · 存储与文件同步虚拟机](infra/home-lab/devices/nas-gateway.md) | 运行在 nsc-compute 宿主机上的存储与同步虚拟机（172.29.40.20），专职多端知识库同步、SMB/WebDAV 文件共享、快照备份与私有网盘。 | 2026-12-27 |
| [实验室节点分工与启动顺序](infra/home-lab/devices/node-roles.md) | 计算宿主机挂载存储池后，按顺序启动网关和存储虚拟机。证书续期由中继节点与网关协作完成。 | 2026-12-24 |
| [NSC-Compute · KVM 物理计算与虚拟化宿主机](infra/home-lab/devices/nsc-compute.md) | 虚构实验室 KVM 物理计算与虚拟化宿主机（172.29.40.10），承载 libvirt 来宾虚拟机以及 Gitea、MinIO、Ollama、Prometheus 与 Grafana。 | 2026-12-24 |
| [Edge-Gateway · 内网分流与安全接入网关](infra/home-lab/devices/openwrt-router.md) | 虚构实验室边缘接入网关（172.29.40.2），承载 CoreDNS 内外网分流解析、Caddy 反向代理与异地组网子网路由。 | 2026-12-24 |
| [实验室网络访问链路与现网转发表](infra/home-lab/network-access-matrix.md) | 虚构实验室全链路域名解析、Caddy 反向代理子规则与示例端口映射总表（100% 合成示范数据）。 | 2026-12-25 |
| [实验室服务部署导航](infra/home-lab/service-inventory.md) | 虚构实验室服务部署导航矩阵：按服务职责定位承载设备，消歧 nsc-compute 宿主机与 nas-gateway 存储虚拟机上的同名实例。 | 2026-12-24 |
| [TLS 通配符证书签发与自动重载规程](infra/home-lab/tls-certificate-ops.md) | 虚构实验室通配符 TLS 证书签发、DNS-01 自动续期与网关零停机重载规程。 | 2026-12-24 |
| [Headscale 与自建 DERP 异地组网部署指南](infra/setup-guides/headscale-derp-组网指南.md) | 基于虚构云端中继节点 edge-relay-north 部署 Headscale 协调平面与强制客户端校验的自建 DERP 服务，打通 100.118.40.0/24 与 172.29.40.0/24 子网路由。 | 2026-12-24 |
| [多平台工作站标准化初始化清单](infra/setup-guides/multi-os-bootstrap.md) | Windows、macOS 与 Linux 开发工作站基础软件栈、用户级环境变量与 SSH 配置标准化初始化清单。 | 2026-12-24 |

## life（3，另含单日日记 `14` 篇 → [life/diary/](life/diary/@INDEX.md)）

| 页面 | 摘要 / 说明 | 更新日期 |
|---|---|---|
| [年度有氧与抗阻训练周期基线](life/health/annual-fitness-log.md) | 个人每周有氧耐力与力量抗阻微周期排布基线（脱敏合成示范页，同时用于验证 blocked_paths 办公机硬阻断）。 | 2026-12-23 |
| [桌面人体工学与护眼照明配置基线](life/health/ergonomic-desk-setup.md) | 开发工作站升降桌高度、双显示器俯仰角、分体键盘倾角与 4500K 屏幕挂灯照明标准配置。 | 2026-12-23 |
| [2026 年度个人复盘：从工具堆砌回归清晰与专注](life/personal-reviews/2026-年度个人复盘.md) | 2026 年度个人全景复盘：完成知识库与 Obsidian 轻量化彻底重构，建立低阻力双轨时间轴与每周稳态有氧闭环。 | 2026-12-23 |

## meta（2）

| 页面 | 摘要 / 说明 | 更新日期 |
|---|---|---|
| [XPKM 知识库维护规范](meta/knowledge-conventions.md) | XPKM 个人知识库唯一权威维护规范：四层 Brain/Domain/Topic 目录模型、中英混合 slug、标准相对链接与 @local 单目录隔离契约。 | 2026-12-27 |
| [写作风格](meta/writing-style.md) | 本库作者对行文、段落、标题、排版和参考文章的偏好。 | 2026-12-27 |

## setup（10）

| 页面 | 摘要 / 说明 | 更新日期 |
|---|---|---|
| [文章排版与 Callout 速查](setup/article-layout.md) | 根据文章用途选择 Obsidian 原生提示框、XPKM 资料卡、看板与页面布局，附可复制的写法和手机阅读建议。 | 2026-12-27 |
| [新设备接入与空白库初始化](setup/getting-started.md) | 在 Windows、macOS 和 Linux 接入已有知识库或创建空白库，先离线验证，再选配 Obsidian、Skill 和混合检索。 | 2026-12-27 |
| [XPKM 知识库架构与检索设计](setup/knowledge-architecture.md) | 从 Obsidian 快搜到全文、向量、混合检索和离线目录检索。说明每个入口使用的数据、排序方法、降级条件，以及新设备如何从 Markdown 重建本机导航和数据库。 | 2026-12-27 |
| [模型服务的选择与接入](setup/model-access.md) | 为当前设备选择离线、本机或受信任的远端模型服务，核对模型 ID、向量维度和精排能力。 | 2026-12-25 |
| [从 NAS 按需取回知识库](setup/nas-retrieval.md) | 用 fnos-cli 从 NAS 一次性下载知识库，保留目录与附件关系，在独立目录验证可读性。 | 2026-12-25 |
| [Obsidian 原生 CLI 的自动发现](setup/obsidian-cli.md) | 了解 XPKM 何时自动补充 Obsidian 原生双向链接、受限设备如何跳过原生调用，以及各平台如何检查 CLI 注册。 | 2026-12-25 |
| [Obsidian 轻量工作台部署指南](setup/obsidian-workstation-guide.md) | XPKM Obsidian 轻量前端接入指南：独立主题 XPKM、十模块插件 XPKM Suite、强制相对链接基准与双社区插件配置。 | 2026-12-27 |
| [检索排查与升级恢复](setup/troubleshooting.md) | 诊断查错库、模型不可用、目录断链与安装冲突，核对本机状态并恢复升级前文件。 | 2026-12-27 |
| [日常使用与检索](setup/usage.md) | 用自然语言检索、核验、整理和沉淀知识，区分目录导航、全文检索与语义检索，维护各级索引。 | 2026-12-27 |
| [插图、阅读卡片与工作台命令](setup/workspace-tools.md) | 在 Obsidian 里插入可编辑的 Draw.io 图、采集书影音卡片、更新进度、复制白板文字、导出表格和打开 Copilot 分屏。 | 2026-12-25 |

## shared（6）

| 页面 | 摘要 / 说明 | 更新日期 |
|---|---|---|
| [Callout 全组件矩阵与六层彩虹大纲样式展示](shared/conventions/callout-与彩虹大纲样式展示.md) | XPKM 主题全系列自定义 Callout（cloze、kanban、ad-kanban、hibox、infobox、bookinfo、stickies 便签、timeline 康奈尔双栏、宽度浮动与网格修饰符）与六层彩色大纲线完整示例。 | 2026-12-27 |
| [跨设备同步与 blocked_paths 隐私硬阻断策略](shared/conventions/cross-device-sync-policy.md) | 共享文章和附件，每台设备独立维护目录、总览和数据库。按设备设置文件排除和 blocked_paths。 | 2026-12-27 |
| [多媒体嵌入、图片排版与交互增强综合测试页](shared/conventions/feature-test-bench.md) | XPKM Obsidian 多媒体嵌入（网页卡片与 Bilibili/YouTube 播放器）、图片 \|left\|100%\|数字 排版、标题微缩标签、粘贴确认重命名及纯文本直开综合测试页。 | 2026-12-27 |
| [ADR-001：统一 XPKM 个人知识库与单 SQLite 混合精排架构](shared/decisions/adr-001-unified-xpkm-vault.md) | ADR-001：将分散的跨端技术笔记与结构化 LLM Wiki 合并为唯一一套 XPKM 个人知识库，采用单文件 SQLite 承载 FTS5、2560维向量与 1-hop 图谱。 | 2026-12-23 |
| [ADR-002：Obsidian 轻量前端收敛（主题 XPKM + 插件 XPKM Suite）](shared/decisions/adr-002-obsidian-lightweight-suite.md) | ADR-002：针对旧库 .obsidian 目录膨胀至 184MB 及多端同步损坏痛点，收敛为独立主题 XPKM + 模块化插件 XPKM Suite + 仅 2 个社区插件。 | 2026-12-23 |
| [XPKM 核心术语与缩写对照表](shared/glossary/core-terminology.md) | XPKM 个人知识库核心术语对照表：界定四层目录模型、确定性上下文抬头、RRF 融合、d3-nano 决策判分字段与实验室同名节点边界。 | 2026-12-27 |

## study（8，另含单日日记 `1` 篇 → [study/diary/](study/diary/@INDEX.md)）

| 页面 | 摘要 / 说明 | 更新日期 |
|---|---|---|
| [单库混合检索（FTS5 + Vector + RRF）与 d3-nano 精排原理](study/ai/hybrid-rag-reranking.md) | XPKM 单文件 SQLite 混合检索与 d3-nano 决策精排原理：零 LLM 成本上下文抬头、CJK 短语分词、RRF 融合与原始分数低置信门控。 | 2026-12-25 |
| [LLM 推理期 KV-Cache 显存占用与桌面共存优化](study/ai/llm-kv-cache-显存优化.md) | 本地推理场景下 Transformer KV-Cache 显存占用公式、GQA/MLA 压缩收益及 llama.cpp --fit-target 桌面显存共存预算计算。 | 2026-12-23 |
| [Lumen 全局光照与反射调优笔记](study/graphics/lumen-gi-反射调优.md) | UE5 Lumen 全局光照与反射调优笔记：解析 Surface Cache 辐射缓存、Screen Probe 采样及软/硬光追质量与帧耗时权衡。 | 2026-12-23 |
| [UE5 RDG（Render Dependency Graph）帧图调度实践](study/graphics/rdg-frame-graph-practice.md) | Unreal Engine 5 Render Dependency Graph (RDG) 瞬态资源内存别名复用、显式生产者消费者依赖与异步计算屏障排障笔记。 | 2026-12-23 |
| [UE5 Nanite 虚拟微多边形渲染管线笔记](study/graphics/ue5-nanite-渲染管线笔记.md) | UE5 Nanite 虚拟微多边形渲染管线笔记：剖析 BVH/DAG 簇层级剔除、64位 Visibility Buffer 软硬光栅分流与材质 Shading Bin 着色合并。 | 2026-12-25 |
| [《Game Engine Architecture》读书笔记](study/reading/game-engine-architecture-notes.md) | 《游戏引擎架构》读书笔记：双缓冲帧竞技场内存分配、基于有向无环图的任务并行调度与资产序列化版本兼容。 | 2026-12-23 |
| [《认知觉醒：开启自我改变的原动力》读书笔记](study/reading/认知觉醒-读书笔记.md) | 《认知觉醒》结构化读书笔记：聚焦元认知监控、消除模糊焦虑与构建低阻力每日复盘闭环。 | 2026-12-23 |
| [《设计数据密集型应用（DDIA）》读书笔记](study/reading/设计数据密集型应用-读书笔记.md) | 《设计数据密集型应用（DDIA）》读书笔记：围绕不可变事实源与可随时重建的派生视图，印证 XPKM 纯文本加本机 SQLite 架构。 | 2026-12-23 |

## work（6，另含单日日记 `19` 篇 → [work/diary/](work/diary/@INDEX.md)）

| 页面 | 摘要 / 说明 | 更新日期 |
|---|---|---|
| [里程碑版本发布分支切割核查清单](work/engineering-sop/release-branch-checklist.md) | Project Aurora 里程碑发布分支切割前后的资产门禁、Bundled PSO 覆盖率、崩溃符号归档与冒烟测试核查清单。 | 2026-12-24 |
| [Shader PSO 编译卡顿（Stutter）排查与预热手册](work/engineering-sop/shader-pso-stutter-排查手册.md) | Unreal Engine 5 DX12 与 Vulkan 运行时 Pipeline State Object (PSO) 编译卡顿采集、漏录计算着色器变体定位与预热回归手册。 | 2026-12-23 |
| [2026-W52 迭代工程复盘与进度追踪](work/engineering-sop/sprint-review-2026-w52.md) | 2026-W52 迭代工程复盘，记录项目进展并用日历、年度进度条和 Dataview 查询查看关联笔记。 | 2026-12-27 |
| [战术瞄准与空间声纹雷达优化方案](work/project-aurora/aiming-acoustics-优化方案.md) | Project Aurora 战术瞄准吸附状态机、空间声纹雷达同屏限流剔除以及动态缩放小地图信标点击热区补偿方案。 | 2026-12-24 |
| [Project Aurora 客户端架构总览](work/project-aurora/architecture-overview.md) | Project Aurora (UE5) 客户端整体架构总览：模块化 Gameplay 插件隔离、16.6ms 渲染与异步计算预算分配及工具链门禁闭环。 | 2026-12-24 |
| [资产序列化与 Timeline 字节码提交门禁规范](work/project-aurora/asset-serialization-门禁规范.md) | Project Aurora 演出序列 Timeline 字节码与关联 .uasset 序列化引用表原子提交门禁规范，杜绝半提交导致主干解包崩溃。 | 2026-12-23 |
