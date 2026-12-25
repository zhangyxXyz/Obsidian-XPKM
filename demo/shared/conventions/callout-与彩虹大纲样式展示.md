---
type: convention
view-mode: preview
cssclasses:
  - noyaml
status: current
created: 2026-12-23 14:42:16
updated: 2026-12-25 17:13:31
summary: XPKM 主题全系列自定义 Callout（cloze、kanban、ad-kanban、hibox、infobox、bookinfo、stickies 便签、timeline 康奈尔双栏、宽度浮动与网格修饰符）与六层彩色大纲线完整示例。
tags:
  - shared
  - obsidian
  - callout
  - typography
aliases:
  - callout样式展示
  - 彩虹大纲线
banner: "@attachments/banners/glowing-blue-cyber-microchip.jpg"
---

# Callout 全组件矩阵与六层彩虹大纲样式展示

#list #callout #xpkm #obsidian #typography

本页集中展示独立主题 `XPKM` 与插件 `XPKM Suite` 原生支持的全部自定义 Callout 排版组件、管道修饰符（位置 / 百分比宽度 / 首行缩进 / 横向卷轴 / 网格画廊）以及六层循环彩虹大纲缩进线。部署方式见 [Obsidian 轻量工作台部署指南](../../setup/obsidian-workstation-guide.md)，正文相对链接规范见 [XPKM 知识库维护规范](../../meta/knowledge-conventions.md)。

---

## 一、交互与布局型 Callout（`cloze` / `kanban` / `hibox`）

### 1.1 模糊遮罩挖空 `[!cloze]`（悬停或聚焦清晰显影）

> [!cloze] 核心复习自测卡（鼠标移入查看答案）
> `XPKM` 单库混合精排采用 **SQLite FTS5 CJK 短语引号** + **`qwen3-embedding-4b` 2560 维归一化向量** + **RRF(`k=60`)** + **`d3-nano` `/v1/systemone` 单次前向决策门控**。

### 1.2 多列列表看板 `[!kanban]` 与旧版 `ad-kanban` 兜底兼容

> [!kanban]+ XPKM 迭代微型多列看板（原生 `[!kanban]`）
> - [ ] 待调研专题
> 	- [ ] Vulkan HDR10 交换链映射
> 	- [ ] 神经材质块压缩调研
> 		- [ ] BC7 基线对比
> 		- [ ] 显存带宽采样
> - [/] 正在推进
> 	- [x] 内置 6 款开源 `.woff2` 字体
> 	- [/] 完善全量 Callout 组件矩阵
> - [x] 本周已收官
> 	- [x] `19292` 三模型串行联调
> 	- [x] 6 层 `blocked_paths` 穿透校验

```ad-kanban
- **架构层（ad-kanban 兼容渲染）**
  - 单文件 `@local/wiki.db`
  - 原子 `os.replace` 写盘
- **前端层（零 admonition 依赖）**
  - 独立主题 `XPKM`
  - 十模块 `XPKM Suite`
- **同步层（飞牛多端防冲突）**
  - 单目录排除 `@local/`
  - 零 `sync-conflict` 残留
```

### 1.3 自动折叠隐藏框 `[!hibox]`（鼠标移入平滑展开）

> [!hibox] 悬停展开补充排障细节（`[!hibox]`）
> 默认收起节省首屏纵向空间，鼠标悬停时平滑展开完整核查条目：
> - 核验 `@local/.machine-id` 与主机标识一致
> - 确认 [本地小模型服务架构](../../infra/ai-services/local-llm-architecture.md) 中 `127.0.0.1:19292` 在线
> 	- [x] `qwen3-embedding-4b` 已注册
> 	- [x] `d3-nano` 已注册

---

## 二、百科人物/设备卡 `[!infobox]` 与图书卡片 `[!bookinfo]`

> [!infobox|notitle right 45%]+ ## Project Aurora 架构档案
> ![avatar|circle](../../@attachments/showcase/xpkm-avatar-badge.svg)
>
> | 属性 | 核心规格 |
> | :--- | :--- |
> | **代号** | `project-aurora` |
> | **引擎底座** | Unreal Engine 5（RDG + Nanite + Lumen） |
> | **目标帧率** | `1440p @ 60 FPS`（`16.6 ms` 硬预算） |
> | **渲染管线** | `VisBuffer64` + 半分辨率探针 + Async Compute |
> | **关联规范** | [客户端架构总览](../../work/project-aurora/architecture-overview.md) |

> [!tip|indent] 右浮动信息卡环绕正文（`[!infobox|notitle right 45%]` + `[!tip|indent]`）
> 通过管道修饰符 `|notitle right 45%` 可将结构化属性卡片停靠在正文右侧，并在头像 `alt` 中附加 `circle` 渲染圆形徽章；左侧正文框叠加 `|indent` 即可自动实现中文段落首行缩进两字符。
> 在宽屏阅读与编辑模式下，右侧信息卡与左侧说明文字自然并排；当窗口宽度收窄至 `< 640px` 移动或分屏视口时，卡片自动解除浮动恢复 `100%` 单列堆叠，绝不挤压正文列宽。

### 2.2 图书信息卡片 `[!bookinfo]`（左封面 + 右元数据表）

> [!bookinfo]+ 《系统与个人知识架构实战》
> ![bookcover|200](../../@attachments/showcase/xpkm-book-cover.svg)
>
> | 属性 | 内容 |
> | :--- | :--- |
> | **ISBN** | `978-7-115-59901-8` |
> | **作者** | Alex Chen / Maya Lin |
> | **出版方** | XPKM Technical Press（2026） |
> | **关联笔记** | [设计数据密集型应用读书笔记](../../study/reading/设计数据密集型应用-读书笔记.md) |
> | **推荐指数** | `9.4 / 10`（本地优先架构必读） |

---

## 三、三款彩色便签盒（`stickies` / `stickies2` / `stickies3` + 四色主题）

> [!stickies] 便签样式一（`[!stickies]` 默认暖黄便签）
> 适合在长文章节开头记录一句醒目的设计座右铭：**单一事实源留在纯文本 Markdown，所有数据库索引皆为可秒级重建的派生视图。**

> [!stickies2] 便签样式二（`[!stickies2]` 清单贴纸）
> 本周高频写作自检三要素：
> - 跨页引用一律写相对路径 `.md`
> - 按领域和可选专题组织，含文件名最多四段
> - 写完随手跑一遍 `xpkm lint --strict --check`

> [!stickies3|center] 便签样式三居中（`[!stickies3|center]`）
> 支持叠加 `blue`、`pink`、`green`、`yellow` 四种柔和色系与 `center` / `right` 位置修饰。

```ad-flex
> [!stickies3|blue]
> **蓝色便签（`blue`）**
> - 检索测试：`nsc-compute`
> - 检索测试：`nas-gateway`
> - 验证 `d3-nano` 同名消歧

> [!stickies3|pink]
> **粉红便签（`pink`）**
> 工具为人服务，克制插件数量才能换来十年不坏的纯文本资产。

> [!stickies3|green]
> **翠绿便签（`green`）**
> `theme.css` 零外链 `@import`、无 `style-settings` 亦 100% 生效。

> [!stickies3|yellow]
> **琥珀便签（`yellow`）**
> 在没有结构化日志的情况下排查并发问题，无异于闭眼驾驶。
```

---

## 四、康奈尔双栏笔记 / 历史轴 `[!timeline]`（对比日常待办时间轴）

> **双时间轴分工说明**：日常精确到秒的待办与打卡在 `cssclasses: [timeline]` 时间轴页面中使用 `[!timeline]` 时间戳条目（见 [工作待办时间轴](../../work/diary/@INDEX.md)）；而普通知识页中的体系化读书或技术演进复盘使用下方康奈尔双栏 `[!timeline]`（左栏用双层引用 `>>` 写线索与年代，分割线 `---`，右栏用单层 `>` 写详述内容）：

> [!timeline]+ **个人知识库架构三阶段演进（康奈尔双栏 `[!timeline]`）**
>> 阶段一 · 散落纯文本期
> ---
> - 多端同步极快，几乎零配置包袱；
> - 痛点：缺乏结构化元数据契约与语义向量召回，口语化模糊提问难以命中精确章节。
>
>> 阶段二 · 百插件堆叠期
>
> `.obsidian/` 膨胀至 `184 MB`，存在大量 `[[wikilink]]` 与三套冲突主页，多设备同步频繁损坏插件配置。
>
>> 阶段三 · XPKM 二合一终态
>
> 1. 目录锁定 4 层 `Brain / Domain / Topic / Leaf`，全库标准相对链接；
> 2. 单文件 `@local/wiki.db` 同库承载 FTS5、2560 维向量与双向 1-hop 图谱；
> 3. 前端收敛为独立主题 `XPKM` + 模块化 `XPKM Suite` + 内置 6 款开源 `.woff2` 统一字体栈。

---

## 五、宽度百分比、左右浮动、横向卷轴 `nowrap` 与网格画廊 `grid`

> [!note|right 35% indent]+ 右侧 35% 窄栏批注（`right 35% indent`）
> 支持 `10%` 至 `100%`（步进 `5%`）任意宽度与 `left` / `right` / `center` 组合，适合在主干流程旁放置补充背景卡片。

> [!tips left 35%]+ 左侧 35% 提示卡（`[!tips left 35%]`）
> 既支持管道写法 `[!note|35%]`，也兼容空格写法 `[!tips left 35%]`。

当两侧浮动卡片插入正文时，环绕段落依然保持舒适的行高与段距；无论是记录 [UE5 Nanite 渲染管线](../../study/graphics/ue5-nanite-渲染管线笔记.md) 的剔除阶段，还是对照 [实验室现网转发表](../../infra/home-lab/network-access-matrix.md) 的接入规则，都可以用局部窄卡补充上下文而不打断主阅读流。

> [!tips center 70%]+ 居中 70% 重点结论框（`[!tips center 70%]`）
> 居中定宽提示框适合放置架构公理或阶段评审结论，在宽屏显示器上视觉聚焦感更强。

### 5.2 单行横向卷轴展示 `[!example|nowrap]`

> [!example|nowrap] 架构图集单行横向滚动浏览（`nowrap` 不换行修饰）
>
> ![网络拓扑](../../@attachments/showcase/lab-network-topology.svg)
> ![本地推理管线](../../@attachments/showcase/local-llm-pipeline.svg)
> ![Aurora 帧图](../../@attachments/showcase/aurora-frame-graph.svg)
> ![XPKM 检索流](../../@attachments/showcase/xpkm-retrieval-flow.svg)
>
> | 维度 | 单库 SQLite 方案（已采用） | 独立重型向量库方案（已放弃） | 跨设备同步维护成本对比说明 |
> | :--- | :--- | :--- | :--- |
> | 部署复杂度与后台常驻内存开销 | 零守护进程，随 `xpkm.py` 按需打开单文件并毫秒级 `stat` 快检 | 需常驻独立容器或本地服务进程，多占数百 MB 内存与端口配置 | 仅需在飞牛同步排除唯一 `@local/` 目录，删库后数秒即可全量幂等重建 |

### 5.3 无边框自适应网格画廊 `[!example|noborder grid]`

> [!example|noborder grid]+ 四大核心 SVG 架构图网格陈列（`noborder grid`）
>
> ![网络拓扑](../../@attachments/showcase/lab-network-topology.svg)
> ![本地推理管线](../../@attachments/showcase/local-llm-pipeline.svg)
> ![Aurora 帧图](../../@attachments/showcase/aurora-frame-graph.svg)
> ![XPKM 检索流](../../@attachments/showcase/xpkm-retrieval-flow.svg)

---

## 六、六层彩虹大纲缩进线（Rainbow Outline Guides）

阅读视图与实时预览（Live Preview）同步渲染 **6 色循环底部渐隐垂直大纲引导线**（天蓝 → 紫罗兰 → 珊瑚粉 → 暖琥珀 → 青柠绿 → 青碧色）与**多级圆角 `╰──` 悬停层级连接线**：

### List

- 第一层无序核心模块（珊瑚圆点 + Lv1 天蓝渐隐引导线）
	- 第二层子系统拆解（琥珀空心圆 + Lv2 紫罗兰渐隐引导线）
		- 第三层关键实现点 A（翠绿小方块 + Lv3 珊瑚粉渐隐引导线）
		- 第三层关键实现点 B
			- 第四层边界条件校验（Lv4 暖琥珀渐隐引导线）
				- 第五层异常分支兜底（Lv5 青柠绿渐隐引导线）
					- 第六层原子回退断言（Lv6 青碧渐隐引导线）
			- 第四层性能回归采样
		- 第三层验收结论
	- 第二层配套工具链
- 第一层顶层并列条目

### Order List

1. 入口定位与配置合并（Lv1 珊瑚序号）
2. 混合索引与精排流水线（Lv1 珊瑚序号 + 天蓝轴线）
	1. `stat(mtime_ns, size)` 毫秒级变更快检（Lv2 紫罗兰序号）
		1. `H1–H3` 状态机保护代码块与大表格切块（Lv3 粉红序号）
			1. 注入零成本确定性 `Contextual Header`（Lv4 琥珀序号）
			2. 动态字符预算分批请求 `qwen3-embedding-4b`
		2. 写入 L2 归一化 FP32 BLOB 向量
	2. 执行 RRF(`k=60`) 融合与 `d3-nano` 精排
3. 隐私阻断与安全校验
	1. 大小写无关路径归一化
	2. 软链与目录穿越真实路径校验
	3. `blocked_paths_hash` 变更自愈清除
4. Obsidian 前端十模块协同
	1. 首帧同步注册 `XPKM Home` 与 `Todo` 视图
	2. 动态注入 `.obsidian/fonts/` 自带字体
		1. 优先匹配本机 `local(...)` 字体族
5. 跨设备飞牛同步排除 `@local/`
6. 混合有序与无序嵌套大纲验证
	1. 有序二级阶段节点
		- 无序三级检查点 A
			- 无序四级细节项 1
			- 无序四级细节项 2
		- 无序三级检查点 B
	2. 有序二级收尾节点

---

### 彩虹大纲线（多级渐隐与悬停 L 型追踪对照）

- 第一层级 I（Sky Blue `#3B9EFF`）
	- 第二层级 II（Violet `#A77BFF`）
		- 第三层级 III（Coral Rose `#EC5B88`）
			- 第四层级 IV（Amber `#E59A28`）
				- 第五层级 V（Meadow Lime `#6FBD34`）
					- 第六层级 VI（Cyan Teal `#29B89F`）
						- 第七层级 VII（循环 Sky Blue `#3B9EFF`）
							- 第八层级 VIII（循环 Violet `#A77BFF`）
								- 第九层级 IX（循环 Coral Rose `#EC5B88`）
							- 第八层级 2
						- 第七层级 2
				- 第五层级 2
			- 第四层级 2
		- 第三层级 2
	- 第二层级 2
- 第一层级 2
