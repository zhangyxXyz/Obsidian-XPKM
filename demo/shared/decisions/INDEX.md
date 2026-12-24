---
cssclasses:
  - moc-index
  - noyaml
view-mode: preview
tags:
  - moc
---

# Decisions · 架构决策记录（ADR）

- **[decisions · 知识库与前端核心选型记录](../INDEX.md)**
	- **存储与混合检索底座**
		- [ADR-001：统一 XPKM 个人知识库与单 SQLite 混合精排架构](adr-001-unified-xpkm-vault.md) — 二合一目录模型与 `@local/wiki.db` 五表架构锁定
	- **桌面与移动阅读工作台**
		- [ADR-002：Obsidian 轻量前端收敛（主题 `XPKM` + 插件 `XPKM Suite`）](adr-002-obsidian-lightweight-suite.md) — 彻底告别百插件冲突，保持 `.obsidian/` 核心 `< 2.5 MB`
