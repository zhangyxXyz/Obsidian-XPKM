# Workflow: 知识库体检、修复与重构维护（`maintain`）

## 一、先选需要维护的对象

下表中的 `xpkm` 按[技能入口](../SKILL.md)解析。单一问题只执行对应动作。

| 现象 | 先检查 | 需要变更时 |
| --- | --- | --- |
| 新设备缺导航、搬迁后索引失效 | `xpkm navigation --json`、`xpkm status --json` | `xpkm navigation --apply`、`xpkm index --incremental --no-embed`，确认 `snapshot_trusted` |
| 新建的专题、月份、笔记缺少目录入口 | `xpkm directories --json` | `xpkm directories --apply --json` 重建目录，再预演应无变更 |
| 目录跳转错误、标题变动或遗漏 | `xpkm lint --strict --check --json` | 先核对文件路径和正文 H1，再重建目录 |
| 搜不到新内容 | `xpkm query "关键词" --mode tree --json` 对照 `xpkm status --json` | 仅本地全文用 `xpkm index --incremental --no-embed`，允许模型时用 `xpkm index --incremental` 补向量 |
| 想核对 Obsidian 的双向链接是否参与 | [`read --neighbors`](../reference/cli.md#核对关联页) 返回 `obsidian_links: true` 表示原生链接已参与。允许探测模型时也可查 `doctor` 的 `obsidian_cli` 项 | 有阻断项时跳过原生调用是正常行为，保留隐私配置。否则参考 `setup/obsidian-cli.md` 核对系统 `PATH` 和桌面库 |
| 派生总览落后 | `xpkm home --check` | 对本机生成页按授权使用 `xpkm home --apply`，权限范围变动用 `navigation` |

`directories` 会按本机可见内容重建所有受管理的 `@INDEX.md`。先检查 `changed`、`created`、`would_backup` 和 `warnings`。迁移前将旧目录中独有的结论、导读和来源保存在普通笔记里。计划超出授权范围时保留预演，勿直接改写索引。

### 目录隔离与验收

1. 先核对生效配置。只有授权且当前可见时才整理原文。通用步骤保留在可见手册，将实例、地址、截图和专用术语收在受限侧，由受限页单向引用手册。检查日记摘录、共享及本机别名、YAML、嵌图与反链，勿在可见日志复述受限信息。
2. 在允许访问的设备先核对搬迁清单、附件散列和原文链接。保留恢复副本。若本机已阻断，禁止切换配置、旧备份或原生 CLI 找回内容。
3. 按授权在 `@local/config.yaml` 的 `vault.blocked_paths` 合并正文、附件和原稿路径，例如 `work/private`、`@attachments/work/private`、`@raw/work/private`。不要覆盖其他设置或修改共享策略。需要阻止文件落盘时应另配同步排除。
4. 预演 `navigation --json`，确认后运行 `navigation --apply` 和 `index --incremental`，只建全文时加 `--no-embed`。复核 `status`、`home --check`、`lint --strict --check`。遇 `blocked-reference` 只处理报告所指的可见页。用已知路径验证受限读取返回 `3`，用允许页核对目录、全文及已启用的向量检索。受限库的 `read --neighbors` 不调用原生 CLI。

### 维护示例

- 官方示例源在原工程 `setup/examples/@example/`，`00-guide.md` 存放使用说明。配图放在示例的 `@attachments/` 下。用 `python -B scripts/assemble_demo.py` 生成 demo 和 `setup/examples.json`，再用 `--check` 核对。不要在生成目录里修官方内容，也不要手工修改清单。 `@example/@INDEX.md` 由代码生成，只链接 `00` 至 `07` 的直属文档。`sample-cards/` 用作查询素材。
- 示例首页同级笔记写 `./@attachments/…`，`sample-cards/` 内写 `../@attachments/…`。属性 `banner`、`cover_local` 和 YAML 教学片段都用 `@example/@attachments/…`。`example-link` 提示引用越界或无效，即使根目录存在同名图片也要修正来源。检查示例须同时核对正文、封面墙、横幅和 Draw.io 的实际打开路径。
- 升级时保留库根 `@attachments/`。用户要求清理重复附件时，先核对散列、其他笔记的引用、配置里的图库和个人练习。只处理已确认无人使用且有备份的附件，受阻断或归属不明的文件原地保留。
- 个人练习写在目标库 `@example/custom/`，保留用户自己的目录结构。复制官方页后校准相对链接，准备改动的图片也复制到个人目录并更新引用。旧文件先核对用途，勿自动搬移或删除。
- 从最新 Setup 解压包、原工程或完整 demo 执行 `python -B setup/installers/install_xpkm.py --vault <目标库> --with-examples --skip-user --dry-run`。GitHub 组件升级后，已选装示例的库需要单独执行这一步。核对目标、库内工具变更和备份范围后按授权执行。官方同名笔记更新前备份，`--without-examples` 仅跳过本次。个人目录不随包分发。
- 在目标库用 `xpkm lint --strict --check --json` 验收。`example-location` 提醒个人文件放错位置，`example-modified` 表示文件与清单不符，`example-missing` 表示缺少文件，`example-manifest` 表示清单异常。保留个人改动后再从可信的完整来源更新。外部同步冲突或受阻断的路径按原有边界处理。

### 选择本机模型

用户要求配置模型时，查库内 `setup/model-access.md`。安装器支持 `--interactive` 交互选择，或用 `--model-mode` 指定模式。用 `keep` 保留当前选择，`config` 恢复按 YAML 配置，`offline` 禁用模型，`local` 接本机服务，`remote` 接远程 HTTPS 服务。设备选择保存在 `@local/models.json`，本机与远程模式的密钥通过环境变量提供。启用远程服务前确认允许发送的查询和正文范围。单次离线查询直接用 `query --mode tree`，无需改配置。

### 日常体检与全链路诊断

1. **本机环境自检**。`doctor --offline` 跳过模型与 Obsidian CLI 探测。
   ```bash
   python -B setup/tools/xpkm/xpkm.py --vault . doctor --offline --json
   python -B setup/tools/xpkm/xpkm.py --vault . status --json
   ```
   核对库根来源、生效 `blocked_paths`、`.machine-id` 一致性、`wiki.db` 状态和同步冲突。需要确认模型端点且允许连接时，去掉 `--offline` 再执行完整诊断。
2. **目录与正文体检**
   ```bash
   python -B setup/tools/xpkm/xpkm.py --vault . lint --check --json
   # 已切换 4 层 Brain 严格布局的库加 --strict：
   python -B setup/tools/xpkm/xpkm.py --vault . lint --strict --check --json
   ```
   - 优先清零 `error` 级问题（`broken-link`、`broken-anchor`、`sync-conflict`、`depth-limit`）；
   - 遇到 `stale-updated`，先区分明确的 `review_after` 到期与 `updated` 年龄提醒。日记和已归档的版本记录保留原日期，只按明确的复查日提醒。归档前核对适用范围，仍在使用的操作手册应核对步骤后再更新。不要批量改日期来清除警告。
   - 遇到 `hardcoded-path`，按命令运行的环境选用变量，例如 Windows 资源管理器用 `%APPDATA%`，PowerShell 用 `$env:APPDATA`，macOS 终端用 `"$HOME/…"`。先辨别容器、服务账号和本机用户目录，保留服务实际依赖的固定路径。
   - 严格模式下，`unindexed-page` 检查本级单页收录，含日记。`unlinked-index` 检查直属子目录的 `@INDEX.md` 及其上级入口。核对缺页、漏链、裸目录链接和跨层条目，即使退出码为 0 也要检查告警。
   - 留意 `*.sync-conflict*` 和同名数字副本，例如 `note(1).md`、`note 2.md`。按原路径分组，核对哈希、版本和入链。仅当确认属于冲突且获准整理时，备份并合并独有内容，恢复原名，更新引用。再次检查目录和同步回填。正常的日期、教材图号和版本号保留原样。
   - 若发现 `@local/.machine-id` 跨机误同步，先确认本机状态与排除范围。未经授权不修改同步客户端设置。

## 二、导航维护与安全机械修复

XPKM Suite 的 M8 默认开启「自动维护 @INDEX.md」（`autoMaintainIndexes`），维护新增、移动、改名和删除涉及的目录入口。需要重建全部可见目录时，在 Obsidian 命令面板执行「刷新知识库目录 @INDEX.md」（`xpkm-suite:refresh-indexes`）。单击文件夹展开或折叠，双击文件夹名打开本级 `@INDEX.md`，缺失时即时生成。

在能运行 XPKM Python CLI 的桌面端，主页「刷新索引」依序更新目录和本机全文、向量索引，无需启用 Obsidian CLI。右上角刷新图标只重载配置和视图。移动端或 XPKM 引擎不可用时「刷新目录」仅维护导航。

`directories` 只重建各级目录。`navigation` 同时更新自动总览，保留自定义 `Home.md`。首次替换旧手写目录前会在 `@local/backups/navigation/` 备份。核对[逐级导航示例](../reference/conventions.md#逐级导航示例)和体检结果，不在索引里添加摘要、说明、别名或排序。

从库根预演，核对计划后按授权执行第二组命令。

```bash
python -B setup/tools/xpkm/xpkm.py --vault . directories --json
```

```bash
python -B setup/tools/xpkm/xpkm.py --vault . directories --apply --json
python -B setup/tools/xpkm/xpkm.py --vault . lint --strict --check --json
python -B setup/tools/xpkm/xpkm.py --vault . directories --json
```

无并发修改时，第二次预演应显示无变更。按需刷新本机索引后，用同一问题对照正文核验。若 `pending_vectors` 仍非零，说明向量未补全，服务可用后再运行 `index --incremental`。机械格式修复 `fix` 和本机检索建库 `index` 均不会生成导航。

- 先预览后应用（严格跳过代码块与 `blocked_paths`，并保留各文件原本 CRLF / LF 换行符）：
  ```bash
  python -B setup/tools/xpkm/xpkm.py --vault . fix --dry-run --json
  python -B setup/tools/xpkm/xpkm.py --vault . fix --apply --json
  ```

## 三、页面改名与目录搬迁（`rename`）

- 使用 `xpkm rename` 预演移动单页、专题目录或整域，检查所有入链、出链及标题锚点后再应用。
  ```bash
  # 1. 先 dry-run 预览受影响入链、自身出链与资源路径重算结果
  python -B setup/tools/xpkm/xpkm.py --vault . rename "<old.md>" "<new.md>" --dry-run --json
  # 2. 连同 @INDEX.md 搬迁专题，核对源与目标父目录的入口
  python -B setup/tools/xpkm/xpkm.py --vault . rename --from-topic "study/graphics/shading" --to-topic "study/graphics/materials" --dry-run --json
  # 3. 批量迁移整个 Domain（高影响操作，须先获用户授权）
  python -B setup/tools/xpkm/xpkm.py --vault . rename --from-domain "<src>" --to-domain "<dst>" --apply --json
  ```
- `--apply` 会自动在 `@local/backups/rename-*.json` 生成回滚清单。核对父目录入口、专题内相对链接和正文引用，再运行 `xpkm lint --strict --check`、按上表选择检索刷新方式，并用 `xpkm log` 记录结构调整。

### 旧专题整理

1. 备份旧页、索引及其入链，逐篇检查正文、附件、章节锚点与引用。独有的步骤、对照表、来源和结论必须保留在可检索的正式知识页中。用 `rename old.md new.md --page-only` 可单独迁移同名页，保留原专题目录，再按实际用途设置类型。
2. 原先散列在父级的文章按内容归入相应专题，核对相对路径后统一重建目录。父级只列 `- [topic](topic/@INDEX.md)` 等入口，专题内列出正文。日记各月同理。
3. 检查旧标题锚点与同名页的所有入链，将引用导向新目录入口或对应正文。确认内容、来源、附件和链接都有去向后，再依授权处理冗余入口。

## 四、旧库副本演练与迁移（`migrate`）

- 迁移旧 Obsidian 库（如含 `[[wikilink]]`、`![[embed]]`、示例模板噪声与旧 ```` ```ad-icon / ```ad-flex ```` 代码块）时，**必须输出到全新独立副本目录**（`migrate` 硬性拒绝原地覆盖 `--source`）：
  ```bash
  python -B setup/tools/xpkm/xpkm.py --vault . migrate --source "<old_vault>" --to "<staging_vault>" --dry-run --json
  python -B setup/tools/xpkm/xpkm.py --vault . migrate --source "<old_vault>" --to "<staging_vault>" --apply --json
  ```
- 在 `<staging_vault>` 执行 `xpkm lint --check` 验证 `0 broken-link` 后再正式合流。
