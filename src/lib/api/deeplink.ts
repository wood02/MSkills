import { invoke } from "@tauri-apps/api/core";

export type ResourceType = "prompt" | "mcp" | "skill" | "bundle";
export type McpConflictPolicy = "skip" | "merge" | "overwrite";

export interface BundleSkillItem {
  name?: string;
  repo: string;
  directory: string;
  branch?: string;
  description?: string;
}

export interface BundlePromptItem {
  name: string;
  app: string;
  content: string;
  description?: string;
  enabled?: boolean;
}

export interface BundleImportPayload {
  version?: number;
  note?: string;
  skills: BundleSkillItem[];
  mcps: Record<string, Record<string, unknown>>;
  prompts: BundlePromptItem[];
  apps?: string;
  installSkills?: boolean;
}

export interface DeepLinkImportRequest {
  version: string;
  resource: ResourceType;

  // Common fields
  app?:
    | "claude"
    | "codex"
    | "gemini"
    | "antigravity"
    | "grokbuild"
    | "opencode"
    | "openclaw"
    | "hermes"
    | "pi"
    | "mcode"
    | "dsh";
  name?: string;
  enabled?: boolean;
  note?: string;

  // Prompt fields
  content?: string;
  description?: string;

  // MCP / Skill target apps & conflict resolution
  apps?: string; // Comma-separated application IDs
  conflictPolicies?: Record<string, McpConflictPolicy>;

  // Skill fields
  repo?: string;
  directory?: string;
  branch?: string;
  install?: boolean;

  // Config file fields
  config?: string;
  configFormat?: string;
  configUrl?: string;

  // Multi-category bundle payload
  bundle?: BundleImportPayload;
}

export interface McpImportResult {
  importedCount: number;
  importedIds: string[];
  skippedIds?: string[];
  failed: Array<{
    id: string;
    error: string;
  }>;
}

export interface BundleItemError {
  id: string;
  error: string;
}

export interface BundleImportResult {
  type: "bundle";
  skillsInstalled: string[];
  skillsReposAdded: string[];
  skillsFailed: BundleItemError[];
  mcpImported: string[];
  mcpSkipped: string[];
  mcpFailed: BundleItemError[];
  promptsImported: string[];
  promptsFailed: BundleItemError[];
}

export type ImportResult =
  | { type: "prompt"; id: string }
  | {
      type: "mcp";
      importedCount: number;
      importedIds: string[];
      skippedIds?: string[];
      failed: Array<{ id: string; error: string }>;
    }
  | {
      type: "skill";
      key: string;
      installed?: boolean;
      installedId?: string | null;
    }
  | BundleImportResult;

export const deeplinkApi = {
  /**
   * Parse a deep link URL
   * @param url The mskills:// URL to parse
   * @returns Parsed deep link request
   */
  parseDeeplink: async (url: string): Promise<DeepLinkImportRequest> => {
    return invoke("parse_deeplink", { url });
  },

  /**
   * Import a resource from a deep link request (unified handler)
   * @param request The deep link import request
   * @returns Import result based on resource type
   */
  importFromDeeplink: async (
    request: DeepLinkImportRequest,
  ): Promise<ImportResult> => {
    return invoke("import_from_deeplink_unified", { request });
  },
};
