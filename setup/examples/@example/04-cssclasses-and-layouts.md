---
view-mode: preview
cssclasses:
  - noyaml
type: guide
status: current
updated: 2026-12-27
summary: 通过 cssclasses 选择目录、看板、分栏与时间轴布局，并用 banner 添加页头图片。
tags:
  - example
  - cssclasses
---

# 04 · 页面布局与横幅

[返回示例目录](@INDEX.md)

## 选择页面布局

在笔记开头的属性区填写 `cssclasses`。例如，把下面这段放在一篇空白笔记的第一行，再写两段文字，切到阅读视图。

```yaml
---
cssclasses: [noyaml, two-columns]
---
```

- [隐藏属性栏](@INDEX.md)　`noyaml` 隐藏阅读视图顶部的笔记属性。
- [目录网格](sample-cards/layout-gridlist-moc.md)　`moc-index` 和 `gridlist` 配合，用嵌套列表分组。
- [列表看板](sample-cards/layout-kanban-list.md)　`kanban` 把顶层列表项排成卡片。
- [紧凑列表](sample-cards/layout-list2table.md)　`list2table` 把一组简短说明排成条带。
- [双栏阅读](sample-cards/layout-two-columns.md)　`two-columns` 或 `three-columns` 让长文分栏。缩窄窗格，观察文字如何重排。
- **按条件分栏**　`hr-column` 在阅读视图中检测到连续两条分隔线，且后面还有正文时，将整页排成双栏。试着在两个段落之间写两行 `***`，前后各留一空行。
- [封面卡片](05-dataview-queries-and-cards.md)　`cards` 或 `zettelkasten` 配合 Dataview 展示查询结果。
- **手写时间轴**　`timeline` 将连续的 `[!timeline]` 节点沿竖线排列。把每个时间点写在节点标题里。
- [单日日记与时间轴](06-diary-and-timeline.md)　用独立的 `#todo`、`#memo` 和时间戳分组，时间轴自动汇总各天的记录。

## 调整整页表格

在[表格示例](03-typography-highlights-and-tables.md)的个人副本中试试这一组合。

```yaml
cssclasses: [noyaml, wideTable, leftAlign, fixedFc]
```

| 想调整的部分 | 页面类与效果 |
| --- | --- |
| 表格宽度 | `wideTable` 让表格占满正文可用宽度。 |
| 单元格对齐 | `leftAlign` 左对齐，换成 `centerAlign` 可让内容水平、垂直居中。 |
| 首列宽度 | `fixedFc` 固定为 `8em`，长词可以换行。换成 `wideFc` 后，首列内容保持单行，超过 `36em` 的部分用省略号表示。 |

## 设置横幅

把下面的字段加入已有的属性区。`banner` 填写相对库根的图片路径，示例自带的横幅从 `@example/@attachments/banners/` 选择。`gradient` 使下缘渐隐，`solid` 保留实边，`banner_y` 在 0 到 1 之间调整垂直焦点。

```yaml
banner: "@example/@attachments/banners/glowing-blue-cyber-microchip.jpg"
banner_style: gradient
banner_y: 0.45
banner_icon: 🚀
```

回到[示例导读](00-guide.md)查看这张横幅。
