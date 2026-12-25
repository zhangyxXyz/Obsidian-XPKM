---
view-mode: preview
cssclasses:
  - noyaml
type: guide
status: current
updated: 2026-12-25 16:55:15
banner: "@example/@attachments/banners/pastel-retro-synth-poolside-collage.jpg"
banner_y: 0.44
banner_icon: 🧪
summary: 设置图片对齐和宽度，查看网页预览与视频，练习粘贴截图并打开代码文件。
tags:
  - example
  - embed
  - image
created: 2026-12-25 16:54:28
---

# 02 · 图片、媒体与代码文件

[返回示例目录](@INDEX.md)

## 标题内的标签 #xpkm #graphics

在标题末尾输入空格和标签。切换视图，查看标签如何随标题排版。

可编辑流程图见 [Draw.io 插图与主题切换](07-drawio.md)。

## 图片的宽度与对齐

在图片说明里用 `|` 分隔参数。宽度可以写比例或像素数，`diagram` 给透明底的图示添加衬底。点击图片可以打开画廊。下面三张图都来自本页同级的 `@attachments/showcase/` 文件夹。

### 左对齐，宽度 50%

![检索流程示意|50%|left](./@attachments/showcase/xpkm-retrieval-flow.svg)

### 居中，宽度 75%

![渲染帧图示意|center|75%](./@attachments/showcase/aurora-frame-graph.svg)

### 右对齐，宽度 320 像素

![推理流程示意|right|320|diagram](./@attachments/showcase/local-llm-pipeline.svg)

## 网页预览与视频

在链接文字后加 `|embed` 请求预览，用 `|noembed` 保留普通链接。网页摘要与播放器需要网络，能否显示取决于站点和嵌入设置。

[图形学教材中文笔记|embed](https://github.com/NWPU66/Fundamentals-Of-Computer-Graphics-5th-CN)

[SQLite FTS5 文档|embed|center|75%](https://www.sqlite.org/fts5.html)

[Obsidian 官网|noembed|center](https://obsidian.md)

Bilibili 或 YouTube 视频可用图片嵌入语法。下方示例把播放器宽度设为 85%。

![GAMES101 现代计算机图形学入门|center|85%](https://www.bilibili.com/video/BV1X7411F744)

## 粘贴图片

在个人练习页试粘贴一张截图。默认设置下，正式笔记 `study/cs/events.md` 的首张无名截图落在 `@attachments/study/cs/events/events-01.png`。点「共享」可改放 `@attachments/shared/`，点「本文」切回，插入前可以改名。示例区新粘贴的图片默认保存在 `@example/custom/@attachments/` 下。练习页放到 `@example/custom/`，以便升级后继续使用。

## 查看代码文件

启用代码视图后，可以在标签页中查看脚本。下面的链接指向实际文件，试写时请使用副本。

- [Python 命令行入口](../setup/tools/xpkm/xpkm.py)
- [JavaScript 标题模板](../@templates/scripts/getTitleSnippet.js)

也可以在文件列表中打开 `setup/installers/install-xpkm.ps1`。旧布局的安装脚本位于 `setup/install-xpkm.ps1`。
