# MSkills changelog

## Unreleased

## v1.0.18 - 2026-12-09

- 探索发现页面支持批量安装 Skills，支持多选、全选当前目录及部分失败保留选中状态（`#51`）。
- 探索发现「仓库」页签新增左侧仓库多选筛选栏，支持按仓库名/作者搜索、全选/清除与技能占比展示（`#53`）。
- 修复 Button 组件内部图标多余的 margin 间距（`#52`）。

## v1.0.17 - 2026-12-08

- 支持检测、安装和升级 Antigravity CLI（`agy`），并在「关于 → 工具版本」与「应用显示设置」中加入 Antigravity CLI（`#48`）。
- 新增系统配置开关「平铺模式支持查看目录树」，开启后在平铺模式下也可固定保留目录树展开/收起按钮与右侧磁盘目录树预览，并使切换技能分发模式后操作浮窗保持打开（`#47`、`#48`）。
- 调整应用显示设置，支持取消全选、已选数量统计和撤回上一步操作（`#48`）。

## v1.0.16 - 2026-12-01

- 新增 Skills **平铺 / 折叠路由 / 混合（Pin）** 三态分发模式与顶部三角循环切换器，支持将已启用 Skills 折叠进 `mskills-router/` 单入口或仅将高频 Skill Pin 平铺直达，降低常驻上下文 Token 占用（`#45`）。
- 新增内联可拖拽「磁盘目录树 / `SKILL.md`」预览侧栏、Token 节省占比摘要与「全览」弹窗，支持磁盘真实状态校验及单 Agent 一键重新应用。
- 支持折叠状态与主列表双向同步开关（默认保留独立勾选），并在混合模式下增加 `Pin` 快捷切换、`Pin平铺状态` 筛选、键盘快捷访问及同步冲突结构化提示。

## v1.0.15 - 2026-11-26

- 新增分享篮，可将 Skills、MCP 和提示词组合为分享链接或群聊消息。生成链接时会遮盖识别到的 MCP 令牌和本机路径。
- 支持粘贴分享链接预览并导入内容，遇到同名 MCP 时可选择跳过、合并或覆盖。本地 Skills 可打包导出为 ZIP。
- 移除旧 CC Switch 数据自动迁移及旧版 SQL 备份、同步清单兼容。深链接统一使用 `mskills://`，WebDAV 和 S3 的默认同步目录改为 `mskills-sync`。

## v1.0.14 - 2026-11-25

- 按 Agent 保存技能组配置与 Skills 页面重构（`#41`）：
  - 技能组支持按 Agent 独立保存、读取与应用，补充联动详情与缺失技能提示。
  - 重构 Skills 管理列表、筛选面板与排序工具栏：将「启用状态」与「指定应用」合并为同一分组（支持应用前置多选与 `OR/AND` 切换、外层单层组合胶囊及对称互斥联动），收紧筛选/排序下拉留白并补齐展开箭头旋转状态。
- 设置页重构与系统/MCP 配置完善（`#40`）：
  - 统一设置页分组布局与自适应留白，整合「备份与恢复」、DSH 与 Antigravity 组合卡片。
  - 支持「MSkills 配置目录」安全数据迁移（SQLite 在线备份校验并自动更新软链接、保留原目录）、快捷打开配置与日志目录。
  - 补齐启动默认页面、应用自动更新检查、Skills 更新频率、MCP 远程自动探测与超时时间，以及已安装终端检测（含 Netcatty 支持），并移除旧版全局出站代理及废弃字段。

## v1.0.13 - 2026-11-25

- Antigravity MCP 同步到 T3 Code 隔离实例（`#38`）：
  - 在系统设置中新增「同步 Antigravity MCP 到 T3 Code」开关（首次安装默认开启）及「立即同步」按钮，支持将 `~/.gemini/config/mcp_config.json` 中的 `mcpServers` 自动镜像写入 `~/.t3/userdata/providers/antigravity/*/config/mcp_config.json`。
  - 开启开关、日常在 MSkills 中新增/编辑/删除/启用禁用 Antigravity MCP 或执行全局同步时均会自动镜像到 T3 Code 实例目录，同时保留目标文件原有的其他字段与私有权限。

## v1.0.12 - 2026-11-25

- MCP 新增与配置识别修复（`#36`）：
  - 修复新增 MCP 时「Skills 跟随主页面应用选择」未生效的问题，按主页面勾选的应用过滤可选列表与默认启用项（并将 `claude-desktop` 映射到 `claude`），编辑模式继续保留已持久化启用的应用。
  - 支持识别包含单个服务器的 `mcpServers` 包装 JSON 配置，自动提取服务器 ID 与内层配置并兼容格式校验与配置向导预填，多服务器或空 `mcpServers` 继续拦截提示。

## v1.0.11 - 2026-11-24

- MCP 连通性测试、工作台重构与筛选增强（`#34`）：
  - 新增 MCP 连通性探测（支持 `STDIO`、`HTTP`、`SSE` 握手与工具列表发现）及本地 30 分钟 TTL 缓存与配置指纹失效机制；进入页面仅对缺失或过期的远程服务静默探测，避免自动拉起本地进程。
  - 重构编辑与配置向导为桌面端双栏工作台，支持工具参数 Markdown 渲染、展开详情展示完整 `YYYY-MM-DD HH:mm:ss` 检测时间。
  - 新增传输类型筛选、条件标签筛选（确定性低饱和 5 色）、顶栏状态快捷筛选，以及编辑弹窗已有标签快捷点选。
- Skills 统计与界面优化（`#34`）：
  - Skills 列表默认按调用次数 / Token 消耗排序，更新提示横幅调整为暖沙白底座与琥珀轻釉按钮。
  - 支持扫描 T3 Code 隔离的 Antigravity 会话日志目录并识别 `$skill` 显式调用，补全调用次数与 Token 统计。
- 精简冗余旧版模块（`#34`）：
  - 移除未使用的 provider / proxy / usage 等旧模块及对应测试与依赖。

## v1.0.10 - 2026-11-18

- Skills 统计口径与交互优化（`#32`）：
  - 新增 Skills 周统计口径设置 `SkillUsageWeekMode`，支持在「近 7 天（滚动）」与「本周（周一至周日）」之间切换，覆盖趋势图、关联 Token 计算、Skills 顶栏快捷切换及设置页配置项。
  - 抽取 `SkillDescription` 组件并支持 `SkillMarkdownPreview` 紧凑模式，优化超长描述的截断悬浮提示与完整内容预览。
  - 优化 Skills 列表批量启用/关闭操作与多语言文案。

## v1.0.9 - 2026-11-16

- 新增项目工作区（Project Workspace）：
  - 支持本地代码仓库纳管、路径重定位与归档管理，支持 `.agents/skills` 与 `.claude/skills` 双目标扫描，以及软链、副本、相对别名部署、技能组一键套用/撤回、`.git/info/exclude` 自动维护与差异对比。
  - 支持项目级规则指令文件（`CLAUDE.md` / `AGENTS.md` / `.claude/CLAUDE.md`）编辑、应用全局提示词、历史快照回滚与 `@AGENTS.md` 引用检测，并完善操作日志崩溃恢复（`JournalGuard`）、全局 `installation_id` 代际校验、卸载影响预览与数据库备份范围提示。
- Skills 精选榜、统计与工作区交互升级：
  - 定制精选榜新增专属排名与荣誉齿边勋章展示；重构项目工作区语义微彩层次及 `.agents` / `Claude` 可视化目标胶囊开关。
  - 升级使用趋势图结构化 Tooltip 与 Token I/O 拆分展示，修复 `Antigravity` 统计识别与重复悬浮提示，优化 Agent 2×2 指标卡及顶栏单行 `启用 / 调用` 概览胶囊。
- 修复已启用提示词的删除保护并透传删除失败原因（`#29`）。

## v1.0.8 - 2026-11-12

- 多提示词分段拼接、拖拽排序与双向同步：
  - 支持在同一目标文件（`CLAUDE.md`、`AGENTS.md`、`GEMINI.md`、`SOUL.md` 等）中通过 `<!-- mskills:start/end id="..." -->` 分段标记同时启用并拼接多条提示词，兼容保留手动外部内容（如 `@RTK.md`）。
  - 支持通过 `@dnd-kit` 拖拽调整多条提示词顺序，并支持在“查看拼接结果”中直接在线编辑后同步回写对应提示词；恢复备份或导入 SQL 时自动排除旧库无标记提示词残留。
- RTK Token 优化看板与品牌图标补全：
  - 新增 RTK CLI 检测、历史节省 Token 统计与多端 Agent 一键接入状态管理（`RtkDashboard` / `RtkService`）。
  - 补充 Cursor CLI（`cursor.svg`）、Droid（`factory.svg`）、Cline（`cline.svg`）品牌矢量图标，并优化 Skills 仓库头像展示与本地缓存。

## v1.0.7 - 2026-11-11

- Skill 使用统计支持 Token 维度消耗与趋势展示：
  - 后端数据库升级至 Schema v26，在 Skill 使用事件中引入 `input_tokens`、`output_tokens` 与 `cache_read_tokens`，自动重置同步游标以重新解析带 Token 的历史会话记录。
  - 支持解析各客户端（Claude、Codex、Hermes、Gemini、Antigravity 等）的 Token 使用数据，并自动估算 Skill 文档基准 Token 消耗。
  - 前端使用统计支持“频次”与“Token”双模式切换，趋势图柱状分段按比例精细展示 Output 与 Input Token 消耗，并支持列表项 Token 消耗排序与快捷徽章展示。

## v1.0.6 - 2026-11-10

- 支持 Skill 目录文件树浏览与多文件预览/编辑：
  - 后端支持递归安全扫描 Skill 托管目录内的文件结构（忽略 `.git`、`node_modules`、`__pycache__` 等缓存并限制最大深度），支持任意合法文本附属文件的读取与保存。
  - 前端详情抽屉新增可折叠的文件目录树侧边栏，按层级展示文件大小与类型，并适配 Markdown 预览与代码高亮编辑。
  - 保存与切换时提供未保存草稿保护（丢弃确认），编辑附属文件时保留原元数据并执行多端应用同步。

## v1.0.5 - 2026-11-09

- 支持 Google Antigravity (AGY)：
  - 支持 Antigravity 配置目录（`~/.gemini/config`）与数据运行目录（`~/.gemini/antigravity`）的自动检测、自定义设置与路径重置。
  - 支持 MCP 配置双向读写同步（`~/.gemini/config/mcp_config.json`），适配 stdio、http、sse 协议及环境变量规范转换。
  - 支持会话管理器（Session Manager）浏览 Antigravity 会话历史与日志。
  - 技能统计（Skill Usage）支持解析 Antigravity 会话 transcript 日志，统计 Slash 技能指令及工具调用，支持基于游标的增量扫描与会话粒度调用去重。
  - 引入 Antigravity 官方品牌矢量图标与四色渐变高光样式（按官方比例蓝 45%、绿 20%、黄 17%、红 18% 定制）。
- 缩短 GitHub Actions CI 关键路径耗时，分片慢速测试用例，优化构建缓存复用。

## v1.0.4 - 2026-11-04

- 新增 DSH 配置目录设置，支持查看、选择和恢复默认；手动目录优先于 `DSH_HOME`，未设置时使用 `~/.dsh`，切换目录不搬迁现有文件。
- Claude 插件使用统计纳入成功的 SessionStart hook 加载，同次加载去重，恢复或压缩会话后的加载计入对应日期；升级后自动重扫本地会话日志并保留已有统计事件。
- 修正搜索筛选后的插件汇总和趋势提示，统一日、周趋势的柱宽，并正确汇总同一 Agent 的多条统计记录。
- Skills 批量启停增加确认，仅操作当前筛选结果，执行期间锁定操作并保留失败反馈。
- 顶部导航调整为 Skills、MCP、提示词、会话，统计栏中的 DeepSeek Harness 名称简化为 DSH。
- 优化 PR 检查耗时，按改动范围运行前后端检查，Rust 缓存由 main CI 统一维护。

## v1.0.3 - 2026-10-30

- 支持 DeepSeek Harness (dsh)：管理 MCP、全局指令和 Skills，并可浏览本地会话（含 zstd 日志）。
- 写入 dsh 配置时遵循其原生文件锁，自动清理已退出进程留下的锁；关闭 MCP 时保留原有配置并标记 `disabled`，删除时才移除；切换 profile 后立即同步已启用的 MCP。
- macOS 安装包改为仅支持 Apple Silicon，不再提供 Intel Mac 版本；Intel Mac 用户请继续使用 v1.0.2，应用内也不会收到本版及后续更新。

## v1.0.2 - 2026-10-30

- 接通 GitHub Releases 应用内更新：启动检查新版本，展示更新说明，用户确认后下载、验证签名并安装重启。
- 配置独立更新签名公钥和更新地址；发布时校验全部更新包并生成完整的 `latest.json`，缺少更新包或签名不匹配时阻止发布。
- Windows 绿色版和 Linux deb/rpm 保留手动下载安装流程。
- 从 v1.0.0 / v1.0.1 升级时，请先手动下载安装 v1.0.2；后续版本可使用本次接通的应用内更新。

## v1.0.1 - 2026-10-30

- 修复导入的 Skill 删除后仍残留在共享目录或 Agent 目录中，导致再次扫描时重新出现的问题（[#9](https://github.com/wood02/MSkills/issues/9)，[#10](https://github.com/wood02/MSkills/pull/10)）。
- 目录清理失败时明确提示错误，并保留管理记录和源文件，方便重试。
- 共享原件内容与托管副本不一致时，先单独备份再清理，并提示备份位置；共享软链接仅删除链接本身，保留其目标文件。

## v1.0.0 - 2026-10-28

- Establish the independent MSkills project and its own documentation.
- Use MSkills names for packages, installers, links and generated files.
- Preserve read compatibility with legacy data, backups, sync manifests, preferences, deep links and conversation markers.
