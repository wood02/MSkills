import { invoke } from "@tauri-apps/api/core";
import type { AppId } from "./types";
import type { SkillApps } from "./skills";

export type SkillDeliveryMode = "main" | "router" | "hybrid";

export interface SkillRouterStateSnapshot {
  deliveryMode: SkillDeliveryMode;
  bidirectionalSync: boolean;
  foldApps: Record<string, SkillApps>;
  hybridPinnedSkillIds: string[];
  supportedFoldApps: AppId[];
  syncWarnings?: string[];
}

export interface SkillRouterFoldPreview {
  app: AppId;
  deliveryMode: SkillDeliveryMode;
  appSkillsDir: string;
  routerDir: string;
  skillMdPath: string;
  skillMdContent: string;
  flatDirectories: string[];
  flatCount: number;
  foldedDirectories: string[];
  foldedCount: number;
  estimatedFlatTokens: number;
  estimatedFoldTokens: number;
  estimatedHybridTokens: number;
  diskSynced?: boolean;
  missingRouterEntry?: boolean;
  missingFlatDirectories?: string[];
  missingFoldedDirectories?: string[];
}

export type SkillRouteMode = "force" | "prefer" | "deny";

export interface SkillRouteTriggers {
  keywords: string[];
  regex?: string;
  intents: string[];
  fileGlobs: string[];
  slashHints: string[];
}

export interface SkillRouteExcludes {
  keywords: string[];
  intents: string[];
  fileGlobs: string[];
}

export interface SkillRoute {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  scope: "global" | "project" | string;
  projectId?: string;
  targetSkillId: string;
  mode: SkillRouteMode;
  triggers: SkillRouteTriggers;
  excludes: SkillRouteExcludes;
  apps: string[];
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SkillRouteInput {
  id?: string;
  name: string;
  enabled: boolean;
  priority?: number;
  scope?: string;
  projectId?: string;
  targetSkillId: string;
  mode: SkillRouteMode;
  triggers: SkillRouteTriggers;
  excludes: SkillRouteExcludes;
  apps: string[];
  note?: string;
}

export interface SkillRouteDraft {
  name: string;
  targetSkillId: string;
  triggers: SkillRouteTriggers;
  excludes: SkillRouteExcludes;
  note?: string;
  sourceSummary: string;
}

export interface SkillRouteDiagnostic {
  severity: "error" | "warning" | "info" | string;
  code: string;
  message: string;
  routeId?: string;
  relatedRouteId?: string;
  app?: string;
}

export interface SkillRouteSimulationRequest {
  prompt: string;
  app?: string;
  files?: string[];
}

export interface SkillRouteMatchResult {
  routeId: string;
  routeName: string;
  targetSkillId: string;
  targetSkillName: string;
  mode: SkillRouteMode;
  priority: number;
  score: number;
  matchedReasons: string[];
  excludedReasons: string[];
  status: "matched" | "excluded" | "skipped" | string;
}

export interface SkillRouteSimulationResponse {
  winner?: SkillRouteMatchResult;
  candidates: SkillRouteMatchResult[];
  compiledContextPreview: string;
}

export interface SkillRouterPreview {
  app: string;
  targetFile: string;
  markdown: string;
  sectionBytes: number;
  totalFileBytes: number;
  maxBytes?: number;
  activeRouteCount: number;
  exceedsLimit: boolean;
}

export interface SkillRouterSyncReport {
  syncedApps: string[];
  removedApps: string[];
  errors: Record<string, string>;
}

export const skillRoutesApi = {
  async list(scope?: string, projectId?: string): Promise<SkillRoute[]> {
    return await invoke("list_skill_routes", {
      ...(scope ? { scope } : {}),
      ...(projectId ? { projectId } : {}),
    });
  },

  async upsert(route: SkillRouteInput): Promise<SkillRoute> {
    return await invoke("upsert_skill_route", { route });
  },

  async delete(id: string): Promise<void> {
    return await invoke("delete_skill_route", { id });
  },

  async reorder(ids: string[]): Promise<void> {
    return await invoke("reorder_skill_routes", { ids });
  },

  async extractDraft(skillId: string): Promise<SkillRouteDraft> {
    return await invoke("extract_skill_route_draft", { skillId });
  },

  async diagnose(): Promise<SkillRouteDiagnostic[]> {
    return await invoke("diagnose_skill_routes");
  },

  async simulate(
    request: SkillRouteSimulationRequest,
  ): Promise<SkillRouteSimulationResponse> {
    return await invoke("simulate_skill_route", { request });
  },

  async previewOutput(app: AppId): Promise<SkillRouterPreview> {
    return await invoke("preview_skill_router_output", { app });
  },

  async sync(apps?: AppId[]): Promise<SkillRouterSyncReport> {
    return await invoke("sync_skill_router", apps ? { apps } : {});
  },

  async getRouterState(): Promise<SkillRouterStateSnapshot> {
    return await invoke("get_skill_router_state");
  },

  async switchDeliveryMode(
    mode: SkillDeliveryMode,
    syncFromMain = false,
  ): Promise<SkillRouterStateSnapshot> {
    return await invoke("switch_skill_delivery_mode", {
      mode,
      syncFromMain,
    });
  },

  async toggleFoldApp(
    skillId: string,
    app: AppId,
    enabled: boolean,
  ): Promise<SkillRouterStateSnapshot> {
    return await invoke("toggle_skill_router_fold_app", {
      skillId,
      app,
      enabled,
    });
  },

  async bulkToggleFoldApp(
    skillIds: string[],
    app: AppId,
    enabled: boolean,
  ): Promise<SkillRouterStateSnapshot> {
    return await invoke("bulk_toggle_skill_router_fold_app", {
      skillIds,
      app,
      enabled,
    });
  },

  async toggleHybridPin(
    skillId: string,
    pinned: boolean,
  ): Promise<SkillRouterStateSnapshot> {
    return await invoke("toggle_skill_router_hybrid_pin", {
      skillId,
      pinned,
    });
  },

  async syncMainToFold(): Promise<SkillRouterStateSnapshot> {
    return await invoke("sync_main_skills_to_fold");
  },

  async setBidirectionalSync(
    enabled: boolean,
  ): Promise<SkillRouterStateSnapshot> {
    return await invoke("set_skill_router_bidirectional_sync", { enabled });
  },

  async previewFold(app: AppId): Promise<SkillRouterFoldPreview> {
    return await invoke("preview_skill_router_fold", { app });
  },

  async resyncApp(app: AppId): Promise<SkillRouterStateSnapshot> {
    return await invoke("resync_skill_router_app", { app });
  },

  async openFoldDir(app: AppId): Promise<boolean> {
    return await invoke("open_skill_router_fold_dir", { app });
  },
};
