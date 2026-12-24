---
type: sop
status: current
created: 2026-11-25 09:04:54
updated: 2026-12-24 00:12:10
summary: 虚构实验室通配符 TLS 证书签发、DNS-01 自动续期与网关零停机重载规程。
tags:
  - infra
  - tls
  - security
  - sop
aliases:
  - 证书续期
  - acme运维
---

# TLS 通配符证书签发与自动重载规程

示例实验室统一采用 ACME `DNS-01` 验证方式签发双域名通配符证书（`*.lab.example.org` 内部网关信任链与 `*.demo.example.net` 公网演示证书），避免在本地宽带暴露 HTTP `80` 端口。接入站点完整列表见 [实验室网络访问链路与现网转发表](network-access-matrix.md#内网与公网转发表)。

## 证书分发拓扑

| 证书覆盖范围 | 签发执行节点 | 同步消费节点 | 重载动作 |
| --- | --- | --- | --- |
| `*.demo.example.net` | [edge-relay-north.md](devices/edge-relay-north.md) (`198.51.100.42`) | [openwrt-router.md](devices/openwrt-router.md) Caddy + [nas-gateway.md](devices/nas-gateway.md) | `nginx -t && nginx -s reload` + `caddy reload` |
| `*.lab.example.org` | [openwrt-router.md](devices/openwrt-router.md) (`172.29.40.2`) | `nsc-compute` (`Gitea` / `MinIO`)、`nas-gateway` (`WebDAV :8088`) | Caddy 自动续期 + 证书分发钩子平滑重载 |

## 续期前核查清单

- [x] DNS API 令牌严格限制在**最小单域名 Zone DNS 编辑权限**，禁止使用全局账号主密钥。
- [x] 证书私钥文件权限固定为 `0600`，仅属主进程可读，同步脚本走受限 SSH Ed25519 密钥通道。
- [x] 每次续期钩子触发后自动请求 `https://nas.lab.example.org:8088` 与 `https://hs.demo.example.net`，核验剩余有效期 `> 60` 天。
