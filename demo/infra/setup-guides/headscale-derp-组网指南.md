---
type: sop
status: current
created: 2026-11-26 15:50:33
updated: 2026-12-24 00:12:11
summary: 基于虚构云端中继节点 edge-relay-north 部署 Headscale 协调平面与强制客户端校验的自建 DERP 服务，打通 100.118.40.0/24 与 172.29.40.0/24 子网路由。
tags:
  - infra
  - headscale
  - derp
  - mesh-vpn
aliases:
  - 异地组网
  - derp部署
---

# Headscale 与自建 DERP 异地组网部署指南

本手册以虚构网段 `100.118.40.0/24` 演示异地组网平面的标准部署与节点准入流程。控制平面与 DERP 中继托管在示例云端节点 [edge-relay-north.md](../home-lab/devices/edge-relay-north.md)（`198.51.100.42`），内网子网路由由边缘网关 [openwrt-router.md](../home-lab/devices/openwrt-router.md)（`172.29.40.2`）统一宣告。

## 一、核心网段与节点地址规划（虚构示例）

| 节点角色 | 组网固定 IP | 物理 / 局域网地址 | 宣告路由 |
| --- | --- | --- | --- |
| `edge-relay-north`（控制面 + DERP 901） | `100.118.40.1` | `198.51.100.42` | 无（纯中继与协调） |
| `openwrt-router`（内网子网网关） | `100.118.40.2` | `172.29.40.2` | `172.29.40.0/24`、`172.29.50.0/24` |
| `nsc-compute`（宿主机直连点） | `100.118.40.10` | `172.29.40.10` | 宿主机点对点运维 |
| `nas-gateway`（存储同步直连点） | `100.118.40.20` | `172.29.40.20` | 异地增量同步直通 |
| 漫游笔记本 / 移动开发端 | `100.118.40.101+` | 动态外部网络 | 按 ACL 访问授信端口 |

## 二、防盗用自建 DERP 关键配置

1. 在 `edge-relay-north` 上必须同时运行一个已注册进本组网的本地 `tailscaled` 守护进程。
2. 启动 `derper` 时强制开启 `--verify-clients`，使其向本机 `tailscaled.sock` 校验每一个握手公钥，拒绝任何不在 `hs.demo.example.net` 名单内的陌生客户端消耗中继带宽。
3. 新工作站完成操作系统初始化（见 [多平台工作站初始化清单](multi-os-bootstrap.md)）后，使用一次性短期 Pre-Auth Key 完成注册并立即吊销旧凭据。
