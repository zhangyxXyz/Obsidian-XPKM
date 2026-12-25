---
cssclasses:
  - moc-index
  - noyaml
view-mode: preview
tags:
  - moc
---

# Project Aurora · 核心架构与专项技术方案

- [Project Aurora 客户端架构总览](architecture-overview.md) — 模块化子系统分层、`1440p @ 60 FPS` 耗时切分与渲染底座联动
- [战术瞄准与空间声纹雷达优化方案](aiming-acoustics-优化方案.md) — 同屏 6 声源优先级裁剪、载具巡航锁敌挂起与小地图 `28×28 dp` 热区保护
- [资产序列化与 Timeline 字节码提交门禁规范](asset-serialization-门禁规范.md) — Pre-Commit 双向哈希反查，杜绝夜间构建解包崩溃
