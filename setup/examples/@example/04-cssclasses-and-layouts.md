---
view-mode: preview
cssclasses:
  - noyaml
type: guide
status: current
updated: 2026-12-25 16:54:31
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
- [封面卡片](05-dataview-queries-and-cards.md)　`cards` 或 `zettelkasten` 配合 Dataview 展示查询结果。
- [时间轴](06-legacy-diary-and-timeline.md)　`timeline` 或 `thino-timeline` 配合 `[!thino]` 分开显示时间与内容。

## 设置横幅

把下面的字段加入已有的属性区。`banner` 填写相对库根的图片路径，示例自带的横幅从 `@example/@attachments/banners/` 选择。`gradient` 使下缘渐隐，`solid` 保留实边，`banner_y` 在 0 到 1 之间调整垂直焦点。

```yaml
banner: "@example/@attachments/banners/glowing-blue-cyber-microchip.jpg"
banner_style: gradient
banner_y: 0.45
banner_icon: 🚀
```

回到[示例目录](@INDEX.md)查看横幅。
