---
type: note
status: draft
created: 2026-12-22 12:47:55
updated: 2026-12-24 22:46:30
summary: 待核实草稿：每次修改边缘网关 CoreDNS 分流规则后自动核验内网直连、Mesh 漫游与公网回源三视角解析一致性的拨测脚本构想。
tags:
  - inbox
  - draft
  - dns
  - home-lab
---

# Split-Horizon 分流 DNS 三视角自动拨测脚本构想

> **暂存状态（`status: draft`）**：待周末在隔离沙箱测试通过后，沉淀至 [边缘接入网关档案](../../infra/home-lab/devices/openwrt-router.md) 与 [实验室现网转发表](../../infra/home-lab/network-access-matrix.md)。同批待整理队列起点见 [Wayland HDR 交换链草稿](wayland-hdr-compositor-draft.md)。

## 核心校验断言设计

- **断言 1（内网直通）**：向 `172.29.40.2:53` 查询 `nas.lab.example.org` 必须返回 `172.29.40.20`，绝不误落公网出口。
- **断言 2（云端探针例外）**：查询 `status.demo.example.net` 必须命中上游转发例外并返回 `203.0.113.88`。
- **断言 3（异地漫游）**：通过 `100.118.40.0/24` MagicDNS 分流查询内部子域时延迟 `< 25 ms`（组网配置见 [Headscale 与自建 DERP 指南](../../infra/setup-guides/headscale-derp-组网指南.md)）。
