import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ExternalLink,
  Eye,
  FolderGit2,
  Loader2,
  RefreshCw,
  Trash2,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { AppToggleGroup } from "@/components/common/AppToggleGroup";
import { ListItemRow } from "@/components/common/ListItemRow";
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
  docTokens?: number;
  hasUpdate?: boolean;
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
  docTokens,
  hasUpdate,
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
    <ListItemRow isLast={isLast}>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-sm text-foreground truncate">
            {skill.name}
          </span>
          {skill.readmeUrl && (
            <button
              type="button"
              onClick={openDocs}
              className="text-muted-foreground/60 hover:text-foreground flex-shrink-0"
            >
              <ExternalLink size={12} />
            </button>
          )}
          <span className="text-xs text-muted-foreground/50 flex-shrink-0">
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

      <SkillUsageTrend
        records={usageRecords}
        boundaries={usageBoundaries}
        range={usageRange}
        weekMode={usageWeekMode}
        hoveredApp={hoveredApp}
        status={usageStatus}
        mode={usageMode}
        docTokens={docTokens}
      />

      <AppToggleGroup
        apps={skill.apps}
        onToggle={(app, enabled) => onToggleApp(skill.id, app, enabled)}
        appIds={appIds}
        disabled={actionsDisabled}
        usage={usageByApp}
        hoveredApp={hoveredApp}
        onAppHover={setHoveredApp}
      />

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
        {hasUpdate && onUpdate && (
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
    </ListItemRow>
  );
};
