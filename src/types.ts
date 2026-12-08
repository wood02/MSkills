// Skill 同步方式
export type SkillSyncMethod = "auto" | "symlink" | "copy";

// Skill 存储位置
export type SkillStorageLocation = "mskills" | "unified";

// Skills 周统计口径：rolling_7d（滚动近 7 天）| calendar_week（本周自然周）
export type SkillUsageWeekMode = "rolling_7d" | "calendar_week";

// 主页面显示的应用配置
export interface VisibleApps {
  claude: boolean;
  "claude-desktop": boolean;
  codex: boolean;
  gemini: boolean;
  antigravity?: boolean;
  grokbuild: boolean;
  opencode: boolean;
  openclaw: boolean;
  hermes: boolean;
  pi: boolean;
  mcode: boolean;
  dsh?: boolean;
}

// WebDAV 同步状态
export interface WebDavSyncStatus {
  lastSyncAt?: number | null;
  lastError?: string | null;
  lastErrorSource?: string | null;
  lastRemoteEtag?: string | null;
  lastLocalManifestHash?: string | null;
  lastRemoteManifestHash?: string | null;
}

// WebDAV 同步配置
export interface WebDavSyncSettings {
  enabled?: boolean;
  autoSync?: boolean;
  baseUrl?: string;
  username?: string;
  password?: string;
  remoteRoot?: string;
  profile?: string;
  status?: WebDavSyncStatus;
}

// S3 同步配置
export interface S3SyncSettings {
  enabled?: boolean;
  autoSync?: boolean;
  region?: string;
  bucket?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  endpoint?: string;
  remoteRoot?: string;
  profile?: string;
  status?: WebDavSyncStatus;
}

export type RemoteSnapshotLayout = "current" | "legacy";

// 远端快照信息（下载前预览）
export interface RemoteSnapshotInfo {
  deviceName: string;
  createdAt: string;
  snapshotId: string;
  version: number;
  protocolVersion: number;
  dbCompatVersion?: number | null;
  compatible: boolean;
  artifacts: string[];
  layout: RemoteSnapshotLayout;
  remotePath: string;
}

export type StartupPage =
  | "last"
  | "skills"
  | "projects"
  | "mcp"
  | "prompts"
  | "sessions";

export type SkillUpdateCheckInterval =
  | "off"
  | "startup"
  | "1h"
  | "3h"
  | "6h"
  | "12h"
  | "24h"
  | "7d";

// 应用设置类型（用于设置对话框与 Tauri API）
// 存储在本地 ~/.mskills/settings.json，不随数据库同步
export interface Settings {
  // ===== 设备级 UI 设置 =====
  // 是否在系统托盘（macOS 菜单栏）显示图标
  showInTray: boolean;
  // 点击关闭按钮时是否最小化到托盘而不是关闭应用
  minimizeToTrayOnClose: boolean;
  // 是否启用应用级窗口控制按钮（最小化/最大化/关闭）
  useAppWindowControls?: boolean;
  // 是否开机自启
  launchOnStartup?: boolean;
  // 静默启动（程序启动时不显示主窗口）
  silentStartup?: boolean;
  // 启动时默认打开的页面（默认记住上次）
  startupPage?: StartupPage;
  // 启动时自动检查应用更新（默认开启）
  autoCheckUpdates?: boolean;
  // Open the existing Skills page once when the app starts
  openSkillsOnStartup?: boolean;
  skillsFollowVisibleApps?: boolean;
  // User has confirmed the first-run welcome notice
  firstRunNoticeConfirmed?: boolean;
  // User has confirmed the auto-sync traffic warning
  autoSyncConfirmed?: boolean;
  // 首选语言（可选，默认中文）
  language?: "en" | "zh" | "zh-TW" | "ja";

  // 主页面显示的应用（默认全部显示）
  visibleApps?: VisibleApps;

  // ===== 设备级目录覆盖 =====
  // 覆盖 Claude Code 配置目录（可选）
  claudeConfigDir?: string;
  // 覆盖 Codex 配置目录（可选）
  codexConfigDir?: string;
  // 覆盖 Gemini 配置目录（可选）
  geminiConfigDir?: string;
  // 覆盖 Antigravity 配置目录（可选）
  antigravityConfigDir?: string;
  // 是否将 Antigravity MCP 配置同步到 T3 Code 隔离实例
  syncAntigravityMcpToT3?: boolean;
  // 覆盖 Grok Build 配置目录（可选）
  grokConfigDir?: string;
  // 覆盖 OpenCode 配置目录（可选）
  opencodeConfigDir?: string;
  // 覆盖 OpenClaw 配置目录（可选）
  openclawConfigDir?: string;
  // 覆盖 Hermes 配置目录（可选）
  hermesConfigDir?: string;
  // 覆盖 Pi agent 配置目录（可选）
  piConfigDir?: string;
  dshConfigDir?: string;
  dshProfile?: string;

  // ===== Skill 同步设置 =====
  // Skill 同步方式：auto（默认，优先 symlink）、symlink、copy
  skillSyncMethod?: SkillSyncMethod;
  // Skill 存储位置：mskills（默认）或 unified（~/.agents/skills/）
  skillStorageLocation?: SkillStorageLocation;
  // Skills 调用量/Token 周统计口径：rolling_7d（近 7 天）或 calendar_week（本周）
  skillUsageWeekMode?: SkillUsageWeekMode;
  // Skills 自动检查更新频率："off" | "startup" | "6h"（默认）| "24h"
  skillUpdateCheckInterval?: SkillUpdateCheckInterval;
  // 主列表与技能路由勾选是否双向同步（默认关闭）
  skillRouterBidirectionalSync?: boolean;
  // 平铺模式下是否支持展开/查看右侧目录树（默认关闭）
  skillFlatModeTreeView?: boolean;

  // ===== MCP 设置 =====
  // 进入 MCP 页面时是否自动探测超过 TTL 的远程 HTTP/SSE 服务（默认开启）
  mcpAutoProbeRemote?: boolean;
  // MCP 探测超时时间（秒），留空使用默认值（STDIO 20s / HTTP 15s）
  mcpProbeTimeoutSecs?: number;

  // ===== WebDAV v2 同步设置 =====
  webdavSync?: WebDavSyncSettings;

  // ===== S3 同步设置 =====
  s3Sync?: S3SyncSettings;

  // ===== 备份策略设置 =====
  // Auto-backup interval in hours (0=disabled, default 24)
  backupIntervalHours?: number;
  // Maximum backup files to retain (default 10)
  backupRetainCount?: number;

  // ===== 终端设置 =====
  // 首选终端应用（可选，默认使用系统默认终端）
  // macOS: "terminal" | "iterm2" | "warp" | "alacritty" | "kitty" | "ghostty" | "otty" | "wezterm" | "kaku"
  // Windows: "cmd" | "powershell" | "wt"
  // Linux: "gnome-terminal" | "konsole" | "xfce4-terminal" | "alacritty" | "kitty" | "ghostty"
  preferredTerminal?: string;

  // ===== 本机自动迁移状态 =====
  localMigrations?: {
    codexThirdPartyHistoryProviderBucketV1?: {
      completedAt: string;
      targetProviderId: string;
      sourceProviderIds?: string[];
      migratedJsonlFiles?: number;
      migratedStateRows?: number;
    };
  };
}

export interface SessionMeta {
  providerId: string;
  sessionId: string;
  title?: string;
  summary?: string;
  projectDir?: string | null;
  createdAt?: number;
  lastActiveAt?: number;
  sourcePath?: string;
  resumeCommand?: string;
}

export interface SessionMessage {
  role: string;
  content: string;
  ts?: number;
}

// MCP 服务器连接参数（宽松：允许扩展字段）
export interface McpServerSpec {
  // 可选：社区常见 .mcp.json 中 stdio 配置可不写 type
  type?: "stdio" | "http" | "sse";
  // stdio 字段
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  // http 和 sse 字段
  url?: string;
  headers?: Record<string, string>;
  // 通用字段
  [key: string]: any;
}

// v3.7.0: MCP 服务器应用启用状态
export interface McpApps {
  mcode?: boolean;
  dsh?: boolean;
  claude: boolean;
  "claude-desktop"?: boolean;
  codex: boolean;
  gemini: boolean;
  antigravity?: boolean;
  grokbuild?: boolean;
  opencode: boolean;
  openclaw: boolean;
  hermes: boolean;
}

// MCP 服务器条目（v3.7.0 统一结构）
export interface McpServer {
  id: string;
  name: string;
  server: McpServerSpec;
  apps: McpApps; // v3.7.0: 标记应用到哪些客户端
  description?: string;
  tags?: string[];
  homepage?: string;
  docs?: string;
  // 兼容旧字段（v3.6.x 及以前）
  enabled?: boolean; // 已废弃，v3.7.0 使用 apps 字段
  source?: string;
  [key: string]: any;
}

// MCP 服务器映射（id -> McpServer）
export type McpServersMap = Record<string, McpServer>;

// MCP 配置状态
export interface McpStatus {
  userConfigPath: string;
  userConfigExists: boolean;
  serverCount: number;
}

// 新：来自 config.json 的 MCP 列表响应
export interface McpConfigResponse {
  configPath: string;
  servers: Record<string, McpServer>;
}

export type McpTestStatus =
  | "ok"
  | "auth_error"
  | "command_not_found"
  | "timeout"
  | "protocol_error"
  | "failed";

export type McpTransportKind = "stdio" | "http" | "sse";

export interface McpServerInfo {
  name?: string;
  version?: string;
  protocolVersion?: string;
}

export interface McpToolParam {
  name: string;
  type: string;
  required: boolean;
}

export interface McpToolInfo {
  name: string;
  title?: string;
  description?: string;
  params?: McpToolParam[];
}

export interface McpTestResult {
  status: McpTestStatus;
  transport: McpTransportKind;
  latencyMs: number;
  checkedAt: number;
  serverInfo?: McpServerInfo;
  toolCount?: number;
  tools?: McpToolInfo[];
  httpStatus?: number;
  errorSummary?: string;
  errorDetail?: string;
  hint?: string;
}

export interface McpBatchTestState {
  running: boolean;
  completed: number;
  total: number;
}
