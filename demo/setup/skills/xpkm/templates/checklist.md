---
type: checklist
summary: 高风险变更或周期性运维操作前后的逐项核对清单
updated: YYYY-MM-DD
status: current
tags: [checklist]
---

# 核对清单标题

## 操作前准备（Pre-flight）

- [ ] 已确认备份 / 快照可回滚
- [ ] 已核对目标环境身份、端口与授权凭证

## 执行与上线验收（Verification）

- [ ] 核心服务状态与日志无异常
- [ ] 从真实消费端验证关键链路并确认未授权访问被拦截

## 异常回退（Rollback）

- 若任一核心验收未通过，按逆序还原配置并验证原有业务恢复。
