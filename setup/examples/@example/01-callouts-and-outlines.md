---
view-mode: preview
cssclasses:
  - noyaml
type: guide
status: current
updated: 2026-12-27
banner: "@example/@attachments/banners/layered-blue-ridge-mountains.jpg"
banner_style: gradient
summary: 用自测、看板、资料卡、彩色便签、双栏笔记、网格图集和多级列表组织内容。
tags:
  - example
  - callout
  - outline
---

# 01 · 提示框与大纲

[返回示例目录](@INDEX.md)

> [!page-preview] 本页导读
> 跟着一场周末读书会，试用自测卡、看板、便签和康奈尔笔记。切到编辑视图即可查看每种写法。

从[示例导读](00-guide.md)悬停预览本页时，XPKM 主题只展示上面这段摘要。打开笔记即可阅读全文。

## 图标与活动安排

> [!icon]
> ![读书会徽标|88](./@attachments/showcase/xpkm-avatar-badge.svg)

> [!flex]
> **周六 14:00**　阅览室集合
>
> **14:15**　交换摘录卡
>
> **14:30**　分组讨论

`[!icon]` 放小图，`[!flex]` 把各段安排并排显示。用单独一行 `>` 隔开各段，空间不足时会自动换行。

## 自测与折叠

把问题写在 `[!cloze]` 后面，答案放在下一行。桌面上把鼠标移到遮罩上即可查看。

> [!cloze] 橙色和蓝色卡片各有 4 张，从中随机抽一张，抽到蓝色的概率是多少？
> 共有 8 张卡片，每张被选中的机会相同。抽到蓝色的概率为 $4/8=1/2$。

> [!hibox] 悬停查看出题提示
> 在题干中说明每张卡片被抽到的机会相同，避免读者猜测抽取规则。

> [!tips] 试着换个条件
> 如果先抽走一张蓝卡且不放回，下一张是蓝卡的概率会怎样变化？

## 看板

在 `[!kanban]` 里用一级列表作列名，缩进的子项放入相应列。

> [!kanban]+ 周末读书会
> - 待准备
> 	- [ ] 选一段书摘
> 	- [ ] 准备讨论题
> - 进行中
> 	- [/] 整理插图
> - 已完成
> 	- [x] 确认地点

也可以把列表写在 `ad-kanban` 代码块中。

```ad-kanban
- **阅读前**
  - 写下一个问题
  - 浏览章节标题
- **阅读中**
  - 标记原句
  - 记下页码
- **阅读后**
  - 复述结论
  - 交换想法
```

## 资料卡与图书卡

> [!infobox|right 45%] 摘录卡
> | 字段 | 例子 |
> | --- | --- |
> | 主题 | 等概率抽样 |
> | 关键词 | 放回、不放回 |

在右侧资料卡中列出讨论主题，正文留给推理过程。抽走一张蓝卡后，剩余 7 张卡中有 3 张蓝卡，下一张抽到蓝卡的概率是 $3/7$。

`right 45%` 表示靠右排列，占可用宽度的 45%。想用一张图片代替标题时，再加 `notitle`。

### 用图片标识资料卡

> [!infobox|notitle right 45%]
> ![头像|circle](./@attachments/showcase/xpkm-avatar-badge.svg)
>
> | 项目 | 安排 |
> | --- | --- |
> | 时间 | 周六下午 |
> | 地点 | 阅览室 |
> | 准备 | 一本书、一张摘录卡 |

> [!tip|indent] 让文字环绕资料卡
> 头像说明中的 `circle` 用于圆形裁切，`indent` 给这段说明添加首行缩进。下一节标题会回到整行。

### 封面与书目信息

> [!bookinfo]+ 图书卡 · 《计算机图形学基础》第五版
> ![示意封面|180](./@attachments/showcase/xpkm-book-cover.svg)
>
> | 项目 | 内容 |
> | --- | --- |
> | 原名 | Fundamentals of Computer Graphics |
> | 作者 | Steve Marschner、Peter Shirley |
> | 主题 | 光线追踪、光栅化与采样 |

## 彩色便签与双栏笔记

便签不显示标题栏，把标题写在正文里。下面依次是胶带、图钉和居中便签。

> [!stickies]
> **会前**
>
> 选一段最想和大家讨论的原文，记下页码。

> [!stickies2]
> **会中**
>
> 请同伴用自己的话讲一遍，记下理解不同的地方。

> [!stickies3]
> **会后**
>
> 给未来的自己留一道能检验理解的问题。

### 一组彩色便签

启用 XPKM Suite 的代码块渲染后，可以用 `ad-flex` 把便签排在一起。

```ad-flex
> [!stickies3|yellow]
> **问题**
> 为什么要记录页码？

> [!stickies3|blue]
> **原文**
> 只摘录和问题有关的句子。

> [!stickies3|pink]
> **出处**
> 记下书名、版本和页码。

> [!stickies3|green]
> **复述**
> 合上书，用自己的话回答。
```

### 康奈尔笔记

用 `>>` 写左栏线索，空一行 `>`，再用 `>` 写右栏说明。

> [!cornell] 抽样时该问什么？
>> 总数变了吗？
>
> 抽走一张卡且不放回，总数从 8 变成 7。
>
>> 蓝卡还剩几张？
>
> 取走的是蓝卡，所以蓝卡从 4 张变成 3 张。

在没有 `timeline` 页面类的普通笔记里，`[!timeline]` 加上嵌套引用也能排成双栏。下例展示读书会的讨论过程。

> [!timeline]+ 阅读笔记
>> 线索
> ---
> 对同一段文字，不同读者可能提出不同的问题。
>
>> 材料
>
> 各自挑一句能够支持自己理解的原文。
>
>> 总结
>
> 记录达成共识的部分，留下一个下次讨论的问题。

## 并排提示框与图集

> [!note|left 45%] 左栏
> 在类型后写 `|left 45%`。

> [!tips|right 45%] 右栏
> 在类型后写 `|right 45%`。

拖动窗格边界，观察两栏在窄屏下如何重排。

### 网格画廊

`grid` 按可用宽度排列图片，`nowrap` 让图片在一行中横向滚动。以下插图仅用于演示排版。

> [!example|noborder grid]+ 自适应网格画廊（`[!example|noborder grid]`）
>
> ![检索流水线](./@attachments/showcase/xpkm-retrieval-flow.svg)
> ![本地推理拓扑](./@attachments/showcase/local-llm-pipeline.svg)
> ![渲染帧图](./@attachments/showcase/aurora-frame-graph.svg)
> ![网络拓扑](./@attachments/showcase/lab-network-topology.svg)

> [!example|nowrap] 横向滚动图集
>
> ![检索流水线](./@attachments/showcase/xpkm-retrieval-flow.svg)
> ![本地推理拓扑](./@attachments/showcase/local-llm-pipeline.svg)
> ![渲染帧图](./@attachments/showcase/aurora-frame-graph.svg)
> ![网络拓扑](./@attachments/showcase/lab-network-topology.svg)

## 多级大纲

在列表项开头按 `Tab` 增加一层，按 `Shift + Tab` 减少一层。下面的第七层会回到第一层的颜色。

- 读书会
	- 讨论主题
		- 第一章
			- 关键段落
				- 术语
					- 例子
						- 补充问题
