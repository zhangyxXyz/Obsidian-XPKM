---
type: architecture
status: current
created: 2026-11-18 13:27:15
updated: 2026-12-24 00:12:10
summary: 虚构实验室服务部署导航矩阵：按服务职责定位承载设备，消歧 nsc-compute 宿主机与 nas-gateway 存储虚拟机上的同名实例。
tags:
  - infra
  - home-lab
  - inventory
aliases:
  - 服务清单
  - 容器分工
---

# 实验室服务部署导航

按服务名称与业务职责快速定位示例承载设备。当同一软件（如 PostgreSQL、文件同步、Web 工具）在多台节点上同时存在时，以本页分工矩阵为准。各节点资源配额见 [节点分工与启动顺序](devices/node-roles.md)，域名接入链路见 [内外网访问与转发表](network-access-matrix.md#内网与公网转发表)，证书续期见 [TLS 证书运维清单](tls-certificate-ops.md)。

## 服务分工矩阵

### 一、网络接入、DNS 与异地组网

| 服务组件 | 承载设备页 | 监听地址 / 端口 | 核心职责与边界说明 |
| --- | --- | --- | --- |
| 内网分流 DNS (`CoreDNS`) | [openwrt-router.md](devices/openwrt-router.md) | `172.29.40.2:53` | 将 `*.lab.example.org` 解析至内网网关 `172.29.40.2`，外部公共记录转发上游 DNS |
| Caddy 反向代理与 TLS 终结 | [openwrt-router.md](devices/openwrt-router.md) | `172.29.40.2:443` | 统一 TLS 终结、访问控制列表与 Host 子规则路由 |
| Headscale + 自建 DERP | [edge-relay-north.md](devices/edge-relay-north.md) | `198.51.100.42:443` | `100.118.40.0/24` 异地组网控制平面与低延迟 UDP/HTTPS 中继，部署手册见 [组网指南](../setup-guides/headscale-derp-组网指南.md) |
| 边缘公网 SNI 反代 | [edge-relay-north.md](devices/edge-relay-north.md) | `198.51.100.42:443` | 公网标准 443 入口按业务 Host 经加密隧道回源至内网网关 |

### 二、同名易混服务消歧（`nsc-compute` vs `nas-gateway`）

| 易混服务名 | `nsc-compute`（KVM 宿主机 `172.29.40.10`） | `nas-gateway`（存储虚拟机 `172.29.40.20`） | 检索与排障要点 |
| --- | --- | --- | --- |
| **虚拟化与宿主关系** | 物理宿主机，运行 `libvirtd` 托管来宾虚拟机 | 运行在 `nsc-compute` 之上的 KVM 来宾虚拟机（分配 8 vCPU / 32 GiB） | 查虚拟机启停与宿主存储池去 [nsc-compute.md](devices/nsc-compute.md) |
| **PostgreSQL 数据库** | `PostgreSQL-Git`（端口 `5432`，专供 Gitea 代码仓）与 `PostgreSQL-Metrics` | `PostgreSQL-Storage`（专供 Nextcloud 与文件元数据索引） | 查代码仓数据库去 `nsc-compute`；查网盘元数据去 [nas-gateway.md](devices/nas-gateway.md) |
| **文件同步引擎** | 仅通过 SMB/NFS 挂载共享存储卷 | 主力多端文件同步服务端（排除 `@local/`）+ 独立 `Syncthing`（端口 `22000`） | 个人知识库多端同步排障一律查 [nas-gateway.md](devices/nas-gateway.md) |
| **对象存储与备份** | `MinIO`（`:9000` API / `:9001` Console）存放构建缓存与归档 | `Restic` 定时快照任务，将核心文档与数据库加密备份至对象存储 | 查 S3 Bucket 策略去 `nsc-compute`；查定时备份日志去 `nas-gateway` |
| **AI 与可观测性** | `Ollama`（`:11434` 多端共享）、`Prometheus`（`:9090`）、`Grafana`（`:3030`） | 仅暴露 `node_exporter` 指标供宿主机抓取 | 工作站 `19292` 本地推理与共享 `Ollama` 的分工见 [本地小模型架构](../ai-services/local-llm-architecture.md) |
