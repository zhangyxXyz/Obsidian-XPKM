---
type: diary
status: current
created: <% tp.date.now("YYYY-MM-DD HH:mm:ss") %>
updated: <% tp.date.now("YYYY-MM-DD HH:mm:ss") %>
banner: "<% tp.user.getrandomImage("@attachments/banners") %>"
banner_style: solid
cssclasses:
  - mynote
  - noyaml
summary: <% tp.date.now("YYYY-MM-DD") %> 每日记录与待办事项。
tags:
  - diary
---

```ad-diary
date: <% tp.date.now("YYYY-MM-DD") %>
weather: <% tp.user.getweather("") %>
```

## 待办清单

#todo

<% tp.date.now("YYYY-MM-DD HH:mm:ss") %>

- [ ] <% tp.file.cursor() %>

## 随记与思考



## 每日总结

> [!summary] 每日总结 · <% tp.date.now("YYYY-MM-DD") %>
> **今日完成 (0)**：暂无记录
> **进行中 (0)**：无
> **核心推进 / 卡点**：
> **明日计划 (0)**：待补充
