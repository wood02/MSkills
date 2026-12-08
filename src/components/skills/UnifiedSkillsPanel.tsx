import React, { useMemo, useState } from "react";
import { useIsMutating } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ArrowLeftRight,
  Sparkles,
  Search,
  Download,
  PanelRightOpen,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Portal as TooltipPortal } from "@radix-ui/react-tooltip";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  type ImportSkillSelection,
  type SkillBackupEntry,
  useDeleteSkillBackup,
  useInstalledSkills,
  useSkillUsage,
  useSkillUsageWeekMode,
  usePluginStates,
  useTogglePlugin,
  useSkillBackups,
  useRestoreSkillBackup,
  useBulkToggleSkillApp,
  useToggleSkillApp,
  useUninstallSkill,
  useScanUnmanagedSkills,
  useImportSkillsFromApps,
  useCreateLocalSkill,
  useInstallSkillsFromZip,
  useCheckSkillUpdates,
  useUpdateSkill,
  type InstalledSkill,
  type SkillUpdateInfo,
} from "@/hooks/useSkills";
import { useViewState } from "@/hooks/useViewState";
import type { AppId } from "@/lib/api/types";
import type { VisibleApps } from "@/types";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { skillsApi } from "@/lib/api";
import { DeployToProjectDialog } from "@/components/projects/DeployToProjectDialog";
import { toast } from "sonner";
import { APP_ICON_MAP, SKILLS_APP_IDS } from "@/config/appConfig";
import { AppCountBar } from "@/components/common/AppCountBar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SkillDocumentPanel } from "./SkillDocumentPanel";
import {
  SkillsFilterToolbar,
  type SkillAppLogic,
  type SkillCallFilter,
  type SkillEnableFilter,
  type SkillPinFilter,
} from "./SkillsFilterToolbar";
import type {
  SkillUsageRange,
  SkillUsageSnapshot,
  SkillUsageSummary,
} from "@/lib/api/skills";
import { skillUsageColor, skillUsageTotals } from "@/lib/skillUsage";
import { InstalledSkillListItem } from "./InstalledSkillListItem";
import { PluginSkillsSection } from "./PluginSkillsSection";
import { SkillUpdateNoticeBanner } from "./SkillUpdateNoticeBanner";
import { CreateSkillDialog } from "./CreateSkillDialog";
import { ImportSkillsDialog } from "./ImportSkillsDialog";
import { RestoreSkillsDialog } from "./RestoreSkillsDialog";
import { ShareSelectionBar } from "@/components/share/ShareSelectionBar";
import {
  isLocalShareSkill,
  useShareBasket,
} from "@/contexts/ShareBasketContext";
import { isShareableSkill } from "@/utils/shareLink";
import {
  useBulkToggleSkillRouterFoldAppMutation,
  useSkillRouterStateQuery,
  useToggleSkillRouterFoldAppMutation,
  useToggleSkillRouterHybridPinMutation,
} from "@/lib/query/skillRoutes";
import { useSettingsQuery } from "@/lib/query";
import type { SkillApps } from "@/lib/api/skills";
import { SkillRouterTreeSidebar } from "./SkillRouterTreeSidebar";

const EMPTY_SKILL_APPS: SkillApps = {
  claude: false,
  codex: false,
  gemini: false,
  antigravity: false,
  grokbuild: false,
  opencode: false,
  openclaw: false,
  hermes: false,
  pi: false,
  mcode: false,
  dsh: false,
};

const IMPORT_SKILLS_APP_IDS = SKILLS_APP_IDS.filter((app) => app !== "pi");

const getSkillSource = (skill: InstalledSkill) =>
  skill.repoOwner && skill.repoName
    ? `${skill.repoOwner}/${skill.repoName}`
    : "local";

const getSkillShortDir = (skill: InstalledSkill) =>
  skill.directory.split(/[\\/]/).pop() ?? "";

const matchesSkillQuery = (skill: InstalledSkill, query: string): boolean => {
  if (!query) return true;
  const searchableValues = [
    skill.name,
    skill.id,
    skill.description,
    skill.directory,
    skill.repoOwner,
    skill.repoName,
    skill.repoOwner && skill.repoName
      ? `${skill.repoOwner}/${skill.repoName}`
      : undefined,
  ];
  return searchableValues.some((value) =>
    value?.toLocaleLowerCase().includes(query),
  );
};

const matchesSkillEnable = (
  skill: InstalledSkill,
  enableFilter: SkillEnableFilter,
  visibleAppIds: AppId[],
): boolean => {
  if (enableFilter === "all") return true;
  const scope = visibleAppIds.length > 0 ? visibleAppIds : SKILLS_APP_IDS;
  const enabledCount = scope.filter((app) => Boolean(skill.apps[app])).length;
  if (enableFilter === "allEnabled") {
    return scope.length > 0 && enabledCount === scope.length;
  }
  if (enableFilter === "partial") {
    return enabledCount > 0 && enabledCount < scope.length;
  }
  return enabledCount === 0;
};

const matchesSkillCall = (
  skill: InstalledSkill,
  callFilter: SkillCallFilter,
  usageRecords: Map<string, SkillUsageSummary[]>,
): boolean => {
  if (callFilter === "all") return true;
  const rows = usageRecords.get(getSkillShortDir(skill)) ?? [];
  const totalCalls = rows.reduce((sum, row) => sum + row.count, 0);
  return callFilter === "called" ? totalCalls > 0 : totalCalls === 0;
};

const matchesSkillPin = (
  skill: InstalledSkill,
  pinFilter: SkillPinFilter,
  pinnedSkillIdSet: Set<string>,
): boolean => {
  if (pinFilter === "all") return true;
  const isPinned = pinnedSkillIdSet.has(skill.id);
  return pinFilter === "pinned" ? isPinned : !isPinned;
};

interface UnifiedSkillsPanelProps {
  onOpenDiscovery: () => void;
  currentApp: AppId;
  visibleApps?: VisibleApps;
  onInteractionBlockedChange?: (blocked: boolean) => void;
  onNavigationBlockedChange?: (blocked: boolean) => void;
  onCheckUpdatesStateChange?: (state: SkillsCheckUpdatesState) => void;
  onUpdateNoticeVisibleChange?: (visible: boolean) => void;
}

export interface SkillsCheckUpdatesState {
  isChecking: boolean;
  hasSkills: boolean;
}

export interface UnifiedSkillsPanelHandle {
  openDiscovery: () => void;
  openImport: () => void;
  openCreate: () => void;
  openInstallFromZip: () => void;
  openRestoreFromBackup: () => void;
  checkUpdates: () => void;
}

function groupUsageRecords(records: SkillUsageSummary[] = []) {
  const grouped = new Map<string, SkillUsageSummary[]>();
  for (const record of records) {
    const rows = grouped.get(record.skillName) ?? [];
    rows.push(record);
    rows.sort((a, b) => a.app.localeCompare(b.app));
    grouped.set(record.skillName, rows);
  }
  return grouped;
}

const UnifiedSkillsPanel = React.forwardRef<
  UnifiedSkillsPanelHandle,
  UnifiedSkillsPanelProps
>((props, ref) => {
  const {
    onOpenDiscovery,
    currentApp,
    visibleApps,
    onInteractionBlockedChange,
    onNavigationBlockedChange,
    onCheckUpdatesStateChange,
    onUpdateNoticeVisibleChange,
  } = props;
  const { t } = useTranslation();
  const shareBasket = useShareBasket();
  const { isLocalShare } = shareBasket;
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    variant?: "destructive" | "info";
    checkboxLabel?: string;
    checkboxDefaultChecked?: boolean;
    onConfirm: (checkboxChecked?: boolean) => void;
  } | null>(null);
  const [deployProjectSkillIds, setDeployProjectSkillIds] = useState<
    string[] | null
  >(null);
  const uninstallPreviewSeqRef = React.useRef(0);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);
  const [previewSkill, setPreviewSkill] = useState<InstalledSkill | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [editPreview, setEditPreview] = useState(false);
  const [searchQuery, setSearchQuery] = useViewState("skills.search", "");
  const [expandedPlugins, setExpandedPlugins] = useState<Set<string>>(
    () => new Set(),
  );
  // [] = all, else subset of "local" | "plugins" | "owner/repo"
  const [sourceFilters, setSourceFilters] = useViewState<string[]>(
    "skills.sources",
    [],
  );
  // "all" | "allEnabled" | "partial" | "idle"
  const [enableFilter, setEnableFilter] = useViewState<SkillEnableFilter>(
    "skills.enableFilter",
    "all",
  );
  // "all" | "called" | "uncalled"
  const [callFilter, setCallFilter] = useViewState<SkillCallFilter>(
    "skills.callFilter",
    "all",
  );
  // "all" | "pinned" | "unpinned" (routing / hybrid mode only)
  const [pinFilter, setPinFilter] = useViewState<SkillPinFilter>(
    "skills.pinFilter",
    "all",
  );
  const [appFilters, setAppFilters] = useViewState<AppId[]>(
    "skills.appFilters",
    [],
  );
  const [appLogic, setAppLogic] = useViewState<SkillAppLogic>(
    "skills.appLogic",
    "or",
  );
  const [sortOrder, setSortOrder] = useViewState("skills.sort", "usage");
  const [usageRange, setUsageRange] = useViewState<SkillUsageRange>(
    "skills.usageRange",
    "day",
  );
  const [usageMode, setUsageMode] = useViewState<"count" | "tokens">(
    "skills.usageMode",
    "count",
  );
  const { weekMode, toggleWeekMode } = useSkillUsageWeekMode();
  const weekLabelKey =
    weekMode === "calendar_week"
      ? "skills.usage.calendarWeek"
      : "skills.usage.week";
  const usage = useSkillUsage(weekMode);
  const handleToggleWeekMode = async () => {
    try {
      const nextMode = await toggleWeekMode();
      setUsageRange("week");
      toast.success(
        t("skills.usage.weekModeSwitched", {
          mode: t(
            nextMode === "calendar_week"
              ? "skills.usage.calendarWeek"
              : "skills.usage.week",
          ),
        }),
      );
    } catch (error) {
      toast.error(t("skills.usage.weekModeSaveFailed"), {
        description: String(error),
      });
    }
  };
  const pluginStates = usePluginStates();
  const togglePlugin = useTogglePlugin();
  const usageSnapshot = usage.data?.snapshots?.[usageRange];
  const usageError = usage.isError || !!usage.data?.status.error;
  const [writePending, setWritePending] = useState(false);
  const writeLockRef = React.useRef(false);
  const checkUpdatesLockRef = React.useRef(false);

  const { data: rawSkills, isLoading } = useInstalledSkills();
  const { data: routerState } = useSkillRouterStateQuery();
  const deliveryMode = routerState?.deliveryMode ?? "main";
  const routingMode =
    !isLocalShare && (deliveryMode === "router" || deliveryMode === "hybrid");
  const hybridMode = !isLocalShare && deliveryMode === "hybrid";
  const pinnedSkillIdSet = useMemo(
    () => new Set(routerState?.hybridPinnedSkillIds ?? []),
    [routerState?.hybridPinnedSkillIds],
  );
  const { data: appSettings } = useSettingsQuery();
  const [treeCollapsed, setTreeCollapsed] = useState(false);
  const canShowTree =
    !isLocalShare &&
    (routingMode || Boolean(appSettings?.skillFlatModeTreeView));
  const treeOpen = canShowTree && !treeCollapsed;
  const toggleFoldMutation = useToggleSkillRouterFoldAppMutation();
  const toggleHybridPinMutation = useToggleSkillRouterHybridPinMutation();
  const bulkToggleFoldMutation = useBulkToggleSkillRouterFoldAppMutation();
  const skills = useMemo(() => {
    if (!rawSkills || !routingMode) return rawSkills;
    const foldApps = routerState?.foldApps ?? {};
    return rawSkills.map((skill) => ({
      ...skill,
      apps: foldApps[skill.id] ?? EMPTY_SKILL_APPS,
    }));
  }, [rawSkills, routingMode, routerState?.foldApps]);
  const {
    data: skillBackups = [],
    refetch: refetchSkillBackups,
    isFetching: isFetchingSkillBackups,
  } = useSkillBackups();
  const deleteBackupMutation = useDeleteSkillBackup();
  const toggleAppMutation = useToggleSkillApp();
  const bulkToggleAppMutation = useBulkToggleSkillApp();
  const uninstallMutation = useUninstallSkill();
  const restoreBackupMutation = useRestoreSkillBackup();
  // enabled: true —— 进入 Skill 页面时自动静默扫描一次（绿点提示来源）
  const { data: unmanagedSkills, refetch: scanUnmanaged } =
    useScanUnmanagedSkills({ enabled: true });
  const importMutation = useImportSkillsFromApps();
  const createMutation = useCreateLocalSkill();
  const installFromZipMutation = useInstallSkillsFromZip();
  const { data: skillUpdates, refetch: checkUpdates } = useCheckSkillUpdates();
  // 只有手动检查才锁界面；App 启动/定时的后台检查共用同一查询，不能拿 isFetching 判断
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const updateSkillMutation = useUpdateSkill();
  const [isUpdatingAll, setIsUpdatingAll] = useState(false);
  const [onlyUpdatableFilter, setOnlyUpdatableFilter] = useState(false);
  const [updateChipsExpanded, setUpdateChipsExpanded] = useState(false);
  const [updateNoticeDismissed, setUpdateNoticeDismissed] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const baseVisibleSkillAppIds = visibleApps
    ? SKILLS_APP_IDS.filter((app) =>
        app === "claude"
          ? visibleApps.claude || visibleApps["claude-desktop"]
          : visibleApps[app],
      )
    : currentApp === "pi"
      ? SKILLS_APP_IDS
      : IMPORT_SKILLS_APP_IDS;
  const visibleSkillAppIds = useMemo(() => {
    if (!routingMode) return baseVisibleSkillAppIds;
    const supportedSet = new Set<AppId>(
      routerState?.supportedFoldApps ?? IMPORT_SKILLS_APP_IDS,
    );
    return baseVisibleSkillAppIds.filter((app) => supportedSet.has(app));
  }, [baseVisibleSkillAppIds, routingMode, routerState?.supportedFoldApps]);

  const skillsWritePending =
    useIsMutating({ mutationKey: ["skills", "write"] }) > 0;
  const mutationPending =
    skillsWritePending ||
    deleteBackupMutation.isPending ||
    toggleAppMutation.isPending ||
    bulkToggleAppMutation.isPending ||
    toggleFoldMutation.isPending ||
    bulkToggleFoldMutation.isPending ||
    uninstallMutation.isPending ||
    restoreBackupMutation.isPending ||
    importMutation.isPending ||
    createMutation.isPending ||
    installFromZipMutation.isPending ||
    updateSkillMutation.isPending ||
    isUpdatingAll;
  const dialogOpen =
    importDialogOpen ||
    createDialogOpen ||
    restoreDialogOpen ||
    confirmDialog !== null ||
    previewSkill !== null;
  const navigationBlocked = writePending || mutationPending || dialogOpen;
  const interactionBlocked = navigationBlocked || isCheckingUpdates;

  React.useEffect(() => {
    onInteractionBlockedChange?.(interactionBlocked);
  }, [interactionBlocked, onInteractionBlockedChange]);

  React.useEffect(() => {
    onNavigationBlockedChange?.(navigationBlocked);
  }, [navigationBlocked, onNavigationBlockedChange]);

  React.useEffect(
    () => () => {
      onInteractionBlockedChange?.(false);
      onNavigationBlockedChange?.(false);
    },
    [onInteractionBlockedChange, onNavigationBlockedChange],
  );

  const hasSkills = (skills?.length ?? 0) > 0;

  React.useEffect(() => {
    onCheckUpdatesStateChange?.({
      isChecking: isCheckingUpdates,
      hasSkills,
    });
  }, [hasSkills, isCheckingUpdates, onCheckUpdatesStateChange]);

  React.useEffect(
    () => () =>
      onCheckUpdatesStateChange?.({ isChecking: false, hasSkills: false }),
    [onCheckUpdatesStateChange],
  );

  const beginWrite = (allowOpenDialog = false) => {
    if (
      checkUpdatesLockRef.current ||
      isCheckingUpdates ||
      writeLockRef.current ||
      mutationPending ||
      (!allowOpenDialog && dialogOpen)
    ) {
      return false;
    }
    writeLockRef.current = true;
    setWritePending(true);
    return true;
  };

  const endWrite = () => {
    writeLockRef.current = false;
    setWritePending(false);
  };

  const applicableSkillUpdates = useMemo(() => {
    const installedIds = new Set((skills ?? []).map((skill) => skill.id));
    return (skillUpdates ?? []).filter((update) => installedIds.has(update.id));
  }, [skillUpdates, skills]);

  const updatesMap = useMemo(() => {
    const map: Record<string, SkillUpdateInfo> = {};
    for (const update of applicableSkillUpdates) {
      map[update.id] = update;
    }
    return map;
  }, [applicableSkillUpdates]);

  const activeOnlyUpdatable =
    !isLocalShare && onlyUpdatableFilter && applicableSkillUpdates.length > 0;

  const showUpdateSlot =
    applicableSkillUpdates.length > 0 &&
    (!updateNoticeDismissed || isUpdatingAll);

  React.useEffect(() => {
    onUpdateNoticeVisibleChange?.(showUpdateSlot);
  }, [showUpdateSlot, onUpdateNoticeVisibleChange]);

  React.useEffect(
    () => () => onUpdateNoticeVisibleChange?.(false),
    [onUpdateNoticeVisibleChange],
  );

  const repoSources = useMemo(
    () =>
      [
        ...new Set(
          (skills ?? []).map(getSkillSource).filter((s) => s !== "local"),
        ),
      ].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })),
    [skills],
  );
  const hasLocalSkills = (skills ?? []).some(
    (skill) => getSkillSource(skill) === "local",
  );
  const sourceSkills = useMemo(
    () => (isLocalShare ? skills?.filter(isLocalShareSkill) : skills),
    [isLocalShare, skills],
  );
  // Plugin Skills come back from the backend as `plugin:skill`; they have no group.
  const allPluginSkillNames = useMemo(() => {
    const names = new Set<string>();
    for (const snapshot of Object.values(usage.data?.snapshots ?? {})) {
      for (const name of [
        ...Object.keys(snapshot.pluginSkills ?? {}),
        ...snapshot.records.map((record) => record.skillName),
      ]) {
        if (name.includes(":")) names.add(name);
      }
    }
    return names;
  }, [usage.data?.snapshots]);
  // 选中的仓库被卸载干净后自动剔除无效项，避免列表莫名为空
  const activeSourceFilters = useMemo(() => {
    if (isLocalShare) return ["local"];
    return sourceFilters.filter((source) => {
      if (source === "plugins") return allPluginSkillNames.size > 0;
      if (source === "local") return hasLocalSkills;
      return repoSources.includes(source);
    });
  }, [
    isLocalShare,
    sourceFilters,
    allPluginSkillNames.size,
    hasLocalSkills,
    repoSources,
  ]);
  const activeRegularSources = useMemo(
    () => activeSourceFilters.filter((source) => source !== "plugins"),
    [activeSourceFilters],
  );
  const isOnlyPluginsSource =
    activeSourceFilters.length === 1 && activeSourceFilters[0] === "plugins";

  const activeEnableFilter: SkillEnableFilter =
    enableFilter === "allEnabled" ||
    enableFilter === "partial" ||
    enableFilter === "idle"
      ? enableFilter
      : "all";

  const activeCallFilter: SkillCallFilter =
    callFilter === "called" || callFilter === "uncalled" ? callFilter : "all";

  const activePinFilter: SkillPinFilter =
    hybridMode && (pinFilter === "pinned" || pinFilter === "unpinned")
      ? pinFilter
      : "all";

  const activeAppFilters: AppId[] = useMemo(
    () =>
      activeEnableFilter === "idle" || activeEnableFilter === "allEnabled"
        ? []
        : appFilters.filter((app) => visibleSkillAppIds.includes(app)),
    [activeEnableFilter, appFilters, visibleSkillAppIds],
  );
  const activeAppLogic: SkillAppLogic = appLogic === "and" ? "and" : "or";

  const handleToggleSourceFilter = (source: string) => {
    if (isLocalShare) return;
    if (source === "all") {
      setSourceFilters([]);
      return;
    }
    const exists = activeSourceFilters.includes(source);
    const next = exists
      ? activeSourceFilters.filter((item) => item !== source)
      : [...activeSourceFilters, source];
    setSourceFilters(next);
    if (next.length === 1 && next[0] === "plugins") {
      setEnableFilter("all");
      setCallFilter("all");
      setAppFilters([]);
    }
  };

  const stripPluginsSource = () => {
    if (!isLocalShare && sourceFilters.includes("plugins")) {
      setSourceFilters(sourceFilters.filter((item) => item !== "plugins"));
    }
  };

  const handleEnableFilterChange = (nextEnable: SkillEnableFilter) => {
    setEnableFilter(nextEnable);
    if (nextEnable === "idle" || nextEnable === "allEnabled") {
      setAppFilters([]);
    }
    if (nextEnable !== "all") {
      stripPluginsSource();
    }
  };

  const handleCallFilterChange = (nextCall: SkillCallFilter) => {
    setCallFilter(nextCall);
    if (nextCall !== "all") {
      stripPluginsSource();
    }
  };

  const handlePinFilterChange = (nextPin: SkillPinFilter) => {
    setPinFilter(nextPin);
    if (nextPin !== "all") {
      stripPluginsSource();
    }
  };

  const handleToggleAppFilter = (app: AppId) => {
    const exists = activeAppFilters.includes(app);
    const next = exists
      ? activeAppFilters.filter((item) => item !== app)
      : [...activeAppFilters, app];
    setAppFilters(next);
    if (
      next.length > 0 &&
      (activeEnableFilter === "idle" || activeEnableFilter === "allEnabled")
    ) {
      setEnableFilter("all");
    }
    if (next.length > 0) {
      stripPluginsSource();
    }
  };

  const handleClearFiltersOnly = () => {
    if (!isLocalShare) setSourceFilters([]);
    setEnableFilter("all");
    setCallFilter("all");
    setPinFilter("all");
    setAppFilters([]);
  };

  const handleClearAllFilters = () => {
    setSearchQuery("");
    if (!isLocalShare) setSourceFilters([]);
    setEnableFilter("all");
    setCallFilter("all");
    setPinFilter("all");
    setAppFilters([]);
  };

  const usageRecords = useMemo(
    () => groupUsageRecords(usageSnapshot?.records),
    [usageSnapshot],
  );
  const pluginHookRecords = useMemo(
    () => groupUsageRecords(usageSnapshot?.pluginHookRecords),
    [usageSnapshot],
  );

  const normalizedSearchQuery = searchQuery.trim().toLocaleLowerCase();

  const filteredSkills = useMemo(() => {
    if (!sourceSkills || (!activeOnlyUpdatable && isOnlyPluginsSource)) {
      return [];
    }

    let baseSkills = activeOnlyUpdatable
      ? sourceSkills.filter((skill) => Boolean(updatesMap[skill.id]))
      : activeSourceFilters.length === 0
        ? sourceSkills
        : sourceSkills.filter((skill) =>
            activeRegularSources.includes(getSkillSource(skill)),
          );

    if (!activeOnlyUpdatable) {
      if (activeEnableFilter !== "all") {
        baseSkills = baseSkills.filter((skill) =>
          matchesSkillEnable(skill, activeEnableFilter, visibleSkillAppIds),
        );
      }
      if (activeCallFilter !== "all") {
        baseSkills = baseSkills.filter((skill) =>
          matchesSkillCall(skill, activeCallFilter, usageRecords),
        );
      }
      if (activePinFilter !== "all") {
        baseSkills = baseSkills.filter((skill) =>
          matchesSkillPin(skill, activePinFilter, pinnedSkillIdSet),
        );
      }
      if (activeAppFilters.length > 0) {
        baseSkills = baseSkills.filter((skill) =>
          activeAppLogic === "and"
            ? activeAppFilters.every((app) => Boolean(skill.apps[app]))
            : activeAppFilters.some((app) => Boolean(skill.apps[app])),
        );
      }
    }

    if (!normalizedSearchQuery) return baseSkills;

    return baseSkills.filter((skill) =>
      matchesSkillQuery(skill, normalizedSearchQuery),
    );
  }, [
    activeAppFilters,
    activeAppLogic,
    activeCallFilter,
    activeEnableFilter,
    activeOnlyUpdatable,
    activePinFilter,
    activeRegularSources,
    activeSourceFilters.length,
    isOnlyPluginsSource,
    normalizedSearchQuery,
    pinnedSkillIdSet,
    sourceSkills,
    updatesMap,
    usageRecords,
    visibleSkillAppIds,
  ]);

  // 计数和批量开关都只作用于当前筛选结果
  const enabledCounts = useMemo(() => {
    const counts = Object.fromEntries(
      SKILLS_APP_IDS.map((app) => [app, 0]),
    ) as Record<AppId, number>;
    filteredSkills.forEach((skill) => {
      for (const app of SKILLS_APP_IDS) {
        if (skill.apps[app]) {
          counts[app]++;
        }
      }
    });
    return counts;
  }, [filteredSkills]);

  const sortedSkills = useMemo(() => {
    const metrics = new Map(
      [...usageRecords].map(([name, rows]) => [
        name,
        usageMode === "tokens"
          ? rows.reduce(
              (sum, row) =>
                sum + (row.inputTokens ?? 0) + (row.outputTokens ?? 0),
              0,
            )
          : rows.reduce((sum, row) => sum + row.count, 0),
      ]),
    );
    const lastUsedMap = new Map(
      [...usageRecords].map(([name, rows]) => [
        name,
        Math.max(0, ...rows.map((row) => row.lastUsed)),
      ]),
    );
    return [...filteredSkills].sort((a, b) => {
      if (sortOrder === "nameDesc") {
        return b.name.localeCompare(a.name, undefined, { sensitivity: "base" });
      }
      if (sortOrder === "usage") {
        const metricDifference =
          (metrics.get(getSkillShortDir(b)) ?? 0) -
          (metrics.get(getSkillShortDir(a)) ?? 0);
        if (metricDifference) return metricDifference;
      } else if (sortOrder === "lastUsed") {
        const lastUsedDifference =
          (lastUsedMap.get(getSkillShortDir(b)) ?? 0) -
          (lastUsedMap.get(getSkillShortDir(a)) ?? 0);
        if (lastUsedDifference) return lastUsedDifference;
      } else if (sortOrder === "installedAt") {
        const installedDifference = (b.installedAt ?? 0) - (a.installedAt ?? 0);
        if (installedDifference) return installedDifference;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
  }, [filteredSkills, sortOrder, usageRecords, usageMode]);
  const reserveUpdateSpace = sortedSkills.some((skill) => updatesMap[skill.id]);

  // Descriptions keyed by `plugin` and `plugin:skill`.
  const { pluginDescriptions, pluginSources } = useMemo(() => {
    const descriptions: Record<string, string> = {};
    const sources: NonNullable<SkillUsageSnapshot["pluginSources"]> = {};
    for (const snapshot of Object.values(usage.data?.snapshots ?? {})) {
      Object.assign(
        descriptions,
        snapshot.pluginDescriptions,
        snapshot.pluginSkills,
      );
      Object.assign(sources, snapshot.pluginSources);
    }
    return { pluginDescriptions: descriptions, pluginSources: sources };
  }, [usage.data?.snapshots]);
  const pluginSkillNames = useMemo(() => {
    if (
      activeOnlyUpdatable ||
      activeEnableFilter !== "all" ||
      activeCallFilter !== "all" ||
      activeAppFilters.length > 0 ||
      (activeSourceFilters.length > 0 &&
        !activeSourceFilters.includes("plugins"))
    ) {
      return new Set<string>();
    }
    return new Set(
      [...allPluginSkillNames].filter((name) =>
        [name, pluginDescriptions[name]].some((value) =>
          value?.toLocaleLowerCase().includes(normalizedSearchQuery),
        ),
      ),
    );
  }, [
    activeAppFilters,
    activeCallFilter,
    activeEnableFilter,
    activeOnlyUpdatable,
    activeSourceFilters,
    allPluginSkillNames,
    normalizedSearchQuery,
    pluginDescriptions,
  ]);
  // One group per plugin; unused Skills stay listed with 0.
  const pluginUsageGroups = useMemo(() => {
    const groups = new Map<
      string,
      { name: string; rows: SkillUsageSummary[]; count: number }[]
    >();
    for (const name of pluginSkillNames) {
      const rows = usageRecords.get(name) ?? [];
      const plugin = name.split(":")[0];
      const list = groups.get(plugin) ?? [];
      list.push({
        name,
        rows,
        count: rows.reduce((sum, row) => sum + row.count, 0),
      });
      groups.set(plugin, list);
    }
    return [...groups]
      .map(([plugin, list]) => {
        const rows = [
          ...list.flatMap((skill) => skill.rows),
          ...(pluginHookRecords.get(plugin) ?? []),
        ];
        return {
          plugin,
          skills: list.sort(
            (a, b) => b.count - a.count || a.name.localeCompare(b.name),
          ),
          rows,
          count: rows.reduce((sum, row) => sum + row.count, 0),
        };
      })
      .sort((a, b) => b.count - a.count || a.plugin.localeCompare(b.plugin));
  }, [pluginSkillNames, usageRecords, pluginHookRecords]);

  const usageSkillNames = useMemo(
    () =>
      new Set([...filteredSkills.map(getSkillShortDir), ...pluginSkillNames]),
    [filteredSkills, pluginSkillNames],
  );
  const usageTotal = (snapshot?: SkillUsageSnapshot) => {
    const totals = skillUsageTotals(snapshot, usageSkillNames);
    return totals
      ? Object.values(totals).reduce((sum, count) => sum + count, 0)
      : undefined;
  };
  const agentUsageTotals = skillUsageTotals(usageSnapshot, usageSkillNames);
  const agentUsageLabel = (app: AppId) => {
    if (!(app in skillUsageColor)) return "—";
    return agentUsageTotals
      ? t("skills.usage.callCount", { count: agentUsageTotals[app] ?? 0 })
      : "…";
  };

  const pendingApp = bulkToggleAppMutation.isPending
    ? bulkToggleAppMutation.variables?.app
    : bulkToggleFoldMutation.isPending
      ? bulkToggleFoldMutation.variables?.app
      : toggleAppMutation.isPending
        ? toggleAppMutation.variables?.app
        : toggleFoldMutation.isPending
          ? toggleFoldMutation.variables?.app
          : null;

  const handleToggleApp = async (id: string, app: AppId, enabled: boolean) => {
    if (!beginWrite()) return;

    try {
      if (routingMode) {
        await toggleFoldMutation.mutateAsync({ skillId: id, app, enabled });
      } else {
        await toggleAppMutation.mutateAsync({ id, app, enabled });
      }
    } catch (error) {
      if (!routingMode) {
        toast.error(t("common.error"), { description: String(error) });
      }
    } finally {
      endWrite();
    }
  };

  const handleToggleAll = (app: AppId, enabled: boolean) => {
    if (
      !skills ||
      interactionBlocked ||
      writeLockRef.current ||
      checkUpdatesLockRef.current
    )
      return;

    const ids = filteredSkills
      .filter((skill) => Boolean(skill.apps[app]) !== enabled)
      .map((skill) => skill.id);
    if (ids.length === 0) return;

    setConfirmDialog({
      isOpen: true,
      title: t(enabled ? "common.enableAllForApp" : "common.disableAllForApp", {
        app: APP_ICON_MAP[app].label,
      }),
      message: t(
        enabled ? "skills.bulkEnableConfirm" : "skills.bulkDisableConfirm",
        {
          app: APP_ICON_MAP[app].label,
          count: ids.length,
        },
      ),
      variant: enabled ? "info" : "destructive",
      onConfirm: async () => {
        if (!beginWrite(true)) return;
        try {
          const result = routingMode
            ? await bulkToggleFoldMutation.mutateAsync({ ids, app, enabled })
            : await bulkToggleAppMutation.mutateAsync({ ids, app, enabled });
          if (result.failed.length > 0) {
            toast.error(
              t("common.bulkToggleFailed", { count: result.failed.length }),
              { description: String(result.failed[0].error) },
            );
          }
        } catch (error) {
          toast.error(t("common.bulkToggleFailed", { count: ids.length }), {
            description: String(error),
          });
        } finally {
          setConfirmDialog(null);
          endWrite();
        }
      },
    });
  };

  const handleUninstall = (skill: InstalledSkill) => {
    if (
      checkUpdatesLockRef.current ||
      writeLockRef.current ||
      interactionBlocked
    ) {
      return;
    }
    const baseMessage = t("skills.uninstallConfirm", { name: skill.name });
    const previewSeq = ++uninstallPreviewSeqRef.current;

    setConfirmDialog({
      isOpen: true,
      title: t("skills.uninstall"),
      message: baseMessage,
      onConfirm: async (unlinkProjectSymlinks) => {
        if (!beginWrite(true)) return;
        try {
          const result = await uninstallMutation.mutateAsync(
            unlinkProjectSymlinks
              ? {
                  id: skill.id,
                  unlinkProjectSymlinks: true,
                }
              : skill.id,
          );
          setConfirmDialog(null);
          const piCleanupIncomplete =
            result.piCleanupIncomplete || Boolean(result.preservedPiPath);
          const toastOptions = {
            description: result.preservedPiPath
              ? t("skills.uninstallPiPreserved", {
                  path: result.preservedPiPath,
                })
              : result.piCleanupIncomplete
                ? t("skills.uninstallPiCleanupIncomplete")
                : result.sharedBackupPath
                  ? t("skills.uninstallSharedBackedUp", {
                      path: result.sharedBackupPath,
                    })
                  : result.backupPath
                    ? t("skills.backup.location", { path: result.backupPath })
                    : undefined,
            closeButton: true,
          };
          if (piCleanupIncomplete) {
            toast.warning(
              t("skills.uninstallSuccess", { name: skill.name }),
              toastOptions,
            );
          } else {
            toast.success(
              t("skills.uninstallSuccess", { name: skill.name }),
              toastOptions,
            );
          }
        } catch (error) {
          toast.error(t("common.error"), { description: String(error) });
        } finally {
          endWrite();
        }
      },
    });

    if (typeof skillsApi.previewUninstallImpact === "function") {
      void skillsApi
        .previewUninstallImpact(skill.id)
        .then((impact) => {
          if (
            uninstallPreviewSeqRef.current !== previewSeq ||
            impact.length === 0
          ) {
            return;
          }
          const symlinkImpact = impact.filter((d) => d.mode === "symlink");
          const copyImpact = impact.filter((d) => d.mode !== "symlink");
          const impactHint = `\n\n${t("skills.uninstallProjectImpact", {
            total: impact.length,
            symlinks: symlinkImpact.length,
            copies: copyImpact.length,
          })}`;
          setConfirmDialog((prev) =>
            prev?.isOpen
              ? {
                  ...prev,
                  message: `${baseMessage}${impactHint}`,
                  checkboxLabel:
                    symlinkImpact.length > 0
                      ? t("skills.uninstallUnlinkSymlinks", {
                          count: symlinkImpact.length,
                        })
                      : undefined,
                  checkboxDefaultChecked: symlinkImpact.length > 0,
                }
              : prev,
          );
        })
        .catch(() => undefined);
    }
  };

  const handleOpenImport = async () => {
    if (!beginWrite()) return;
    try {
      const result = await scanUnmanaged();
      if (!result.data || result.data.length === 0) {
        toast.success(t("skills.noUnmanagedFound"), { closeButton: true });
        return;
      }
      setImportDialogOpen(true);
    } catch (error) {
      toast.error(t("common.error"), { description: String(error) });
    } finally {
      endWrite();
    }
  };

  const handleImport = async (imports: ImportSkillSelection[]) => {
    if (!beginWrite(true)) return;
    try {
      const imported = await importMutation.mutateAsync(imports);
      setImportDialogOpen(false);
      toast.success(t("skills.importSuccess", { count: imported.length }), {
        closeButton: true,
      });
    } catch (error) {
      toast.error(t("common.error"), { description: String(error) });
    } finally {
      endWrite();
    }
  };

  const handleInstallFromZip = async () => {
    if (!beginWrite()) return;
    try {
      const filePath = await skillsApi.openZipFileDialog();
      if (!filePath) return;

      const installed = await installFromZipMutation.mutateAsync({
        filePath,
        currentApp,
      });

      if (installed.length === 0) {
        toast.info(t("skills.installFromZip.noSkillsFound"), {
          closeButton: true,
        });
      } else if (installed.length === 1) {
        toast.success(
          t("skills.installFromZip.successSingle", {
            name: installed[0].name,
          }),
          { closeButton: true },
        );
      } else {
        toast.success(
          t("skills.installFromZip.successMultiple", {
            count: installed.length,
          }),
          { closeButton: true },
        );
      }
    } catch (error) {
      toast.error(t("skills.installFailed"), { description: String(error) });
    } finally {
      endWrite();
    }
  };

  const handleCheckUpdates = async () => {
    if (
      checkUpdatesLockRef.current ||
      writeLockRef.current ||
      interactionBlocked
    ) {
      return;
    }
    setUpdateNoticeDismissed(false);
    checkUpdatesLockRef.current = true;
    setIsCheckingUpdates(true);
    try {
      const result = await checkUpdates();
      const updates = result.data || [];
      if (updates.length === 0) {
        toast.success(t("skills.noUpdates"), { closeButton: true });
      } else {
        toast.info(t("skills.updatesFound", { count: updates.length }), {
          closeButton: true,
        });
      }
    } catch (error) {
      toast.error(t("common.error"), { description: String(error) });
    } finally {
      checkUpdatesLockRef.current = false;
      setIsCheckingUpdates(false);
    }
  };

  const handleUpdateSkill = async (skill: InstalledSkill) => {
    if (!beginWrite()) return;
    try {
      const updated = await updateSkillMutation.mutateAsync(skill.id);
      toast.success(t("skills.updateSuccess", { name: updated.name }), {
        closeButton: true,
      });
    } catch (error) {
      toast.error(t("skills.updateFailed"), { description: String(error) });
    } finally {
      endWrite();
    }
  };

  const handleUpdateAll = async () => {
    if (applicableSkillUpdates.length === 0 || !beginWrite()) {
      return;
    }
    const queue = [...applicableSkillUpdates];
    const total = queue.length;
    setIsUpdatingAll(true);
    setUpdateProgress({ current: 1, total });
    let successCount = 0;
    try {
      for (let i = 0; i < queue.length; i++) {
        const update = queue[i];
        setUpdateProgress({ current: i + 1, total });
        try {
          await updateSkillMutation.mutateAsync(update.id);
          successCount++;
        } catch (error) {
          toast.error(t("skills.updateFailed"), {
            description: `${update.name}: ${String(error)}`,
          });
        }
      }
    } finally {
      setIsUpdatingAll(false);
      setUpdateProgress(null);
      setOnlyUpdatableFilter(false);
      endWrite();
    }
    if (successCount > 0) {
      toast.success(t("skills.updateAllSuccess", { count: successCount }), {
        closeButton: true,
      });
    }
  };

  const handleToggleOnlyUpdatable = () => {
    setOnlyUpdatableFilter((prev) => {
      const next = !prev;
      if (next) {
        setSearchQuery("");
        if (sourceFilters.length > 0) {
          setSourceFilters([]);
        }
        if (enableFilter !== "all") {
          setEnableFilter("all");
        }
        if (callFilter !== "all") {
          setCallFilter("all");
        }
        if (pinFilter !== "all") {
          setPinFilter("all");
        }
        if (appFilters.length > 0) {
          setAppFilters([]);
        }
      }
      return next;
    });
  };

  const handleCreate = async (directory: string, description: string) => {
    if (!beginWrite(true)) return;
    try {
      const skill = await createMutation.mutateAsync({
        directory,
        description,
      });
      setCreateDialogOpen(false);
      setEditPreview(true);
      setPreviewSkill(skill);
    } catch (error) {
      toast.error(t("common.error"), { description: String(error) });
    } finally {
      endWrite();
    }
  };

  const handleOpenRestoreFromBackup = async () => {
    if (!beginWrite()) return;
    setRestoreDialogOpen(true);
    try {
      await refetchSkillBackups({ throwOnError: true });
    } catch (error) {
      setRestoreDialogOpen(false);
      toast.error(t("common.error"), { description: String(error) });
    } finally {
      endWrite();
    }
  };

  const handleRestoreFromBackup = async (backupId: string) => {
    if (!beginWrite(true)) return;
    try {
      const restored = await restoreBackupMutation.mutateAsync({
        backupId,
        currentApp,
      });
      setRestoreDialogOpen(false);
      toast.success(
        t("skills.restoreFromBackup.success", { name: restored.name }),
        {
          closeButton: true,
        },
      );
    } catch (error) {
      toast.error(t("skills.restoreFromBackup.failed"), {
        description: String(error),
      });
    } finally {
      endWrite();
    }
  };

  const handleDeleteBackup = (backup: SkillBackupEntry) => {
    if (checkUpdatesLockRef.current || writeLockRef.current) return;
    setConfirmDialog({
      isOpen: true,
      title: t("skills.restoreFromBackup.deleteConfirmTitle"),
      message: t("skills.restoreFromBackup.deleteConfirmMessage", {
        name: backup.skill.name,
      }),
      confirmText: t("skills.restoreFromBackup.delete"),
      variant: "destructive",
      onConfirm: async () => {
        if (!beginWrite(true)) return;
        try {
          let deleteSucceeded = false;
          let deleteError: unknown;
          try {
            await deleteBackupMutation.mutateAsync(backup.backupId);
            deleteSucceeded = true;
          } catch (error) {
            deleteError = error;
          }

          let refreshedBackups: SkillBackupEntry[] | undefined;
          try {
            const result = await refetchSkillBackups({ throwOnError: true });
            refreshedBackups = result.data;
          } catch (error) {
            console.error(
              "Failed to refresh Skill backups after deletion:",
              error,
            );
          }

          if (!deleteSucceeded) {
            if (
              refreshedBackups &&
              !refreshedBackups.some(
                (entry) => entry.backupId === backup.backupId,
              )
            ) {
              setConfirmDialog(null);
            }
            toast.error(t("skills.restoreFromBackup.deleteFailed"), {
              description: String(deleteError),
            });
          } else {
            setConfirmDialog(null);
            toast.success(
              t("skills.restoreFromBackup.deleteSuccess", {
                name: backup.skill.name,
              }),
              {
                closeButton: true,
              },
            );
          }
        } finally {
          endWrite();
        }
      },
    });
  };

  const handleOpenDiscovery = () => {
    if (
      !checkUpdatesLockRef.current &&
      !writeLockRef.current &&
      !interactionBlocked
    ) {
      onOpenDiscovery();
    }
  };

  React.useImperativeHandle(ref, () => ({
    openDiscovery: handleOpenDiscovery,
    openImport: handleOpenImport,
    openCreate: () => {
      if (beginWrite()) {
        setCreateDialogOpen(true);
        endWrite();
      }
    },
    openInstallFromZip: handleInstallFromZip,
    openRestoreFromBackup: handleOpenRestoreFromBackup,
    checkUpdates: handleCheckUpdates,
  }));

  const updateNoticeSlot =
    showUpdateSlot && !isLocalShare ? (
      <SkillUpdateNoticeBanner
        updates={applicableSkillUpdates}
        skills={skills}
        isUpdatingAll={isUpdatingAll}
        updateProgress={updateProgress}
        chipsExpanded={updateChipsExpanded}
        onToggleChipsExpanded={() => setUpdateChipsExpanded((prev) => !prev)}
        onlyUpdatableActive={activeOnlyUpdatable}
        onToggleOnlyUpdatable={handleToggleOnlyUpdatable}
        onUpdateAll={handleUpdateAll}
        onDismiss={() => {
          setUpdateNoticeDismissed(true);
          setOnlyUpdatableFilter(false);
        }}
        onPreviewSkill={(matchedSkill) => {
          setEditPreview(false);
          setPreviewSkill(matchedSkill);
        }}
        interactionBlocked={interactionBlocked}
      />
    ) : null;

  const { sourceCounts, enableCounts, callCounts, pinCounts, appCounts } =
    useMemo(() => {
      const queryMatchedSkills = (sourceSkills ?? []).filter((skill) =>
        matchesSkillQuery(skill, normalizedSearchQuery),
      );
      const queryMatchedPlugins = [...allPluginSkillNames].filter((name) =>
        [name, pluginDescriptions[name]].some((value) =>
          value?.toLocaleLowerCase().includes(normalizedSearchQuery),
        ),
      ).length;

      const matchesSelectedApps = (skill: InstalledSkill) =>
        activeAppFilters.length === 0 ||
        (activeAppLogic === "and"
          ? activeAppFilters.every((app) => Boolean(skill.apps[app]))
          : activeAppFilters.some((app) => Boolean(skill.apps[app])));

      const sourceBase = queryMatchedSkills.filter(
        (skill) =>
          matchesSkillEnable(skill, activeEnableFilter, visibleSkillAppIds) &&
          matchesSkillCall(skill, activeCallFilter, usageRecords) &&
          matchesSkillPin(skill, activePinFilter, pinnedSkillIdSet) &&
          matchesSelectedApps(skill),
      );
      const pluginsAllowed =
        activeEnableFilter === "all" &&
        activeCallFilter === "all" &&
        activePinFilter === "all" &&
        activeAppFilters.length === 0;
      const pluginsCount = pluginsAllowed ? queryMatchedPlugins : 0;

      let localCount = 0;
      const repos: Record<string, number> = {};
      for (const repo of repoSources) {
        repos[repo] = 0;
      }
      for (const skill of sourceBase) {
        const src = getSkillSource(skill);
        if (src === "local") {
          localCount++;
        } else if (src in repos) {
          repos[src]++;
        }
      }

      const sourceMatchedBase = isOnlyPluginsSource
        ? []
        : activeSourceFilters.length === 0
          ? queryMatchedSkills
          : queryMatchedSkills.filter((skill) =>
              activeRegularSources.includes(getSkillSource(skill)),
            );

      const enableCallBase = sourceMatchedBase.filter(
        (skill) =>
          matchesSkillCall(skill, activeCallFilter, usageRecords) &&
          matchesSkillPin(skill, activePinFilter, pinnedSkillIdSet),
      );
      // Choosing "allEnabled" or "idle" clears appFilters, so preview their counts without appFilters
      const allEnabledCount = enableCallBase.filter((skill) =>
        matchesSkillEnable(skill, "allEnabled", visibleSkillAppIds),
      ).length;
      const partialCount = enableCallBase.filter(
        (skill) =>
          matchesSelectedApps(skill) &&
          matchesSkillEnable(skill, "partial", visibleSkillAppIds),
      ).length;
      const idleCount = enableCallBase.filter((skill) =>
        matchesSkillEnable(skill, "idle", visibleSkillAppIds),
      ).length;

      const callBase = sourceMatchedBase.filter(
        (skill) =>
          matchesSkillEnable(skill, activeEnableFilter, visibleSkillAppIds) &&
          matchesSkillPin(skill, activePinFilter, pinnedSkillIdSet) &&
          matchesSelectedApps(skill),
      );
      const calledCount = callBase.filter((skill) =>
        matchesSkillCall(skill, "called", usageRecords),
      ).length;
      const uncalledCount = callBase.filter((skill) =>
        matchesSkillCall(skill, "uncalled", usageRecords),
      ).length;

      const pinBase = sourceMatchedBase.filter(
        (skill) =>
          matchesSkillEnable(skill, activeEnableFilter, visibleSkillAppIds) &&
          matchesSkillCall(skill, activeCallFilter, usageRecords) &&
          matchesSelectedApps(skill),
      );
      const pinnedCount = pinBase.filter((skill) =>
        matchesSkillPin(skill, "pinned", pinnedSkillIdSet),
      ).length;
      const unpinnedCount = pinBase.filter((skill) =>
        matchesSkillPin(skill, "unpinned", pinnedSkillIdSet),
      ).length;

      // Clicking an app while in "allEnabled" or "idle" resets enableFilter to "all"
      const appEnableConstraint: SkillEnableFilter =
        activeEnableFilter === "idle" || activeEnableFilter === "allEnabled"
          ? "all"
          : activeEnableFilter;
      const nextAppCounts: Partial<Record<AppId, number>> = {};
      for (const app of visibleSkillAppIds) {
        const targetAppsForPreview =
          activeAppLogic === "and" && activeAppFilters.length > 0
            ? activeAppFilters.includes(app)
              ? activeAppFilters
              : [...activeAppFilters, app]
            : [app];
        nextAppCounts[app] = sourceMatchedBase.filter(
          (skill) =>
            matchesSkillEnable(
              skill,
              appEnableConstraint,
              visibleSkillAppIds,
            ) &&
            matchesSkillCall(skill, activeCallFilter, usageRecords) &&
            matchesSkillPin(skill, activePinFilter, pinnedSkillIdSet) &&
            targetAppsForPreview.every((targetApp) =>
              Boolean(skill.apps[targetApp]),
            ),
        ).length;
      }

      return {
        sourceCounts: {
          all: sourceBase.length + pluginsCount,
          local: localCount,
          plugins: pluginsCount,
          repos,
        },
        enableCounts: {
          allEnabled: allEnabledCount,
          partial: partialCount,
          idle: idleCount,
        },
        callCounts: {
          called: calledCount,
          uncalled: uncalledCount,
        },
        pinCounts: {
          pinned: pinnedCount,
          unpinned: unpinnedCount,
        },
        appCounts: nextAppCounts,
      };
    }, [
      activeAppFilters,
      activeAppLogic,
      activeCallFilter,
      activeEnableFilter,
      activePinFilter,
      activeRegularSources,
      activeSourceFilters.length,
      allPluginSkillNames,
      isOnlyPluginsSource,
      normalizedSearchQuery,
      pinnedSkillIdSet,
      pluginDescriptions,
      repoSources,
      sourceSkills,
      usageRecords,
      visibleSkillAppIds,
    ]);

  return (
    <div className="px-6 flex flex-col flex-1 min-h-0 overflow-hidden">
      <AppCountBar
        totalLabel=""
        hideAppLabels={shareBasket.isOpen}
        leading={
          <TooltipProvider delayDuration={250} skipDelayDuration={0}>
            <div
              className="inline-flex h-8 shrink-0 gap-0.5 rounded-lg border border-border-default bg-muted/60 p-0.5"
              role="group"
              aria-label={t("skills.usage.range")}
            >
              <button
                type="button"
                aria-pressed={usageRange === "day"}
                onClick={() => setUsageRange("day")}
                className={cn(
                  "inline-flex items-center rounded-md px-2.5 text-xs transition-colors",
                  usageRange === "day"
                    ? "bg-background font-semibold text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span>
                  {t("skills.usage.today")}{" "}
                  <span className="font-semibold tabular-nums">
                    {usageTotal(usage.data?.snapshots?.day) ?? "…"}
                  </span>{" "}
                  {t("skills.usage.times")}
                </span>
              </button>

              <div
                className={cn(
                  "inline-flex items-stretch rounded-md transition-colors",
                  usageRange === "week"
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground",
                )}
              >
                <button
                  type="button"
                  aria-pressed={usageRange === "week"}
                  onClick={() => setUsageRange("week")}
                  className={cn(
                    "inline-flex items-center rounded-l-md pl-2.5 pr-1.5 text-xs transition-colors",
                    usageRange === "week"
                      ? "font-semibold text-foreground"
                      : "hover:text-foreground",
                  )}
                >
                  <span>
                    {t(weekLabelKey)}{" "}
                    <span className="font-semibold tabular-nums">
                      {usageTotal(usage.data?.snapshots?.week) ?? "…"}
                    </span>{" "}
                    {t("skills.usage.times")}
                  </span>
                </button>
                <span
                  aria-hidden="true"
                  className="my-1.5 w-px shrink-0 bg-border/80"
                />
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={t("skills.usage.switchWeekMode", {
                        next: t(
                          weekMode === "calendar_week"
                            ? "skills.usage.week"
                            : "skills.usage.calendarWeek",
                        ),
                      })}
                      onClick={() => void handleToggleWeekMode()}
                      className={cn(
                        "inline-flex items-center justify-center rounded-r-md px-1.5 transition-colors",
                        usageRange === "week"
                          ? "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                          : "text-muted-foreground/80 hover:bg-background/60 hover:text-foreground",
                      )}
                    >
                      <ArrowLeftRight
                        className="h-3 w-3 shrink-0"
                        aria-hidden="true"
                      />
                    </button>
                  </TooltipTrigger>
                  <TooltipPortal>
                    <TooltipContent
                      side="bottom"
                      sideOffset={6}
                      className="rounded-lg border border-border-default bg-popover px-2.5 py-1.5 text-[11px] text-popover-foreground shadow-md !animate-none"
                    >
                      {t("skills.usage.switchWeekMode", {
                        next: t(
                          weekMode === "calendar_week"
                            ? "skills.usage.week"
                            : "skills.usage.calendarWeek",
                        ),
                      })}
                    </TooltipContent>
                  </TooltipPortal>
                </Tooltip>
              </div>
            </div>
          </TooltipProvider>
        }
        countsLabel={<span>{t("skills.usage.enabledCallsLabel")}</span>}
        formatCount={(app, count) => {
          const supported = app in skillUsageColor;
          const zeroCalls = !supported || (agentUsageTotals?.[app] ?? 0) === 0;
          return (
            <>
              <span>{count}</span>
              <span className="font-normal text-muted-foreground/50">/</span>
              <span
                className={cn(
                  zeroCalls && "font-medium opacity-65",
                  !supported && "text-muted-foreground/75",
                )}
              >
                {agentUsageLabel(app)}
              </span>
            </>
          );
        }}
        getHoverRows={(app, count) => [
          {
            label: t("skills.usage.enabledTitle"),
            value: `${count} / ${filteredSkills.length}`,
          },
          {
            label: t(
              usageRange === "day" ? "skills.usage.today" : weekLabelKey,
            ),
            value: agentUsageLabel(app),
          },
        ]}
        counts={enabledCounts}
        appIds={visibleSkillAppIds}
        totalCount={filteredSkills.length}
        onToggleAll={handleToggleAll}
        pendingApp={pendingApp}
        disabled={interactionBlocked || isLocalShare}
      />

      <div className="flex flex-1 min-h-0 gap-4">
        <div className="flex flex-1 min-w-0 min-h-0 flex-col">
          <SkillsFilterToolbar
            trailingSlot={
              canShowTree && treeCollapsed ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setTreeCollapsed(false)}
                  className="h-8 gap-1.5 rounded-lg px-2.5 text-[12px] font-medium shrink-0"
                  title={t("skills.routing.expandTree")}
                >
                  <PanelRightOpen className="h-3.5 w-3.5" />
                  <span>{t("skills.routing.treeButton")}</span>
                </Button>
              ) : undefined
            }
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            sourceFilters={activeSourceFilters}
            sourceLocked={isLocalShare}
            onToggleSourceFilter={handleToggleSourceFilter}
            enableFilter={activeEnableFilter}
            onEnableFilterChange={handleEnableFilterChange}
            callFilter={activeCallFilter}
            onCallFilterChange={handleCallFilterChange}
            showPinFilter={hybridMode}
            pinFilter={activePinFilter}
            onPinFilterChange={handlePinFilterChange}
            pinCounts={pinCounts}
            appFilters={activeAppFilters}
            onToggleAppFilter={handleToggleAppFilter}
            onClearAppFilters={() => setAppFilters([])}
            appLogic={activeAppLogic}
            onAppLogicChange={setAppLogic}
            onClearFiltersOnly={handleClearFiltersOnly}
            onClearAll={handleClearAllFilters}
            hasLocalSkills={hasLocalSkills}
            hasPluginSkills={allPluginSkillNames.size > 0}
            repoSources={repoSources}
            visibleSkillAppIds={visibleSkillAppIds}
            sourceCounts={sourceCounts}
            enableCounts={enableCounts}
            callCounts={callCounts}
            callSectionLabel={t(
              usageRange === "day"
                ? "skills.filter.callSectionToday"
                : weekMode === "calendar_week"
                  ? "skills.filter.callSectionCalendarWeek"
                  : "skills.filter.callSectionRolling7d",
            )}
            calledChipLabel={t(
              usageRange === "day"
                ? "skills.filter.usedToday"
                : weekMode === "calendar_week"
                  ? "skills.filter.usedCalendarWeek"
                  : "skills.filter.usedRolling7d",
            )}
            uncalledChipLabel={t(
              usageRange === "day"
                ? "skills.filter.unusedToday"
                : weekMode === "calendar_week"
                  ? "skills.filter.unusedCalendarWeek"
                  : "skills.filter.unusedRolling7d",
            )}
            appCounts={appCounts}
            shownCount={filteredSkills.length + pluginSkillNames.size}
            totalCount={
              (sourceSkills?.length ?? 0) +
              (isLocalShare ? 0 : allPluginSkillNames.size)
            }
            sortOrder={sortOrder}
            onSortOrderChange={setSortOrder}
            usageMode={usageMode}
            onUsageModeChange={setUsageMode}
          />

          {usageError && (
            <p
              role="alert"
              className="mb-2 shrink-0 text-xs text-amber-700 dark:text-amber-400"
            >
              {t("skills.usage.incomplete")}
            </p>
          )}

          <ScrollArea className="-mr-3 flex-1 min-h-0" type="auto">
            <div className={cn("pr-3", shareBasket.isOpen ? "pb-24" : "pb-4")}>
              {isLoading ? (
                <div className="text-center py-12 text-muted-foreground">
                  {t("skills.loading")}
                </div>
              ) : isLocalShare && !sourceSkills?.length ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  {t("share.noLocalSkills")}
                </p>
              ) : !skills || skills.length === 0 ? (
                <div className="text-center py-12">
                  <div className="w-16 h-16 mx-auto mb-4 bg-muted rounded-full flex items-center justify-center">
                    <Sparkles size={24} className="text-muted-foreground" />
                  </div>
                  <h3 className="text-lg font-medium text-foreground mb-2">
                    {t("skills.noInstalled")}
                  </h3>
                  <p className="text-muted-foreground text-sm">
                    {t("skills.noInstalledDescription")}
                  </p>
                  {/* 导入已有收进了工具栏的添加菜单，空列表时直接给出首次使用的两个入口 */}
                  <div className="mt-4 flex justify-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={interactionBlocked}
                      onClick={() => void handleOpenImport()}
                    >
                      <Download className="w-4 h-4" />
                      {t("skills.import")}
                    </Button>
                    <Button
                      size="sm"
                      disabled={interactionBlocked}
                      onClick={handleOpenDiscovery}
                    >
                      <Sparkles className="w-4 h-4" />
                      {t("skills.discover")}
                    </Button>
                  </div>
                </div>
              ) : filteredSkills.length === 0 ? (
                <>
                  {updateNoticeSlot && (
                    <div className="mb-4 rounded-xl border border-border-default overflow-hidden">
                      {updateNoticeSlot}
                    </div>
                  )}
                  {pluginUsageGroups.length > 0 ? null : (
                    <div className="flex flex-col items-center justify-center py-12 text-center text-muted-foreground">
                      <Search className="mb-4 h-10 w-10 opacity-40" />
                      <p className="text-sm">
                        {t("skills.noInstalledSearchResults")}
                      </p>
                      {(normalizedSearchQuery ||
                        (!isLocalShare && activeSourceFilters.length > 0) ||
                        activeEnableFilter !== "all" ||
                        activeCallFilter !== "all" ||
                        activePinFilter !== "all" ||
                        activeAppFilters.length > 0) && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="mt-3"
                          onClick={handleClearAllFilters}
                        >
                          {t("skills.filter.clearAll")}
                        </Button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <TooltipProvider delayDuration={300}>
                  {shareBasket.isOpen &&
                    (() => {
                      const shareableSkills = sortedSkills.filter(
                        isLocalShare ? isLocalShareSkill : isShareableSkill,
                      );
                      const selectedInView = shareableSkills.filter((s) =>
                        shareBasket.isSkillSelected(s.id),
                      ).length;
                      return (
                        <ShareSelectionBar
                          selectedCount={selectedInView}
                          totalCount={shareableSkills.length}
                          onSelectAll={() =>
                            shareBasket.selectAllSkills(shareableSkills)
                          }
                          onDeselectAll={() =>
                            shareBasket.deselectSkills(
                              shareableSkills.map((s) => s.id),
                            )
                          }
                        />
                      );
                    })()}
                  <div className="rounded-xl border border-border-default overflow-hidden">
                    {updateNoticeSlot}
                    {sortedSkills.map((skill, index) => (
                      <InstalledSkillListItem
                        key={skill.id}
                        skill={skill}
                        hasUpdate={!!updatesMap[skill.id]}
                        reserveUpdateSpace={reserveUpdateSpace}
                        isUpdating={
                          updateSkillMutation.isPending &&
                          updateSkillMutation.variables === skill.id
                        }
                        actionsDisabled={interactionBlocked}
                        appIds={visibleSkillAppIds}
                        usageRecords={
                          usageRecords.get(getSkillShortDir(skill)) ?? []
                        }
                        usageRange={usageRange}
                        usageWeekMode={weekMode}
                        usageBoundaries={usage.boundaries[usageRange]}
                        usageStatus={
                          usageSnapshot ??
                          (usageError
                            ? { completed: false, error: "unavailable" }
                            : usage.data?.status)
                        }
                        usageMode={usageMode}
                        showUsageBars={!treeOpen}
                        showInlineActions={!treeOpen}
                        hybridMode={hybridMode}
                        isHybridPinned={pinnedSkillIdSet.has(skill.id)}
                        onToggleHybridPin={(pinned) =>
                          void toggleHybridPinMutation.mutateAsync({
                            skillId: skill.id,
                            pinned,
                          })
                        }
                        docTokens={
                          usageSnapshot?.skillDocTokens?.[
                            getSkillShortDir(skill)
                          ]
                        }
                        onToggleApp={handleToggleApp}
                        onUninstall={() => void handleUninstall(skill)}
                        onPreview={() => setPreviewSkill(skill)}
                        onDeployToProject={() =>
                          setDeployProjectSkillIds([skill.id])
                        }
                        onUpdate={() => handleUpdateSkill(skill)}
                        isLast={index === sortedSkills.length - 1}
                      />
                    ))}
                  </div>
                </TooltipProvider>
              )}
              <PluginSkillsSection
                groups={pluginUsageGroups}
                hasInstalledSkillsAbove={filteredSkills.length > 0}
                searchQuery={searchQuery}
                expandedPlugins={expandedPlugins}
                onToggleExpand={(plugin) =>
                  setExpandedPlugins((current) => {
                    const next = new Set(current);
                    if (!next.delete(plugin)) next.add(plugin);
                    return next;
                  })
                }
                pluginDescriptions={pluginDescriptions}
                pluginSources={pluginSources}
                pluginStates={pluginStates.data}
                togglePluginPending={togglePlugin.isPending}
                onTogglePlugin={(vars, options) =>
                  togglePlugin.mutate(vars, options)
                }
                usageBoundaries={usage.boundaries[usageRange]}
                usageRange={usageRange}
                weekMode={weekMode}
                usageSnapshot={usageSnapshot}
                usageMode={usageMode}
              />
            </div>
          </ScrollArea>
        </div>

        {treeOpen && (
          <SkillRouterTreeSidebar
            installedSkills={rawSkills ?? []}
            routerState={routerState}
            supportedFoldAppIds={visibleSkillAppIds}
            onCollapse={() => setTreeCollapsed(true)}
          />
        )}
      </div>

      {confirmDialog && (
        <ConfirmDialog
          isOpen={confirmDialog.isOpen}
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmText={confirmDialog.confirmText}
          variant={confirmDialog.variant}
          checkboxLabel={confirmDialog.checkboxLabel}
          checkboxDefaultChecked={confirmDialog.checkboxDefaultChecked}
          zIndex="top"
          pending={writePending}
          onConfirm={confirmDialog.onConfirm}
          onCancel={() => setConfirmDialog(null)}
        />
      )}

      {deployProjectSkillIds !== null && (
        <DeployToProjectDialog
          open={true}
          onOpenChange={(open) => {
            if (!open) setDeployProjectSkillIds(null);
          }}
          initialSkillIds={deployProjectSkillIds}
        />
      )}

      {importDialogOpen && unmanagedSkills && (
        <ImportSkillsDialog
          skills={unmanagedSkills}
          appIds={visibleSkillAppIds.filter((app) => app !== "pi")}
          isImporting={importMutation.isPending}
          onImport={handleImport}
          onClose={() => setImportDialogOpen(false)}
        />
      )}

      {previewSkill && (
        <SkillDocumentPanel
          key={previewSkill.id}
          skill={previewSkill}
          startEditing={editPreview}
          onClose={() => {
            setPreviewSkill(null);
            setEditPreview(false);
          }}
        />
      )}

      {createDialogOpen && (
        <CreateSkillDialog
          isCreating={createMutation.isPending}
          onCreate={handleCreate}
          onClose={() => setCreateDialogOpen(false)}
        />
      )}

      <RestoreSkillsDialog
        backups={skillBackups}
        isDeleting={deleteBackupMutation.isPending}
        isLoading={isFetchingSkillBackups}
        onDelete={handleDeleteBackup}
        isRestoring={restoreBackupMutation.isPending}
        onRestore={handleRestoreFromBackup}
        onClose={() => setRestoreDialogOpen(false)}
        open={restoreDialogOpen}
      />
    </div>
  );
});

UnifiedSkillsPanel.displayName = "UnifiedSkillsPanel";

export default UnifiedSkillsPanel;
