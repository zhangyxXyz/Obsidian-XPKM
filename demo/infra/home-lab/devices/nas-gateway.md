---
type: architecture
status: current
created: 2026-11-20 15:44:43
updated: 2026-12-24 00:12:11
summary: 运行在 nsc-compute 宿主机上的存储与同步虚拟机（172.29.40.20），专职多端知识库同步、SMB/WebDAV 文件共享、快照备份与私有网盘。
tags:
  - infra
  - nas
  - storage
aliases:
  - 存储虚拟机
  - 存储网关
  - nas节点
---

# NAS-Gateway · 存储与文件同步虚拟机

`nas-gateway`（虚构内网 `172.29.40.20`，虚构组网 `100.118.40.20`）是运行在物理宿主机 [nsc-compute.md](nsc-compute.md) 上的示例 KVM 虚拟机（8 vCPU / 32 GiB RAM），专职承载知识库**多端文件同步服务**、SMB / WebDAV 文件服务、快照备份与私有网盘。

> **同名消歧提示**：`nas-gateway` **不托管** Gitea、MinIO、Ollama 或监控系统；排查上述开发与计算服务请查阅宿主机档案 [nsc-compute.md](nsc-compute.md) 或总表 [service-inventory.md](../service-inventory.md)。知识库客户端侧的选择性同步规范见 [跨设备同步策略](../../../shared/conventions/cross-device-sync-policy.md#单目录排除策略)。

## 一、核心系统服务

| 服务分组 | 运行单元 | 监听端口与职责说明 |
| --- | --- | --- |
| 文件共享与挂载 | `smbd`、`webdav`、`nfs-mountd` | WebDAV TLS 监听 `:8088`；内网工作站通过 SMBv3 挂载归档共享卷 |
| **多端同步与快照** | `sync-daemon`、`restic-backup.timer` | **XPKM 知识库主力同步服务端**；客户端配置同步任务时只需排除唯一本机目录 `@local/` |
| 主机监控探针 | `node_exporter` | 暴露磁盘 SMART、ZFS 池健康度与同步吞吐指标供宿主机 Prometheus 采集 |

## 二、Docker 容器清单（网盘与辅助存储）

本机仅运行与存储卷强绑定的 4 个通用容器，避免与宿主机 [nsc-compute.md](nsc-compute.md) 重复堆叠开发组件：

| 容器名称 | 网络模式 | 端口 / 映射 | 用途与权限边界 |
| --- | --- | --- | --- |
| `nextcloud` | `storage-net` | `172.29.40.20:8085` | 私有文档网盘与日历同步，仅挂载文档卷读写权限 |
| `postgresql-storage` | `storage-net` | 内部 `5432` | 专供网盘元数据使用的容器化 PostgreSQL（区别于 `nsc-compute` 上的 `PostgreSQL-Git`） |
| `filebrowser` | `bridge` | `172.29.40.20:8081` | 浏览器轻量目录预览（UID `1000` 非特权运行） |
| `syncthing` | `host` | `:8384` / `:22000` | 跨平台点对点冷备与离线增量同步通道 |

## 三、升级与故障恢复入口

- **内核与驱动升级前**：先在宿主机 [nsc-compute.md](nsc-compute.md) 对系统盘执行 `virsh snapshot-create-as`，核验备份快照完整后再执行滚动重启。
- **TLS 证书同步**：公网与内网通配证书由 [tls-certificate-ops.md](../tls-certificate-ops.md) 自动下发并平滑重载 WebDAV / 网盘入口。
