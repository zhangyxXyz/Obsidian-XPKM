---
type: checklist
status: current
created: 2026-11-30 15:21:48
updated: 2026-12-24 00:12:55
summary: Project Aurora 里程碑发布分支切割前后的资产门禁、Bundled PSO 覆盖率、崩溃符号归档与冒烟测试核查清单。
tags:
  - work
  - sop
  - checklist
  - release
aliases:
  - 发版清单
  - 封板检查
---

# 里程碑版本发布分支切割核查清单

每次从主干拉出 `release/v0.9.x` 里程碑分支前，构建负责人按以下彩虹复选框状态逐项清零（架构红线见 [Project Aurora 客户端架构总览](../project-aurora/architecture-overview.md)）：

## 一、分支切割前阻塞项（Pre-Cut Gate）

- [x] 全库通过 [资产序列化与 Timeline 字节码提交门禁](../project-aurora/asset-serialization-门禁规范.md) 扫描，零哈希失配资产。
- [x] 自动化植物与静态网格扫描确认零无界 WPO 越界材质（参考 [UE5 Nanite 渲染管线笔记](../../study/graphics/ue5-nanite-渲染管线笔记.md)）。
- [/] 执行全关卡自动化漫游回放采集最新 PSO，核验首次战斗 PSO 命中率 `>= 99.5%`（排查规程见 [Shader PSO 卡顿排查手册](shader-pso-stutter-排查手册.md)）。
- [!] 核对本轮新增第三方库许可证声明与隐私脱敏日志过滤器已开启。

## 二、构建产物归档与冒烟验证（Post-Build）

- [x] 将 `.pdb` / `.sym` 调试符号与构建快照归档至实验室 `s3.lab.example.org`（承载节点见 [nsc-compute.md](../../infra/home-lab/devices/nsc-compute.md)）。
- [ ] 在中端 8 GiB 显存基线机跑完 30 分钟连续转场压测，确认零显存溢出与零帧耗时 `> 33 ms` 尖峰。
- [?] 评估是否将下一阶段实验性硬件光追反射开关列入灰度测试配置表。
