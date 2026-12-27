# 更新日志

[English](CHANGELOG.md) · **简体中文** · [返回项目主页](README.zh-CN.md)

## v1.0.3

2026-12-27

### 导航与检索

- 每台设备根据可见笔记生成各级 `@INDEX.md` 和根目录 `Home.md`。替换手写目录前会在本机备份，自定义主页保持原样。
- Setup 在本机建立全文和链接索引。桌面插件无需调用模型即可更新 `wiki.db`。详见[检索设计](demo/setup/knowledge-architecture.md)和 [Syncthing 同步模板](setup/syncthing.stignore)。

### 安装与升级

- 在 [Setup](setup/README.md) 中按需选择主题、插件、引擎、配套工具和示例库。安装器会核对各包的版本和 SHA-256。
- 用 `--dry-run` 预览更新。安装器保留个人笔记、配置和模板，遇到本地改过的程序文件会提示冲突。示例库使用独立目录。
- CLI 和 MCP 服务从 `~/.config/xpkm/root` 读取默认库路径，临时切换用 `--vault`。旧环境变量 `XPKM_ROOT` 已停用。

### 写作

- 在 [`meta/writing-style.md`](demo/meta/writing-style.md) 的「我的写作偏好」下写下个人习惯，XPKM 技能会在起草前读取。安装器仅在文件缺失时创建这篇笔记。
