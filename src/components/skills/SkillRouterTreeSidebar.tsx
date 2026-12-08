import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertTriangle,
  Check,
  Copy,
  FolderOpen,
  Loader2,
  Maximize2,
  PanelRightClose,
  RefreshCw,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { APP_ICON_MAP } from "@/config/appConfig";
import { useViewState } from "@/hooks/useViewState";
import { copyText } from "@/lib/clipboard";
import {
  skillRoutesApi,
  type SkillRouterStateSnapshot,
} from "@/lib/api/skillRoutes";
import type { InstalledSkill } from "@/lib/api/skills";
import {
  useResyncSkillRouterAppMutation,
  useSkillRouterFoldPreviewQuery,
  useSyncMainSkillsToFoldMutation,
} from "@/lib/query/skillRoutes";
import type { AppId } from "@/lib/api/types";
import { cn } from "@/lib/utils";

interface SkillRouterTreeSidebarProps {
  installedSkills: InstalledSkill[];
  routerState?: SkillRouterStateSnapshot;
  supportedFoldAppIds: AppId[];
  onCollapse: () => void;
}

type PreviewTab = "tree" | "md";

const MIN_SIDEBAR_WIDTH = 300;
const MAX_SIDEBAR_WIDTH = 560;
const DEFAULT_SIDEBAR_WIDTH = 396;

export const SkillRouterTreeSidebar: React.FC<SkillRouterTreeSidebarProps> = ({
  installedSkills,
  routerState,
  supportedFoldAppIds,
  onCollapse,
}) => {
  const { t } = useTranslation();
  const syncMainMutation = useSyncMainSkillsToFoldMutation();
  const resyncAppMutation = useResyncSkillRouterAppMutation();

  const [previewApp, setPreviewApp] = useState<AppId>("claude");
  const [previewTab, setPreviewTab] = useState<PreviewTab>("tree");
  const [sidebarWidth, setSidebarWidth] = useViewState<number>(
    "skills.routerSidebarWidth",
    DEFAULT_SIDEBAR_WIDTH,
  );
  const [isResizing, setIsResizing] = useState(false);
  const [copiedKey, setCopiedKey] = useState<"path" | "content" | null>(null);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const cleanupResizeRef = useRef<(() => void) | null>(null);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      cleanupResizeRef.current?.();
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const handleResizeStart = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    cleanupResizeRef.current?.();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    setIsResizing(true);

    const handleMove = (moveEvent: PointerEvent) => {
      const nextWidth = Math.min(
        MAX_SIDEBAR_WIDTH,
        Math.max(MIN_SIDEBAR_WIDTH, startWidth + (startX - moveEvent.clientX)),
      );
      setSidebarWidth(nextWidth);
    };
    const cleanup = () => {
      setIsResizing(false);
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      cleanupResizeRef.current = null;
    };
    cleanupResizeRef.current = cleanup;
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  };

  useEffect(() => {
    if (
      supportedFoldAppIds.length > 0 &&
      !supportedFoldAppIds.includes(previewApp)
    ) {
      setPreviewApp(supportedFoldAppIds[0]);
    }
  }, [supportedFoldAppIds, previewApp]);

  const { data: previewData, isFetching: previewFetching } =
    useSkillRouterFoldPreviewQuery(previewApp, true);

  const foldAppsBySkillId = routerState?.foldApps ?? {};

  const isMainMode =
    !routerState?.deliveryMode || routerState.deliveryMode === "main";
  const isHybridMode = routerState?.deliveryMode === "hybrid";

  useEffect(() => {
    if (isMainMode && previewTab === "md") {
      setPreviewTab("tree");
    }
  }, [isMainMode, previewTab]);

  const foldCountByApp = useMemo(() => {
    const counts = Object.fromEntries(
      supportedFoldAppIds.map((app) => [app, 0]),
    ) as Record<AppId, number>;
    for (const skill of installedSkills) {
      const apps = isMainMode ? skill.apps : foldAppsBySkillId[skill.id];
      if (!apps) continue;
      for (const app of supportedFoldAppIds) {
        if (apps[app]) {
          counts[app] = (counts[app] ?? 0) + 1;
        }
      }
    }
    return counts;
  }, [installedSkills, foldAppsBySkillId, supportedFoldAppIds, isMainMode]);

  const totalSkillsCount = installedSkills.length;
  const showFlatDirs = isMainMode || isHybridMode;
  const flatDirs = showFlatDirs ? (previewData?.flatDirectories ?? []) : [];
  const flatCount = showFlatDirs
    ? (previewData?.flatCount ??
      (isMainMode
        ? (foldCountByApp[previewApp] ?? flatDirs.length)
        : flatDirs.length))
    : 0;
  const foldedCount = isMainMode
    ? 0
    : (previewData?.foldedCount ?? foldCountByApp[previewApp] ?? 0);
  const totalEnabledCount = flatCount + foldedCount;
  const flatTokens =
    previewData?.estimatedFlatTokens ?? totalEnabledCount * 160;
  const foldTokens = isMainMode
    ? 0
    : (previewData?.estimatedFoldTokens ??
      (foldedCount === 0 ? 0 : 90 + foldedCount * 22));
  const residentTokens = isMainMode
    ? flatTokens
    : isHybridMode
      ? (previewData?.estimatedHybridTokens ?? flatCount * 160 + foldTokens)
      : foldTokens;
  const savedPct =
    !isMainMode && totalEnabledCount > 1 && flatTokens > 0
      ? Math.max(0, Math.round((1 - residentTokens / flatTokens) * 100))
      : 0;
  const flatPartPct =
    showFlatDirs && flatCount > 0 && flatTokens > 0
      ? isMainMode
        ? 100
        : Math.min(
            100,
            Math.max(4, Math.round(((flatCount * 160) / flatTokens) * 100)),
          )
      : 0;
  const foldPartPct =
    !isMainMode && foldedCount > 0 && flatTokens > 0
      ? Math.min(
          100 - flatPartPct,
          Math.max(4, Math.round((foldTokens / flatTokens) * 100)),
        )
      : 0;
  const totalRatioPct = Math.min(100, flatPartPct + foldPartPct);
  const routerDirFullPath =
    isMainMode || (isHybridMode && foldedCount === 0)
      ? (previewData?.appSkillsDir ?? `~/.${previewApp}/skills`)
      : (previewData?.routerDir ?? `~/.${previewApp}/skills/mskills-router`);
  const countSummaryText = isMainMode
    ? t("skills.routing.flatCountTitle", {
        flat: flatCount,
        total: totalSkillsCount,
      })
    : isHybridMode
      ? t("skills.routing.hybridCountTitle", {
          enabled: totalEnabledCount,
          flat: flatCount,
          folded: foldedCount,
          total: totalSkillsCount,
        })
      : t("skills.routing.foldedCountTitle", {
          folded: foldedCount,
          total: totalSkillsCount,
        });
  const displayRouterDir = routerDirFullPath.replace(
    /^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/,
    "~",
  );

  const copyWithFeedback = async (key: "path" | "content", text: string) => {
    try {
      await copyText(text);
      setCopiedKey(key);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopiedKey(null);
      }, 1500);
    } catch (error) {
      toast.error(String(error));
    }
  };

  const handleOpenDir = async () => {
    try {
      await skillRoutesApi.openFoldDir(previewApp);
    } catch (error) {
      toast.error(
        t("settings.openDirectoryFailed", {
          error: String(error),
        }),
      );
    }
  };

  const diskOutOfSync = previewData?.diskSynced === false;
  const missingRouterEntry = Boolean(previewData?.missingRouterEntry);
  const missingFlatSet = useMemo(
    () => new Set(previewData?.missingFlatDirectories ?? []),
    [previewData?.missingFlatDirectories],
  );
  const missingFoldedSet = useMemo(
    () => new Set(previewData?.missingFoldedDirectories ?? []),
    [previewData?.missingFoldedDirectories],
  );
  const missingDirsCount = missingFlatSet.size + missingFoldedSet.size;
  const diskDriftDetail = useMemo(() => {
    const parts: string[] = [];
    if (missingRouterEntry) {
      parts.push(t("skills.routing.diskMissingEntry"));
    }
    if (missingDirsCount > 0) {
      parts.push(
        t("skills.routing.diskMissingDirs", { count: missingDirsCount }),
      );
    }
    return parts.join(" · ");
  }, [missingRouterEntry, missingDirsCount, t]);

  const diskTreeText = useMemo(() => {
    const dirs = previewData?.foldedDirectories ?? [];
    if (flatDirs.length === 0 && dirs.length === 0) {
      return `（${t("skills.routing.treeEmptyAgent")}）`;
    }
    const missingSuffix = `  [${t("skills.routing.treeMissingTag")}]`;
    const lines: string[] = [];
    if (showFlatDirs && flatDirs.length > 0) {
      flatDirs.forEach((dir, idx) => {
        const isLast = idx === flatDirs.length - 1 && dirs.length === 0;
        const branch = isLast ? "└─" : "├─";
        const miss = missingFlatSet.has(dir) ? missingSuffix : "";
        lines.push(
          `${branch} ${dir}/  ← ${t("skills.routing.treeFlatEntry")}${miss}`,
        );
      });
    }
    if (dirs.length > 0) {
      const prefix = showFlatDirs && flatDirs.length > 0 ? "└─ " : "";
      const indent = showFlatDirs && flatDirs.length > 0 ? "   " : "";
      const entryMiss = missingRouterEntry ? missingSuffix : "";
      lines.push(
        `${prefix}mskills-router/  ← ${t("skills.routing.treeSingleEntry")}`,
      );
      lines.push(`${indent}├─ SKILL.md  (~${foldTokens} tokens)${entryMiss}`);
      lines.push(`${indent}└─ .skills/`);
      dirs.forEach((dir, idx) => {
        const branch = idx === dirs.length - 1 ? "└─" : "├─";
        const miss = missingFoldedSet.has(dir) ? missingSuffix : "";
        lines.push(
          `${indent}  ${branch} ${dir}  -> ~/.mskills/skills/${dir}${miss}`,
        );
      });
    }
    return lines.join("\n");
  }, [
    previewData,
    showFlatDirs,
    flatDirs,
    foldTokens,
    missingFlatSet,
    missingFoldedSet,
    missingRouterEntry,
    t,
  ]);

  return (
    <aside
      style={{ width: `${sidebarWidth}px` }}
      className="relative shrink-0 flex flex-col min-h-0"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("skills.routing.resizeTree")}
        aria-valuemin={MIN_SIDEBAR_WIDTH}
        aria-valuemax={MAX_SIDEBAR_WIDTH}
        aria-valuenow={sidebarWidth}
        tabIndex={0}
        title={t("skills.routing.resizeTree")}
        onPointerDown={handleResizeStart}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            setSidebarWidth(Math.min(MAX_SIDEBAR_WIDTH, sidebarWidth + 16));
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            setSidebarWidth(Math.max(MIN_SIDEBAR_WIDTH, sidebarWidth - 16));
          }
        }}
        className="group/resize absolute -left-1.5 top-2 bottom-2 z-20 flex w-3 cursor-col-resize items-center justify-center focus:outline-none"
      >
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-y-1 left-1/2 w-[1.5px] -translate-x-1/2 rounded-full transition-colors duration-150",
            isResizing
              ? "bg-foreground/55"
              : "bg-transparent group-hover/resize:bg-foreground/25 group-focus-visible/resize:bg-foreground/40",
          )}
        />
        <span
          aria-hidden="true"
          className={cn(
            "relative flex h-7 w-2.5 flex-col items-center justify-center gap-[3px] rounded-full border shadow-xs transition-all duration-150",
            isResizing
              ? "scale-105 border-foreground/70 bg-foreground shadow-sm"
              : "border-border-default bg-background/95 group-hover/resize:border-foreground/45 group-hover/resize:bg-background group-hover/resize:shadow-sm group-focus-visible/resize:ring-1 group-focus-visible/resize:ring-ring",
          )}
        >
          {[0, 1, 2].map((dot) => (
            <span
              key={dot}
              className={cn(
                "h-[2.5px] w-[2.5px] rounded-full transition-colors duration-150",
                isResizing
                  ? "bg-background"
                  : "bg-muted-foreground/60 group-hover/resize:bg-foreground",
              )}
            />
          ))}
        </span>
      </div>

      <div className="flex flex-1 flex-col min-h-0 rounded-xl border border-border-default bg-muted/20 overflow-hidden">
        {/* Preview Tabs + Compact Agent Selector + Actions */}
        <div className="flex items-center justify-between gap-2 px-3 pt-1.5 border-b border-border-default bg-background shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setPreviewTab("tree")}
              className={cn(
                "pb-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap",
                previewTab === "tree"
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t("skills.routing.tabDiskTree")}
            </button>
            {!isMainMode && (
              <button
                type="button"
                onClick={() => setPreviewTab("md")}
                className={cn(
                  "pb-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap",
                  previewTab === "md"
                    ? "border-foreground text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                mskills-router/SKILL.md
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 pb-1.5 shrink-0">
            {supportedFoldAppIds.length > 0 && (
              <Select
                value={previewApp}
                onValueChange={(value) => setPreviewApp(value as AppId)}
              >
                <SelectTrigger
                  title={
                    previewApp === "dsh"
                      ? "DSH"
                      : (APP_ICON_MAP[previewApp]?.label ?? previewApp)
                  }
                  aria-label={t("skills.routing.agentCapsuleTitle", {
                    folded: foldCountByApp[previewApp] ?? 0,
                    entry: (foldCountByApp[previewApp] ?? 0) > 0 ? 1 : 0,
                  })}
                  className="h-7 w-auto gap-1 rounded-lg border-border bg-muted/40 px-1.5 text-xs shadow-none focus:border-border focus:ring-0 focus-visible:ring-1 [&>svg:last-child]:h-3 [&>svg:last-child]:w-3"
                >
                  <SelectValue>
                    <span className="inline-flex items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5 [&>img]:h-3.5 [&>img]:w-3.5">
                      {APP_ICON_MAP[previewApp]?.icon}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="end">
                  {supportedFoldAppIds.map((app) => {
                    const cfg = APP_ICON_MAP[app];
                    const count = foldCountByApp[app] ?? 0;
                    return (
                      <SelectItem
                        key={app}
                        value={app}
                        className="text-xs rounded-md"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <span className="inline-flex items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5">
                            {cfg?.icon}
                          </span>
                          <span>
                            {app === "dsh" ? "DSH" : (cfg?.label ?? app)}
                          </span>
                          <span className="text-muted-foreground tabular-nums">
                            {count}
                          </span>
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            )}
            {!isMainMode && !routerState?.bidirectionalSync && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={syncMainMutation.isPending}
                onClick={() => syncMainMutation.mutate()}
                className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                title={t("skills.routing.syncMainToFoldButton")}
              >
                {syncMainMutation.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                <span>{t("skills.routing.syncShort")}</span>
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onCollapse}
              className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground"
              title={t("skills.routing.collapseTree")}
              aria-label={t("skills.routing.collapseTree")}
            >
              <PanelRightClose className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <div className="px-3 pt-1.5 pb-3 space-y-2">
            {/* Option 1 Summary Card: Proportional Token Bar + Path Actions */}
            <div className="rounded-xl border border-border-default bg-background px-2.5 pt-2 pb-1.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-foreground tabular-nums truncate">
                  {countSummaryText}
                </span>
                {totalEnabledCount > 0 ? (
                  <span
                    className={cn(
                      "inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold tabular-nums whitespace-nowrap shrink-0",
                      isMainMode
                        ? "border-border bg-muted/60 text-foreground"
                        : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                    )}
                  >
                    {isMainMode
                      ? t("skills.routing.flatResidentBadge", {
                          flatTokens: residentTokens,
                        })
                      : t("skills.routing.residentSavedBadge", {
                          foldTokens: residentTokens,
                          savedPct,
                        })}
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground whitespace-nowrap shrink-0">
                    {t("skills.routing.exposedEntryEmpty")}
                  </span>
                )}
              </div>

              <div className="space-y-1">
                <div
                  className="flex h-[7px] w-full overflow-hidden rounded-full border border-border-default bg-muted/70"
                  style={{
                    backgroundImage:
                      "repeating-linear-gradient(-45deg, transparent, transparent 4px, rgba(128,128,128,0.14) 4px, rgba(128,128,128,0.14) 8px)",
                  }}
                >
                  {flatPartPct > 0 && (
                    <div
                      className="h-full bg-foreground transition-all duration-200"
                      style={{ width: `${flatPartPct}%` }}
                    />
                  )}
                  {foldPartPct > 0 && (
                    <div
                      className={cn(
                        "h-full transition-all duration-200",
                        isHybridMode && flatPartPct > 0
                          ? "bg-foreground/45"
                          : "bg-foreground",
                      )}
                      style={{ width: `${foldPartPct}%` }}
                    />
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground tabular-nums">
                  <span className="truncate">
                    {totalEnabledCount > 0
                      ? t("skills.routing.ratioOfFlat", { pct: totalRatioPct })
                      : t("skills.routing.tokenEstimateEmpty")}
                  </span>
                  {totalEnabledCount > 0 && (
                    <span className="shrink-0">
                      {t("skills.routing.flatBaseline", {
                        flatTokens: flatTokens.toLocaleString(),
                      })}
                    </span>
                  )}
                </div>
              </div>

              {diskOutOfSync && (
                <div
                  role="status"
                  className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-800 dark:text-amber-200"
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span className="truncate">
                      {t("skills.routing.diskDriftNotice", {
                        detail: diskDriftDetail,
                      })}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={resyncAppMutation.isPending}
                    onClick={() => resyncAppMutation.mutate(previewApp)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/40 bg-background px-2 py-0.5 text-[10.5px] font-semibold text-amber-900 transition-colors hover:bg-amber-500/15 disabled:opacity-50 dark:text-amber-100 cursor-pointer"
                  >
                    {resyncAppMutation.isPending ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    <span>{t("skills.routing.resyncAppButton")}</span>
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border-default">
                <span
                  className="font-mono text-[10.5px] text-foreground/80 truncate min-w-0"
                  title={routerDirFullPath}
                >
                  {displayRouterDir}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void copyWithFeedback("path", routerDirFullPath)
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-border-default bg-background px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    {copiedKey === "path" ? (
                      <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>
                      {copiedKey === "path"
                        ? t("skills.routing.copiedPath")
                        : t("skills.routing.copyPath")}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOpenDir()}
                    className="inline-flex items-center gap-1 rounded-md border border-border-default bg-background px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <FolderOpen className="h-3 w-3" />
                    <span>{t("skills.routing.openDir")}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Code Preview */}
            <div className="relative rounded-xl bg-slate-950 text-slate-200 font-mono text-[11px] leading-relaxed overflow-hidden">
              <button
                type="button"
                onClick={() => setOverviewOpen(true)}
                title={t("skills.routing.overviewButton")}
                aria-label={t("skills.routing.overviewButton")}
                className="absolute right-2 top-2 z-10 inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-700/80 bg-slate-900/90 text-slate-300 transition-colors hover:border-slate-500 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              <div className="p-3 pr-9 overflow-x-auto">
                {previewFetching && !previewData && (
                  <div className="flex items-center gap-1.5 text-slate-400 text-xs">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {t("common.loading")}
                  </div>
                )}
                {previewTab === "tree" ? (
                  <pre className="whitespace-pre m-0">{diskTreeText}</pre>
                ) : (
                  <pre className="whitespace-pre-wrap break-words m-0">
                    {previewData?.skillMdContent
                      ? previewData.skillMdContent
                      : `# ${t("skills.routing.mdEmptyNotice")}`}
                  </pre>
                )}
              </div>
            </div>
          </div>
        </ScrollArea>
      </div>

      <Dialog open={overviewOpen} onOpenChange={setOverviewOpen}>
        <DialogContent
          className="max-w-[860px] w-[92vw] h-[80vh] p-0 overflow-hidden"
          zIndex="top"
        >
          <DialogHeader className="px-5 py-3.5 border-b border-border-default bg-background space-y-0">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {APP_ICON_MAP[previewApp]?.icon && (
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border-default bg-muted/40 [&>svg]:h-4 [&>svg]:w-4 [&>img]:h-4 [&>img]:w-4">
                    {APP_ICON_MAP[previewApp].icon}
                  </span>
                )}
                <div className="min-w-0">
                  <DialogTitle className="text-[14px] font-semibold text-foreground truncate">
                    {previewApp === "dsh"
                      ? "DSH"
                      : (APP_ICON_MAP[previewApp]?.label ?? previewApp)}{" "}
                    · {t("skills.routing.overviewTitle")}
                  </DialogTitle>
                  <DialogDescription className="text-[11px] font-mono text-muted-foreground truncate mt-0.5">
                    {displayRouterDir} · {countSummaryText}
                  </DialogDescription>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() =>
                    void copyWithFeedback(
                      "content",
                      previewTab === "tree"
                        ? diskTreeText
                        : previewData?.skillMdContent ||
                            `# ${t("skills.routing.mdEmptyNotice")}`,
                    )
                  }
                >
                  {copiedKey === "content" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {copiedKey === "content"
                      ? t("skills.routing.copiedPath")
                      : t("skills.routing.copyContent")}
                  </span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 px-2 text-xs"
                  onClick={() => void handleOpenDir()}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{t("skills.routing.openDir")}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => setOverviewOpen(false)}
                  aria-label={t("common.close")}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </DialogHeader>

          <div className="flex items-center justify-between gap-3 px-5 pt-2 border-b border-border-default bg-background shrink-0 flex-wrap">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setPreviewTab("tree")}
                className={cn(
                  "pb-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap",
                  previewTab === "tree"
                    ? "border-foreground text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {t("skills.routing.tabDiskTree")}
              </button>
              {!isMainMode && (
                <button
                  type="button"
                  onClick={() => setPreviewTab("md")}
                  className={cn(
                    "pb-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap",
                    previewTab === "md"
                      ? "border-foreground text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  mskills-router/SKILL.md
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 pb-2 flex-wrap">
              {supportedFoldAppIds.map((app) => {
                const cfg = APP_ICON_MAP[app];
                const count = foldCountByApp[app] ?? 0;
                const isSelected = previewApp === app;
                return (
                  <button
                    key={app}
                    type="button"
                    onClick={() => setPreviewApp(app)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-all cursor-pointer",
                      isSelected
                        ? "border-foreground bg-foreground text-background shadow-xs"
                        : "border-border bg-muted/40 text-muted-foreground hover:text-foreground hover:bg-muted",
                    )}
                  >
                    <span className="inline-flex items-center justify-center [&>svg]:h-3 [&>svg]:w-3 [&>img]:h-3 [&>img]:w-3">
                      {cfg?.icon}
                    </span>
                    <span>{app === "dsh" ? "DSH" : (cfg?.label ?? app)}</span>
                    <span className="tabular-nums opacity-85">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 min-h-0 p-4 bg-muted/20 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 rounded-xl bg-slate-950 p-4 text-slate-200 font-mono text-xs leading-relaxed overflow-auto">
              {previewTab === "tree" ? (
                <pre className="whitespace-pre m-0">{diskTreeText}</pre>
              ) : (
                <pre className="whitespace-pre-wrap break-words m-0">
                  {previewData?.skillMdContent
                    ? previewData.skillMdContent
                    : `# ${t("skills.routing.mdEmptyNotice")}`}
                </pre>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </aside>
  );
};
