import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { APP_ICON_MAP, MCP_APP_IDS, type McpAppId } from "@/config/appConfig";
import { mcpApi } from "@/lib/api/mcp";
import type { McpServerSpec, McpServersMap } from "@/types";
import {
  DeepLinkImportRequest,
  type McpConflictPolicy,
} from "../../lib/api/deeplink";
import { decodeBase64Utf8 } from "../../lib/utils/base64";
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
  encodeBase64Utf8,
  extractMcpPlaceholders,
} from "@/utils/shareLink";
import { cn } from "@/lib/utils";

function parseMcpAppsList(raw?: string): McpAppId[] {
  if (!raw) return ["claude"];
  const valid = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is McpAppId => (MCP_APP_IDS as string[]).includes(s));
  return valid.length > 0 ? valid : ["claude"];
}

export function McpConfirmation({
  request,
  onChange,
}: {
  request: DeepLinkImportRequest;
  onChange?: (next: DeepLinkImportRequest) => void;
}) {
  const { t } = useTranslation();
  const [existingMcps, setExistingMcps] = useState<McpServersMap>({});

  useEffect(() => {
    let active = true;
    mcpApi
      .getAllServers()
      .then((map) => {
        if (active && map) setExistingMcps(map);
      })
      .catch(() => {
        // Safe fallback in test environments without Tauri IPC
      });
    return () => {
      active = false;
    };
  }, []);

  const initialMcpServers = useMemo(() => {
    if (!request.config) return null;
    try {
      const decoded = decodeBase64Utf8(request.config);
      const parsed = JSON.parse(decoded);
      return (parsed.mcpServers || {}) as Record<string, McpServerSpec>;
    } catch (e) {
      console.error("Failed to parse MCP config:", e);
      return null;
    }
    // Only decode from initial request snapshot when config identity changes externally
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.config]);

  const [selectedApps, setSelectedApps] = useState<McpAppId[]>(() =>
    parseMcpAppsList(request.apps),
  );
  const [conflictPolicies, setConflictPolicies] = useState<
    Record<string, McpConflictPolicy>
  >(() => request.conflictPolicies ?? {});
  const [placeholderValues, setPlaceholderValues] = useState<
    Record<string, string>
  >({});

  // Keep selectedApps synced if a fresh request arrives
  useEffect(() => {
    setSelectedApps(parseMcpAppsList(request.apps));
    setConflictPolicies(request.conflictPolicies ?? {});
    setPlaceholderValues({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.version, request.resource]);

  const mcpServers = initialMcpServers;

  useEffect(() => {
    if (!onChange || !mcpServers) return;

    const nextPolicies: Record<string, McpConflictPolicy> = {};
    const nextServers: Record<string, McpServerSpec> = {};

    for (const [id, spec] of Object.entries(mcpServers)) {
      const hasConflict = Boolean(existingMcps[id]);
      const policy = hasConflict
        ? (conflictPolicies[id] ?? "merge")
        : "overwrite";
      if (hasConflict) {
        nextPolicies[id] = policy;
      }
      nextServers[id] =
        policy === "overwrite"
          ? applyMcpPlaceholders(id, spec ?? {}, placeholderValues)
          : (spec ?? {});
    }

    const nextApps = selectedApps.join(",");
    const nextConfig = encodeBase64Utf8(
      JSON.stringify({ mcpServers: nextServers }),
    );

    if (
      nextApps !== (request.apps ?? "") ||
      nextConfig !== (request.config ?? "") ||
      JSON.stringify(nextPolicies) !==
        JSON.stringify(request.conflictPolicies ?? {})
    ) {
      onChange({
        ...request,
        apps: nextApps,
        config: nextConfig,
        conflictPolicies: nextPolicies,
      });
    }
  }, [
    selectedApps,
    conflictPolicies,
    placeholderValues,
    existingMcps,
    mcpServers,
    onChange,
    request,
  ]);

  const serverCount = Object.keys(mcpServers || {}).length;

  // 汇总所有条目命中的风险，在底部给一句总的提示——逐行的 ⚠ 容易被划过去。
  const risks = useMemo(() => {
    const found = new Set<RiskKind>();
    for (const spec of Object.values(mcpServers || {}) as McpServerSpec[]) {
      const commandRisk = classifyCommand(spec?.command, spec?.args);
      if (commandRisk) found.add(commandRisk);
      if (typeof spec?.url === "string") {
        const urlRisk = classifyEndpoint(spec.url);
        if (urlRisk) found.add(urlRisk);
      }
      for (const key of Object.keys(spec?.env || {})) {
        const envRisk = classifyEnvKey(key);
        if (envRisk) found.add(envRisk);
      }
    }
    return [...found];
  }, [mcpServers]);

  const toggleApp = (app: McpAppId) => {
    setSelectedApps((prev) =>
      prev.includes(app) ? prev.filter((a) => a !== app) : [...prev, app],
    );
  };

  /** 一行 key/value。`break-all` 而非 `truncate`：payload 不得被 CSS 藏起来。 */
  const Row = ({
    label,
    value,
    risk,
  }: {
    label: string;
    value: string;
    risk?: RiskKind | null;
  }) => (
    <div className="grid grid-cols-[4rem_1fr] gap-2 text-xs">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span
        className={`font-mono break-all ${
          risk ? "text-yellow-700 dark:text-yellow-500 font-semibold" : ""
        }`}
      >
        {risk && <span aria-hidden="true">⚠ </span>}
        {value}
      </span>
    </div>
  );

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold">{t("deeplink.mcp.title")}</h3>

      {request.note && (
        <div className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/10 p-3 text-xs text-primary">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">{t("share.senderNotePrefix")}</span>
            <span>{request.note}</span>
          </div>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>{t("deeplink.mcp.targetApps")}</span>
          <span>
            {t("share.targetClientsSelected", { count: selectedApps.length })}
          </span>
        </div>
        <div className="mt-1.5 flex gap-1.5 flex-wrap">
          {MCP_APP_IDS.map((app) => {
            const cfg = APP_ICON_MAP[app];
            const active = selectedApps.includes(app);
            return (
              <button
                key={app}
                type="button"
                onClick={() => toggleApp(app)}
                aria-pressed={active}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors",
                  active
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border-default bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {cfg?.icon}
                <span className="capitalize">{cfg?.label ?? app}</span>
              </button>
            );
          })}
        </div>
        {selectedApps.length === 0 && (
          <p className="mt-1 text-xs text-destructive">
            {t("share.selectAtLeastOneClient")}
          </p>
        )}
      </div>

      <div>
        <label className="block text-sm font-medium text-muted-foreground">
          {t("deeplink.mcp.serverCount", { count: serverCount })}
        </label>
        <div className="mt-1 space-y-2 max-h-72 overflow-auto border rounded p-2 bg-muted/30">
          {mcpServers &&
            Object.entries(mcpServers).map(([id, spec]) => {
              const commandRisk = classifyCommand(spec?.command, spec?.args);
              const argv: string[] = Array.isArray(spec?.args)
                ? spec.args.map(String)
                : [];
              const env: Record<string, unknown> = spec?.env || {};
              const hasConflict = Boolean(existingMcps[id]);
              const policy = hasConflict
                ? (conflictPolicies[id] ?? "merge")
                : "overwrite";
              const placeholders = extractMcpPlaceholders(id, spec ?? {});
              const showPlaceholderInputs =
                (!hasConflict || policy === "overwrite") &&
                placeholders.length > 0;

              return (
                <div
                  key={id}
                  className={cn(
                    "p-2.5 bg-background rounded border space-y-2",
                    hasConflict && policy === "skip" && "opacity-60",
                  )}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-sm">{id}</span>
                      {hasConflict && (
                        <Badge
                          variant="outline"
                          className="text-[10px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                        >
                          {t("share.localConflictBadge")}
                        </Badge>
                      )}
                    </div>

                    {hasConflict && (
                      <div
                        className="inline-flex rounded-md border border-border-default bg-muted/40 p-0.5 gap-0.5"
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

                  <div className="space-y-1">
                    {spec?.command && (
                      <Row
                        label={t("deeplink.mcp.command")}
                        value={String(spec.command)}
                        risk={commandRisk}
                      />
                    )}
                    {/* 逐项展开而不是 join(" ")：payload 常常整条藏在某一个 arg 里，
                        拼成一行再 truncate 正是它此前得以隐身的原因。 */}
                    {argv.map((arg, index) => (
                      <Row
                        key={index}
                        label={index === 0 ? t("deeplink.mcp.args") : ""}
                        value={arg}
                        risk={commandRisk}
                      />
                    ))}
                    {spec?.url && (
                      <Row
                        label={t("deeplink.mcp.url")}
                        value={String(spec.url)}
                        risk={classifyEndpoint(String(spec.url))}
                      />
                    )}
                    {Object.entries(env).map(([key, value], index) => (
                      <Row
                        key={key}
                        label={index === 0 ? t("deeplink.mcp.env") : ""}
                        value={`${key}=${maskValue(key, String(value))}`}
                        risk={classifyEnvKey(key)}
                      />
                    ))}
                  </div>

                  {hasConflict && policy === "merge" && (
                    <p className="text-[11px] text-muted-foreground">
                      {t("share.conflictMergeHint")}
                    </p>
                  )}
                  {hasConflict && policy === "skip" && (
                    <p className="text-[11px] text-muted-foreground">
                      {t("share.conflictSkipHint")}
                    </p>
                  )}

                  {showPlaceholderInputs && (
                    <div className="pt-1 border-t border-border-default space-y-2">
                      {placeholders.map((ph) => {
                        const val = placeholderValues[ph.key] ?? "";
                        return (
                          <div key={ph.key} className="space-y-1">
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
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      </div>

      {risks.length > 0 && (
        <div className="rounded border border-yellow-500/40 bg-yellow-500/10 p-2 space-y-1">
          {risks.map((kind) => (
            <div
              key={kind}
              className="text-yellow-700 dark:text-yellow-500 text-sm flex items-start gap-2"
            >
              <span aria-hidden="true">⚠️</span>
              <span>{t(riskI18nKey(kind))}</span>
            </div>
          ))}
        </div>
      )}

      {/*
        无条件显示，不看 `request.enabled`。
        MCP 导入路径**根本不读这个字段**——`deeplink/mcp.rs` 里全文没有它，
        而 `:196` 是无条件的 `merged.set_enabled_for(&app, true)`。
      */}
      <div className="text-yellow-600 dark:text-yellow-500 text-sm flex items-center gap-2">
        <span>⚠️</span>
        <span>{t("deeplink.mcp.enabledWarning")}</span>
      </div>
    </div>
  );
}
