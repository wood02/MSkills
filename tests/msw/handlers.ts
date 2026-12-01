import { http, HttpResponse } from "msw";
import type { AppId } from "@/lib/api/types";
import type { McpServer, Settings } from "@/types";
import {
  deleteSession,
  getSessionMessages,
  listSessions,
  getSettings,
  setSettings,
  getAppConfigDirOverride,
  setAppConfigDirOverrideState,
  getMcpConfig,
  setMcpServerEnabled,
  upsertMcpServer,
  deleteMcpServer,
} from "./state";

const TAURI_ENDPOINT = "http://tauri.local";

const withJson = async <T>(request: Request): Promise<T> => {
  try {
    const body = await request.text();
    if (!body) return {} as T;
    return JSON.parse(body) as T;
  } catch {
    return {} as T;
  }
};

const success = <T>(payload: T) => HttpResponse.json(payload as any);

export const handlers = [
  http.post(`${TAURI_ENDPOINT}/get_migration_result`, () => success(false)),
  http.post(`${TAURI_ENDPOINT}/get_skills_migration_result`, () =>
    success(null),
  ),
  http.post(`${TAURI_ENDPOINT}/list_skill_groups`, () => success([])),
  http.post(`${TAURI_ENDPOINT}/get_current_skill_group`, () => success(null)),
  http.post(`${TAURI_ENDPOINT}/list_skill_routes`, () => success([])),
  http.post(`${TAURI_ENDPOINT}/diagnose_skill_routes`, () => success([])),
  http.post(`${TAURI_ENDPOINT}/preview_skill_router_output`, () =>
    success({
      app: "claude",
      targetFile: "~/.claude/CLAUDE.md",
      markdown: "",
      sectionBytes: 0,
      totalFileBytes: 0,
      activeRouteCount: 0,
      exceedsLimit: false,
    }),
  ),
  http.post(`${TAURI_ENDPOINT}/simulate_skill_route`, () =>
    success({
      candidates: [],
      compiledContextPreview: "",
    }),
  ),
  http.post(`${TAURI_ENDPOINT}/sync_skill_router`, () =>
    success({ syncedApps: [], removedApps: [], errors: {} }),
  ),
  http.post(`${TAURI_ENDPOINT}/update_skill_group_skills`, () =>
    success({ id: "g1", name: "Group", skills: [] }),
  ),
  http.post(`${TAURI_ENDPOINT}/open_skill_folder`, () => success(true)),
  http.post(`${TAURI_ENDPOINT}/check_skill_updates`, () => success([])),
  http.post(`${TAURI_ENDPOINT}/get_installed_skills`, () => success([])),
  http.post(`${TAURI_ENDPOINT}/list_skill_files`, () =>
    success([{ relativePath: "SKILL.md", size: 0 }]),
  ),
  http.post(`${TAURI_ENDPOINT}/get_skill_usage`, () =>
    success({
      scanning: false,
      completed: true,
      filesScanned: 0,
      filesTotal: 0,
      error: null,
      records: [],
    }),
  ),
  http.post(`${TAURI_ENDPOINT}/update_tray_menu`, () => success(true)),
  http.post(`${TAURI_ENDPOINT}/open_external`, () => success(true)),
  http.post(`${TAURI_ENDPOINT}/list_sessions`, () => success(listSessions())),
  http.post(`${TAURI_ENDPOINT}/get_session_messages`, async ({ request }) => {
    const { providerId, sourcePath } = await withJson<{
      providerId: string;
      sourcePath: string;
    }>(request);
    return success(getSessionMessages(providerId, sourcePath));
  }),
  http.post(`${TAURI_ENDPOINT}/delete_session`, async ({ request }) => {
    const { providerId, sessionId, sourcePath } = await withJson<{
      providerId: string;
      sessionId: string;
      sourcePath: string;
    }>(request);
    return success(deleteSession(providerId, sessionId, sourcePath));
  }),
  http.post(`${TAURI_ENDPOINT}/delete_sessions`, async ({ request }) => {
    const { items = [] } = await withJson<{
      items?: {
        providerId: string;
        sessionId: string;
        sourcePath: string;
      }[];
    }>(request);

    return success(
      items.map((item) => ({
        providerId: item.providerId,
        sessionId: item.sessionId,
        sourcePath: item.sourcePath,
        success: deleteSession(
          item.providerId,
          item.sessionId,
          item.sourcePath,
        ),
      })),
    );
  }),

  // MCP APIs
  http.post(`${TAURI_ENDPOINT}/get_mcp_config`, async ({ request }) => {
    const { app } = await withJson<{ app: AppId }>(request);
    return success(getMcpConfig(app));
  }),
  http.post(`${TAURI_ENDPOINT}/set_mcp_enabled`, async ({ request }) => {
    const { app, id, enabled } = await withJson<{
      app: AppId;
      id: string;
      enabled: boolean;
    }>(request);
    setMcpServerEnabled(app, id, enabled);
    return success(true);
  }),
  http.post(
    `${TAURI_ENDPOINT}/upsert_mcp_server_in_config`,
    async ({ request }) => {
      const { app, id, spec } = await withJson<{
        app: AppId;
        id: string;
        spec: McpServer;
      }>(request);
      upsertMcpServer(app, id, spec);
      return success(true);
    },
  ),
  http.post(
    `${TAURI_ENDPOINT}/delete_mcp_server_in_config`,
    async ({ request }) => {
      const { app, id } = await withJson<{ app: AppId; id: string }>(request);
      deleteMcpServer(app, id);
      return success(true);
    },
  ),

  // Settings APIs
  http.post(`${TAURI_ENDPOINT}/restart_app`, () => success(true)),
  http.post(`${TAURI_ENDPOINT}/open_app_config_folder`, () => success(true)),
  http.post(`${TAURI_ENDPOINT}/open_log_folder`, () => success(true)),
  http.post(`${TAURI_ENDPOINT}/detect_installed_terminals`, () =>
    success(["terminal", "iterm2", "ghostty"]),
  ),
  http.post(`${TAURI_ENDPOINT}/get_settings`, () => success(getSettings())),
  http.post(`${TAURI_ENDPOINT}/save_settings`, async ({ request }) => {
    const { settings } = await withJson<{ settings: Settings }>(request);
    setSettings(settings);
    return success(true);
  }),
  http.post(
    `${TAURI_ENDPOINT}/set_app_config_dir_override`,
    async ({ request }) => {
      const { path } = await withJson<{ path: string | null }>(request);
      setAppConfigDirOverrideState(path ?? null);
      return success(true);
    },
  ),
  http.post(`${TAURI_ENDPOINT}/get_app_config_dir_override`, () =>
    success(getAppConfigDirOverride()),
  ),
  http.post(`${TAURI_ENDPOINT}/get_config_dir`, async ({ request }) => {
    const { app, useDefault } = await withJson<{
      app: AppId;
      useDefault?: boolean;
    }>(request);
    if (app === "dsh") {
      return success(
        (!useDefault && getSettings().dshConfigDir) || "/default/dsh",
      );
    }
    return success(app === "claude" ? "/default/claude" : "/default/codex");
  }),
  http.post(`${TAURI_ENDPOINT}/is_portable_mode`, () => success(false)),
  http.post(`${TAURI_ENDPOINT}/pick_directory`, async ({ request }) => {
    const { defaultPath, default_path } = await withJson<{
      defaultPath?: string;
      default_path?: string;
    }>(request);
    const initial = defaultPath ?? default_path;
    return success(initial ? `${initial}/picked` : "/mock/selected-dir");
  }),
  http.post(`${TAURI_ENDPOINT}/open_file_dialog`, () =>
    success("/mock/import-settings.json"),
  ),
  http.post(
    `${TAURI_ENDPOINT}/import_config_from_file`,
    async ({ request }) => {
      const { filePath } = await withJson<{ filePath: string }>(request);
      if (!filePath) {
        return success({ success: false, message: "Missing file" });
      }
      setSettings({ language: "en" });
      return success({ success: true, backupId: "backup-123" });
    },
  ),
  http.post(`${TAURI_ENDPOINT}/export_config_to_file`, async ({ request }) => {
    const { filePath } = await withJson<{ filePath: string }>(request);
    if (!filePath) {
      return success({ success: false, message: "Invalid destination" });
    }
    return success({ success: true, filePath });
  }),
  http.post(`${TAURI_ENDPOINT}/save_file_dialog`, () =>
    success("/mock/export-settings.json"),
  ),
  http.post(`${TAURI_ENDPOINT}/get_skill_router_state`, () =>
    success({
      deliveryMode: "main",
      bidirectionalSync: Boolean(getSettings().skillRouterBidirectionalSync),
      foldApps: {},
      hybridPinnedSkillIds: [],
      supportedFoldApps: [
        "claude",
        "codex",
        "gemini",
        "antigravity",
        "grokbuild",
        "opencode",
        "hermes",
        "mcode",
        "dsh",
      ],
    }),
  ),
  http.post(
    `${TAURI_ENDPOINT}/set_skill_router_bidirectional_sync`,
    async ({ request }) => {
      const { enabled } = await withJson<{ enabled: boolean }>(request);
      setSettings({ skillRouterBidirectionalSync: enabled });
      return success({
        deliveryMode: "main",
        bidirectionalSync: enabled,
        foldApps: {},
        supportedFoldApps: [
          "claude",
          "codex",
          "gemini",
          "antigravity",
          "grokbuild",
          "opencode",
          "hermes",
          "mcode",
          "dsh",
        ],
      });
    },
  ),
  http.post(`${TAURI_ENDPOINT}/preview_skill_router_fold`, async ({ request }) => {
    const { app } = await withJson<{ app: string }>(request);
    return success({
      app,
      deliveryMode: "router",
      appSkillsDir: `~/.${app}/skills`,
      routerDir: `~/.${app}/skills/mskills-router`,
      skillMdPath: `~/.${app}/skills/mskills-router/SKILL.md`,
      skillMdContent: "",
      foldedDirectories: [],
      foldedCount: 0,
      estimatedFlatTokens: 0,
      estimatedFoldTokens: 0,
    });
  }),
];
