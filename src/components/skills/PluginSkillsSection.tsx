import React from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { APP_ICON_MAP } from "@/config/appConfig";
import { ListItemRow } from "@/components/common/ListItemRow";
import type { AppId } from "@/lib/api/types";
import type {
  SkillUsageRange,
  SkillUsageSnapshot,
  SkillUsageSummary,
} from "@/lib/api/skills";
import type { SkillUsageWeekMode } from "@/types";
import { cn } from "@/lib/utils";
import { SkillUsageTrend } from "./SkillUsageTrend";

export interface PluginUsageGroup {
  plugin: string;
  skills: { name: string; rows: SkillUsageSummary[]; count: number }[];
  rows: SkillUsageSummary[];
  count: number;
}

/** Most recent use in the selected range as relative time, or "" when unused. */
function formatLastUsed(rows: { lastUsed: number }[], locale: string): string {
  const last = Math.max(0, ...rows.map((row) => row.lastUsed));
  if (!last) return "";
  const diff = last - Date.now() / 1000;
  const [unit, size] = (
    [
      ["day", 86400],
      ["hour", 3600],
      ["minute", 60],
    ] as const
  ).find(([, size]) => -diff >= size) ?? ["minute", 60];
  return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(
    Math.round(diff / size),
    unit,
  );
}

interface PluginSkillsSectionProps {
  groups: PluginUsageGroup[];
  hasInstalledSkillsAbove: boolean;
  searchQuery: string;
  expandedPlugins: Set<string>;
  onToggleExpand: (plugin: string) => void;
  pluginDescriptions: Record<string, string>;
  pluginSources: NonNullable<SkillUsageSnapshot["pluginSources"]>;
  pluginStates?: Partial<Record<AppId, Record<string, boolean>>>;
  togglePluginPending: boolean;
  onTogglePlugin: (
    vars: { app: AppId; id: string; enabled: boolean },
    options: { onSuccess: () => void; onError: (error: unknown) => void },
  ) => void;
  usageBoundaries: number[];
  usageRange: SkillUsageRange;
  weekMode: SkillUsageWeekMode;
  usageSnapshot?: SkillUsageSnapshot;
  usageMode: "count" | "tokens";
}

export const PluginSkillsSection: React.FC<PluginSkillsSectionProps> = ({
  groups,
  hasInstalledSkillsAbove,
  searchQuery,
  expandedPlugins,
  onToggleExpand,
  pluginDescriptions,
  pluginSources,
  pluginStates,
  togglePluginPending,
  onTogglePlugin,
  usageBoundaries,
  usageRange,
  weekMode,
  usageSnapshot,
  usageMode,
}) => {
  const { t, i18n } = useTranslation();

  if (groups.length === 0) return null;

  return (
    <div className={cn(hasInstalledSkillsAbove && "mt-4")}>
      <h3 className="mb-2 text-xs font-medium text-muted-foreground">
        {t("skills.usage.pluginSkills")}
      </h3>
      <div className="space-y-2">
        {groups.map((group) => {
          // A plugin with one Skill is a plain row; there is nothing to expand.
          const single =
            group.skills.length === 1 ? group.skills[0].name : null;
          const shortName = single?.split(":").slice(1).join(":");
          // Searching opens groups so matching Skills are visible.
          const expanded =
            !single &&
            (!!searchQuery.trim() || expandedPlugins.has(group.plugin));
          const sources = pluginSources[group.plugin] ?? [];
          const tag = [
            shortName !== undefined &&
              shortName !== group.plugin &&
              group.plugin,
            ...new Set(sources.map((source) => source.marketplace)),
            ...new Set(sources.map((source) => source.version)),
          ]
            .filter(Boolean)
            .join(" · ");
          const commands = Math.max(
            0,
            ...sources.map((source) => source.commands),
          );
          const description =
            (single && pluginDescriptions[single]) ||
            pluginDescriptions[group.plugin];
          const heading = (
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <span className="font-medium text-sm text-foreground truncate">
                  {shortName ?? group.plugin}
                </span>
                <span className="text-xs text-muted-foreground/50 truncate">
                  {[
                    tag,
                    !single &&
                      t("skills.usage.pluginSkillCount", {
                        count: group.skills.length,
                      }),
                    commands > 0 &&
                      t("skills.usage.pluginCommandCount", {
                        count: commands,
                      }),
                    formatLastUsed(group.rows, i18n.language),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              {description && (
                <span
                  className="block text-xs text-muted-foreground truncate"
                  title={description}
                >
                  {description}
                </span>
              )}
            </span>
          );

          return (
            <div
              key={group.plugin}
              className="rounded-xl border border-border-default overflow-hidden"
            >
              <ListItemRow isLast={!expanded}>
                {single ? (
                  <div className="flex-1 min-w-0 flex items-center gap-1.5">
                    <span className="w-4 flex-shrink-0" />
                    {heading}
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => onToggleExpand(group.plugin)}
                    className="flex-1 min-w-0 flex items-center gap-1.5 text-left"
                  >
                    <ChevronRight
                      className={cn(
                        "h-4 w-4 flex-shrink-0 text-muted-foreground transition-transform",
                        expanded && "rotate-90",
                      )}
                    />
                    {heading}
                  </button>
                )}
                <div className="flex flex-shrink-0 items-center gap-1">
                  {sources.map(({ app, marketplace }) => {
                    const id = `${group.plugin}@${marketplace}`;
                    const enabled = pluginStates?.[app]?.[id];
                    const label = APP_ICON_MAP[app]?.label ?? app;
                    return (
                      <button
                        key={`${app}:${marketplace}`}
                        type="button"
                        aria-pressed={!!enabled}
                        disabled={enabled === undefined || togglePluginPending}
                        title={t(
                          enabled === undefined
                            ? "skills.usage.pluginNotInstalled"
                            : enabled
                              ? "skills.usage.pluginEnabledIn"
                              : "skills.usage.pluginDisabledIn",
                          { app: label },
                        )}
                        onClick={() =>
                          onTogglePlugin(
                            { app, id, enabled: !enabled },
                            {
                              onSuccess: () =>
                                toast.success(
                                  t("skills.usage.pluginToggled", {
                                    app: label,
                                  }),
                                  { closeButton: true },
                                ),
                              onError: (error) =>
                                toast.error(t("common.error"), {
                                  description: String(error),
                                }),
                            },
                          )
                        }
                        className={cn(
                          "rounded-md p-1 transition-opacity disabled:cursor-default",
                          enabled
                            ? "text-foreground"
                            : "opacity-30 grayscale hover:opacity-60",
                        )}
                      >
                        {APP_ICON_MAP[app]?.icon}
                      </button>
                    );
                  })}
                </div>
                <SkillUsageTrend
                  records={group.rows}
                  boundaries={usageBoundaries}
                  range={usageRange}
                  weekMode={weekMode}
                  hoveredApp={null}
                  status={usageSnapshot}
                  mode={usageMode}
                />
              </ListItemRow>
              {expanded && (
                <div className="bg-muted/30">
                  {group.skills.map(({ name, rows }, index) => (
                    <ListItemRow
                      key={name}
                      isLast={index === group.skills.length - 1}
                    >
                      <div className="ml-6 flex-1 min-w-0 self-stretch flex items-center gap-2 border-l border-border-default pl-3">
                        <span className="text-sm text-foreground flex-shrink-0">
                          {name.split(":").slice(1).join(":")}
                        </span>
                        {pluginDescriptions[name] && (
                          <span
                            className="min-w-0 truncate text-xs text-muted-foreground/70"
                            title={pluginDescriptions[name]}
                          >
                            {pluginDescriptions[name]}
                          </span>
                        )}
                        <span className="ml-auto text-xs text-muted-foreground/50 flex-shrink-0">
                          {formatLastUsed(rows, i18n.language)}
                        </span>
                      </div>
                      <SkillUsageTrend
                        records={rows}
                        boundaries={usageBoundaries}
                        range={usageRange}
                        weekMode={weekMode}
                        hoveredApp={null}
                        status={usageSnapshot}
                        mode={usageMode}
                        docTokens={usageSnapshot?.skillDocTokens?.[name]}
                      />
                    </ListItemRow>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
