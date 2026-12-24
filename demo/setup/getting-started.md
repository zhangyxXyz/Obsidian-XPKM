---
type: sop
status: current
created: 2026-12-01
updated: 2026-12-23
summary: "新设备接入 XPKM 知识库的标准流程：飞牛同步排除 @local、环境变量配置、Skill 分发与本地混合索引构建。"
tags:
  - setup
  - xpkm
  - onboarding
aliases:
  - "新机接入"
  - "快速上手"
---

# 新设备跨平台接入指南

在新工作站接入本知识库无需安装任何第三方向量数据库服务，仅依赖 **Python 3.10+ 标准库**（可选本机 `127.0.0.1:19292` 推理服务，参见 [本地小模型编排架构](../infra/ai-services/local-llm-architecture.md)）。目录与链接规范见 [XPKM 知识库维护规范](../meta/knowledge-conventions.md)。

## 一、配置同步客户端（仅排除 `@local/`）

1. 在飞牛同步（或 Syncthing / Git）中选择知识库根目录作为同步任务，**取消勾选 `@local/` 目录**（若采用 Obsidian 模式 A 独立窗口状态，同时排除 `.obsidian/`，详见 [跨设备同步与隐私阻断策略](../shared/conventions/cross-device-sync-policy.md)）。
2. 若当前设备为办公电脑，需要在物理或逻辑层隔离私人生活与家庭设备笔记：
    - 在同步客户端取消勾选 `life/` 与 `infra/home-lab/`；
    - 将 `@local/config.company-demo.yaml` 复制为 `@local/config.yaml`，激活 6 层 `blocked_paths` 硬阻断。

## 二、设置 `XPKM_ROOT` 与分发 Skill

运行随库附带的一键分发脚本，自动配置用户级 `XPKM_ROOT` 并把 `setup/skills/xpkm/` 与 `setup/agents/` 安装到本机 Agent 目录：

```powershell
# Windows PowerShell（无需管理员权限）
powershell -ExecutionPolicy Bypass -File "<XPKM_ROOT>/setup/install-xpkm.ps1"
```

```bash
# macOS / Linux
bash "<XPKM_ROOT>/setup/install-xpkm.sh"
```

> 当直接调用 `<XPKM_ROOT>/setup/tools/xpkm/xpkm.py` 时，CLI 支持**向上自动探测**包含 `INDEX.md` 与 `@config/config.yaml` 的知识库根目录，即使临时未配环境变量也能准确定位。

## 三、全链路自检与首次建库

依次执行 `doctor`、`lint` 与 `index` 完成本机 `@local/wiki.db` 初始化：

```bash
# 1. 核验配置合并、blocked_paths 哈希、SQLite FTS5 与 19292 三模型连通性
python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" doctor

# 2. 执行 11 项严格确定性体检（断链、锚点、深度、未转换 wikilink、同步冲突）
python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" lint --strict --check

# 3. 构建单文件 SQLite FTS5 + 2560 维 L2 归一化向量索引
python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" index

# 4. 测试混合检索 + d3-nano 精排 + 双向 1-hop 邻页召回
python "<XPKM_ROOT>/setup/tools/xpkm/xpkm.py" query "家庭宿主机和飞牛存储虚拟机的容器分工有什么区别"
```

桌面可视化阅读与每日看板配置请继续阅读 [Obsidian 轻量工作台部署指南](obsidian-workstation-guide.md)。
