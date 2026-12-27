---
type: guide
status: current
created: 2026-12-27
updated: 2026-12-27
summary: "根据文章用途选择 Obsidian 原生提示框、XPKM 资料卡、看板与页面布局，附可复制的写法和手机阅读建议。"
tags: [setup, obsidian, callout, layout]
aliases: [文章编排, Callout 速查, 提示框与卡片, cssclasses]
---

# 文章排版与 Callout 速查

先把结论和适用条件写在开头。排障笔记按「现象 → 判断依据 → 处理 → 复验」写，操作手册按「准备 → 步骤 → 验收 → 恢复」写。需要提醒风险、对照信息或收起长例子时，再给相应段落加提示框。

## 原生提示框

> [!tip] 先让读者看到判断依据
> 排查搜索漏项时，先核对当前库和目录，再决定是否需要更新索引。

把下面的写法复制到笔记中。每行开头都写 `>`，框内的空行也一样。`+` 默认展开，`-` 默认收起，省略符号就常显。

```markdown
> [!warning] 覆盖文件前
> 确认目标路径和可用备份。

> [!question]- 怎样确认修改生效？
> 用原来的关键词再查一次。
>
> 打开命中的正文，核对修改过的段落。
```

这类提示框只需 Obsidian。手机上可以点标题展开，风险和结论宜常显。

| 内容 | 常用的原生类型 |
| --- | --- |
| 背景、定义、要点 | `note`、`info`、`abstract`（别名 `summary`、`tldr`） |
| 步骤、技巧、验收 | `todo`、`tip`、`success` |
| 疑问、练习、示例、引用 | `question`、`example`、`quote` |
| 警告、危险、失败、缺陷 | `warning`、`danger`、`failure`、`bug` |

更多别名和折叠语法见 [Obsidian 提示框说明](https://help.obsidian.md/callouts)。

## XPKM 主题卡片

> [!infobox]+ 笔记检索方式
>
> | 线索 | 先试什么 |
> | --- | --- |
> | 记得所在目录 | 逐级目录检索 |
> | 记得准确的术语 | 全文检索 |

用 `[!infobox]` 放属性表，`[!bookinfo]` 放书封和书目。下方看板只排版框内列表，适合把一组步骤分成两列。

```markdown
> [!kanban]+ 发布检查
> - 发布前
>   - 核对版本
>   - 准备备份
> - 发布后
>   - 打开首页
>   - 复查搜索结果
```

| 想做什么 | 选用的写法 |
| --- | --- |
| 强调技巧、放小图标或去掉边框 | `[!tips]`、`[!icon]`、`[!blank]` |
| 并排放多个提示框，窄窗自动换行 | 外层 `[!flex]`，内部各框用 `> >` 开头 |
| 左侧写线索，右侧给解释 | `[!cornell]` 内用 `>>` 写线索，隔一行 `>` 再写普通内容 |
| 按时间排列节点 | 在带 `timeline` 页面类的笔记中用 `[!timeline]`，日记自动汇总无需添加 |
| 做复习卡或短提示 | `[!cloze]` 和 `[!hibox]` 依赖悬停或焦点，触屏优先 `[!question]-` |
| 写便签 | `[!stickies]`、`[!stickies2]`、`[!stickies3]` 的标题隐藏，文字放在正文 |
| 自定义链接悬浮预览 | `[!page-preview]` 内写完整摘要，主题在悬浮预览中隐藏其余正文 |

在竖线后加修饰词，例如 `[!stickies3|yellow]` 是黄色便签，`[!example|noborder grid]` 把同一段的多张图片排成网格。多用途文章适合局部卡片，保留其他段落的常规排版。

## 什么时候调整整页

要让整页顶层列表都变成看板，在文首属性里设置 `cssclasses`。例如新建一篇笔记，复制下面的内容后切到阅读视图。已有属性的笔记只合并类名。

```markdown
---
cssclasses: [kanban]
---

- 排查中
  - 核对搜索范围
- 已验证
  - 当前库正确
```

`two-columns` 和 `three-columns` 适合短段落，长代码或手机阅读优先单栏。`cards` 与 `zettelkasten` 只给 Dataview 表格排卡片，需启用 Dataview。涉及隐私时使用已核实的静态列表，Dataview 不执行 XPKM 的 `blocked_paths`。

旧文中的 `ad-flex`、`ad-kanban` 等代码围栏依赖 XPKM Suite 的 M6 模块。仅使用上面的主题提示框无需启用 M6。安装了示例包可查看 `@example/01-callouts-and-outlines.md` 和 `@example/04-cssclasses-and-layouts.md`。需要助手帮忙整理时，参见[日常使用与检索](usage.md)。
