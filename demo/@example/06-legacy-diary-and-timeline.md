---
view-mode: preview
type: guide
status: current
updated: 2026-12-25 16:55:15
cssclasses:
  - noyaml
  - timeline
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

## 待办与速记

在日历旁的输入框选择「待办」或「速记」。点击时钟开始新的一组，下方的标签栏用于筛选。下面的日记片段展示两类记录的写法。

```markdown
## 📋 待办清单

#todo

2026-12-24 09:00:00 #xpkm

- [ ] 检查新建日记的目录链接

## 💡 MEMO

#memo

2026-12-24 10:00:00 #阅读 #待整理

- 从相机坐标系推导裁剪平面的方向
- 补一张示意图
```

上例有一项待办、一条含两行的速记。新时间戳只继承章节标签。标注 `#待整理` 的速记可单独筛选，不计入任务完成率。

## 时间轴与总结

在属性区写入 `cssclasses: [timeline]`，用 `[!thino]` 标记每条记录的时间，用 `[!summary]` 写当天的小结。这里的任务和速记仅用于展示。

# 2026-12-24

> [!thino] 2026/12/24 09:30:00 %% [id::demo0001aabbccdd] [thinoType::JOURNAL] %%
> #todo #读书会
> - [x] 选好讨论段落
>   - [x] 记录页码
>   - [x] 抄下关键词
> - [/] 整理讨论问题

> [!thino] 2026/12/24 10:30:00 %% [id::demo0002aabbccdd] [thinoType::JOURNAL] %%
> #memo #读书会
> - 同一段文字里，大家分别注意到了人物的动作和说话前的停顿。下次可以试着分角色朗读。

> [!summary] 每日总结 · 2026-12-24
> - 已完成选段，页码和关键词已附在摘录旁。
> - 讨论问题还在整理，明天补上朗读环节。
