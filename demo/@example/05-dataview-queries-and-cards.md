---
view-mode: preview
type: guide
status: current
updated: 2026-12-25 16:55:15
cssclasses:
  - noyaml
  - cards
summary: 用 Dataview 显示本地书影卡片，统计各分区笔记，并查找最近更新的手册和待读书目。
tags:
  - example
  - dataview
  - cards
---

# 05 · Dataview 查询与封面卡片

[返回示例目录](@INDEX.md)

下方查询需要 Dataview。分区统计还需要启用 JavaScript 查询。Dataview 能读取当前库中它已索引的笔记，不会采用 XPKM 的目录阻断设置。

## 书影卡片

本页的 `cssclasses` 包含 `cards`。查询只取同一示例目录内带 `example-card` 标签的三张资料卡，封面均为本地示意图。

```dataview
TABLE WITHOUT ID
  embed(link(cover_local, "180")) AS "封面",
  link(file.path, title) AS "书影名称",
  category AS "分类",
  author AS "作者或导演"
FROM "@example/sample-cards"
WHERE contains(file.etags, "#example-card") AND cover_local
SORT title ASC
```

可以直接打开[图形学教材](sample-cards/card-tiger-book.md)、[Rust 书目](sample-cards/card-rust-for-rustaceans.md)和[星际穿越](sample-cards/card-interstellar.md)查看卡片字段。

## 最近更新的学习笔记

按文件修改时间列出最近的六篇学习笔记。调整 `LIMIT` 可以改变数量。新库尚无学习笔记时，可以将 `FROM "study"` 改为 `FROM "@example"` 试查本组示例。

```dataview
TABLE WITHOUT ID file.link AS "标题", summary AS "摘要"
FROM "study"
WHERE file.name != "@INDEX" AND summary
SORT file.mtime DESC
LIMIT 6
```

## 分区统计

统计六个分区内的 Markdown 文档，包括日记与时间轴，排除目录页。

```dataviewjs
const sections = ["infra", "study", "work", "life", "shared", "inbox"];
dv.list(sections.map(section => {
  const pages = dv.pages('"' + section + '"')
    .where(page => !["@INDEX", "INDEX"].includes(page.file.name));
  return section + "　" + pages.length + " 篇";
}));
```

## 可复制的查询

将下方代码块连同 `dataview` 围栏复制到启用了 Dataview 的普通笔记中，结果以表格显示。

### 最近更新的操作手册

````markdown
```dataview
TABLE summary AS "摘要", updated AS "更新日期"
FROM "infra"
WHERE type = "sop" AND updated
SORT updated DESC
LIMIT 10
```
````

### 待读书目

给 `study/reading/` 下的一篇读书笔记加上 `#待阅读`，即可用下面的查询找到它。

````markdown
```dataview
TABLE summary AS "阅读线索"
FROM "study/reading"
WHERE contains(file.etags, "#待阅读")
SORT file.name ASC
```
````
