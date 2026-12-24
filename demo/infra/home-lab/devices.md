---
type: hub
status: current
created: 2026-11-18 13:05:43
updated: 2026-12-24 00:12:10
summary: 虚构示例实验室设备专题 Hub：汇总计算宿主机、存储虚拟机、边缘网关与云端组网中继节点的角色分工与叶子页导航。
tags:
  - infra
  - home-lab
  - devices
  - hub
aliases:
  - 设备总览
  - 实验室节点
---

# 实验室设备专题总览（Topic Hub）

> 本专题全部网段、域名、主机规格与服务列表均为 **100% 虚构示例数据**，仅用于演示 XPKM 四层 Topic Hub / Leaf 组织与同名服务消歧检索。

本专题聚合 `172.29.40.0/24` 虚构实验室子网与 `100.118.40.0/24` 组网中的四台示例节点。若需按软件或容器名称反查部署位置，请先看 [实验室服务部署导航](service-inventory.md)；若需排查域名与端口转发，请查 [内外网访问与转发表](network-access-matrix.md)。

## 核心节点清单（下属叶子页）

| 设备叶子页 | 内网 / 组网地址 | 系统环境 | 核心定位与职责边界 |
| --- | --- | --- | --- |
| [nsc-compute.md](devices/nsc-compute.md) | `172.29.40.10` / `100.118.40.10` | Debian 12 + KVM | **物理计算与虚拟化宿主机**：运行 `libvirtd` 承载来宾虚拟机，托管 Gitea、MinIO、Ollama、Prometheus 与 Grafana |
| [nas-gateway.md](devices/nas-gateway.md) | `172.29.40.20` / `100.118.40.20` | Linux NAS VM | **存储与文件同步虚拟机**：运行在 `nsc-compute` 上，专职多端知识库同步、SMB/WebDAV、快照备份与个人网盘 |
| [openwrt-router.md](devices/openwrt-router.md) | `172.29.40.2` / `100.118.40.2` | Linux Edge Gateway | **内网 DNS 与反向代理网关**：承载 `CoreDNS` 内外网分流解析、`Caddy` TLS 反向代理与异地组网子网路由转发 |
| [edge-relay-north.md](devices/edge-relay-north.md) | `198.51.100.42` / `100.118.40.1` | Debian 12 Cloud | **云端中继与协调节点**：承载公网 443 SNI 反向代理、Headscale 控制平面及自建 DERP 中继服务 |

## 资源分配与依赖顺序

1. **冷启动顺序**：物理宿主机 [nsc-compute.md](devices/nsc-compute.md) 存储池挂载完成后，按 `autostart` 优先级依次拉起 [openwrt-router.md](devices/openwrt-router.md)（恢复内网 DNS 与网关）→ [nas-gateway.md](devices/nas-gateway.md)（恢复存储共享与多端同步）。
2. **证书更新下发**：由 [edge-relay-north.md](devices/edge-relay-north.md) 与 [openwrt-router.md](devices/openwrt-router.md) 按 [TLS 证书运维清单](tls-certificate-ops.md) 完成续期后推送至各后端节点。
