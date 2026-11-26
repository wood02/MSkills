import type { ResourceType } from "@/lib/api/deeplink";
import type { InstalledSkill } from "@/lib/api/skills";
import type { AppId } from "@/lib/api/types";
import type { McpServer, McpServerSpec } from "@/types";
import { isSensitiveConfigKey } from "@/utils/deeplinkRisk";

export interface RedactionItem {
  serverId: string;
  fieldPath: string;
  placeholder: string;
}

export interface PlaceholderField {
  key: string;
  serverId: string;
  location: "command" | "cwd" | "url" | "arg" | "env" | "header";
  fieldName: string;
  argIndex?: number;
  templateValue: string;
  placeholder: string;
}

export interface ShareableSkill {
  id: string;
  name: string;
  repoOwner: string;
  repoName: string;
  repoBranch: string;
  directory: string;
  description?: string;
  apps: string[];
}

export interface ShareableMcp {
  id: string;
  name: string;
  server: McpServerSpec;
  apps: string[];
}

export interface ShareablePrompt {
  key: string;
  id: string;
  app: AppId;
  name: string;
  content: string;
  description?: string;
}

export interface ShareBuildInput {
  skills: ShareableSkill[];
  mcps: ShareableMcp[];
  prompts: ShareablePrompt[];
  note?: string;
  defaultApps?: string[];
}

export interface BuiltShareLink {
  url: string;
  resource: ResourceType;
  byteLength: number;
  redactions: RedactionItem[];
}

const PLACEHOLDER_RE = /<(?:YOUR_[A-Z0-9_]+|LOCAL_PATH)>/;
const USER_PATH_UNIX_RE = /^(\/(?:Users|home)\/[^/\s]+)(?:\/(.*))?$/;
const USER_PATH_WIN_RE = /^([A-Za-z]:\\Users\\[^\\\s]+)(?:\\(.*))?$/;
const INLINE_ARG_SECRET_RE =
  /^(--?[a-zA-Z0-9._-]*(?:token|key|secret|password|auth|credential)[a-zA-Z0-9._-]*=)(.+)$/i;
const SENSITIVE_QUERY_PARAM_RE =
  /([?&](?:token|key|api_key|apikey|secret|password|auth|access_token|credential)=)([^&#]+)/gi;

function toPlaceholderTag(rawKey: string): string {
  const cleaned = rawKey
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "SECRET";
}

function isAlreadyPlaceholder(value: string): boolean {
  return PLACEHOLDER_RE.test(value);
}

function redactLocalPathValue(value: string): {
  next: string;
  changed: boolean;
} {
  if (isAlreadyPlaceholder(value)) {
    return { next: value, changed: false };
  }

  const unixMatch = value.match(USER_PATH_UNIX_RE);
  if (unixMatch) {
    const tail = unixMatch[2];
    if (!tail) return { next: "<LOCAL_PATH>", changed: true };
    const leaf = tail.split("/").filter(Boolean).pop();
    return {
      next: leaf ? `<LOCAL_PATH>/${leaf}` : "<LOCAL_PATH>",
      changed: true,
    };
  }

  const winMatch = value.match(USER_PATH_WIN_RE);
  if (winMatch) {
    const tail = winMatch[2];
    if (!tail) return { next: "<LOCAL_PATH>", changed: true };
    const leaf = tail.split("\\").filter(Boolean).pop();
    return {
      next: leaf ? `<LOCAL_PATH>\\${leaf}` : "<LOCAL_PATH>",
      changed: true,
    };
  }

  return { next: value, changed: false };
}

function redactUrlSecrets(rawUrl: string): { next: string; changed: boolean } {
  let next = rawUrl;
  let changed = false;

  // Strip basic auth userinfo `https://user:pass@host`
  const userinfoReplaced = next.replace(
    /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/@]+)@/,
    "$1<YOUR_CREDENTIALS>@",
  );
  if (userinfoReplaced !== next) {
    next = userinfoReplaced;
    changed = true;
  }

  const queryReplaced = next.replace(
    SENSITIVE_QUERY_PARAM_RE,
    (_m, prefix: string, val: string) => {
      if (isAlreadyPlaceholder(val)) return `${prefix}${val}`;
      changed = true;
      return `${prefix}<YOUR_TOKEN>`;
    },
  );
  next = queryReplaced;

  return { next, changed };
}

export function isShareableSkill(skill: InstalledSkill): boolean {
  return Boolean(skill.repoOwner?.trim() && skill.repoName?.trim());
}

export function toShareableSkill(skill: InstalledSkill): ShareableSkill | null {
  if (!skill.repoOwner?.trim() || !skill.repoName?.trim()) return null;
  const apps = Object.entries(skill.apps || {})
    .filter(([, enabled]) => Boolean(enabled))
    .map(([app]) => app);
  return {
    id: skill.id,
    name: skill.name,
    repoOwner: skill.repoOwner.trim(),
    repoName: skill.repoName.trim(),
    repoBranch: skill.repoBranch?.trim() || "main",
    directory: skill.directory,
    description: skill.description,
    apps,
  };
}

export function toShareableMcp(id: string, server: McpServer): ShareableMcp {
  const apps = Object.entries(server.apps || {})
    .filter(([, enabled]) => Boolean(enabled))
    .map(([app]) => app);
  return {
    id,
    name: server.name || id,
    server: server.server ?? {},
    apps,
  };
}

/**
 * Automatically redact sensitive keys, inline tokens, and local user paths
 * from an MCP server spec before sharing.
 */
export function redactMcpSpec(
  serverId: string,
  spec: McpServerSpec,
): { redactedSpec: McpServerSpec; redactions: RedactionItem[] } {
  const redactions: RedactionItem[] = [];
  const next: McpServerSpec = { ...spec };

  if (typeof spec.command === "string") {
    const res = redactLocalPathValue(spec.command);
    if (res.changed) {
      next.command = res.next;
      redactions.push({
        serverId,
        fieldPath: "command",
        placeholder: res.next,
      });
    }
  }

  if (typeof spec.cwd === "string") {
    const res = redactLocalPathValue(spec.cwd);
    if (res.changed) {
      next.cwd = "<LOCAL_PATH>";
      redactions.push({
        serverId,
        fieldPath: "cwd",
        placeholder: "<LOCAL_PATH>",
      });
    }
  }

  if (typeof spec.url === "string") {
    const res = redactUrlSecrets(spec.url);
    if (res.changed) {
      next.url = res.next;
      redactions.push({
        serverId,
        fieldPath: "url",
        placeholder: "<YOUR_TOKEN>",
      });
    }
  }

  if (Array.isArray(spec.args)) {
    next.args = spec.args.map((arg, index) => {
      if (typeof arg !== "string") return arg;
      const flagMatch = arg.match(INLINE_ARG_SECRET_RE);
      if (flagMatch) {
        const [, prefix, val] = flagMatch;
        if (!isAlreadyPlaceholder(val)) {
          const placeholder = "<YOUR_TOKEN>";
          redactions.push({
            serverId,
            fieldPath: `args[${index}]`,
            placeholder,
          });
          return `${prefix}${placeholder}`;
        }
      }
      const pathRes = redactLocalPathValue(arg);
      if (pathRes.changed) {
        redactions.push({
          serverId,
          fieldPath: `args[${index}]`,
          placeholder: pathRes.next,
        });
        return pathRes.next;
      }
      return arg;
    });
  }

  if (spec.env && typeof spec.env === "object") {
    const nextEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(spec.env)) {
      const strVal = String(v ?? "");
      if (isSensitiveConfigKey(k)) {
        const placeholder = isAlreadyPlaceholder(strVal)
          ? strVal
          : `<YOUR_${toPlaceholderTag(k)}>`;
        nextEnv[k] = placeholder;
        if (strVal !== placeholder) {
          redactions.push({
            serverId,
            fieldPath: `env.${k}`,
            placeholder,
          });
        }
      } else {
        const pathRes = redactLocalPathValue(strVal);
        nextEnv[k] = pathRes.next;
        if (pathRes.changed) {
          redactions.push({
            serverId,
            fieldPath: `env.${k}`,
            placeholder: pathRes.next,
          });
        }
      }
    }
    next.env = nextEnv;
  }

  if (spec.headers && typeof spec.headers === "object") {
    const nextHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(spec.headers)) {
      const strVal = String(v ?? "");
      const looksBearer = /^Bearer\s+/i.test(strVal);
      if (isSensitiveConfigKey(k) || looksBearer) {
        const tag = `<YOUR_${toPlaceholderTag(k)}>`;
        const placeholder = isAlreadyPlaceholder(strVal)
          ? strVal
          : looksBearer
            ? `Bearer ${tag}`
            : tag;
        nextHeaders[k] = placeholder;
        if (strVal !== placeholder) {
          redactions.push({
            serverId,
            fieldPath: `headers.${k}`,
            placeholder: tag,
          });
        }
      } else {
        nextHeaders[k] = strVal;
      }
    }
    next.headers = nextHeaders;
  }

  return { redactedSpec: next, redactions };
}

/**
 * Extract fillable placeholder fields from an incoming MCP server spec.
 */
export function extractMcpPlaceholders(
  serverId: string,
  spec: McpServerSpec,
): PlaceholderField[] {
  const fields: PlaceholderField[] = [];

  const checkStr = (
    location: PlaceholderField["location"],
    fieldName: string,
    value: unknown,
    argIndex?: number,
  ) => {
    if (typeof value !== "string") return;
    const match = value.match(PLACEHOLDER_RE);
    if (!match) return;
    const key =
      argIndex !== undefined
        ? `${serverId}:${location}:${argIndex}`
        : `${serverId}:${location}:${fieldName}`;
    fields.push({
      key,
      serverId,
      location,
      fieldName,
      argIndex,
      templateValue: value,
      placeholder: match[0],
    });
  };

  checkStr("command", "command", spec.command);
  checkStr("cwd", "cwd", spec.cwd);
  checkStr("url", "url", spec.url);

  if (Array.isArray(spec.args)) {
    spec.args.forEach((arg, idx) => checkStr("arg", `args[${idx}]`, arg, idx));
  }

  if (spec.env && typeof spec.env === "object") {
    for (const [k, v] of Object.entries(spec.env)) {
      checkStr("env", k, v);
    }
  }

  if (spec.headers && typeof spec.headers === "object") {
    for (const [k, v] of Object.entries(spec.headers)) {
      checkStr("header", k, v);
    }
  }

  return fields;
}

/**
 * Apply user-filled values back into an MCP server spec.
 * Empty inputs keep the placeholder intact so the item remains flagged as pending.
 */
export function applyMcpPlaceholders(
  serverId: string,
  spec: McpServerSpec,
  values: Record<string, string>,
): McpServerSpec {
  const next: McpServerSpec = {
    ...spec,
    ...(Array.isArray(spec.args) ? { args: [...spec.args] } : {}),
    ...(spec.env && typeof spec.env === "object"
      ? { env: { ...spec.env } }
      : {}),
    ...(spec.headers && typeof spec.headers === "object"
      ? { headers: { ...spec.headers } }
      : {}),
  };

  const replaceFieldValue = (template: string, userInput: string): string => {
    const trimmed = userInput.trim();
    if (!trimmed) return template;
    // If template is e.g. `Bearer <YOUR_AUTH>` or `--token=<YOUR_TOKEN>`, replace placeholder token
    // unless the user already typed the full value (e.g. full command path `/usr/local/bin/rea-mcp` or `Bearer sk-...`).
    if (template.startsWith("Bearer ") && !/^Bearer\s+/i.test(trimmed)) {
      return template.replace(PLACEHOLDER_RE, trimmed);
    }
    if (
      template.startsWith("<LOCAL_PATH>") &&
      (trimmed.startsWith("/") || /^[A-Za-z]:\\/.test(trimmed))
    ) {
      return trimmed;
    }
    if (INLINE_ARG_SECRET_RE.test(template) && !trimmed.includes("=")) {
      return template.replace(PLACEHOLDER_RE, trimmed);
    }
    if (template.includes("://") && !trimmed.includes("://")) {
      return template.replace(PLACEHOLDER_RE, trimmed);
    }
    return PLACEHOLDER_RE.test(template) &&
      template.match(PLACEHOLDER_RE)?.[0] === template
      ? trimmed
      : trimmed;
  };

  const fields = extractMcpPlaceholders(serverId, spec);
  for (const field of fields) {
    const input = values[field.key];
    if (!input || !input.trim()) continue;
    const replaced = replaceFieldValue(field.templateValue, input);
    if (field.location === "command") next.command = replaced;
    else if (field.location === "cwd") next.cwd = replaced;
    else if (field.location === "url") next.url = replaced;
    else if (
      field.location === "arg" &&
      field.argIndex !== undefined &&
      Array.isArray(next.args)
    ) {
      next.args[field.argIndex] = replaced;
    } else if (field.location === "env" && next.env) {
      next.env[field.fieldName] = replaced;
    } else if (field.location === "header" && next.headers) {
      next.headers[field.fieldName] = replaced;
    }
  }

  return next;
}

export function hasPendingPlaceholders(server: McpServer): boolean {
  return extractMcpPlaceholders(server.id, server.server ?? {}).length > 0;
}

export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  return bytesToBase64(bytes);
}

export function encodeBase64UrlBytes(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function compressGzipIfSupported(jsonStr: string): Promise<Uint8Array> {
  const rawBytes = new TextEncoder().encode(jsonStr);
  if (typeof CompressionStream === "undefined") {
    return rawBytes;
  }
  try {
    const cs = new CompressionStream("gzip");
    const writer = cs.writable.getWriter();
    // Consume readable concurrently with writing to avoid backpressure deadlock in WebKit/WKWebView
    const readPromise = new Response(cs.readable).arrayBuffer();
    const writePromise = (async () => {
      await writer.write(new Uint8Array(rawBytes));
      await writer.close();
    })();
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("CompressionStream timeout")), 1500),
    );
    const [, buf] = await Promise.race([
      Promise.all([writePromise, readPromise]),
      timeoutPromise,
    ]);
    const bytes = new Uint8Array(buf);
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      return bytes;
    }
    return rawBytes;
  } catch {
    return rawBytes;
  }
}

function collectDefaultApps(input: ShareBuildInput): string {
  const set = new Set<string>();
  for (const s of input.skills) {
    s.apps.forEach((a) => set.add(a));
  }
  for (const m of input.mcps) {
    m.apps.forEach((a) => set.add(a));
  }
  if (set.size === 0) {
    (input.defaultApps ?? ["claude"]).forEach((a) => set.add(a));
  }
  if (set.size === 0) set.add("claude");
  return [...set].join(",");
}

export function previewRedactions(mcps: ShareableMcp[]): {
  redactedMcps: Record<string, McpServerSpec>;
  redactions: RedactionItem[];
} {
  const redactedMcps: Record<string, McpServerSpec> = {};
  const allRedactions: RedactionItem[] = [];
  for (const mcp of mcps) {
    const { redactedSpec, redactions } = redactMcpSpec(mcp.id, mcp.server);
    redactedMcps[mcp.id] = redactedSpec;
    allRedactions.push(...redactions);
  }
  return { redactedMcps, redactions: allRedactions };
}

async function encodeCompactTextParam(text: string): Promise<string> {
  const raw = new TextEncoder().encode(text);
  const compressed = await compressGzipIfSupported(text);
  return encodeBase64UrlBytes(
    compressed.length < raw.length ? compressed : raw,
  );
}

/**
 * Build a minimal, auto-redacted `mskills://v1/import?...` link.
 * Automatically picks single-resource protocol when only 1 category is chosen
 * (1 skill / 1 prompt / 1..N mcps) and `resource=bundle` when multiple categories
 * or multiple skills/prompts are selected.
 */
export async function buildShareUrl(
  input: ShareBuildInput,
): Promise<BuiltShareLink> {
  const { skills, mcps, prompts } = input;
  const note = input.note?.trim() || "";
  const { redactedMcps, redactions } = previewRedactions(mcps);

  // Case 1: Single GitHub Skill
  if (skills.length === 1 && mcps.length === 0 && prompts.length === 0) {
    const s = skills[0];
    const params = new URLSearchParams();
    params.set("resource", "skill");
    params.set("repo", `${s.repoOwner}/${s.repoName}`);
    if (s.directory) params.set("directory", s.directory);
    if (s.repoBranch) params.set("branch", s.repoBranch);
    if (s.name) params.set("name", s.name);
    if (s.apps.length > 0) params.set("apps", s.apps.join(","));
    params.set("install", "true");
    if (note) params.set("note", note);
    const url = `mskills://v1/import?${params.toString()}`;
    return {
      url,
      resource: "skill",
      byteLength: url.length,
      redactions,
    };
  }

  // Case 2: Single Prompt
  if (prompts.length === 1 && skills.length === 0 && mcps.length === 0) {
    const p = prompts[0];
    const params = new URLSearchParams();
    params.set("resource", "prompt");
    params.set("app", p.app);
    params.set("name", p.name);
    params.set("content", await encodeCompactTextParam(p.content));
    if (p.description?.trim()) params.set("description", p.description.trim());
    params.set("enabled", "false");
    if (note) params.set("note", note);
    const url = `mskills://v1/import?${params.toString()}`;
    return {
      url,
      resource: "prompt",
      byteLength: url.length,
      redactions,
    };
  }

  // Case 3: MCP(s) only
  if (mcps.length >= 1 && skills.length === 0 && prompts.length === 0) {
    const apps = collectDefaultApps(input);
    const configStr = JSON.stringify({ mcpServers: redactedMcps });
    const params = new URLSearchParams();
    params.set("resource", "mcp");
    params.set("apps", apps);
    params.set("config", await encodeCompactTextParam(configStr));
    if (note) params.set("note", note);
    const url = `mskills://v1/import?${params.toString()}`;
    return {
      url,
      resource: "mcp",
      byteLength: url.length,
      redactions,
    };
  }

  // Case 4: Multi-category or multi-skill/prompt bundle (compact v2 wire format)
  const apps = collectDefaultApps(input);
  const groupedSkills = new Map<
    string,
    { repo: string; branch: string; entries: Array<string | [string, string]> }
  >();
  for (const s of skills) {
    const repo = `${s.repoOwner}/${s.repoName}`;
    const branch = s.repoBranch && s.repoBranch !== "main" ? s.repoBranch : "";
    const groupKey = `${repo}\0${branch}`;
    let group = groupedSkills.get(groupKey);
    if (!group) {
      group = { repo, branch, entries: [] };
      groupedSkills.set(groupKey, group);
    }
    const leaf = s.directory.split("/").filter(Boolean).pop() || s.directory;
    group.entries.push(
      !s.name || s.name === leaf || s.name === s.directory
        ? s.directory
        : [s.directory, s.name],
    );
  }

  const compactBundle: Record<string, unknown> = {
    v: 2,
    ...(note ? { n: note } : {}),
    ...(apps && apps !== "claude" ? { a: apps } : {}),
    ...(groupedSkills.size > 0
      ? {
          s: [...groupedSkills.values()].map((g) => [
            g.repo,
            g.branch,
            g.entries,
          ]),
        }
      : {}),
    ...(Object.keys(redactedMcps).length > 0 ? { m: redactedMcps } : {}),
    ...(prompts.length > 0
      ? {
          p: prompts.map((p) => ({
            n: p.name,
            a: p.app,
            c: p.content,
            ...(p.description?.trim() ? { d: p.description.trim() } : {}),
          })),
        }
      : {}),
  };

  const payloadBytes = await compressGzipIfSupported(
    JSON.stringify(compactBundle),
  );
  const data = encodeBase64UrlBytes(payloadBytes);
  const url = `mskills://v1/import?resource=bundle&v=2&data=${data}`;
  return {
    url,
    resource: "bundle",
    byteLength: url.length,
    redactions,
  };
}

/**
 * Extract the first `mskills://v1/import?...` URL from arbitrary chat messages or markdown.
 */
export function extractDeeplinkFromText(rawText: string): string | null {
  const match = rawText.match(
    /mskills:\/\/v1\/import\?[A-Za-z0-9\-._~:/?#@!$&'*+,;=%]+/i,
  );
  if (!match) return null;
  // Strip trailing sentence punctuation that chat users may attach
  return match[0].replace(/[.,;!?]+$/g, "");
}

export function formatShareGroupMessage(
  input: ShareBuildInput,
  url: string,
): string {
  const parts: string[] = [];
  if (input.skills.length) {
    parts.push(`Skills(${input.skills.map((s) => s.name).join("、")})`);
  }
  if (input.mcps.length) {
    parts.push(`MCP(${input.mcps.map((m) => m.name).join("、")})`);
  }
  if (input.prompts.length) {
    parts.push(`Prompts(${input.prompts.map((p) => p.name).join("、")})`);
  }

  const lines = [`分享 MSkills 配置：${parts.join(" + ")}`];
  if (input.note?.trim()) {
    lines.push(`说明：${input.note.trim()}`);
  }
  lines.push("复制整段内容到 MSkills「导入分享链接」即可：");
  lines.push(url);
  return lines.join("\n");
}
