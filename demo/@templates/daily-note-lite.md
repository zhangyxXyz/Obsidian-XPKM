---
type: note
status: current
summary: "{{date}} 单日深度复盘与阶段工作记录。"
created: "{{date}}"
updated: "{{date}}"
tags: [daily-review]
---

> [!icon]
> <svg xmlns="http://www.w3.org/2000/svg" aria-label="Calendar" role="img" viewBox="0 0 512 512" width="88" height="88">
>   <rect width="512" height="512" rx="56" fill="#efefef"/>
>   <path d="M0 56C0 25.07 25.07 0 56 0h400c30.93 0 56 25.07 56 56v124H0V56z" fill="#cf5659"/>
>   <g fill="#f3aab9">
>     <circle cx="456" cy="128" r="13"/>
>     <circle cx="456" cy="88" r="13"/>
>     <circle cx="414" cy="128" r="13"/>
>     <circle cx="414" cy="88" r="13"/>
>     <circle cx="372" cy="128" r="13"/>
>     <circle cx="372" cy="88" r="13"/>
>   </g>
>   <text x="32" y="138" fill="#ffffff" font-family="Inter, 'Microsoft YaHei', sans-serif" font-size="96" font-weight="700">{{date:MMM}}</text>
>   <text x="256" y="388" fill="#445261" font-family="Inter, 'Microsoft YaHei', sans-serif" font-size="232" font-weight="700" text-anchor="middle">{{date:DD}}</text>
>   <text x="256" y="472" fill="#66757f" font-family="Inter, 'Microsoft YaHei', sans-serif" font-size="56" text-anchor="middle">{{date:dddd}}</text>
> </svg>

> [!blank]
> [timeline{{date:DDD}}::timeline]

> [!flex]
> > [!infobox|noicon]- 🔖 当日新建与更新页面
> > ```dataviewjs
> > const rawCreated = dv.current().created;
> > const day = rawCreated?.toISODate
> >   ? rawCreated.toISODate()
> >   : String(rawCreated || dv.current().file.name).slice(0, 10);
> > const excluded = [".obsidian/", "@raw/", "@local/", "@attachments/", "setup/"];
> > const pages = dv.pages()
> >   .where(p => !excluded.some(prefix => p.file.path.startsWith(prefix)))
> >   .where(p => p.file.cday?.toISODate() === day || p.file.mday?.toISODate() === day)
> >   .sort(p => p.file.mtime, "desc");
> > dv.list(pages.map(p => p.file.link));
> > ```

## 今日重点与产出

- [ ] 核心交付项 1
- [ ] 核心交付项 2

## 复盘与沉淀

- **关键进展**：
- **问题与根因**：
- **可沉淀至正式知识页的条目**：

## 明日计划

- [ ] 下一步优先事项
