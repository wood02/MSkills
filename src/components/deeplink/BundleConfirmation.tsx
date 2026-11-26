import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Info,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { APP_ICON_MAP, MCP_APP_IDS, SKILLS_APP_IDS } from "@/config/appConfig";
import { mcpApi } from "@/lib/api/mcp";
import type {
  BundleImportPayload,
  DeepLinkImportRequest,
  McpConflictPolicy,
} from "@/lib/api/deeplink";
import type { AppId } from "@/lib/api/types";
import type { McpServerSpec, McpServersMap } from "@/types";
import {
  classifyCommand,
  classifyEndpoint,
  classifyEnvKey,
  maskValue,
  riskI18nKey,
  type RiskKind,
} from "@/utils/deeplinkRisk";
import {
  applyMcpPlaceholders,
  extractMcpPlaceholders,
} from "@/utils/shareLink";
import { cn } from "@/lib/utils";

const SELECTABLE_APPS: AppId[] = SKILLS_APP_IDS;
const PROMPT_APPS: AppId[] = [
  "claude",
  "codex",
  "gemini",
  "antigravity",
  "grokbuild",
  "opencode",
  "openclaw",
  "hermes",
  "pi",
  "mcode",
  "dsh",
];

function parseAppList(raw?: string): AppId[] {
  if (!raw) return ["claude"];
  const valid = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is AppId => (SELECTABLE_APPS as string[]).includes(s));
  return valid.length > 0 ? valid : ["claude"];
}

export function BundleConfirmation({
  request,
  onChange,
}: {
  request: DeepLinkImportRequest;
  onChange: (next: DeepLinkImportRequest) => void;
}) {
  const { t } = useTranslation();
  const baseBundle: BundleImportPayload = useMemo(
    () =>
      request.bundle ?? {
        skills: [],
        mcps: {},
        prompts: [],
      },
    [request.bundle],
  );

  const [existingMcps, setExistingMcps] = useState<McpServersMap>({});
  useEffect(() => {
    let active = true;
    mcpApi
      .getAllServers()
      .then((map) => {
        if (active && map) setExistingMcps(map);
      })
      .catch(() => {
        // Safe fallback in unit tests or offline contexts
      });
    return () => {
      active = false;
    };
  }, []);

  const mcpEntries = useMemo(
    () => Object.entries(baseBundle.mcps ?? {}),
    [baseBundle.mcps],
  );
  const skillsList = baseBundle.skills ?? [];
  const promptsList = baseBundle.prompts ?? [];

  const [selectedApps, setSelectedApps] = useState<AppId[]>(() =>
    parseAppList(request.apps ?? baseBundle.apps),
  );
  const [keepSkills, setKeepSkills] = useState<Set<number>>(
    () => new Set(skillsList.map((_, i) => i)),
  );
  const [keepMcps, setKeepMcps] = useState<Set<string>>(
    () => new Set(mcpEntries.map(([id]) => id)),
  );
  const [keepPrompts, setKeepPrompts] = useState<Set<number>>(
    () => new Set(promptsList.map((_, i) => i)),
  );
  const [installSkills, setInstallSkills] = useState<boolean>(
    baseBundle.installSkills ?? true,
  );
  const [conflictPolicies, setConflictPolicies] = useState<
    Record<string, McpConflictPolicy>
  >({});
  const [placeholderValues, setPlaceholderValues] = useState<
    Record<string, string>
  >({});
  const [promptApps, setPromptApps] = useState<Record<number, string>>(() => {
    const init: Record<number, string> = {};
    promptsList.forEach((p, idx) => {
      init[idx] = p.app || "claude";
    });
    return init;
  });
  const [promptEnabled, setPromptEnabled] = useState<Record<number, boolean>>(
    () => {
      const init: Record<number, boolean> = {};
      promptsList.forEach((_, idx) => {
        init[idx] = false;
      });
      return init;
    },
  );

  // Inspect risks & placeholders per MCP
  const mcpAnalysis = useMemo(() => {
    let conflictCount = 0;
    let placeholderCount = 0;
    let riskCount = 0;
    const perServer: Record<
      string,
      {
        hasConflict: boolean;
        risks: RiskKind[];
        placeholders: ReturnType<typeof extractMcpPlaceholders>;
      }
    > = {};

    for (const [id, rawSpec] of mcpEntries) {
      const spec = (rawSpec ?? {}) as McpServerSpec;
      const hasConflict = Boolean(existingMcps[id]);
      const risks: RiskKind[] = [];
      const cmdRisk = classifyCommand(spec.command, spec.args);
      if (cmdRisk) risks.push(cmdRisk);
      const urlRisk = classifyEndpoint(spec.url);
      if (urlRisk && !risks.includes(urlRisk)) risks.push(urlRisk);
      for (const k of Object.keys(spec.env ?? {})) {
        const envRisk = classifyEnvKey(k);
        if (envRisk && !risks.includes(envRisk)) risks.push(envRisk);
      }
      const placeholders = extractMcpPlaceholders(id, spec);
      if (hasConflict) conflictCount++;
      if (placeholders.length > 0) placeholderCount += placeholders.length;
      if (risks.length > 0) riskCount += risks.length;
      perServer[id] = { hasConflict, risks, placeholders };
    }

    return {
      conflictCount,
      placeholderCount,
      riskCount,
      needsAttention: conflictCount + placeholderCount + riskCount > 0,
      perServer,
    };
  }, [mcpEntries, existingMcps]);

  const [expanded, setExpanded] = useState<{
    mcps: boolean;
    skills: boolean;
    prompts: boolean;
  }>(() => ({
    mcps: mcpEntries.length > 0,
    skills: skillsList.length > 0 && mcpEntries.length === 0,
    prompts:
      promptsList.length > 0 &&
      mcpEntries.length === 0 &&
      skillsList.length === 0,
  }));

  // Auto-expand MCP group once async local conflict check finds conflicts
  useEffect(() => {
    if (mcpAnalysis.needsAttention) {
      setExpanded((prev) => ({ ...prev, mcps: true }));
    }
  }, [mcpAnalysis.needsAttention]);

  // Propagate finalized edited request back to DeepLinkImportDialog
  useEffect(() => {
    const nextMcps: Record<string, Record<string, unknown>> = {};
    const nextPolicies: Record<string, McpConflictPolicy> = {};

    for (const [id, rawSpec] of mcpEntries) {
      if (!keepMcps.has(id)) continue;
      const policy = existingMcps[id]
        ? (conflictPolicies[id] ?? "merge")
        : "overwrite";
      if (existingMcps[id]) {
        nextPolicies[id] = conflictPolicies[id] ?? "merge";
      }
      const applied =
        policy === "overwrite"
          ? applyMcpPlaceholders(
              id,
              (rawSpec ?? {}) as McpServerSpec,
              placeholderValues,
            )
          : (rawSpec ?? {});
      nextMcps[id] = applied as Record<string, unknown>;
    }

    const nextSkills = skillsList.filter((_, idx) => keepSkills.has(idx));
    const nextPrompts = promptsList
      .filter((_, idx) => keepPrompts.has(idx))
      .map((p, origIdx) => ({
        ...p,
        app: promptApps[origIdx] || p.app || "claude",
        enabled: Boolean(promptEnabled[origIdx]),
      }));

    // Map kept prompt indices accurately
    const filteredPrompts = promptsList.flatMap((p, idx) =>
      keepPrompts.has(idx)
        ? [
            {
              ...p,
              app: promptApps[idx] || p.app || "claude",
              enabled: Boolean(promptEnabled[idx]),
            },
          ]
        : [],
    );
    void nextPrompts;

    const appsStr = selectedApps.join(",");
    onChange({
      ...request,
      apps: appsStr,
      conflictPolicies: nextPolicies,
      bundle: {
        ...baseBundle,
        apps: appsStr,
        installSkills,
        skills: nextSkills,
        mcps: nextMcps,
        prompts: filteredPrompts,
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selectedApps,
    keepSkills,
    keepMcps,
    keepPrompts,
    installSkills,
    conflictPolicies,
    placeholderValues,
    promptApps,
    promptEnabled,
    existingMcps,
  ]);

  const toggleApp = (app: AppId) => {
    setSelectedApps((prev) =>
      prev.includes(app) ? prev.filter((a) => a !== app) : [...prev, app],
    );
  };

  const toggleMcpKeep = (id: string) => {
    setKeepMcps((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSkillKeep = (idx: number) => {
    setKeepSkills((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const togglePromptKeep = (idx: number) => {
    setKeepPrompts((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const senderNote = request.note || baseBundle.note;

  return (
    <div className="space-y-4">
      {senderNote && (
        <div className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/10 p-3 text-xs text-primary">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">{t("share.senderNotePrefix")}</span>
            <span>{senderNote}</span>
          </div>
        </div>
      )}

      {/* Unified target client selector */}
      {(mcpEntries.length > 0 || skillsList.length > 0) && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>{t("share.targetClientsLabel")}</span>
            <span>
              {t("share.targetClientsSelected", {
                count: selectedApps.length,
              })}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SELECTABLE_APPS.map((app) => {
              const cfg = APP_ICON_MAP[app];
              const active = selectedApps.includes(app);
              // Skip MCP-only check for label consistency; backend skips unsupported apps gracefully
              return (
                <button
                  key={app}
                  type="button"
                  onClick={() => toggleApp(app)}
                  aria-pressed={active}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-primary/40 bg-primary/10 text-primary"
                      : "border-border-default bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  {cfg?.icon}
                  <span>{cfg?.label ?? app}</span>
                </button>
              );
            })}
          </div>
          {selectedApps.length === 0 && (
            <p className="text-xs text-destructive">
              {t("share.selectAtLeastOneClient")}
            </p>
          )}
        </div>
      )}

      {/* Group 1: MCP Servers */}
      {mcpEntries.length > 0 && (
        <div className="rounded-lg border border-border-default bg-background overflow-hidden">
          <button
            type="button"
            onClick={() =>
              setExpanded((prev) => ({ ...prev, mcps: !prev.mcps }))
            }
            className="w-full flex items-center justify-between gap-2 px-3 py-2.5 bg-muted/40 hover:bg-muted/70 text-left transition-colors"
          >
            <div className="flex items-center gap-2 flex-wrap">
              {expanded.mcps ? (
                <ChevronDown className="w-4 h-4 text-muted-foreground" />
              ) : (
                <ChevronRight className="w-4 h-4 text-muted-foreground" />
              )}
              <span className="text-xs font-semibold">
                {t("share.groupMcpTitle", {
                  kept: keepMcps.size,
                  total: mcpEntries.length,
                })}
              </span>
              {mcpAnalysis.conflictCount > 0 && (
                <Badge
                  variant="outline"
                  className="text-[10.5px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                >
                  {t("share.conflictCountBadge", {
                    count: mcpAnalysis.conflictCount,
                  })}
                </Badge>
              )}
              {mcpAnalysis.placeholderCount > 0 && (
                <Badge
                  variant="outline"
                  className="text-[10.5px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                >
                  {t("share.placeholderCountBadge", {
                    count: mcpAnalysis.placeholderCount,
                  })}
                </Badge>
              )}
              {mcpAnalysis.riskCount > 0 && (
                <Badge
                  variant="outline"
                  className="text-[10.5px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                >
                  {t("share.riskCountBadge", {
                    count: mcpAnalysis.riskCount,
                  })}
                </Badge>
              )}
            </div>
            <span className="text-[11px] text-muted-foreground">
              {expanded.mcps ? t("common.collapse") : t("share.expandReview")}
            </span>
          </button>

          {expanded.mcps && (
            <div className="p-3 space-y-2.5 border-t border-border-default">
              {mcpEntries.map(([id, rawSpec]) => {
                const spec = (rawSpec ?? {}) as McpServerSpec;
                const keep = keepMcps.has(id);
                const info = mcpAnalysis.perServer[id];
                const policy = info?.hasConflict
                  ? (conflictPolicies[id] ?? "merge")
                  : "overwrite";
                const showPlaceholderInputs =
                  keep &&
                  (!info?.hasConflict || policy === "overwrite") &&
                  (info?.placeholders.length ?? 0) > 0;
                const argv = Array.isArray(spec.args)
                  ? spec.args.map(String)
                  : [];

                return (
                  <div
                    key={id}
                    className={cn(
                      "rounded-lg border border-border-default bg-muted/20 overflow-hidden transition-opacity",
                      !keep && "opacity-55",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 px-3 py-2 bg-muted/40 flex-wrap">
                      <div className="flex items-center gap-2 min-w-0">
                        <Checkbox
                          checked={keep}
                          onCheckedChange={() => toggleMcpKeep(id)}
                          aria-label={id}
                        />
                        <span className="font-semibold text-xs truncate">
                          {id}
                        </span>
                        <span className="font-mono text-[10px] uppercase rounded border border-border-default bg-background px-1.5 py-0.5 text-muted-foreground">
                          {spec.type || (spec.url ? "http" : "stdio")}
                        </span>
                        {info?.hasConflict ? (
                          <Badge
                            variant="outline"
                            className="text-[10px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                          >
                            {t("share.localConflictBadge")}
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="text-[10px] border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                          >
                            {t("share.newServerBadge")}
                          </Badge>
                        )}
                      </div>

                      {keep && info?.hasConflict && (
                        <div
                          className="inline-flex rounded-md border border-border-default bg-background p-0.5 gap-0.5"
                          role="radiogroup"
                        >
                          {(["skip", "merge", "overwrite"] as const).map(
                            (opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() =>
                                  setConflictPolicies((prev) => ({
                                    ...prev,
                                    [id]: opt,
                                  }))
                                }
                                className={cn(
                                  "px-2 py-0.5 rounded text-[11px] font-medium transition-colors",
                                  policy === opt
                                    ? opt === "overwrite"
                                      ? "bg-destructive/15 text-destructive"
                                      : "bg-primary/15 text-primary"
                                    : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {t(`share.conflictPolicy.${opt}`)}
                              </button>
                            ),
                          )}
                        </div>
                      )}
                    </div>

                    {keep && (
                      <div className="p-2.5 space-y-2 text-xs">
                        {spec.command && (
                          <div className="font-mono text-[11px] break-all text-foreground/90">
                            {spec.command}
                            {argv.length > 0 && ` ${argv.join(" ")}`}
                          </div>
                        )}
                        {spec.url && (
                          <div className="font-mono text-[11px] break-all text-foreground/90">
                            {spec.url}
                          </div>
                        )}
                        {spec.env && Object.keys(spec.env).length > 0 && (
                          <div className="space-y-0.5">
                            {Object.entries(spec.env).map(([k, v]) => (
                              <div
                                key={k}
                                className="font-mono text-[11px] text-muted-foreground break-all"
                              >
                                {k}={maskValue(k, String(v))}
                              </div>
                            ))}
                          </div>
                        )}

                        {info?.hasConflict && policy === "merge" && (
                          <p className="text-[11.5px] text-muted-foreground">
                            {t("share.conflictMergeHint")}
                          </p>
                        )}
                        {info?.hasConflict && policy === "skip" && (
                          <p className="text-[11.5px] text-muted-foreground">
                            {t("share.conflictSkipHint")}
                          </p>
                        )}

                        {showPlaceholderInputs &&
                          info.placeholders.map((ph) => {
                            const val = placeholderValues[ph.key] ?? "";
                            return (
                              <div key={ph.key} className="space-y-1 pt-1">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="font-mono font-medium">
                                    {ph.location === "env" ||
                                    ph.location === "header"
                                      ? `${ph.location}.${ph.fieldName}`
                                      : ph.fieldName}
                                  </span>
                                  <span
                                    className={
                                      val.trim()
                                        ? "text-emerald-600 dark:text-emerald-400"
                                        : "text-amber-600 dark:text-amber-400"
                                    }
                                  >
                                    {val.trim()
                                      ? t("share.placeholderFilled")
                                      : t("share.placeholderOptionalPending")}
                                  </span>
                                </div>
                                <Input
                                  value={val}
                                  onChange={(e) =>
                                    setPlaceholderValues((prev) => ({
                                      ...prev,
                                      [ph.key]: e.target.value,
                                    }))
                                  }
                                  placeholder={ph.templateValue}
                                  className="h-8 text-xs font-mono"
                                />
                              </div>
                            );
                          })}

                        {info?.risks.length > 0 && (
                          <div className="rounded border border-amber-500/40 bg-amber-500/10 p-2 space-y-1">
                            {info.risks.map((kind) => (
                              <div
                                key={kind}
                                className="flex items-start gap-1.5 text-[11px] text-amber-700 dark:text-amber-400"
                              >
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{t(riskI18nKey(kind))}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Group 2: GitHub Skills */}
      {skillsList.length > 0 && (
        <div className="rounded-lg border border-border-default bg-background overflow-hidden">
          <button
            type="button"
            onClick={() =>
              setExpanded((prev) => ({ ...prev, skills: !prev.skills }))
            }
            className="w-full flex items-center justify-between gap-2 px-3 py-2.5 bg-muted/40 hover:bg-muted/70 text-left transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              {expanded.skills ? (
                <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
              )}
              <span className="text-xs font-semibold">
                {t("share.groupSkillTitle", {
                  kept: keepSkills.size,
                  total: skillsList.length,
                })}
              </span>
              <Badge
                variant="outline"
                className="text-[10.5px] border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
              >
                {installSkills
                  ? t("share.skillInstallAndSyncBadge")
                  : t("share.skillRepoOnlyBadge")}
              </Badge>
              {!expanded.skills && (
                <span className="text-[11px] text-muted-foreground truncate max-w-[240px]">
                  {skillsList
                    .filter((_, i) => keepSkills.has(i))
                    .map((s) => s.name || s.directory)
                    .join(", ")}
                </span>
              )}
            </div>
            <span className="text-[11px] text-muted-foreground shrink-0">
              {expanded.skills ? t("common.collapse") : t("share.expandReview")}
            </span>
          </button>

          {expanded.skills && (
            <div className="p-3 space-y-2 border-t border-border-default">
              <label className="flex items-center justify-between gap-2 rounded-md border border-border-default bg-muted/30 px-2.5 py-2 cursor-pointer">
                <div>
                  <div className="text-xs font-medium">
                    {t("share.skillDirectInstallToggle")}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {t("share.skillDirectInstallHint")}
                  </div>
                </div>
                <Checkbox
                  checked={installSkills}
                  onCheckedChange={(v) => setInstallSkills(Boolean(v))}
                />
              </label>

              <div className="divide-y divide-border-default rounded-md border border-border-default">
                {skillsList.map((skill, idx) => {
                  const keep = keepSkills.has(idx);
                  return (
                    <div
                      key={`${skill.repo}:${skill.directory}:${idx}`}
                      className={cn(
                        "flex items-center justify-between gap-2 px-2.5 py-2 text-xs",
                        !keep && "opacity-55",
                      )}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Checkbox
                          checked={keep}
                          onCheckedChange={() => toggleSkillKeep(idx)}
                          aria-label={skill.name || skill.directory}
                        />
                        <div className="min-w-0">
                          <div className="font-medium truncate">
                            {skill.name || skill.directory}
                          </div>
                          <div className="text-[11px] font-mono text-muted-foreground truncate">
                            {skill.repo} · {skill.directory} (
                            {skill.branch || "main"})
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Group 3: Global Prompts */}
      {promptsList.length > 0 && (
        <div className="rounded-lg border border-border-default bg-background overflow-hidden">
          <button
            type="button"
            onClick={() =>
              setExpanded((prev) => ({ ...prev, prompts: !prev.prompts }))
            }
            className="w-full flex items-center justify-between gap-2 px-3 py-2.5 bg-muted/40 hover:bg-muted/70 text-left transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              {expanded.prompts ? (
                <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
              )}
              <span className="text-xs font-semibold">
                {t("share.groupPromptTitle", {
                  kept: keepPrompts.size,
                  total: promptsList.length,
                })}
              </span>
              <Badge variant="outline" className="text-[10.5px]">
                {t("share.promptDisabledByDefault")}
              </Badge>
              {!expanded.prompts && (
                <span className="text-[11px] text-muted-foreground truncate max-w-[220px]">
                  {promptsList
                    .filter((_, i) => keepPrompts.has(i))
                    .map((p) => p.name)
                    .join(", ")}
                </span>
              )}
            </div>
            <span className="text-[11px] text-muted-foreground shrink-0">
              {expanded.prompts
                ? t("common.collapse")
                : t("share.expandReview")}
            </span>
          </button>

          {expanded.prompts && (
            <div className="p-3 space-y-2 border-t border-border-default">
              <div className="divide-y divide-border-default rounded-md border border-border-default">
                {promptsList.map((prompt, idx) => {
                  const keep = keepPrompts.has(idx);
                  const appVal = promptApps[idx] || prompt.app || "claude";
                  const en = Boolean(promptEnabled[idx]);
                  return (
                    <div
                      key={`${prompt.name}:${idx}`}
                      className={cn("p-2.5 space-y-2", !keep && "opacity-55")}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 min-w-0">
                          <Checkbox
                            checked={keep}
                            onCheckedChange={() => togglePromptKeep(idx)}
                            aria-label={prompt.name}
                          />
                          <span className="text-xs font-medium truncate">
                            {prompt.name}
                          </span>
                        </div>
                        {keep && (
                          <div className="flex items-center gap-2">
                            <select
                              value={appVal}
                              onChange={(e) =>
                                setPromptApps((prev) => ({
                                  ...prev,
                                  [idx]: e.target.value,
                                }))
                              }
                              className="h-7 rounded border border-border-default bg-background px-2 text-[11px]"
                              aria-label={t("deeplink.prompt.app")}
                            >
                              {PROMPT_APPS.map((a) => (
                                <option key={a} value={a}>
                                  {APP_ICON_MAP[a]?.label ?? a}
                                </option>
                              ))}
                            </select>
                            <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground cursor-pointer">
                              <Checkbox
                                checked={en}
                                onCheckedChange={(v) =>
                                  setPromptEnabled((prev) => ({
                                    ...prev,
                                    [idx]: Boolean(v),
                                  }))
                                }
                              />
                              <span>{t("share.promptEnableNow")}</span>
                            </label>
                          </div>
                        )}
                      </div>
                      {keep && (
                        <pre className="max-h-24 overflow-auto rounded bg-muted/50 p-2 text-[11px] whitespace-pre-wrap border border-border-default">
                          {prompt.content.slice(0, 300)}
                          {prompt.content.length > 300 && "..."}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {!mcpAnalysis.needsAttention && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>{t("share.bundleCleanSummary")}</span>
        </div>
      )}
    </div>
  );
}

// Keep unused import guard clean if MCP_APP_IDS used in validation later
void MCP_APP_IDS;
