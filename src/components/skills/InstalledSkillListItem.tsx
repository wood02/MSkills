import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Portal as TooltipPortal } from "@radix-ui/react-tooltip";
import {
  ExternalLink,
  Eye,
  FolderGit2,
  Loader2,
  Lock,
  Pin,
  PinOff,
  RefreshCw,
  Share2,
  Trash2,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { AppToggleGroup } from "@/components/common/AppToggleGroup";
import { ListItemRow } from "@/components/common/ListItemRow";
import {
  isLocalShareSkill,
  useShareBasket,
} from "@/contexts/ShareBasketContext";
import { isShareableSkill } from "@/utils/shareLink";
import { settingsApi } from "@/lib/api";
import type { AppId } from "@/lib/api/types";
import type {
  InstalledSkill,
  SkillUsageRange,
  SkillUsageSnapshot,
  SkillUsageSummary,
} from "@/lib/api/skills";
import type { SkillUsageWeekMode } from "@/types";
import { formatTokens, skillUsageColor } from "@/lib/skillUsage";
import { cn } from "@/lib/utils";
import { SkillDescription } from "./SkillDescription";
import { SkillUsageTrend } from "./SkillUsageTrend";

export interface InstalledSkillListItemProps {
  skill: InstalledSkill;
  appIds: AppId[];
  usageRecords: SkillUsageSummary[];
  usageRange: SkillUsageRange;
  usageWeekMode?: SkillUsageWeekMode;
  usageBoundaries: number[];
  usageStatus?: Pick<SkillUsageSnapshot, "completed" | "error">;
  usageMode?: "count" | "tokens";
  showUsageBars?: boolean;
  showInlineActions?: boolean;
  hybridMode?: boolean;
  isHybridPinned?: boolean;
  onToggleHybridPin?: (pinned: boolean) => void;
  docTokens?: number;
  hasUpdate?: boolean;
  reserveUpdateSpace?: boolean;
  isUpdating?: boolean;
  actionsDisabled?: boolean;
  onToggleApp: (id: string, app: AppId, enabled: boolean) => void;
  onUninstall: () => void;
  onPreview: () => void;
  onDeployToProject?: () => void;
  onUpdate?: () => void;
  isLast?: boolean;
}

export const InstalledSkillListItem: React.FC<InstalledSkillListItemProps> = ({
  skill,
  appIds,
  usageRecords,
  usageRange,
  usageWeekMode = "rolling_7d",
  usageBoundaries,
  usageStatus,
  usageMode = "count",
  showUsageBars = true,
  showInlineActions = true,
  hybridMode = false,
  isHybridPinned = false,
  onToggleHybridPin,
  docTokens,
  hasUpdate,
  reserveUpdateSpace,
  isUpdating,
  actionsDisabled,
  onToggleApp,
  onUninstall,
  onPreview,
  onDeployToProject,
  onUpdate,
  isLast,
}) => {
  const { t } = useTranslation();
  const [hoveredApp, setHoveredApp] = useState<AppId | null>(null);
  const [contextMenuPos, setContextMenuPos] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const shareBasket = useShareBasket();
  const canShare = isShareableSkill(skill);
  const inBasket = shareBasket.isSkillSelected(skill.id);

  useEffect(() => {
    if (!contextMenuPos) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (
        contextMenuRef.current &&
        contextMenuRef.current.contains(event.target as Node)
      ) {
        return;
      }
      setContextMenuPos(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextMenuPos(null);
      }
    };
    const handleScroll = () => setContextMenuPos(null);

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [contextMenuPos]);

  const handleRowContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    if (shareBasket.isOpen) return;
    event.preventDefault();
    const menuWidth = 188;
    const menuHeight = 200;
    const maxX = Math.max(8, window.innerWidth - menuWidth - 8);
    const maxY = Math.max(8, window.innerHeight - menuHeight - 8);
    setContextMenuPos({
      x: Math.min(event.clientX, maxX),
      y: Math.min(event.clientY, maxY),
    });
  };
  const skillTotalCalls = usageRecords.reduce((sum, r) => sum + r.count, 0);
  const skillTotalTokens = usageRecords.reduce(
    (sum, r) => sum + (r.inputTokens ?? 0) + (r.outputTokens ?? 0),
    0,
  );
  const usageByApp = Object.fromEntries(
    appIds.map((app) => {
      const record = usageRecords.find((record) => record.app === app);
      const supported = app in skillUsageColor;
      const appTokens = record
        ? (record.inputTokens ?? 0) + (record.outputTokens ?? 0)
        : 0;
      const emptyLabel = !supported
        ? t("skills.usage.unsupported")
        : usageStatus?.error
          ? t("skills.usage.incomplete")
          : !usageStatus?.completed
            ? t("skills.usage.scanning")
            : t(
                usageRange === "day"
                  ? "skills.usage.unusedToday"
                  : usageWeekMode === "calendar_week"
                    ? "skills.usage.unusedCalendarWeek"
                    : "skills.usage.unusedWeek",
              );
      const lastUsed = record
        ? new Date(record.lastUsed * 1000).toLocaleString()
        : undefined;
      return [
        app,
        {
          count: record?.count ?? 0,
          sessions: record?.sessions,
          manualCount: record?.manualCount,
          agentCount: record?.agentCount,
          tokens: appTokens,
          lastUsed,
          warning:
            record && !skill.apps[app]
              ? t("skills.usage.disabledWithUsage")
              : undefined,
          note:
            record && app === "codex" ? t("skills.usage.estimated") : undefined,
          emptyLabel: record ? undefined : emptyLabel,
          label: !supported
            ? t("skills.usage.unsupported")
            : [
                record
                  ? t("skills.usage.details", {
                      count: record.count,
                      sessions: record.sessions,
                      manual: record.manualCount,
                      agent: record.agentCount,
                    })
                  : emptyLabel,
                lastUsed
                  ? t("skills.usage.lastUsed", {
                      time: lastUsed,
                    })
                  : "",
                record && !skill.apps[app]
                  ? t("skills.usage.disabledWithUsage")
                  : "",
                app === "codex" ? t("skills.usage.estimated") : "",
              ]
                .filter(Boolean)
                .join("\n"),
        },
      ];
    }),
  );

  const openDocs = async () => {
    if (!skill.readmeUrl) return;
    try {
      await settingsApi.openExternal(skill.readmeUrl);
    } catch {
      // ignore
    }
  };

  const sourceLabel = useMemo(() => {
    if (skill.repoOwner && skill.repoName) {
      return `${skill.repoOwner}/${skill.repoName}`;
    }
    return t("skills.local");
  }, [skill.repoOwner, skill.repoName, t]);

  return (
    <ListItemRow isLast={isLast} onContextMenu={handleRowContextMenu}>
      {shareBasket.isOpen && (
        <div className="shrink-0 flex items-center">
          {(shareBasket.isLocalShare ? isLocalShareSkill(skill) : canShare) ? (
            <Checkbox
              checked={inBasket}
              onCheckedChange={() => shareBasket.toggleSkill(skill)}
              aria-label={t("share.toggleItemInBasket", { name: skill.name })}
            />
          ) : (
            <span
              className="inline-flex h-4 w-4 items-center justify-center text-muted-foreground/50 cursor-not-allowed"
              title={t("share.localSkillNotSupportedHint")}
            >
              <Lock className="h-3.5 w-3.5" />
            </span>
          )}
        </div>
      )}
      <div
        role={!showInlineActions && !shareBasket.isOpen ? "button" : undefined}
        tabIndex={
          !showInlineActions && !shareBasket.isOpen
            ? actionsDisabled
              ? -1
              : 0
            : undefined
        }
        aria-label={
          !showInlineActions && !shareBasket.isOpen
            ? t("skills.document.open", { name: skill.name })
            : undefined
        }
        className={cn(
          "flex-1 min-w-0 overflow-hidden",
          !showInlineActions &&
            !shareBasket.isOpen &&
            !actionsDisabled &&
            "cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        )}
        onClick={
          !showInlineActions && !shareBasket.isOpen && !actionsDisabled
            ? onPreview
            : undefined
        }
        onKeyDown={
          !showInlineActions && !shareBasket.isOpen && !actionsDisabled
            ? (event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onPreview();
                } else if (
                  event.key === "ContextMenu" ||
                  (event.shiftKey && event.key === "F10")
                ) {
                  event.preventDefault();
                  const rect = event.currentTarget.getBoundingClientRect();
                  setContextMenuPos({
                    x: Math.min(rect.right, window.innerWidth - 196),
                    y: Math.min(rect.bottom, window.innerHeight - 200),
                  });
                }
              }
            : undefined
        }
        title={
          !showInlineActions && !shareBasket.isOpen
            ? t("skills.document.open", { name: skill.name })
            : undefined
        }
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-medium text-sm text-foreground truncate min-w-[3rem]">
            {skill.name}
          </span>
          {skill.readmeUrl && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                void openDocs();
              }}
              className="text-muted-foreground/60 hover:text-foreground flex-shrink-0"
            >
              <ExternalLink size={12} />
            </button>
          )}
          <span className="text-xs text-muted-foreground/50 truncate min-w-0 shrink-[2]">
            {sourceLabel}
          </span>
          {skillTotalTokens > 0 && (
            <Badge
              variant="outline"
              className="h-4 shrink-0 gap-0.5 border-purple-500/30 bg-purple-500/10 px-1.5 py-0 text-[10px] font-normal tabular-nums text-purple-600 dark:text-purple-400"
              title={t("skills.usage.tokenRowTitle", {
                range:
                  usageRange === "day"
                    ? t("skills.usage.today")
                    : t(
                        usageWeekMode === "calendar_week"
                          ? "skills.usage.calendarWeek"
                          : "skills.usage.week",
                      ),
                value: skillTotalTokens.toLocaleString(),
              })}
            >
              <Zap className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
              {formatTokens(skillTotalTokens)}
            </Badge>
          )}
          {hasUpdate && (
            <Badge
              variant="outline"
              className="shrink-0 text-[10px] px-1.5 py-0 h-4 border-amber-500 text-amber-600 dark:text-amber-400"
            >
              {t("skills.updateAvailable")}
            </Badge>
          )}
        </div>
        {skill.description && (
          <SkillDescription
            name={skill.name}
            description={skill.description}
            source={sourceLabel}
            className="truncate"
          />
        )}
      </div>

      {!shareBasket.isOpen &&
        (showUsageBars ? (
          <SkillUsageTrend
            records={usageRecords}
            appIds={appIds}
            boundaries={usageBoundaries}
            range={usageRange}
            weekMode={usageWeekMode}
            hoveredApp={hoveredApp}
            status={usageStatus}
            mode={usageMode}
            docTokens={docTokens}
          />
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums text-right">
            <strong className="font-semibold text-foreground">
              {skillTotalCalls}
            </strong>{" "}
            {t("skills.routing.callUnit")}
          </span>
        ))}

      <AppToggleGroup
        apps={skill.apps}
        onToggle={(app, enabled) => onToggleApp(skill.id, app, enabled)}
        appIds={appIds}
        disabled={actionsDisabled}
        usage={usageByApp}
        hoveredApp={hoveredApp}
        onAppHover={setHoveredApp}
      />

      {hybridMode && !shareBasket.isOpen && onToggleHybridPin && (
        <button
          type="button"
          disabled={actionsDisabled}
          aria-pressed={isHybridPinned}
          aria-label={
            isHybridPinned
              ? t("skills.routing.unpinToFold")
              : t("skills.routing.pinToFlat")
          }
          title={
            isHybridPinned
              ? t("skills.routing.unpinToFold")
              : t("skills.routing.pinToFlat")
          }
          onClick={(event) => {
            event.stopPropagation();
            onToggleHybridPin(!isHybridPinned);
          }}
          className={cn(
            "inline-flex h-7 w-9 shrink-0 items-center justify-center rounded-lg border text-[11px] font-semibold tracking-tight transition-colors cursor-pointer select-none disabled:cursor-not-allowed disabled:opacity-40",
            isHybridPinned
              ? "border-zinc-800 bg-zinc-800 text-white shadow-xs hover:border-zinc-700 hover:bg-zinc-700 dark:border-zinc-200 dark:bg-zinc-200 dark:text-zinc-900 dark:hover:border-zinc-300 dark:hover:bg-zinc-300"
              : "border-transparent bg-transparent text-muted-foreground opacity-45 hover:opacity-100 hover:border-border-default hover:bg-muted hover:text-foreground group-hover:opacity-80",
          )}
        >
          Pin
        </button>
      )}

      {!shareBasket.isOpen &&
        (showInlineActions ? (
          <div
            className="flex-shrink-0 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
            style={hasUpdate ? { opacity: 1 } : undefined}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              disabled={actionsDisabled}
              onClick={onPreview}
              title={t("skills.document.open", { name: skill.name })}
              aria-label={t("skills.document.open", { name: skill.name })}
            >
              <Eye size={14} />
            </Button>
            {onDeployToProject && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                disabled={actionsDisabled}
                onClick={onDeployToProject}
                title={t("projects.deploySkill")}
                aria-label={t("projects.deploySkill")}
              >
                <FolderGit2 size={14} />
              </Button>
            )}
            {hasUpdate && onUpdate ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(
                  "h-7 w-7 hover:text-blue-500 hover:bg-blue-100 dark:hover:text-blue-400 dark:hover:bg-blue-500/10",
                  actionsDisabled && !isUpdating && "disabled:opacity-100",
                )}
                onClick={onUpdate}
                disabled={actionsDisabled || isUpdating}
                title={t("skills.update")}
              >
                {isUpdating ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <RefreshCw size={14} />
                )}
              </Button>
            ) : reserveUpdateSpace ? (
              <span className="w-7 shrink-0" aria-hidden="true" />
            ) : null}
            {canShare || isLocalShareSkill(skill) ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                disabled={actionsDisabled}
                onClick={() => shareBasket.addAndOpenSkill(skill)}
                title={t("share.shareItem")}
                aria-label={t("share.shareItem")}
              >
                <Share2 size={14} />
              </Button>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex cursor-not-allowed">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      disabled
                      aria-label={t("share.localSkillShareUnavailable")}
                    >
                      <Share2 size={14} />
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipPortal>
                  <TooltipContent
                    sideOffset={6}
                    className="rounded-lg border border-border-default bg-popover px-2.5 py-1.5 text-[11px] text-popover-foreground shadow-md !animate-none"
                  >
                    {t("share.localSkillShareUnavailable")}
                  </TooltipContent>
                </TooltipPortal>
              </Tooltip>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 hover:text-red-500 hover:bg-red-100 disabled:opacity-100 dark:hover:text-red-400 dark:hover:bg-red-500/10"
              onClick={onUninstall}
              disabled={actionsDisabled}
              title={t("skills.uninstall")}
            >
              <Trash2 size={14} />
            </Button>
          </div>
        ) : hasUpdate && onUpdate ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={cn(
              "h-7 w-7 shrink-0 hover:text-blue-500 hover:bg-blue-100 dark:hover:text-blue-400 dark:hover:bg-blue-500/10",
              actionsDisabled && !isUpdating && "disabled:opacity-100",
            )}
            onClick={onUpdate}
            disabled={actionsDisabled || isUpdating}
            title={t("skills.update")}
          >
            {isUpdating ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <RefreshCw size={14} />
            )}
          </Button>
        ) : null)}

      {!showInlineActions && !shareBasket.isOpen && (
        <button
          type="button"
          disabled={actionsDisabled}
          aria-label={t("common.moreActions", { defaultValue: "更多操作" })}
          onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            setContextMenuPos({
              x: Math.min(rect.left, window.innerWidth - 196),
              y: Math.min(rect.bottom + 4, window.innerHeight - 200),
            });
          }}
          className="sr-only focus:not-sr-only focus:inline-flex focus:h-7 focus:px-2 focus:shrink-0 focus:items-center focus:justify-center focus:rounded-md focus:border focus:border-border-default focus:bg-background focus:text-[11px] focus:font-medium focus:text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        >
          ···
        </button>
      )}

      {contextMenuPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={contextMenuRef}
            role="menu"
            style={{ left: contextMenuPos.x, top: contextMenuPos.y }}
            className="fixed z-50 min-w-[180px] rounded-lg border border-border-default bg-popover p-1 text-popover-foreground shadow-lg"
          >
            <button
              type="button"
              role="menuitem"
              disabled={actionsDisabled}
              onClick={() => {
                setContextMenuPos(null);
                onPreview();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
            >
              <Eye className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span>{t("skills.routing.previewAction")}</span>
            </button>
            {hybridMode && onToggleHybridPin && (
              <button
                type="button"
                role="menuitem"
                disabled={actionsDisabled}
                onClick={() => {
                  setContextMenuPos(null);
                  onToggleHybridPin(!isHybridPinned);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
              >
                {isHybridPinned ? (
                  <PinOff className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <Pin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                )}
                <span>
                  {isHybridPinned
                    ? t("skills.routing.unpinToFold")
                    : t("skills.routing.pinToFlat")}
                </span>
              </button>
            )}
            {hasUpdate && onUpdate && (
              <button
                type="button"
                role="menuitem"
                disabled={actionsDisabled || isUpdating}
                onClick={() => {
                  setContextMenuPos(null);
                  onUpdate();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-blue-600 dark:text-blue-400 transition-colors hover:bg-blue-500/10 disabled:pointer-events-none disabled:opacity-50"
              >
                {isUpdating ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{t("skills.update")}</span>
              </button>
            )}
            {onDeployToProject && (
              <button
                type="button"
                role="menuitem"
                disabled={actionsDisabled}
                onClick={() => {
                  setContextMenuPos(null);
                  onDeployToProject();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
              >
                <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span>{t("projects.deploySkill")}</span>
              </button>
            )}
            {canShare || isLocalShareSkill(skill) ? (
              <button
                type="button"
                role="menuitem"
                disabled={actionsDisabled}
                onClick={() => {
                  setContextMenuPos(null);
                  shareBasket.addAndOpenSkill(skill);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50"
              >
                <Share2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span>{t("share.shareItem")}</span>
              </button>
            ) : (
              <button
                type="button"
                role="menuitem"
                disabled
                title={t("share.localSkillShareUnavailable")}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-muted-foreground opacity-50 cursor-not-allowed"
              >
                <Share2 className="h-3.5 w-3.5 shrink-0" />
                <span>{t("share.shareItem")}</span>
              </button>
            )}
            <div className="my-1 h-px bg-border-default" />
            <button
              type="button"
              role="menuitem"
              disabled={actionsDisabled}
              onClick={() => {
                setContextMenuPos(null);
                onUninstall();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-red-600 dark:text-red-400 transition-colors hover:bg-red-500/10 disabled:pointer-events-none disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              <span>{t("skills.uninstall")}</span>
            </button>
          </div>,
          document.body,
        )}
    </ListItemRow>
  );
};
