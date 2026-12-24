---
type: architecture
status: current
created: 2026-11-20 14:58:57
updated: 2026-12-24 00:12:11
summary: 虚构实验室边缘接入网关（172.29.40.2），承载 CoreDNS 内外网分流解析、Caddy 反向代理与异地组网子网路由。
tags:
  - infra
  - gateway
  - dns
  - caddy
aliases:
  - 边缘网关
  - gw-edge01
---

# Edge-Gateway · 内网分流与安全接入网关

`openwrt-router`（主机名 `gw-edge01`，虚构内网 `172.29.40.2`，虚构组网 `100.118.40.2`）作为宿主机 [nsc-compute.md](nsc-compute.md) 最高优先级自启虚拟机运行，承担示例实验室内部流量分流、TLS 反向代理与组网子网路由中枢。

## 核心职责

1. **Split-Horizon 内网域名解析（`CoreDNS`）**：
    - 将 `*.lab.example.org` 泛解析至本机 `172.29.40.2`，并将 `nas.lab.example.org` 直指 [nas-gateway.md](nas-gateway.md)（`172.29.40.20`）；
    - 对云端独立托管的 `status.demo.example.net` 配置上游转发例外，确保内网探针与外网视角一致。
2. **Caddy 反向代理与访问控制入口**：
    - 统一承接来自云端中继节点 [edge-relay-north.md](edge-relay-north.md) 的回源流量及内网 `:443` HTTPS 请求，完整路由规则见 [实验室网络访问链路与现网转发表](../network-access-matrix.md#内网与公网转发表)。
    - 证书由 ACME `DNS-01` 自动续期并热加载，规程见 [tls-certificate-ops.md](../tls-certificate-ops.md)。
3. **异地组网子网路由（Subnet Router）**：
    - 运行 `tailscaled` 接入自建 Headscale 控制面（见 [异地组网部署指南](../../setup-guides/headscale-derp-组网指南.md)），向授信工作站宣告 `172.29.40.0/24` 子网路由，在外办公无需开启公网端口即可安全直连内网示例服务。
