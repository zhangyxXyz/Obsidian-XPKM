---
view-mode: preview
type: guide
status: current
updated: 2026-12-25 16:55:15
cssclasses:
  - noyaml
summary: 用 ad-diary、ad-icon 和 ad-flex 呈现日历与日程，按时间记录待办、速记和每日总结。
tags:
  - example
  - timeline
  - diary
---

# 06 · 日历、时间轴与每日总结

[返回示例目录](@INDEX.md)

## 单日日历

在 `ad-diary` 中填写日期和天气。这里用一组固定的示例数据。

```ad-diary
date: 2026-12-24
weather: 晴，有微风
```

## 日历图标与年度进度

`ad-icon` 可显示内嵌的 SVG。进度条使用一年中的日期序号，2026 年 12 月 24 日是当年的第 358 天。

```ad-icon
<svg xmlns="http://www.w3.org/2000/svg" aria-label="Calendar" role="img" viewBox="0 0 512 512" width="96" height="96">
  <path d="m512,455c0,32 -25,57 -57,57l-398,0c-32,0 -57,-25 -57,-57l0,-327c0,-31 25,-57 57,-57l398,0c32,0 57,26 57,57l0,327z" fill="#efefef"/>
  <path d="m484,0l-47,0l-409,0c-15,0 -28,13 -28,28l0,157l512,0l0,-157c0,-15 -13,-28 -28,-28z" fill="#cf5659"/>
  <text x="36" y="138" fill="#ffffff" font-family="'Segoe UI', 'Microsoft YaHei', sans-serif" font-size="108px" font-weight="700">十二月</text>
  <text x="256" y="385" fill="#334155" font-family="'JetBrains Mono', 'Segoe UI', sans-serif" font-size="220px" font-weight="700" text-anchor="middle">24</text>
  <text x="256" y="468" fill="#64748b" font-family="'Segoe UI', 'Microsoft YaHei', sans-serif" font-size="56px" text-anchor="middle">星期四</text>
</svg>
```

> [!blank]
> [timeline358::timeline]

```ad-flex
> [!infobox]+ 读书会日程
> - 09:30 选段
> - 10:30 交流
> - 11:00 整理笔记
```

## 单日日记

每条轨道每天写一篇 Markdown。工作、私人和研学的默认目录分别是 `work/diary/`、`life/diary/`、`study/diary/`。按月存放时，下面这篇工作日记的路径是 `work/diary/2026-12/2026-12-24.md`。也可按季度、按年分目录或直接平铺。

在日历中选择日期和轨道，再用「待办」或「速记」写入对应章节。时间轴按日期汇总这些日记。本页只展示写法。

```markdown
---
type: diary
tags: [diary, work]
---

# 2026-12-24

## 📋 待办清单

#todo

2026-12-24 09:30:00 #读书会

- [x] 选好讨论段落
  - [x] 记录页码
  - [x] 抄下关键词
- [/] 整理讨论问题

## 💡 MEMO

#memo

2026-12-24 10:30:00 #读书会 #待整理

- 大家注意到了不同的细节，有人留意人物的动作，有人留意说话前的停顿。
- 下次可以试着分角色朗读。

2026-12-24 11:00:00

- 笔记里先放摘录，再写自己的理解。

## 每日总结

> [!summary] 每日总结 · 2026-12-24
> - 已完成选段，页码和关键词已附在摘录旁。
> - 讨论问题还在整理，明天补上朗读环节。
```

## 在时间轴中查看

`#todo` 和 `#memo` 分别独占一行。一个时间戳下的多行速记合并显示。下一时间戳沿用章节标签，清空上一组的局部标签。上例有两条速记，只有第一条带 `#待整理`。速记不计入任务完成率。

> [!summary] 每日总结 · 2026-12-24
> - 已完成选段，页码和关键词已附在摘录旁。
> - 讨论问题还在整理，明天补上朗读环节。
