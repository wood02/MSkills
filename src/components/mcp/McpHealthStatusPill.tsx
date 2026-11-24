import React from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, Loader2 } from "lucide-react";
import { Portal as TooltipPortal } from "@radix-ui/react-tooltip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { McpTestResult } from "@/types";
import { isMcpErrorStatus } from "@/hooks/useMcp";
import { SkillMarkdownPreview } from "@/components/skills/SkillMarkdownPreview";
import { cn } from "@/lib/utils";

interface McpHealthStatusPillProps {
  result?: McpTestResult;
  isTesting: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
}

export const McpHealthStatusPill: React.FC<McpHealthStatusPillProps> = ({
  result,
  isTesting,
  expanded,
  onToggleExpand,
}) => {
  const { t } = useTranslation();

  if (isTesting) {
    return (
      <span className="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full border border-blue-500/35 bg-blue-500/10 px-2 text-[11px] font-medium text-blue-700 dark:text-blue-300">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        <span>{t("mcp.health.statusTesting")}</span>
      </span>
    );
  }

  if (!result) {
    return null;
  }

  let label = "";
  let dotClass = "bg-emerald-500";
  let pillClass =
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:border-emerald-500/50 hover:bg-emerald-500/15 dark:text-emerald-300";
  let activeRingClass = "ring-2 ring-emerald-500/20 border-emerald-500/50";

  if (result.status === "ok") {
    label = t("mcp.health.statusOk", {
      count: result.toolCount ?? result.tools?.length ?? 0,
      ms: result.latencyMs,
    });
  } else if (result.status === "auth_error") {
    dotClass = "bg-amber-500";
    pillClass =
      "border-amber-500/35 bg-amber-500/12 text-amber-700 hover:border-amber-500/55 hover:bg-amber-500/18 dark:text-amber-300";
    activeRingClass = "ring-2 ring-amber-500/20 border-amber-500/55";
    label = t("mcp.health.statusAuthError", {
      code: result.httpStatus ? ` ${result.httpStatus}` : "",
    });
  } else {
    dotClass = "bg-red-500";
    pillClass =
      "border-red-500/35 bg-red-500/10 text-red-700 hover:border-red-500/55 hover:bg-red-500/16 dark:text-red-300";
    activeRingClass = "ring-2 ring-red-500/20 border-red-500/55";
    if (result.status === "command_not_found") {
      label = t("mcp.health.statusCommandNotFound");
    } else if (result.status === "timeout") {
      label = t("mcp.health.statusTimeout", {
        s: Math.max(1, Math.round(result.latencyMs / 1000)),
      });
    } else if (result.status === "protocol_error") {
      label = t("mcp.health.statusProtocolError");
    } else {
      label = t("mcp.health.statusFailed");
    }
  }

  return (
    <button
      type="button"
      onClick={onToggleExpand}
      aria-expanded={expanded}
      title={
        expanded ? t("mcp.health.collapseHint") : t("mcp.health.expandHint")
      }
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-full border pl-2 pr-1.5 text-[11px] font-medium tabular-nums transition-all whitespace-nowrap",
        pillClass,
        expanded && activeRingClass,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dotClass)}
      />
      <span>{label}</span>
      <span
        aria-hidden="true"
        className="ml-0.5 h-2.5 w-px bg-current opacity-20"
      />
      <ChevronRight
        aria-hidden="true"
        className={cn(
          "h-3 w-3 shrink-0 opacity-75 transition-transform duration-200",
          expanded && "rotate-90 opacity-100",
        )}
      />
    </button>
  );
};

interface McpHealthDrawerProps {
  result: McpTestResult;
}

function formatCheckedAt(timestamp?: number): string | null {
  if (!timestamp || timestamp <= 0) return null;
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export const McpHealthDrawer: React.FC<McpHealthDrawerProps> = ({ result }) => {
  const { t } = useTranslation();
  const checkedAtText = formatCheckedAt(result.checkedAt);

  if (result.status === "ok") {
    const tools = result.tools ?? [];
    const serverLabel = [result.serverInfo?.name, result.serverInfo?.version]
      .filter(Boolean)
      .join("@");

    return (
      <div className="border-t border-border/70 px-4 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground tabular-nums">
          {serverLabel && (
            <span>
              {t("mcp.health.serverLabel")}{" "}
              <code className="ml-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                {serverLabel}
              </code>
            </span>
          )}
          {result.serverInfo?.protocolVersion && (
            <span>
              {t("mcp.health.protocolLabel")}{" "}
              <strong className="ml-1 font-medium text-foreground">
                {result.serverInfo.protocolVersion}
              </strong>
            </span>
          )}
          <span>
            {t("mcp.health.latencyLabel")}{" "}
            <strong className="ml-1 font-medium text-foreground">
              {result.latencyMs}ms
            </strong>
          </span>
          {checkedAtText && (
            <span>
              {t("mcp.health.checkedAtLabel")}{" "}
              <strong className="ml-1 font-medium text-foreground">
                {checkedAtText}
              </strong>
            </span>
          )}
        </div>

        {tools.length > 0 ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
              <span className="font-medium">
                {t("mcp.health.discoveredTools", { count: tools.length })}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tools.map((tool) => (
                <Tooltip key={tool.name}>
                  <TooltipTrigger asChild>
                    <span className="inline-flex cursor-default items-center rounded-md border border-border-default bg-card px-2 py-0.5 font-mono text-[11px] text-foreground transition-colors hover:border-primary/50 hover:bg-primary/5">
                      {tool.name}
                    </span>
                  </TooltipTrigger>
                  <TooltipPortal>
                    <TooltipContent
                      side="bottom"
                      align="start"
                      sideOffset={6}
                      className="max-w-[300px] space-y-1.5 rounded-xl border border-border-default bg-popover p-2.5 text-xs text-popover-foreground shadow-lg"
                    >
                      <div className="font-mono text-[11.5px] font-semibold text-foreground">
                        {tool.name}
                      </div>
                      {tool.description && (
                        <SkillMarkdownPreview
                          content={tool.description}
                          compact
                          className="max-h-48 overflow-y-auto text-[11.5px] leading-relaxed"
                        />
                      )}
                      {tool.params && tool.params.length > 0 && (
                        <div className="flex flex-wrap gap-1 border-t border-border/60 pt-1.5">
                          {tool.params.map((param) => (
                            <span
                              key={param.name}
                              className="rounded border border-border-default bg-muted px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
                            >
                              {param.name}
                              {param.required && (
                                <span className="text-red-500">*</span>
                              )}
                              : {param.type}
                            </span>
                          ))}
                        </div>
                      )}
                    </TooltipContent>
                  </TooltipPortal>
                </Tooltip>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-[11.5px] text-muted-foreground">
            {t("mcp.health.noToolsDiscovered")}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="border-t border-border/70 px-4 py-3 space-y-2">
      {(result.errorSummary || checkedAtText) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {result.errorSummary && (
            <div className="text-xs font-semibold text-foreground">
              {result.errorSummary}
            </div>
          )}
          {checkedAtText && (
            <span className="ml-auto text-[11.5px] text-muted-foreground tabular-nums">
              {t("mcp.health.checkedAtLabel")}{" "}
              <strong className="ml-1 font-medium text-foreground">
                {checkedAtText}
              </strong>
            </span>
          )}
        </div>
      )}
      {result.hint && (
        <p className="text-[11.5px] leading-relaxed text-muted-foreground">
          {result.hint}
        </p>
      )}
      {result.errorDetail && (
        <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border-default bg-background/80 p-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
          {result.errorDetail}
        </pre>
      )}
    </div>
  );
};

export function getMcpItemToneClass(
  result?: McpTestResult,
  expanded?: boolean,
): string {
  if (!expanded || !result) return "";
  if (result.status === "ok") {
    return "bg-emerald-500/[0.04]";
  }
  if (result.status === "auth_error") {
    return "bg-amber-500/[0.05]";
  }
  if (isMcpErrorStatus(result.status)) {
    return "bg-red-500/[0.04]";
  }
  return "";
}
