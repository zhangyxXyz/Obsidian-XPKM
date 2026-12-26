# CLI 速查

先确认目标库根，在该目录下运行。Windows 使用 `python`，macOS/Linux 可用 `python3`。示例显式指定当前库。若在项目目录中调用，请把脚本路径和 `--vault` 同时改为已确认的绝对路径。

```bash
python -B setup/tools/xpkm/xpkm.py --vault . --help
python -B setup/tools/xpkm/xpkm.py --vault . query --help
python -B setup/tools/xpkm/xpkm.py --vault . status --json
```

| 子命令 | 常用参数与用途 |
| --- | --- |
| `init` | 补齐目录、配置和本机标识。创建全新库需指定目标 `--vault`，先确认写入位置 |
| `query` | 自动选择检索方式。仅依赖本地 Markdown 时指定 `--mode tree`。支持 `--brain`、`--domain`、`--type`、`--status`、`--tag`、`--top-k` |
| `read` | 按库内相对路径取原文，可用 `--lines 10-40` 限定行段。按需用 `--neighbors` 查链接 |
| `clip` | 用 `--dry-run` 预演静态网页或本地文件剪藏。已登录的动态页可[从浏览器正文保留来源](#从浏览器正文保留来源)。追溯原文用 `query --raw-only` 和 `read --raw` |
| `directories` | 默认预演按当前可见文件重建各级 `@INDEX.md`。核对 `changed`、`created`、`would_backup` 和 `warnings` 后用 `--apply` 写入 |
| `navigation` | 预演本机逐级目录和总览，核对 `changed`、`would_backup`、`warnings`，用 `--apply` 重建。自定义主页保留，旧页备份在 `@local/backups/navigation/` |
| `index` | 构建或刷新本机检索库。日常用 `--incremental`，不请求向量时加 `--no-embed` |
| `status` | 查看 `disk_pages`、`db_exists`、`index.snapshot_trusted`、`index.pending_vectors` 和锁状态 |
| `doctor` | 检查配置、索引、隐私、模型连接和 Obsidian CLI 发现情况。用 `--offline` 跳过模型和桌面端探测 |
| `lint` | `--strict --check` 检查断链、目录范围、索引与当前结构的差异及漏收录页。退出码为 0 时仍需检查告警 |
| `fix` | `--dry-run` 预演机械格式修复，`--apply` 应用。保留原换行和代码块 |
| `rename` | 单页用源和目标路径。专题用 `--from-topic` 与 `--to-topic`，整域用 `--from-domain` 与 `--to-domain`。先预演再核对链接和备份 |
| `migrate` | 用 `--source` 与 `--to` 预演旧库迁移。选择独立副本目录，确认后才 `--apply` |
| `home` | `--check` 核对派生总览，`--apply` 写回。尊重 `blocked_paths` 拒绝保护 |
| `log` | 向 `@logs/log.md` 追加重大结构或决策记录，`--links` 传可公开的相对路径 |

`--json` 供自动化与结果核验。不要将 `status` 或 `doctor` 中的本机路径、端点或限制清单原样复制到共享记录。

每台设备、每个库分别配置 `@local/config.yaml` 中的 `vault.blocked_paths`。`@local/config.company-demo.yaml` 只是示例。在 XPKM 首页和状态栏核对当前库的阻断状态。受阻路径不参与 XPKM 索引和检索，插件会自动隐藏对应文件树条目。手动隐藏只改变外观，不能作为权限依据。XPKM 阻断不限制 Obsidian 原生搜索或其他插件。

## 从浏览器正文保留来源

[核实正文](source-tracking.md#核对网页正文)后，只有需要保留快照时才执行剪藏。把有权保存的内容写成 UTF-8 `.md` 或 `.markdown`，首行写 `# 文章标题`。在目标库根运行，替换示例路径和地址。

```bash
python -B setup/tools/xpkm/xpkm.py --vault . clip ../article.md --source-url "https://example.org/articles/state-machines" --slug state-machines --dry-run --json
```

检查 `source`、`raw_path`、`deduplicated` 和 `sha256`，确认后去掉 `--dry-run`。`--source-url` 只记录归因，不会请求该网页。正文和 `--note` 里的私密内容需要事先清理。库内已有相同字节时复用旧快照，先核实它的原始出处，避免把预演中给的新地址当作已写入的来源。

新快照在 `@raw/` 标为 `untrusted: true`、`source_type: url` 和 `capture_method: local-markdown`。SHA-256 校验本地输入字节，网页完整性需单独核对。用 `read <raw_path> --raw --json` 回查。正式页写独立结论和实际出处，避免依赖浏览器登录状态。

## 核对关联页

在目标库根运行以下命令，核对使用手册的正文和一跳链接。

```bash
python -B setup/tools/xpkm/xpkm.py --vault . read "setup/usage.md" --neighbors --json
```

引擎从系统 `PATH` 自动探测 `obsidian`。仅当桌面端已运行、目标库已打开且库名与路径均匹配时，才会把可访问的原生入链和出链合入 `neighbors_1hop`。`obsidian_links: true` 表示本次读取参考了原生链接。桌面不可用时保留本地结果。本地结果已满 20 条或读取原始剪藏时也会跳过补充，因此 `false` 不能单独判定安装异常。发现情况见 `doctor` 的 `obsidian_cli` 项，`doctor --offline` 跳过探测。

只要有效 `blocked_paths` 非空，整个库都跳过原生探测和查询。即使源页可读，原生反向链接也可能来自受限范围。不得以手工运行原生 CLI 代替。普通 `query` 和 `query --mode tree` 无需桌面端。仅在没有阻断项、用户明确要求打开某页且已核对库和目标权限时，才可用原生 `open`。注册方法见库内 `setup/obsidian-cli.md` 和 [Obsidian CLI 官方说明](https://obsidian.md/help/cli)。
