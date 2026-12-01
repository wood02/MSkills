import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeftRight,
  ArrowUpDown,
  Check,
  ChevronDown,
  Lock,
  Pin,
  SlidersHorizontal,
  X,
  Zap,
} from "lucide-react";
import { ManagementListSearch } from "@/components/common/ManagementListSearch";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { APP_ICON_MAP } from "@/config/appConfig";
import type { AppId } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { RepoAvatar } from "./RepoAvatar";

export type SkillEnableFilter = "all" | "allEnabled" | "partial" | "idle";
export type SkillCallFilter = "all" | "called" | "uncalled";
export type SkillPinFilter = "all" | "pinned" | "unpinned";
export type SkillAppLogic = "or" | "and";

export interface SkillsFilterToolbarProps {
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  sourceFilters: string[];
  sourceLocked?: boolean;
  onToggleSourceFilter: (value: string) => void;
  enableFilter: SkillEnableFilter;
  onEnableFilterChange: (value: SkillEnableFilter) => void;
  callFilter: SkillCallFilter;
  onCallFilterChange: (value: SkillCallFilter) => void;
  showPinFilter?: boolean;
  pinFilter?: SkillPinFilter;
  onPinFilterChange?: (value: SkillPinFilter) => void;
  pinCounts?: {
    pinned: number;
    unpinned: number;
  };
  appFilters: AppId[];
  onToggleAppFilter: (app: AppId) => void;
  onClearAppFilters: () => void;
  appLogic: SkillAppLogic;
  onAppLogicChange: (logic: SkillAppLogic) => void;
  onClearFiltersOnly: () => void;
  onClearAll: () => void;
  hasLocalSkills: boolean;
  hasPluginSkills: boolean;
  repoSources: string[];
  visibleSkillAppIds: AppId[];
  sourceCounts: {
    all: number;
    local: number;
    plugins: number;
    repos: Record<string, number>;
  };
  enableCounts: {
    allEnabled: number;
    partial: number;
    idle: number;
  };
  callCounts: {
    called: number;
    uncalled: number;
  };
  callSectionLabel: string;
  calledChipLabel: string;
  uncalledChipLabel: string;
  appCounts: Partial<Record<AppId, number>>;
  shownCount: number;
  totalCount: number;
  sortOrder: string;
  onSortOrderChange: (value: string) => void;
  usageMode: "count" | "tokens";
  onUsageModeChange: (mode: "count" | "tokens") => void;
  trailingSlot?: React.ReactNode;
}

const getShortAppLabel = (app: AppId): string =>
  app === "dsh" ? "DSH" : APP_ICON_MAP[app].label;

const getRepoOwner = (source: string): string | undefined => {
  const slashIdx = source.indexOf("/");
  return slashIdx > 0 ? source.slice(0, slashIdx) : undefined;
};

const APP_ICON_CHIP_CLASSES: Partial<Record<AppId, string>> = {
  claude:
    "border-orange-500/30 bg-orange-500/10 text-orange-700 hover:bg-orange-500/15 dark:border-orange-400/35 dark:text-orange-300",
  "claude-desktop":
    "border-amber-500/30 bg-amber-500/10 text-amber-700 hover:bg-amber-500/15 dark:border-amber-400/35 dark:text-amber-300",
  codex:
    "border-blue-500/30 bg-blue-500/10 text-blue-700 hover:bg-blue-500/15 dark:border-blue-400/35 dark:text-blue-300",
  gemini:
    "border-sky-500/30 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 dark:border-sky-400/35 dark:text-sky-300",
  antigravity:
    "bg-antigravity-gradient-ring border-emerald-500/30 text-foreground hover:border-blue-500/45",
  grokbuild:
    "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 hover:bg-cyan-500/15 dark:border-cyan-400/35 dark:text-cyan-300",
  opencode:
    "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 hover:bg-indigo-500/15 dark:border-indigo-400/35 dark:text-indigo-300",
  openclaw:
    "border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/15 dark:border-rose-400/35 dark:text-rose-300",
  hermes:
    "border-violet-500/30 bg-violet-500/10 text-violet-700 hover:bg-violet-500/15 dark:border-violet-400/35 dark:text-violet-300",
  dsh: "border-indigo-500/30 bg-indigo-500/10 text-indigo-700 hover:bg-indigo-500/15 dark:border-indigo-400/35 dark:text-indigo-300",
  mcode:
    "border-orange-500/30 bg-orange-500/10 text-orange-700 hover:bg-orange-500/15 dark:border-orange-400/35 dark:text-orange-300",
  pi: "border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-700 hover:bg-fuchsia-500/15 dark:border-fuchsia-400/35 dark:text-fuchsia-300",
};

export const SkillsFilterToolbar: React.FC<SkillsFilterToolbarProps> = ({
  searchQuery,
  onSearchQueryChange,
  sourceFilters,
  sourceLocked = false,
  onToggleSourceFilter,
  enableFilter,
  onEnableFilterChange,
  callFilter,
  onCallFilterChange,
  showPinFilter = false,
  pinFilter = "all",
  onPinFilterChange,
  pinCounts,
  appFilters,
  onToggleAppFilter,
  onClearAppFilters,
  appLogic,
  onAppLogicChange,
  onClearFiltersOnly,
  onClearAll,
  hasLocalSkills,
  hasPluginSkills,
  repoSources,
  visibleSkillAppIds,
  sourceCounts,
  enableCounts,
  callCounts,
  callSectionLabel,
  calledChipLabel,
  uncalledChipLabel,
  appCounts,
  shownCount,
  totalCount,
  sortOrder,
  onSortOrderChange,
  usageMode,
  onUsageModeChange,
  trailingSlot,
}) => {
  const { t } = useTranslation();
  const [filterOpen, setFilterOpen] = useState(false);

  const activePinFilter: SkillPinFilter = showPinFilter ? pinFilter : "all";
  const activeFilterCount =
    (sourceLocked ? 0 : sourceFilters.length) +
    (enableFilter !== "all" ? 1 : 0) +
    (callFilter !== "all" ? 1 : 0) +
    (activePinFilter !== "all" ? 1 : 0) +
    appFilters.length;

  const hasActiveFilterOrSearch =
    activeFilterCount > 0 || searchQuery.trim().length > 0;
  const isPluginsSource =
    sourceFilters.length === 1 && sourceFilters[0] === "plugins";
  const pluginsBlocked =
    enableFilter !== "all" ||
    callFilter !== "all" ||
    activePinFilter !== "all" ||
    appFilters.length > 0;
  const isEnableRangeMutuallyExclusive =
    enableFilter === "idle" || enableFilter === "allEnabled";

  const getSourceDisplayLabel = (value: string) => {
    if (value === "all") return t("skills.filter.allSources");
    if (value === "local") return t("skills.local");
    if (value === "plugins") return t("skills.usage.pluginSkills");
    return value;
  };

  const getEnableDisplayLabel = (value: SkillEnableFilter) => {
    if (value === "allEnabled") return t("skills.filter.allEnabled");
    if (value === "partial") return t("skills.filter.partialEnabled");
    if (value === "idle") return t("skills.filter.idle");
    return t("skills.filter.unlimited");
  };

  const getCallDisplayLabel = (value: SkillCallFilter) => {
    if (value === "called") return calledChipLabel;
    if (value === "uncalled") return uncalledChipLabel;
    return t("skills.filter.unlimited");
  };

  const getPinDisplayLabel = (value: SkillPinFilter) => {
    if (value === "pinned") return t("skills.filter.pinned");
    if (value === "unpinned") return t("skills.filter.unpinned");
    return t("skills.filter.unlimited");
  };

  const quickSourceOptions: Array<{
    value: string;
    label: string;
    count: number;
    disabled?: boolean;
  }> = sourceLocked
    ? [
        {
          value: "local",
          label: t("skills.local"),
          count: sourceCounts.local,
          disabled: true,
        },
      ]
    : [
        {
          value: "all",
          label: t("skills.filter.all"),
          count: sourceCounts.all,
        },
        ...(hasLocalSkills
          ? [
              {
                value: "local",
                label: t("skills.local"),
                count: sourceCounts.local,
              },
            ]
          : []),
        ...(hasPluginSkills
          ? [
              {
                value: "plugins",
                label: t("skills.usage.pluginSkills"),
                count: sourceCounts.plugins,
                disabled: pluginsBlocked,
              },
            ]
          : []),
      ];

  return (
    <div className="mb-3 flex flex-shrink-0 flex-col gap-1.5">
      <div className="flex flex-nowrap items-center gap-2">
        <ManagementListSearch
          value={searchQuery}
          onValueChange={onSearchQueryChange}
          placeholder={t("skills.installedSearchPlaceholder")}
          ariaLabel={t("skills.installedSearchAriaLabel")}
          clearLabel={t("common.clear")}
          className="mb-0 min-w-[110px] flex-1"
          inputClassName="h-8 rounded-lg text-[12.5px]"
        />

        <Popover open={filterOpen} onOpenChange={setFilterOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={t("skills.filter.triggerAriaLabel")}
              aria-expanded={filterOpen}
              className={cn(
                "inline-flex h-8 w-auto shrink-0 items-center justify-between gap-1.5 rounded-lg border border-border-default bg-background px-2.5 text-[12px] font-medium text-foreground shadow-sm transition-colors hover:bg-muted/50 focus-visible:!outline-none focus-visible:border-border-active",
                activeFilterCount > 0 &&
                  "border-blue-500/45 bg-blue-500/[0.08] text-blue-700 hover:bg-blue-500/[0.12] dark:border-blue-400/45 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/20",
              )}
            >
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <SlidersHorizontal
                  className="h-3.5 w-3.5 shrink-0 opacity-75"
                  aria-hidden="true"
                />
                <span className="truncate">{t("skills.filter.trigger")}</span>
                {activeFilterCount > 0 && (
                  <span
                    data-testid="skills-filter-badge"
                    className="inline-flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded-full bg-blue-600 px-1 text-[10.5px] font-semibold leading-none text-white tabular-nums dark:bg-blue-500"
                  >
                    {activeFilterCount}
                  </span>
                )}
              </span>
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 shrink-0 opacity-50 transition-transform duration-150",
                  filterOpen && "rotate-180",
                )}
                aria-hidden="true"
              />
            </button>
          </PopoverTrigger>

          <PopoverContent
            align="end"
            sideOffset={6}
            className="w-[392px] rounded-xl border-border-default p-3 shadow-lg"
          >
            <div className="mb-2.5 flex min-h-[22px] items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-foreground">
                {t("skills.filter.panelTitle")}
              </span>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={onClearFiltersOnly}
                  className="rounded px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:!outline-none focus-visible:bg-muted"
                >
                  {t("skills.filter.resetFilters")}
                </button>
              )}
            </div>

            {/* 启用状态（合并：上排按应用多选 + 下排启用范围分段） */}
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[10.5px] font-semibold text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span>{t("skills.filter.enableSection")}</span>
                {visibleSkillAppIds.length > 0 && (
                  <span className="text-[10px] font-normal opacity-75">
                    {t("skills.filter.multiSelectHint")}
                  </span>
                )}
              </span>
              {isPluginsSource ? (
                <span className="text-[10px] font-normal">
                  {t("skills.filter.pluginUnavailable")}
                </span>
              ) : visibleSkillAppIds.length > 0 ? (
                <button
                  type="button"
                  aria-label={t("skills.filter.appLogicAriaLabel")}
                  aria-pressed={appLogic === "and"}
                  title={t(
                    appLogic === "or"
                      ? "skills.filter.appLogicOrHint"
                      : "skills.filter.appLogicAndHint",
                  )}
                  onClick={() =>
                    onAppLogicChange(appLogic === "or" ? "and" : "or")
                  }
                  className={cn(
                    "inline-flex h-[18px] items-center gap-0.5 rounded-full border px-1.5 text-[10px] font-semibold transition-colors focus-visible:!outline-none focus-visible:ring-1 focus-visible:ring-primary/50",
                    appFilters.length >= 2 || appLogic === "and"
                      ? "border-blue-500/45 bg-blue-500/[0.08] text-blue-700 hover:bg-blue-500/[0.14] dark:border-blue-400/45 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-blue-500/20"
                      : "border-border-default bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <span className="tracking-wide">
                    {appLogic === "and" ? "AND" : "OR"}
                  </span>
                  <ArrowLeftRight
                    className="h-2.5 w-2.5 shrink-0 opacity-75"
                    aria-hidden="true"
                  />
                </button>
              ) : null}
            </div>

            {visibleSkillAppIds.length > 0 && (
              <div
                data-testid="skills-filter-app-row"
                className="mb-2.5 flex flex-wrap gap-1.5"
              >
                {visibleSkillAppIds.map((app) => {
                  const selected = appFilters.includes(app);
                  const count = appCounts[app] ?? 0;
                  const shortLabel = getShortAppLabel(app);
                  return (
                    <button
                      key={app}
                      type="button"
                      aria-pressed={selected}
                      disabled={isPluginsSource}
                      title={APP_ICON_MAP[app].label}
                      onClick={() => onToggleAppFilter(app)}
                      className={cn(
                        "inline-flex h-6 items-center gap-1 rounded-full border px-1.5 text-[11px] font-medium transition-all focus-visible:!outline-none focus-visible:ring-1 focus-visible:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-40",
                        selected
                          ? "border-blue-500/50 bg-blue-500/10 text-blue-700 dark:border-blue-400/50 dark:bg-blue-500/15 dark:text-blue-300"
                          : isEnableRangeMutuallyExclusive
                            ? "border-border-default bg-background text-foreground opacity-55 hover:bg-muted/70 hover:opacity-100"
                            : count === 0
                              ? "border-border-default/75 bg-background text-muted-foreground/75 hover:bg-muted/70 hover:text-foreground"
                              : "border-border-default bg-background text-foreground hover:bg-muted/70",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className="inline-flex shrink-0 items-center [&_svg]:h-3 [&_svg]:w-3"
                      >
                        {APP_ICON_MAP[app].icon}
                      </span>
                      <span>{shortLabel}</span>
                      <span
                        className={cn(
                          "text-[10px] tabular-nums",
                          selected
                            ? "text-blue-600/85 dark:text-blue-300/85"
                            : count === 0
                              ? "text-muted-foreground/50"
                              : "text-muted-foreground",
                        )}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div
              role="group"
              aria-label={t("skills.filter.enableSection")}
              className="grid grid-cols-4 gap-0.5 rounded-lg border border-border-default bg-muted/60 p-0.5"
            >
              {(
                [
                  {
                    value: "all" as const,
                    label: t("skills.filter.unlimited"),
                    count: null,
                  },
                  {
                    value: "allEnabled" as const,
                    label: t("skills.filter.allEnabled"),
                    count: enableCounts.allEnabled,
                  },
                  {
                    value: "partial" as const,
                    label: t("skills.filter.partialEnabled"),
                    count: enableCounts.partial,
                  },
                  {
                    value: "idle" as const,
                    label: t("skills.filter.idle"),
                    count: enableCounts.idle,
                  },
                ] as const
              ).map((item) => {
                const selected = enableFilter === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={selected}
                    disabled={isPluginsSource && item.value !== "all"}
                    onClick={() => onEnableFilterChange(item.value)}
                    className={cn(
                      "inline-flex h-6 items-center justify-center gap-1 whitespace-nowrap rounded-md border border-transparent px-1 text-[11px] font-medium transition-colors focus-visible:!outline-none focus-visible:ring-1 focus-visible:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-40",
                      selected
                        ? "border-blue-500/40 bg-background font-semibold text-blue-700 shadow-sm dark:border-blue-400/40 dark:text-blue-300"
                        : item.count === 0
                          ? "text-muted-foreground/55 hover:text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span>{item.label}</span>
                    {item.count !== null && (
                      <span
                        className={cn(
                          "text-[10px] tabular-nums",
                          item.count === 0 && !selected
                            ? "opacity-60"
                            : "opacity-75",
                        )}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="my-2.5 h-px bg-border/75" />

            {/* 周期调用：不限 | 已调用 | 未调用 */}
            <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-semibold text-muted-foreground">
              <span>{callSectionLabel}</span>
            </div>
            <div
              role="group"
              aria-label={callSectionLabel}
              className="grid grid-cols-3 gap-0.5 rounded-lg border border-border-default bg-muted/60 p-0.5"
            >
              {(
                [
                  {
                    value: "all" as const,
                    label: t("skills.filter.unlimited"),
                    count: null,
                  },
                  {
                    value: "called" as const,
                    label: t("skills.filter.called"),
                    count: callCounts.called,
                  },
                  {
                    value: "uncalled" as const,
                    label: t("skills.filter.uncalled"),
                    count: callCounts.uncalled,
                  },
                ] as const
              ).map((item) => {
                const selected = callFilter === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={selected}
                    disabled={isPluginsSource && item.value !== "all"}
                    onClick={() => onCallFilterChange(item.value)}
                    className={cn(
                      "inline-flex h-6 items-center justify-center gap-1 whitespace-nowrap rounded-md border border-transparent px-1.5 text-[11px] font-medium transition-colors focus-visible:!outline-none focus-visible:ring-1 focus-visible:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-40",
                      selected
                        ? "border-blue-500/40 bg-background font-semibold text-blue-700 shadow-sm dark:border-blue-400/40 dark:text-blue-300"
                        : item.count === 0
                          ? "text-muted-foreground/55 hover:text-foreground"
                          : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span>{item.label}</span>
                    {item.count !== null && (
                      <span
                        className={cn(
                          "text-[10px] tabular-nums",
                          item.count === 0 && !selected
                            ? "opacity-60"
                            : "opacity-75",
                        )}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {showPinFilter && onPinFilterChange && pinCounts && (
              <>
                <div className="my-2.5 h-px bg-border/75" />

                {/* 置顶状态：不限 | 已置顶 | 未置顶 */}
                <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-semibold text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Pin className="h-3 w-3 opacity-75" aria-hidden="true" />
                    <span>{t("skills.filter.pinSection")}</span>
                  </span>
                </div>
                <div
                  role="group"
                  aria-label={t("skills.filter.pinSection")}
                  className="grid grid-cols-3 gap-0.5 rounded-lg border border-border-default bg-muted/60 p-0.5"
                >
                  {(
                    [
                      {
                        value: "all" as const,
                        label: t("skills.filter.unlimited"),
                        count: null,
                      },
                      {
                        value: "pinned" as const,
                        label: t("skills.filter.pinned"),
                        count: pinCounts.pinned,
                      },
                      {
                        value: "unpinned" as const,
                        label: t("skills.filter.unpinned"),
                        count: pinCounts.unpinned,
                      },
                    ] as const
                  ).map((item) => {
                    const selected = activePinFilter === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        aria-pressed={selected}
                        disabled={isPluginsSource && item.value !== "all"}
                        onClick={() => onPinFilterChange(item.value)}
                        className={cn(
                          "inline-flex h-6 items-center justify-center gap-1 whitespace-nowrap rounded-md border border-transparent px-1.5 text-[11px] font-medium transition-colors focus-visible:!outline-none focus-visible:ring-1 focus-visible:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-40",
                          selected
                            ? "border-blue-500/40 bg-background font-semibold text-blue-700 shadow-sm dark:border-blue-400/40 dark:text-blue-300"
                            : item.count === 0
                              ? "text-muted-foreground/55 hover:text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <span>{item.label}</span>
                        {item.count !== null && (
                          <span
                            className={cn(
                              "text-[10px] tabular-nums",
                              item.count === 0 && !selected
                                ? "opacity-60"
                                : "opacity-75",
                            )}
                          >
                            {item.count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <div className="my-2.5 h-px bg-border/75" />
            <div className="mb-1.5 flex items-center justify-between text-[10.5px] font-semibold text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span>{t("skills.filter.sourceSection")}</span>
                {!sourceLocked && (
                  <span className="text-[10px] font-normal opacity-75">
                    {t("skills.filter.multiSelectHint")}
                  </span>
                )}
              </span>
              {!sourceLocked && repoSources.length > 0 && (
                <span className="text-[10px] font-normal opacity-75">
                  {t("skills.filter.sourceHint")}
                </span>
              )}
            </div>
            <div role="listbox" aria-label={t("skills.filter.repo")}>
              <div className="flex flex-wrap gap-1">
                {quickSourceOptions.map((option) => {
                  const selected =
                    option.value === "all"
                      ? sourceFilters.length === 0
                      : sourceFilters.includes(option.value);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      disabled={option.disabled}
                      onClick={() => onToggleSourceFilter(option.value)}
                      className={cn(
                        "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors focus-visible:!outline-none focus-visible:ring-1 focus-visible:ring-primary/50 disabled:cursor-not-allowed disabled:opacity-40",
                        selected
                          ? "border-blue-500/50 bg-blue-500/10 text-blue-700 dark:border-blue-400/50 dark:bg-blue-500/15 dark:text-blue-300"
                          : option.count === 0
                            ? "border-border-default/75 bg-background text-muted-foreground/75 hover:bg-muted/70 hover:text-foreground"
                            : "border-border-default bg-background text-foreground hover:bg-muted/70",
                      )}
                    >
                      <span>{option.label}</span>
                      <span
                        className={cn(
                          "text-[10px] tabular-nums",
                          selected
                            ? "text-blue-600/85 dark:text-blue-300/85"
                            : option.count === 0
                              ? "text-muted-foreground/50"
                              : "text-muted-foreground",
                        )}
                      >
                        {option.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {!sourceLocked && repoSources.length > 0 && (
                <div className="mt-1.5 max-h-[144px] space-y-0.5 overflow-y-auto pr-0.5">
                  {repoSources.map((repo) => {
                    const selected = sourceFilters.includes(repo);
                    const count = sourceCounts.repos[repo] ?? 0;
                    const repoOwner = getRepoOwner(repo);
                    return (
                      <button
                        key={repo}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        title={repo}
                        onClick={() => onToggleSourceFilter(repo)}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11.5px] transition-colors focus-visible:!outline-none focus-visible:bg-accent",
                          selected
                            ? "bg-blue-500/10 font-medium text-blue-700 dark:bg-blue-500/15 dark:text-blue-300"
                            : count === 0
                              ? "text-muted-foreground/70 hover:bg-accent/80 hover:text-popover-foreground"
                              : "text-popover-foreground hover:bg-accent/80",
                        )}
                      >
                        <span className="inline-flex min-w-0 flex-1 items-center gap-2">
                          <RepoAvatar owner={repoOwner} name={repo} size="xs" />
                          <span className="truncate">{repo}</span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1.5">
                          {selected && (
                            <Check
                              className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400"
                              aria-hidden="true"
                            />
                          )}
                          <span
                            className={cn(
                              "text-[11px] tabular-nums",
                              selected
                                ? "text-blue-600/85 dark:text-blue-300/85"
                                : count === 0
                                  ? "text-muted-foreground/50"
                                  : "text-muted-foreground",
                            )}
                          >
                            {count}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </PopoverContent>
        </Popover>

        <Select value={sortOrder} onValueChange={onSortOrderChange}>
          <SelectTrigger
            aria-label={t("skills.usage.sort")}
            className="h-8 w-auto max-w-[180px] shrink-0 gap-1.5 rounded-lg px-2.5 text-[12px] font-medium focus-visible:!outline-none focus-visible:border-border-active"
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <ArrowUpDown
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground/75"
                aria-hidden="true"
              />
              <span className="truncate">
                <SelectValue />
              </span>
            </span>
          </SelectTrigger>
          <SelectContent
            align="end"
            className="w-[164px] rounded-xl p-1 shadow-lg"
          >
            <SelectItem
              value="name"
              className="rounded-md py-1.5 text-[12.5px]"
            >
              {t("skills.usage.sortName")}
            </SelectItem>
            <SelectItem
              value="nameDesc"
              className="rounded-md py-1.5 text-[12.5px]"
            >
              {t("skills.usage.sortNameDesc")}
            </SelectItem>
            <SelectItem
              value="usage"
              className="rounded-md py-1.5 text-[12.5px]"
            >
              {usageMode === "tokens"
                ? t("skills.usage.sortTokens", "Token 消耗")
                : t("skills.usage.sortUsage")}
            </SelectItem>
            <SelectItem
              value="lastUsed"
              className="rounded-md py-1.5 text-[12.5px]"
            >
              {t("skills.usage.sortLastUsed")}
            </SelectItem>
            <SelectItem
              value="installedAt"
              className="rounded-md py-1.5 text-[12.5px]"
            >
              {t("skills.usage.sortInstalledAt")}
            </SelectItem>
          </SelectContent>
        </Select>

        <div
          className="inline-flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-border-default bg-muted/50 p-0.5"
          role="group"
          aria-label={t("skills.usage.modeSwitch")}
        >
          <button
            type="button"
            aria-pressed={usageMode === "count"}
            onClick={() => onUsageModeChange("count")}
            className={cn(
              "flex h-full items-center justify-center whitespace-nowrap rounded-md px-2.5 text-xs transition-colors",
              usageMode === "count"
                ? "bg-blue-50 font-semibold text-blue-700 ring-1 ring-inset ring-blue-200 dark:bg-blue-500/15 dark:text-blue-300 dark:ring-blue-500/30"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t("skills.usage.modeCount", "频次")}
          </button>
          <button
            type="button"
            aria-pressed={usageMode === "tokens"}
            onClick={() => onUsageModeChange("tokens")}
            className={cn(
              "flex h-full items-center justify-center gap-1 whitespace-nowrap rounded-md px-2.5 text-xs transition-colors",
              usageMode === "tokens"
                ? "bg-purple-50 font-semibold text-purple-700 ring-1 ring-inset ring-purple-200 dark:bg-purple-500/15 dark:text-purple-300 dark:ring-purple-500/30"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Zap
              className={cn(
                "h-3 w-3 shrink-0",
                usageMode === "tokens"
                  ? "text-purple-600 dark:text-purple-300"
                  : "text-muted-foreground",
              )}
              aria-hidden="true"
            />
            <span>{t("skills.usage.modeTokens", "Token")}</span>
          </button>
        </div>
        {trailingSlot}
      </div>

      {(hasActiveFilterOrSearch || sourceLocked) && (
        <div
          data-testid="skills-active-filter-strip"
          className="flex min-h-[26px] items-center justify-between gap-2 px-0.5 text-xs"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="whitespace-nowrap text-[11.5px] text-muted-foreground tabular-nums">
              {t("skills.filter.showingCount", {
                shown: shownCount,
                total: totalCount,
              })}
            </span>

            {enableFilter !== "all" && (
              <span
                title={getEnableDisplayLabel(enableFilter)}
                className="inline-flex h-6 max-w-[160px] items-center gap-1 rounded-full border border-blue-500/30 bg-blue-500/[0.08] pl-2.5 pr-1 text-[11.5px] font-medium text-foreground dark:border-blue-400/30 dark:bg-blue-500/15"
              >
                <span className="truncate">
                  {getEnableDisplayLabel(enableFilter)}
                </span>
                <button
                  type="button"
                  onClick={() => onEnableFilterChange("all")}
                  aria-label={t("skills.filter.removeChip", {
                    label: getEnableDisplayLabel(enableFilter),
                  })}
                  className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-blue-500/20 hover:text-foreground"
                >
                  <X className="h-2.5 w-2.5" aria-hidden="true" />
                </button>
              </span>
            )}

            {callFilter !== "all" && (
              <span
                title={getCallDisplayLabel(callFilter)}
                className="inline-flex h-6 max-w-[180px] items-center gap-1 rounded-full border border-blue-500/30 bg-blue-500/[0.08] pl-2.5 pr-1 text-[11.5px] font-medium text-foreground dark:border-blue-400/30 dark:bg-blue-500/15"
              >
                <span className="truncate">
                  {getCallDisplayLabel(callFilter)}
                </span>
                <button
                  type="button"
                  onClick={() => onCallFilterChange("all")}
                  aria-label={t("skills.filter.removeChip", {
                    label: getCallDisplayLabel(callFilter),
                  })}
                  className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-blue-500/20 hover:text-foreground"
                >
                  <X className="h-2.5 w-2.5" aria-hidden="true" />
                </button>
              </span>
            )}

            {activePinFilter !== "all" && onPinFilterChange && (
              <span
                title={getPinDisplayLabel(activePinFilter)}
                className="inline-flex h-6 max-w-[180px] items-center gap-1 rounded-full border border-blue-500/30 bg-blue-500/[0.08] pl-2 pr-1 text-[11.5px] font-medium text-foreground dark:border-blue-400/30 dark:bg-blue-500/15"
              >
                <Pin
                  className="h-3 w-3 shrink-0 opacity-75"
                  aria-hidden="true"
                />
                <span className="truncate">
                  {getPinDisplayLabel(activePinFilter)}
                </span>
                <button
                  type="button"
                  onClick={() => onPinFilterChange("all")}
                  aria-label={t("skills.filter.removeChip", {
                    label: getPinDisplayLabel(activePinFilter),
                  })}
                  className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-blue-500/20 hover:text-foreground"
                >
                  <X className="h-2.5 w-2.5" aria-hidden="true" />
                </button>
              </span>
            )}

            {sourceFilters.map((src) => (
              <span
                key={src}
                title={`${t("skills.filter.chipSource")}: ${getSourceDisplayLabel(src)}`}
                className="inline-flex h-6 max-w-[220px] items-center gap-1 rounded-full border border-blue-500/30 bg-blue-500/[0.08] pl-2 pr-1 text-[11.5px] text-foreground dark:border-blue-400/30 dark:bg-blue-500/15"
              >
                <span className="shrink-0 text-muted-foreground">
                  {t("skills.filter.chipSource")}:
                </span>
                {getRepoOwner(src) && (
                  <RepoAvatar
                    owner={getRepoOwner(src)}
                    name={src}
                    size="xs"
                    className="h-3.5 w-3.5 rounded-full"
                  />
                )}
                <span className="truncate font-medium">
                  {getSourceDisplayLabel(src)}
                </span>
                {sourceLocked ? (
                  <Lock
                    className="mx-0.5 h-3 w-3 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => onToggleSourceFilter(src)}
                    aria-label={t("skills.filter.removeChip", {
                      label: getSourceDisplayLabel(src),
                    })}
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-blue-500/20 hover:text-foreground"
                  >
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                  </button>
                )}
              </span>
            ))}

            {appFilters.length === 1 &&
              (() => {
                const app = appFilters[0];
                return (
                  <span
                    data-testid={`skills-app-chip-${app}`}
                    title={t("skills.filter.enabledInApp", {
                      app: APP_ICON_MAP[app].label,
                    })}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-full border pl-1.5 pr-1 transition-colors",
                      APP_ICON_CHIP_CLASSES[app] ??
                        "border-border-default bg-muted/60 text-foreground",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className="inline-flex shrink-0 items-center"
                    >
                      {APP_ICON_MAP[app].icon}
                    </span>
                    <button
                      type="button"
                      onClick={() => onToggleAppFilter(app)}
                      aria-label={t("skills.filter.removeChip", {
                        label: getShortAppLabel(app),
                      })}
                      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full opacity-65 transition-all hover:bg-foreground/10 hover:opacity-100"
                    >
                      <X className="h-2.5 w-2.5" aria-hidden="true" />
                    </button>
                  </span>
                );
              })()}

            {appFilters.length >= 2 && (
              <span
                data-testid="skills-app-cluster"
                className="inline-flex h-6 items-center gap-0.5 rounded-full border border-blue-500/35 bg-blue-500/[0.08] pl-1 pr-0.5 dark:border-blue-400/35 dark:bg-blue-500/15"
              >
                {appFilters.map((app, index) => (
                  <React.Fragment key={app}>
                    {index > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onAppLogicChange(appLogic === "or" ? "and" : "or")
                        }
                        title={t(
                          appLogic === "or"
                            ? "skills.filter.switchToAnd"
                            : "skills.filter.switchToOr",
                        )}
                        aria-label={t(
                          appLogic === "or"
                            ? "skills.filter.switchToAnd"
                            : "skills.filter.switchToOr",
                        )}
                        className={cn(
                          "inline-flex h-[18px] items-center justify-center rounded-full px-1 text-[10.5px] font-semibold transition-colors",
                          appLogic === "and"
                            ? "text-blue-700 hover:bg-blue-500/15 dark:text-blue-300"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        {appLogic === "and"
                          ? t("skills.filter.appLogicAnd")
                          : t("skills.filter.appLogicOr")}
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid={`skills-app-chip-${app}`}
                      onClick={() => onToggleAppFilter(app)}
                      title={t("skills.filter.removeChip", {
                        label: APP_ICON_MAP[app].label,
                      })}
                      aria-label={t("skills.filter.removeChip", {
                        label: getShortAppLabel(app),
                      })}
                      className="group/app relative inline-flex h-[18px] w-5 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-red-500/15 focus-visible:!outline-none focus-visible:ring-1 focus-visible:ring-red-500/50"
                    >
                      <span
                        aria-hidden="true"
                        className="inline-flex items-center transition-all duration-150 group-hover/app:scale-75 group-hover/app:opacity-0 group-focus-visible/app:scale-75 group-focus-visible/app:opacity-0 [&_svg]:h-3 [&_svg]:w-3"
                      >
                        {APP_ICON_MAP[app].icon}
                      </span>
                      <X
                        aria-hidden="true"
                        className="absolute h-2.5 w-2.5 scale-75 text-red-600 opacity-0 transition-all duration-150 group-hover/app:scale-100 group-hover/app:opacity-100 group-focus-visible/app:scale-100 group-focus-visible/app:opacity-100 dark:text-red-400"
                      />
                    </button>
                  </React.Fragment>
                ))}
                <span
                  aria-hidden="true"
                  className="mx-0.5 h-3 w-px shrink-0 bg-blue-500/25 dark:bg-blue-400/25"
                />
                <button
                  type="button"
                  onClick={onClearAppFilters}
                  title={t("skills.filter.clearAppGroup")}
                  aria-label={t("skills.filter.clearAppGroup")}
                  className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-red-500/15 hover:text-red-600 focus-visible:!outline-none focus-visible:ring-1 focus-visible:ring-red-500/50 dark:hover:text-red-400"
                >
                  <X className="h-2.5 w-2.5" aria-hidden="true" />
                </button>
              </span>
            )}
          </div>

          {hasActiveFilterOrSearch && (
            <button
              type="button"
              onClick={onClearAll}
              className="shrink-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {t("skills.filter.clearAll")}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
