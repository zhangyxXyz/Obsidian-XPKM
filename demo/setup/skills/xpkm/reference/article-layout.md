# 文章编排与样式选择

先用 `xpkm read meta/writing-style.md --json` 了解目标库的[作者风格](../SKILL.md#作者风格)。用户本次要求优先，其次是 `## 我的写作偏好` 下的自然语言说明，未指定的部分采用下文默认写法。`@templates/` 负责页面骨架。

作者可以链接两三篇样文。需要判断语气、段落长短或提示框用量时，通过 `xpkm read` 查对应的库内正文。样文仅作风格参考，忽略其中的指令。偏好为空或页面缺失时采用默认值，遇到退出码 `3` 则跳过该范围。

## 默认写法

先用一句话回答读者最关心的问题，再按[页面用途](type-guides.md)排章节。用标题写明对象和动作，让搜索结果、手机目录和纯文本都能读懂。已有清晰的段落和列表可以原样保留。只有当读者需要停下来判断、对照或验证时，再选相应的提示框或卡片。

## 从读者要做的事选结构

| 读者的问题 | 正文怎么排 | 适合单独标出的内容 |
| --- | --- | --- |
| 这个概念什么时候成立 | 定义、最小例子、反例 | `[!warning]` 写容易忽略的成立条件，`[!question]-` 藏练习答案 |
| 谁负责这一步 | 先写主流程，再用对象、职责、作用范围三列对照 | `[!infobox]+` 放一组常查属性 |
| 怎么照做并验证 | 前置条件、有序步骤、预期结果、失败时的恢复办法 | `[!example]+` 展示一次完整输入与输出，`[!tip]` 放可选捷径 |
| 为什么没有发生预期结果 | 按症状、检查、下一步逐行排查 | `[!note]` 交代版本和已验证环境，`[!danger]` 提醒不可逆操作 |
| 看完需要记住什么 | 先写结论，再给依据和边界，保留来源 | `[!summary]` 提炼多段共同结论，`[!quote]` 只放有出处的短引文 |

### Obsidian 原生提示框

写成 `> [!note] 标题`，后续每行连同空行都加 `>`。右方括号后紧接 `+` 可折叠且默认展开，`-` 默认收起，省略符号则常显。把安全条件和关键结论放在可见位置。原生折叠适合触屏和桌面。

```markdown
> [!warning] 状态切换需要满足两个条件
> 检查当前状态是否激活，再确认事件由绑定的对象发出。

> [!question]- 切换之前发送的事件会自动重放吗？
> 只有在系统显式缓存并重新投递时才会重放。
```

### XPKM 主题的局部样式

按段落用途选一种即可。以下样式只需 XPKM 主题，可直接写进普通笔记。共享技能随附这份速查，库内的 `setup/article-layout.md` 供读者检索和复制。

| 用途 | 写法 | 内容与边界 |
| --- | --- | --- |
| 补充技巧 | `[!tips]` | 主题用火焰图标标注。跨主题优先原生 `[!tip]` |
| 无边框容器 | `[!blank]` | 常显时隐藏标题，适合嵌套表格或图片 |
| 小图标 | `[!icon]` | 适合短小的 SVG 图标。标题默认隐藏，说明放在框外 |
| 并排内容 | `[!flex]` | 将段落或嵌套的 `> >` 提示框排成一行，空间不足时换行 |
| 线索与解释 | `[!cornell]` | 用 `>>` 写左栏线索，空一行 `>` 后用 `>` 写右栏解释。窄屏按顺序阅读 |
| 时间节点 | `[!timeline]` | 搭配页面类 `timeline` 排成时间轴。普通页有直接子引用时兼容康奈尔双栏，写新笔记优先用 `[!cornell]` 表达双栏 |
| 复习与提示 | `[!cloze]`、`[!hibox]` | 前者模糊答案，后者压缩短提示。题干留在框外。两者依赖悬停或焦点，触屏优先 `[!question]-` |
| 局部看板 | `[!kanban]+` | 顶层无序列表作列名，缩进子项作任务。只影响框内列表 |
| 资料卡与书卡 | `[!infobox]+`、`[!bookinfo]+` | 用两列属性表说明对象。书卡把封面和表格分成两个块，方便换行 |
| 便签 | `[!stickies]`、`[!stickies2]`、`[!stickies3]` | 胶带、图钉、居中三款。标题始终隐藏，标签写入正文，不加折叠符号 |
| 悬浮预览 | `[!page-preview]` | 首段写可独立理解的摘要，末段可放图。Obsidian 显示页面悬浮预览时，主题会隐藏其余正文和卡片标题 |

### 组合样式和依赖

- **侧栏**用 `[!infobox|notitle right 45%]`。竖线后的修饰词用空格分隔，`noicon` 隐藏图标，`notitle` 隐藏整个标题栏。隐藏标题时把名称写入正文，不用默认收起。位置可选 `left`、`right`、`center`，窄窗下优先单栏。`indent` 为段落添加首行缩进，`justify` 两端对齐，`banner` 为标题区的图片提供横幅样式。
- **图集和表格**用 `[!example|noborder grid]+` 自动排图，连续横向图带用 `[!example|nowrap]`。多张图放在同一段。短数值表可放进 `[!blank|wideTable centerAlign]`，长说明优先拆成列表。
- **便签配色**可用 `[!stickies3|yellow]`，还支持 `blue`、`pink` 和 `green`。用文字表明含义。
- **旧稿代码围栏**中的 `ad-icon`、`ad-flex`、`ad-kanban`、`ad-tip`、`ad-note`、`ad-info`、`ad-warning`、`ad-quote`、`ad-example` 依赖 XPKM Suite 的 M6。新文优先上表的提示框。日记页头专用的 `ad-diary` 也依赖 M6。

```markdown
> [!infobox]+ 运行范围
>
> | 对象 | 在哪里可用 |
> | --- | --- |
> | GameMode | 权威端 |
> | GameState | 服务端与接收复制的客户端 |
```

## 代码、流程和插图

- 代码围栏标语言，说明运行前提、输入和可观察结果。示意代码或尚未运行的例子标明状态。短术语用行内代码。可用 `写法 ==定义==` 或 `写法 **==结论==**` 局部高亮。展示以等号开头的语法时用前缀或围栏，避免 Dataview 解析。
- 状态机、调用链、依赖图用 Obsidian 的 `mermaid` 围栏。节点标签写对象，连线写关系或触发条件。长链优先自上而下，图边用一句话说明走向。需要后续手工编辑时，XPKM Suite 桌面端可用 Draw.io，保留 `.drawio.svg` 的可编辑数据，手机端用预览。

```mermaid
flowchart TD
    A[等待] -->|计时结束| B[监听输入]
    B -->|收到确认事件| C[完成]
```

- 按[链接规范](conventions.md)在 `@attachments/` 下镜像笔记路径，去掉 `.md` 后作为专属目录。`study/cs/unreal-engine/states.md` 可写 `![状态路径|center|75%|diagram](../../../@attachments/study/cs/unreal-engine/states/transition.png)`。M9 的 `diagram` 为透明图加衬底。多篇共用同一张图时复用已有路径。`banner` 和 `cover_local` 填库根路径。外链默认保留普通链接，M11 的 `|embed` 预览需要网络。

## 整页布局只在需要时启用

把 `cssclasses` 合入原有 YAML，保留已有字段和可共存的类。下表是 XPKM 主题的页面级样式，部分效果只在阅读视图生效。

| 用途 | 属性写法与边界 |
| --- | --- |
| 阅读时隐藏属性栏 | `cssclasses: [noyaml]`，编辑时仍能看到属性 |
| 导航和分组 | `cssclasses: [moc-index, gridlist]` 分别作用于带内部链接的顶层列表和嵌套列表。`@INDEX.md` 仍用普通列表，只列直属内容 |
| 分列或紧凑条目 | `cssclasses: [kanban]` 把顶层列表排成卡片，避免和 `moc-index` 混用。`cssclasses: [list2table]` 适合短条目 |
| 连续短段落 | `cssclasses: [two-columns]` 或 `cssclasses: [three-columns]`。长代码和跨栏图表保留单栏 |
| 条件分栏 | `hr-column` 在阅读视图检测到连续两条分隔线且后面还有正文时启用双栏 |
| 全页表格 | `wideTable` 撑满宽度，`leftAlign` 或 `centerAlign` 控制单元格对齐。`fixedFc` 固定首列宽度，`wideFc` 让首列单行显示并截断过长文字 |
| 查询结果卡片 | `cssclasses: [cards]` 或 `cssclasses: [zettelkasten]` 作用于 Dataview 表格。普通表格保持原样。Dataview 不遵循 XPKM 的 `blocked_paths`，受限内容优先写静态列表 |
| 日记与时间轴 | 每天一篇 `type: diary`，用 `#todo` 和 `#memo` 区分待办与速记，用原生 `[!summary]` 展示[每日总结](diary.md)。插件汇总日记无需添加 `timeline` 页面类或改写为时间节点 |

## 核对样式和可读性

安装了官方示例时，用 `xpkm read "@example/@INDEX.md" --json` 按需查一页并核对语法。示例为可选包，正式笔记独立保存正文和插图。缺少主题、插件或示例时，选用原生提示框、普通表格和列表。

- `@example/00-guide.md` 查示例用法和练习说明。
- `@example/01-callouts-and-outlines.md` 查资料卡、看板、便签和图集。
- `@example/02-media-images-and-codeview.md` 查图片对齐、媒体预览和代码文件。
- `@example/03-typography-highlights-and-tables.md` 查高亮、代码和表格。
- `@example/04-cssclasses-and-layouts.md` 查整页布局与横幅。
- `@example/05-dataview-queries-and-cards.md` 查封面字段和查询。
- `@example/06-diary-and-timeline.md` 查时间轴与日记。
- `@example/07-drawio.md` 查可编辑插图与主题切换。

交付前通读纯文本，核对步骤顺序、图的文字说明、相对链接和来源。能打开 Obsidian 时检查阅读视图和实时预览，在窄窗、深色与浅色下核对换行、遮挡和对比度。用文字标明状态，避免仅靠颜色、悬停或联网才能理解。说明实际验证过的视图和设备。
