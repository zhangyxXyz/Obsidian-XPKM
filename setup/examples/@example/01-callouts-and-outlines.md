---
view-mode: preview
cssclasses:
  - noyaml
type: guide
status: current
updated: 2026-12-25 16:55:15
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

## 自测与折叠

把问题写在 `[!cloze]` 后面，答案放在下一行。桌面上把鼠标移到遮罩上即可查看。

> [!cloze] 橙色和蓝色卡片各有 4 张，从中随机抽一张，抽到蓝色的概率是多少？
> 共有 8 张卡片，每张被选中的机会相同。抽到蓝色的概率为 $4/8=1/2$。

> [!hibox] 悬停查看出题提示
> 在题干中说明每张卡片被抽到的机会相同，避免读者猜测抽取规则。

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

> [!infobox|notitle right 45%]+ ## 读书会
> ![头像|circle](./@attachments/showcase/xpkm-avatar-badge.svg)
>
> | 项目 | 安排 |
> | --- | --- |
> | 时间 | 周六下午 |
> | 地点 | 阅览室 |
> | 准备 | 一本书、一张摘录卡 |

> [!tip|indent] 让文字环绕资料卡
> `[!infobox|notitle right 45%]` 把资料卡放在右侧，宽度占可用区域的 45%。头像说明中的 `circle` 用于圆形裁切，`indent` 给这段说明添加首行缩进。

> [!bookinfo]+ 图书卡 · 《计算机图形学基础》第五版
> ![示意封面|180](./@attachments/showcase/xpkm-book-cover.svg)
>
> | 项目 | 内容 |
> | --- | --- |
> | 原名 | Fundamentals of Computer Graphics |
> | 作者 | Steve Marschner、Peter Shirley |
> | 主题 | 光线追踪、光栅化与采样 |

## 彩色便签与双栏笔记

用 `ad-flex` 把便签排在一起。试着把 `stickies3` 改成 `stickies` 或 `stickies2`，查看其他样式。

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
