---
type: architecture
status: current
created: 2026-11-22 14:03:27
updated: 2026-12-24 00:12:10
summary: 虚构云端中继节点 edge-relay-north（198.51.100.42），承载公网 443 SNI 回源反代、Headscale 协调服务与自建 DERP 中继。
tags:
  - infra
  - cloud-relay
  - headscale
  - derp
aliases:
  - 云端中继
  - 云端入口节点
---

# Edge-Relay-North · 云端 SNI 入口与组网中继节点

`edge-relay-north`（RFC 5737 示例公网地址 `198.51.100.42`，虚构组网地址 `100.118.40.1`）作为示例实验室对外的标准 HTTPS `:443` 缓冲层与异地组网控制中枢，属于 [节点分工与启动顺序](node-roles.md) 中的云端协调示例节点。

## 服务组成与安全基线

| 服务进程 | 监听端口 | 作用与安全策略 |
| --- | --- | --- |
| `nginx` | `443/tcp`、`80/tcp` | `80` 强制 `301` 跳转 HTTPS；未知 Host 头与裸 IP 直连一律返回 `444` 关闭连接；授信子域经隧道回源至 [openwrt-router.md](openwrt-router.md) |
| `headscale` | `127.0.0.1:8080`（由 Nginx 反代） | 维护 `100.118.40.0/24` 节点公钥、ACL 策略与子网路由审批，配置步骤见 [headscale-derp-组网指南.md](../../setup-guides/headscale-derp-组网指南.md) |
| `derper` | `127.0.0.1:8340` + `3478/udp` | 开启 `--verify-clients` 仅允许本机 `tailscaled` 已认证节点借道中继，杜绝匿名流量滥用 |

## 上下游联动

- 回源端口对应表与异常状态码核验记录见 [network-access-matrix.md](../network-access-matrix.md#内网与公网转发表)。
- 站点通配符证书续期与重载脚本与 [tls-certificate-ops.md](../tls-certificate-ops.md) 保持一致。
