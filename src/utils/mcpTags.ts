import { mcpPresets } from "@/config/mcpPresets";
import type { McpServer } from "@/types";

const MCP_TAG_PALETTE = [
  "border-indigo-500/25 bg-indigo-500/[0.08] text-indigo-700 hover:bg-indigo-500/[0.14] dark:border-indigo-400/30 dark:bg-indigo-400/[0.13] dark:text-indigo-300",
  "border-violet-500/25 bg-violet-500/[0.08] text-violet-700 hover:bg-violet-500/[0.14] dark:border-violet-400/30 dark:bg-violet-400/[0.13] dark:text-violet-300",
  "border-cyan-500/25 bg-cyan-500/[0.08] text-cyan-700 hover:bg-cyan-500/[0.14] dark:border-cyan-400/30 dark:bg-cyan-400/[0.13] dark:text-cyan-300",
  "border-slate-500/25 bg-slate-500/[0.09] text-slate-700 hover:bg-slate-500/[0.15] dark:border-slate-400/30 dark:bg-slate-400/[0.13] dark:text-slate-300",
  "border-pink-500/25 bg-pink-500/[0.08] text-pink-700 hover:bg-pink-500/[0.14] dark:border-pink-400/30 dark:bg-pink-400/[0.13] dark:text-pink-300",
] as const;

export function getMcpTagBadgeClass(tag: string): string {
  let hash = 0;
  const normalized = tag.trim().toLowerCase();
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return MCP_TAG_PALETTE[hash % MCP_TAG_PALETTE.length];
}

export function getMcpServerTags(id: string, server: McpServer): string[] {
  const meta = mcpPresets.find((p) => p.id === id);
  const raw = server.tags ?? meta?.tags;
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}
