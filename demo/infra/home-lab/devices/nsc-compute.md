---
type: architecture
status: current
created: 2026-11-20 10:29:18
updated: 2026-12-24 00:12:11
summary: 虚构实验室 KVM 物理计算与虚拟化宿主机（172.29.40.10），承载 libvirt 来宾虚拟机以及 Gitea、MinIO、Ollama、Prometheus 与 Grafana。
tags:
  - infra
  - nsc
  - hypervisor
aliases:
  - 计算宿主机
  - 虚拟化宿主机
---

# NSC-Compute · KVM 物理计算与虚拟化宿主机

`nsc-compute`（虚构内网 `172.29.40.10`，容器子网 `172.29.50.x`，虚构组网 `100.118.40.10`）是示例实验室的底层物理宿主机，负责管理冗余存储池、`libvirtd` KVM 虚拟化生命周期，以及常驻的开发基础设施与共享 AI 服务。

> **同名消歧提示**：多端知识库同步服务端、WebDAV `:8088` 与网盘服务并不直接跑在宿主机上，而是部署在来宾虚拟机 [nas-gateway.md](nas-gateway.md)（`172.29.40.20`）内。跨节点服务对照见 [service-inventory.md](../service-inventory.md)。

## 一、承载的 KVM 虚拟机（`libvirtd`）

| 虚拟机名称 | 关联档案 | 状态 | vCPU | 分配内存 | 自启策略 | 核心角色 |
| --- | --- | --- | ---: | ---: | --- | --- |
| `openwrt-router` | [openwrt-router.md](openwrt-router.md) | 运行中 | 4 | 4 GiB | 开启（优先级 1） | 内网网关、`CoreDNS` 分流解析与 `Caddy` 反向代理 |
| `nas-gateway` | [nas-gateway.md](nas-gateway.md) | 运行中 | 8 | 32 GiB | 开启（优先级 2） | 存储系统、多端文件同步服务端与定时快照备份 |
| `bld-win01` | 内部构建节点 | 按需唤醒 | 8 | 32 GiB | 关闭 | `project-aurora` 夜间 Shader DDC 预热与自动化打包机 |
| `net-sandbox` | 隔离测试机 | 已关机 | 4 | 4 GiB | 关闭 | 路由策略与防火墙变更演练沙箱 |

## 二、核心 Docker 服务清单

宿主机上所有常驻容器均以 `privileged: false` 运行，对外访问统一经 [现网转发表](../network-access-matrix.md#内网与公网转发表) 收口：

| 容器名称 | 网络 | 监听地址 / 端口 | 核心用途与上下游关联 |
| --- | --- | --- | --- |
| `Gitea` | `app-vlan` | `172.29.50.81:3000` / `:2222` | 私有代码仓、CI Pipeline 与设计文档版本备份 |
| `PostgreSQL-Git` | `app-vlan` | `172.29.50.82:5432` | **Gitea 专属 PostgreSQL 实例**（每日零点快照落入 MinIO） |
| `MinIO` | `bridge` | `172.29.40.10:9000`（API）/ `:9001` | S3 兼容对象存储，存放构建缓存、数据库冷备与资产包 |
| `Ollama` | `bridge` | `172.29.40.10:11434` | 供移动设备与轻薄本共享的常驻轻量推理服务（与工作站本地 `19292` 的分工见 [本地小模型架构](../../ai-services/local-llm-architecture.md)） |
| `Prometheus` | `bridge` | `172.29.40.10:9090` | 汇总采集宿主机、虚拟机与边缘网关运行时指标 |
| `Grafana` | `bridge` | `172.29.40.10:3030` | 可视化监控面板与磁盘/证书到期告警 |

## 配置同步与备份职责

宿主机每日凌晨执行元数据备份任务，将 Gitea 与 Prometheus 关键配置加密归档至本地 MinIO Bucket。完整路由入口与端口映射详见 [network-access-matrix.md](../network-access-matrix.md#内网与公网转发表)。
