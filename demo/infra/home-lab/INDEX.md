---
cssclasses:
  - moc-index
  - noyaml
view-mode: preview
tags:
  - moc
---

# Home Lab · 实验室网络与设备拓扑

> 办公设备启用 `@local/config.company-demo.yaml`（`blocked_paths: ["life", "infra/home-lab"]`）时，本子域在检索、读取与看板中整体硬阻断隐身。

## 服务路由与安全运维

- [实验室服务部署导航](service-inventory.md) — 同名容器与数据库在计算宿主机与存储虚拟机间的职责边界
- [实验室网络访问链路与现网转发表](network-access-matrix.md) — Split-Horizon DNS、Caddy 反向代理与 20 条示例端口映射总表
- [TLS 通配符证书签发与自动重载规程](tls-certificate-ops.md) — 双域名 ACME `DNS-01` 续期与热加载核查清单

## 下属三级专题入口（Topic Hub）

- **[devices · 核心设备专题 Hub](devices.md)** — 统一索引物理虚拟化宿主机、存储网关、边缘安全网关与云端中继四台示例设备档案
