---
type: architecture
status: current
created: 2026-11-23 14:03:15
updated: 2026-12-25 17:13:31
summary: 虚构实验室全链路域名解析、Caddy 反向代理子规则与示例端口映射总表（100% 合成示范数据）。
tags:
  - infra
  - network
  - routing
aliases:
  - 现网转发表
  - 端口映射表
---

# 实验室网络访问链路与现网转发表

> 本页全部 IP（`172.29.40.0/24`、`172.29.50.0/24`、`100.118.40.0/24`、RFC 5737 `198.51.100.42` / `203.0.113.88`）与域名（`*.lab.example.org` / `*.demo.example.net`）均为**虚构示例数据**。

按业务**域名、路径、监听端口和访问来源**定位示例实验室入口。各承载节点的容器与进程清单见 [实验室服务部署导航](service-inventory.md)，各设备硬件与系统状态见 [节点分工与启动顺序](devices/node-roles.md)，通配符证书签发与重载流程见 [TLS 证书运维清单](tls-certificate-ops.md)。

![实验室网络与接入拓扑图](../../@attachments/showcase/lab-network-topology.svg)

## 拓扑分层概览

1. **内网直连（Split-Horizon DNS）**：边缘网关 [openwrt-router.md](devices/openwrt-router.md)（`172.29.40.2`）上的 `CoreDNS` 将 `*.lab.example.org` 统一指向本机 `172.29.40.2:443`，内网流量无需绕行公网即可享受完整的通配符 HTTPS 证书校验；大文件同步入口 `nas.lab.example.org` 直接解析至 [nas-gateway.md](devices/nas-gateway.md)（`172.29.40.20`），充分利用内网虚拟网桥带宽。
2. **公网边缘回源**：外部访问 `*.demo.example.net` 时先抵达云端中继节点 [edge-relay-north.md](devices/edge-relay-north.md)（`198.51.100.42:443`）或状态探针节点 `edge-status-01`（`203.0.113.88:443`，对空 Host 头与裸 IP 直连返回 `444` 阻断探测），再经 `100.118.40.0/24` 加密组网隧道回源至内网网关。

## 内网与公网转发表

下表记录 20 条示例路由规则（表格总长超过 2,000 字符，同时用于验证 `xpkm` 切块器跨块自动重复表头 `repeat_table_header: true` 与精确 `IP:Port` 检索能力）：

| 编号 | 示例服务名称 | 前端访问域名与路径 | 上游目标地址（虚构内网 / 容器子网） | 接入防护策略 | 承载节点 | 连通核验备注 |
| --- | --- | --- | --- | --- | --- | --- |
| R01 | 边缘网关管理台 | `gw.lab.example.org` | `https://127.0.0.1:8443` | 局域网与 Mesh 白名单 | `openwrt-router` | 网关管理入口，禁公网暴露 |
| R02 | Caddy 代理状态页 | `proxy.lab.example.org` | `http://127.0.0.1:2019` | 仅限 Mesh 管理端白名单 | `openwrt-router` | 维护反代配置热重载与 ACME 状态 |
| R03 | CoreDNS 监控指标 | `dns.lab.example.org` | `http://172.29.40.2:9153` | 仅限监控抓取白名单 | `openwrt-router` | 暴露分流解析命中率与延迟指标 |
| R04 | 核心路由控制台 | `router.lab.example.org` | `http://172.29.40.1:80` | 仅限内网有线白名单 | `rt-core01` | DHCPv4 地址池与静态路由核查 |
| R05 | 宿主机 Cockpit 面板 | `nsc.lab.example.org` | `https://172.29.40.10:9090` | 局域网与 Mesh 白名单 | `nsc-compute` | 存储池、libvirt 虚拟机与系统监控 |
| R06 | NAS WebDAV 文件挂载 | `nas.lab.example.org:8088` | `https://172.29.40.20:8088` | TLS 1.3 + 独立应用口令 | `nas-gateway` | 跨端只读/读写文件挂载入口 |
| R07 | Nextcloud 私有网盘 | `cloud.lab.example.org` | `http://172.29.40.20:8085` | 内网白名单 + 2FA | `nas-gateway` | 团队文档归档与 Web 预览 |
| R08 | FileBrowser 目录预览 | `files.lab.example.org` | `http://172.29.40.20:8081` | 局域网白名单 + 登录锁止 | `nas-gateway` | 轻量临时文件浏览与只读分享 |
| R09 | NAS Syncthing 管理端 | `sync-nas.lab.example.org` | `http://172.29.40.20:8384` | 局域网白名单 + BasicAuth | `nas-gateway` | 跨设备点对点备份通道监控 |
| R10 | 构建机 Syncthing 端 | `sync-bld.lab.example.org` | `http://172.29.40.30:8384` | 局域网白名单 + BasicAuth | `bld-win01` | 构建产物缓存目录同步状态 |
| R11 | Gitea 代码托管 | `git.demo.example.net` | `http://172.29.50.81:3000` | TLS + 登录速率限制 | `nsc-compute` | 经 `edge-relay-north` `198.51.100.42` 回源 |
| R12 | Gitea SSH 仓库通道 | `git.demo.example.net:2222` | `tcp://172.29.50.81:2222` | TCP 速率限制 + Fail2Ban | `nsc-compute` | 仅允许 Ed25519 公钥认证 |
| R13 | MinIO S3 API 端点 | `s3.lab.example.org` | `http://172.29.40.10:9000` | 内网与构建节点白名单 | `nsc-compute` | 存储构建缓存、DDC 片段与归档快照 |
| R14 | MinIO Console 控制台 | `minio.lab.example.org` | `http://172.29.40.10:9001` | 仅限内网管理员白名单 | `nsc-compute` | Bucket 生命周期与只读 AccessKey 管理 |
| R15 | Ollama 共享推理端点 | `ollama.lab.example.org` | `http://172.29.40.10:11434` | 仅限局域网与 Mesh 白名单 | `nsc-compute` | 供平板与轻薄本调用的常驻轻量模型 |
| R16 | 备援精排工作站 | `rerank.lab.example.org` | `http://172.29.40.50:8080` | 局域网白名单 | `ai-workstation` | 本机 `19292` 忙时的 `d3-nano` 备援节点 |
| R17 | Prometheus 指标库 | `prom.lab.example.org` | `http://172.29.40.10:9090` | 仅限运维白名单 | `nsc-compute` | 采集节点 CPU/内存/磁盘与网络指标 |
| R18 | Grafana 可视化看板 | `grafana.lab.example.org` | `http://172.29.40.10:3030` | 局域网白名单 + 账号鉴权 | `nsc-compute` | 统一展示主机健康度与备份告警 |
| R19 | Headscale 协调端点 | `hs.demo.example.net` | `https://198.51.100.42:443` | TLS 1.3 + 预授权密钥注册 | `edge-relay-north` | 异地组网控制面，分配 `100.118.40.x` 地址 |
| R20 | Uptime Kuma 状态页 | `status.demo.example.net` | `https://203.0.113.88:443` | Nginx 反代 + 严格 Host 校验 | `edge-status-01` | 独立外部探针监控实验室服务在线率 |

## 链路连通性验收摘要

- **内网回环校验**：在工作站执行 `nslookup git.lab.example.org 172.29.40.2` 应返回 `172.29.40.2`，HTTPS 证书签发者为有效公信 CA，无自签告警。
- **公网阻断校验**：直接以裸 IP 访问 `https://198.51.100.42` 或 `https://203.0.113.88` 均立即断开 TLS 握手或返回 HTTP `444`，确保未绑定域名无法枚举后端服务。
