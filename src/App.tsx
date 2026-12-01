import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { invoke } from "@tauri-apps/api/core";
import { useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Plus,
  Settings,
  ArrowLeft,
  Minus,
  Maximize2,
  Minimize2,
  X,
  Book,
  History,
  Download,
  Import,
  FolderArchive,
  Sparkles,
  PackagePlus,
  Loader2,
  RefreshCw,
  ChevronDown,
  FolderGit2,
  Share2,
  Link2,
  Pointer,
} from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { VisibleApps } from "@/types";
import { useSettingsQuery } from "@/lib/query";
import { settingsApi, type AppId } from "@/lib/api";
import { useTauriEvent } from "@/hooks/useTauriEvent";
import {
  useCheckSkillUpdates,
  useScanUnmanagedSkills,
} from "@/hooks/useSkills";
import { extractErrorMessage } from "@/utils/errorUtils";
import { isTextEditableTarget } from "@/utils/domUtils";
import { cn } from "@/lib/utils";
import {
  isWindows,
  isLinux,
  DRAG_REGION_ATTR,
  DRAG_REGION_STYLE,
} from "@/lib/platform";
import appIcon from "@/assets/icons/mskills-icon.png";
import { AppSwitcher } from "@/components/AppSwitcher";
import { SkillGroupSwitcher } from "@/components/skills/SkillGroupSwitcher";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { UpdateBadge } from "@/components/UpdateBadge";
import UnifiedMcpPanel from "@/components/mcp/UnifiedMcpPanel";
import PromptPanel, {
  type PromptPanelHandle,
  type PromptPrimaryAction,
} from "@/components/prompts/PromptPanel";
import { RtkDashboard } from "@/components/prompts/rtk/RtkDashboard";
import {
  SkillsPage,
  getSkillsPageHeaderActions,
  type SkillsPageSource,
} from "@/components/skills/SkillsPage";
import UnifiedSkillsPanel, {
  type SkillsCheckUpdatesState,
} from "@/components/skills/UnifiedSkillsPanel";
import { SkillModeSwitchDialog } from "@/components/skills/SkillModeSwitchDialog";
import { SkillDeliveryModeSwitcher } from "@/components/skills/SkillDeliveryModeSwitcher";
import type { SkillDeliveryMode } from "@/lib/api/skillRoutes";
import {
  useSkillRouterStateQuery,
  useSwitchSkillDeliveryModeMutation,
} from "@/lib/query/skillRoutes";
import {
  DeepLinkImportDialog,
  dispatchOpenDeeplinkImport,
} from "@/components/DeepLinkImportDialog";
import { FirstRunNoticeDialog } from "@/components/FirstRunNoticeDialog";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ShareBasketDrawer } from "@/components/share/ShareBasketDrawer";
import { PasteImportDialog } from "@/components/share/PasteImportDialog";
import { readClipboardText } from "@/lib/clipboard";
import { extractDeeplinkFromText } from "@/utils/shareLink";
import {
  ShareBasketProvider,
  useShareBasket,
} from "@/contexts/ShareBasketContext";
import { McpIcon } from "@/components/BrandIcons";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { SessionManagerPage } from "@/components/sessions/SessionManagerPage";
import { ProjectsPage } from "@/components/projects/ProjectsPage";
import {
  APP_IDS,
  DEFAULT_VISIBLE_APPS,
  SKILLS_APP_IDS,
} from "@/config/appConfig";

type View =
  | "skills"
  | "projects"
  | "mcp"
  | "prompts"
  | "sessions"
  | "skillsDiscovery"
  | "settings";

interface SyncStatusUpdatedPayload {
  source?: string;
  status?: string;
  error?: string;
}

const DEFAULT_DRAG_BAR_HEIGHT = isWindows() || isLinux() ? 0 : 28; // px
const HEADER_HEIGHT = 64; // px
const SKILL_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

const STORAGE_KEY = "mskills-last-app";
const getInitialApp = (): AppId => {
  const saved = localStorage.getItem(STORAGE_KEY) as AppId | null;
  if (saved && APP_IDS.includes(saved)) {
    return saved;
  }
  return "claude";
};

const VIEW_STORAGE_KEY = "mskills-last-view";
const VALID_VIEWS: View[] = [
  "skills",
  "projects",
  "mcp",
  "prompts",
  "sessions",
  "skillsDiscovery",
  "settings",
];

const getInitialView = (): View => {
  const saved = localStorage.getItem(VIEW_STORAGE_KEY) as View | null;
  if (saved && VALID_VIEWS.includes(saved)) {
    return saved;
  }
  return "skills";
};

const MAIN_VIEWS: View[] = ["skills", "projects", "mcp", "prompts", "sessions"];
const SHAREABLE_VIEWS: View[] = ["skills", "mcp", "prompts"];

function AppContent() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const shareBasket = useShareBasket();
  const [pasteImportOpen, setPasteImportOpen] = useState(false);
  const [clearShareConfirmOpen, setClearShareConfirmOpen] = useState(false);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const [clipboardHasShareLink, setClipboardHasShareLink] = useState(false);
  const shareMenuOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const shareMenuCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const clearShareMenuTimers = () => {
    if (shareMenuOpenTimerRef.current) {
      clearTimeout(shareMenuOpenTimerRef.current);
      shareMenuOpenTimerRef.current = null;
    }
    if (shareMenuCloseTimerRef.current) {
      clearTimeout(shareMenuCloseTimerRef.current);
      shareMenuCloseTimerRef.current = null;
    }
  };

  useEffect(() => clearShareMenuTimers, []);

  useEffect(() => {
    if (!shareMenuOpen || shareBasket.isOpen) {
      setClipboardHasShareLink(false);
      return;
    }
    let cancelled = false;
    void readClipboardText().then((clipText) => {
      if (cancelled) return;
      setClipboardHasShareLink(
        Boolean(clipText && extractDeeplinkFromText(clipText)),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [shareMenuOpen, shareBasket.isOpen]);

  const scheduleShareMenuOpen = () => {
    if (managementBusy || shareBasket.isOpen) return;
    if (shareMenuCloseTimerRef.current) {
      clearTimeout(shareMenuCloseTimerRef.current);
      shareMenuCloseTimerRef.current = null;
    }
    if (shareMenuOpen) return;
    if (shareMenuOpenTimerRef.current) {
      clearTimeout(shareMenuOpenTimerRef.current);
    }
    shareMenuOpenTimerRef.current = setTimeout(() => {
      shareMenuOpenTimerRef.current = null;
      setShareMenuOpen(true);
    }, 60);
  };

  const scheduleShareMenuClose = () => {
    if (shareMenuOpenTimerRef.current) {
      clearTimeout(shareMenuOpenTimerRef.current);
      shareMenuOpenTimerRef.current = null;
    }
    if (shareMenuCloseTimerRef.current) {
      clearTimeout(shareMenuCloseTimerRef.current);
    }
    shareMenuCloseTimerRef.current = setTimeout(() => {
      shareMenuCloseTimerRef.current = null;
      setShareMenuOpen(false);
    }, 140);
  };

  const [activeApp, setActiveApp] = useState<AppId>(getInitialApp);
  const sharedFeatureApp: AppId =
    activeApp === "claude-desktop" ? "claude" : activeApp;
  const [currentView, setCurrentView] = useState<View>(getInitialView);
  const [skillsDiscoverySource, setSkillsDiscoverySource] =
    useState<SkillsPageSource>("skillssh");
  const [skillsUpdateNoticeVisible, setSkillsUpdateNoticeVisible] =
    useState(false);
  const [promptSubView, setPromptSubView] = useState<"default" | "rtk">(
    "default",
  );
  const { data: routerState } = useSkillRouterStateQuery();
  const switchDeliveryModeMutation = useSwitchSkillDeliveryModeMutation();
  const [modeSwitchTarget, setModeSwitchTarget] =
    useState<SkillDeliveryMode | null>(null);
  const deliveryMode: SkillDeliveryMode = routerState?.deliveryMode ?? "main";
  const skillsSubView: "default" | "routing" =
    deliveryMode === "router" || deliveryMode === "hybrid"
      ? "routing"
      : "default";
  const [settingsDefaultTab, setSettingsDefaultTab] = useState("general");
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const [mcpManagementBusy, setMcpManagementBusy] = useState(false);
  const [skillsManagementBusy, setSkillsManagementBusy] = useState(false);
  const [skillsNavigationBusy, setSkillsNavigationBusy] = useState(false);
  const [promptManagementBusy, setPromptManagementBusy] = useState(false);
  const [promptNavigationBusy, setPromptNavigationBusy] = useState(false);
  const [skillsCheckUpdatesState, setSkillsCheckUpdatesState] =
    useState<SkillsCheckUpdatesState>({
      isChecking: false,
      hasSkills: false,
    });
  const { data: skillUpdates, refetch: checkSkillUpdates } =
    useCheckSkillUpdates();
  const skillUpdateCount = skillUpdates?.length ?? 0;

  const { data: settingsData } = useSettingsQuery();
  const startupViewApplied = useRef(false);
  const initialSkillUpdateChecked = useRef(false);

  // 按配置的频率自动静默检查 Skills 更新（默认每 6 小时；查询本身保持 disabled，避免缓存失效时重复下载仓库 ZIP）
  const skillUpdateCheckInterval =
    settingsData?.skillUpdateCheckInterval ?? "6h";
  useEffect(() => {
    if (!settingsData || skillUpdateCheckInterval === "off") {
      return;
    }

    if (!initialSkillUpdateChecked.current) {
      initialSkillUpdateChecked.current = true;
      void checkSkillUpdates();
    }

    if (skillUpdateCheckInterval === "startup") {
      return;
    }

    const intervalMsMap: Record<string, number> = {
      "1h": 60 * 60 * 1000,
      "3h": 3 * 60 * 60 * 1000,
      "6h": SKILL_UPDATE_CHECK_INTERVAL_MS,
      "12h": 12 * 60 * 60 * 1000,
      "24h": 24 * 60 * 60 * 1000,
      "7d": 7 * 24 * 60 * 60 * 1000,
    };
    const intervalMs =
      intervalMsMap[skillUpdateCheckInterval] ?? SKILL_UPDATE_CHECK_INTERVAL_MS;
    const timer = setInterval(() => void checkSkillUpdates(), intervalMs);
    return () => clearInterval(timer);
  }, [checkSkillUpdates, settingsData, skillUpdateCheckInterval]);
  const skillsButtonTitle =
    skillUpdateCount > 0
      ? `${t("skills.manage")} · ${t("skills.updatesFound", { count: skillUpdateCount })}`
      : t("skills.manage");
  const skillUpdateBadge = skillUpdateCount > 0 && currentView !== "skills" && (
    <span
      aria-hidden
      className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-orange-500"
    />
  );

  useEffect(() => {
    localStorage.setItem(VIEW_STORAGE_KEY, currentView);
  }, [currentView]);

  useEffect(() => {
    if (!settingsData || startupViewApplied.current) return;
    startupViewApplied.current = true;
    const preferredStartup =
      settingsData.startupPage ??
      (settingsData.openSkillsOnStartup ? "skills" : "last");
    if (
      !shareBasket.isLocalShare &&
      preferredStartup !== "last" &&
      MAIN_VIEWS.includes(preferredStartup as View)
    ) {
      setCurrentView(preferredStartup as View);
    }
  }, [settingsData, shareBasket.isLocalShare]);

  const useAppWindowControls =
    isLinux() && (settingsData?.useAppWindowControls ?? false);
  const dragBarHeight = useAppWindowControls ? 32 : DEFAULT_DRAG_BAR_HEIGHT;
  const contentTopOffset = dragBarHeight + HEADER_HEIGHT;
  const visibleApps = useMemo<VisibleApps>(
    () => ({
      ...DEFAULT_VISIBLE_APPS,
      ...settingsData?.visibleApps,
    }),
    [settingsData?.visibleApps],
  );

  const getFirstVisibleApp = (): AppId => {
    return APP_IDS.find((app) => visibleApps[app]) ?? "claude";
  };

  useEffect(() => {
    if (!visibleApps[activeApp]) {
      setActiveApp(getFirstVisibleApp());
    }
  }, [visibleApps, activeApp]);

  // Fallback from sessions view when switching to an app without session support
  useEffect(() => {
    if (
      currentView === "sessions" &&
      sharedFeatureApp !== "claude" &&
      sharedFeatureApp !== "codex" &&
      sharedFeatureApp !== "grokbuild" &&
      sharedFeatureApp !== "opencode" &&
      sharedFeatureApp !== "openclaw" &&
      sharedFeatureApp !== "gemini" &&
      sharedFeatureApp !== "antigravity" &&
      sharedFeatureApp !== "hermes" &&
      sharedFeatureApp !== "pi" &&
      sharedFeatureApp !== "mcode" &&
      sharedFeatureApp !== "dsh"
    ) {
      setCurrentView("skills");
    }
  }, [sharedFeatureApp, currentView]);

  const mainScrollRef = useRef<HTMLElement>(null);
  const promptPanelRef = useRef<PromptPanelHandle>(null);
  const [promptPrimaryAction, setPromptPrimaryAction] =
    useState<PromptPrimaryAction>("prompt");
  const [mcpBatchState, setMcpBatchState] = useState<{
    running: boolean;
    completed: number;
    total: number;
  }>({ running: false, completed: 0, total: 0 });
  const mcpPanelRef = useRef<any>(null);
  const skillsPageRef = useRef<any>(null);
  const unifiedSkillsPanelRef = useRef<any>(null);
  // 订阅未管理 Skill 的共享缓存（实际扫描由 UnifiedSkillsPanel 进入页面时触发）。
  // 这里 enabled 默认 false，仅用于「导入」按钮的绿点提示，不主动发起扫描。
  const { data: unmanagedSkills } = useScanUnmanagedSkills();
  const hasUnmanagedSkills = (unmanagedSkills?.length ?? 0) > 0;

  useTauriEvent<SyncStatusUpdatedPayload | null | undefined>(
    "webdav-sync-status-updated",
    async (payload) => {
      const statusPayload = payload ?? {};
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      if (statusPayload.source !== "auto" || statusPayload.status !== "error") {
        return;
      }
      toast.error(
        t("settings.webdavSync.autoSyncFailedToast", {
          error: statusPayload.error || t("common.unknown"),
        }),
      );
    },
  );

  useTauriEvent<SyncStatusUpdatedPayload | null | undefined>(
    "s3-sync-status-updated",
    async (payload) => {
      const statusPayload = payload ?? {};
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      if (statusPayload.source !== "auto" || statusPayload.status !== "error") {
        return;
      }
      toast.error(
        t("settings.s3Sync.autoSyncFailedToast", {
          error: statusPayload.error || t("common.unknown"),
        }),
      );
    },
  );

  useEffect(() => {
    let active = true;
    let unlistenResize: (() => void) | undefined;

    const setupWindowStateSync = async () => {
      try {
        const currentWindow = getCurrentWindow();
        const syncWindowMaximizedState = async () => {
          const maximized = await currentWindow.isMaximized();
          if (active) {
            setIsWindowMaximized(maximized);
          }
        };

        await syncWindowMaximizedState();
        unlistenResize = await currentWindow.onResized(() => {
          void syncWindowMaximizedState();
        });
      } catch (error) {
        console.error("[App] Failed to sync window maximized state", error);
      }
    };

    void setupWindowStateSync();
    return () => {
      active = false;
      unlistenResize?.();
    };
  }, []);

  useEffect(() => {
    // settingsData 未加载时跳过，避免用 fallback false 覆盖 Rust 侧已设好的装饰状态
    if (!settingsData) return;

    const syncWindowDecorations = async () => {
      try {
        await getCurrentWindow().setDecorations(!useAppWindowControls);
      } catch (error) {
        console.error("[App] Failed to update window decorations", error);
      }
    };

    void syncWindowDecorations();
  }, [useAppWindowControls, settingsData]);

  useEffect(() => {
    const checkMigration = async () => {
      try {
        const migrated = await invoke<boolean>("get_migration_result");
        if (migrated) {
          toast.success(
            t("migration.success", { defaultValue: "配置迁移成功" }),
            { closeButton: true },
          );
        }
      } catch (error) {
        console.error("[App] Failed to check migration result:", error);
      }
    };

    checkMigration();
  }, [t]);

  useEffect(() => {
    const checkSkillsMigration = async () => {
      try {
        const result = await invoke<{ count: number; error?: string } | null>(
          "get_skills_migration_result",
        );
        if (result?.error) {
          toast.error(t("migration.skillsFailed"), {
            description: t("migration.skillsFailedDescription"),
            closeButton: true,
          });
          console.error("[App] Skills SSOT migration failed:", result.error);
          return;
        }
        if (result && result.count > 0) {
          toast.success(t("migration.skillsSuccess", { count: result.count }), {
            closeButton: true,
          });
          await queryClient.invalidateQueries({ queryKey: ["skills"] });
        }
      } catch (error) {
        console.error("[App] Failed to check skills migration result:", error);
      }
    };

    checkSkillsMigration();
  }, [t, queryClient]);

  const currentViewRef = useRef(currentView);
  const managementBusy =
    mcpManagementBusy || skillsNavigationBusy || promptNavigationBusy;
  const managementBusyRef = useRef(false);
  managementBusyRef.current = managementBusy;

  useEffect(() => {
    currentViewRef.current = currentView;
  }, [currentView]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "," && (event.metaKey || event.ctrlKey)) {
        if (managementBusyRef.current || shareBasket.isLocalShare) {
          event.preventDefault();
          return;
        }
        event.preventDefault();
        setCurrentView("settings");
        return;
      }

      if (event.key !== "Escape" || event.defaultPrevented) return;

      if (document.body.style.overflow === "hidden") return;

      const view = currentViewRef.current;
      if (MAIN_VIEWS.includes(view)) return;
      if (managementBusyRef.current) return;

      if (isTextEditableTarget(event.target)) return;

      event.preventDefault();
      setCurrentView("skills");
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [shareBasket.isLocalShare]);

  const handleImportSuccess = async () => {
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["skills"] }),
        queryClient.invalidateQueries({ queryKey: ["skillGroups"] }),
        queryClient.invalidateQueries({
          queryKey: ["mcp", "all"],
          refetchType: "all",
        }),
        queryClient.invalidateQueries({ queryKey: ["projects"] }),
        queryClient.invalidateQueries({ queryKey: ["sessions"] }),
        queryClient.invalidateQueries({ queryKey: ["settings"] }),
      ]);
      window.dispatchEvent(new CustomEvent("prompt-imported"));
    } catch (error) {
      console.error("[App] Failed to refresh data after import", error);
    }
    try {
      await settingsApi.updateTrayMenu();
    } catch (error) {
      console.error("[App] Failed to refresh tray menu", error);
    }
  };

  const notifyWindowControlError = (error: unknown) => {
    toast.error(
      t("notifications.windowControlFailed", {
        defaultValue: "窗口控制失败：{{error}}",
        error: extractErrorMessage(error),
      }),
    );
  };

  const handleWindowMinimize = async () => {
    try {
      await getCurrentWindow().minimize();
    } catch (error) {
      console.error("[App] Failed to minimize window", error);
      notifyWindowControlError(error);
    }
  };

  const handleWindowToggleMaximize = async () => {
    try {
      const currentWindow = getCurrentWindow();
      await currentWindow.toggleMaximize();
      setIsWindowMaximized(await currentWindow.isMaximized());
    } catch (error) {
      console.error("[App] Failed to toggle maximize", error);
      notifyWindowControlError(error);
    }
  };

  const handleWindowClose = async () => {
    try {
      await getCurrentWindow().close();
    } catch (error) {
      console.error("[App] Failed to close window", error);
      notifyWindowControlError(error);
    }
  };

  const handleOpenSkillsDiscovery = () => {
    setSkillsDiscoverySource("skillssh");
    setCurrentView("skillsDiscovery");
  };

  const renderContent = () => {
    const content = (() => {
      switch (currentView) {
        case "settings":
          return (
            <SettingsPage
              open={true}
              onOpenChange={() => setCurrentView("skills")}
              onImportSuccess={handleImportSuccess}
              defaultTab={settingsDefaultTab}
            />
          );
        case "prompts":
          if (promptSubView === "rtk") {
            return <RtkDashboard onBack={() => setPromptSubView("default")} />;
          }
          return (
            <PromptPanel
              ref={promptPanelRef}
              open={true}
              onOpenChange={() => setCurrentView("skills")}
              appId={sharedFeatureApp}
              onInteractionBlockedChange={setPromptManagementBusy}
              onNavigationBlockedChange={setPromptNavigationBusy}
              onPrimaryActionChange={setPromptPrimaryAction}
            />
          );
        case "skillsDiscovery":
          return (
            <SkillsPage
              ref={skillsPageRef}
              initialApp={
                sharedFeatureApp === "openclaw" ? "claude" : sharedFeatureApp
              }
              onSourceChange={setSkillsDiscoverySource}
            />
          );
        case "mcp":
          return (
            <UnifiedMcpPanel
              ref={mcpPanelRef}
              onOpenChange={() => setCurrentView("skills")}
              onInteractionBlockedChange={setMcpManagementBusy}
              onBatchStateChange={setMcpBatchState}
              autoProbeRemote={
                settingsData ? (settingsData.mcpAutoProbeRemote ?? true) : false
              }
              visibleApps={
                settingsData?.skillsFollowVisibleApps ? visibleApps : undefined
              }
            />
          );
        case "sessions":
          return (
            <SessionManagerPage
              key={sharedFeatureApp}
              appId={sharedFeatureApp}
            />
          );
        case "projects":
          return <ProjectsPage />;
        case "skills":
        default:
          return (
            <UnifiedSkillsPanel
              ref={unifiedSkillsPanelRef}
              onOpenDiscovery={handleOpenSkillsDiscovery}
              onInteractionBlockedChange={setSkillsManagementBusy}
              onNavigationBlockedChange={setSkillsNavigationBusy}
              onCheckUpdatesStateChange={setSkillsCheckUpdatesState}
              onUpdateNoticeVisibleChange={setSkillsUpdateNoticeVisible}
              visibleApps={
                settingsData?.skillsFollowVisibleApps ? visibleApps : undefined
              }
              currentApp={
                sharedFeatureApp === "openclaw" ? "claude" : sharedFeatureApp
              }
            />
          );
      }
    })();

    return (
      <AnimatePresence mode="wait">
        <motion.div
          key={currentView}
          className="flex flex-1 min-h-0 flex-col"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
        >
          {content}
        </motion.div>
      </AnimatePresence>
    );
  };

  return (
    <div
      className="flex flex-col h-screen overflow-hidden bg-background text-foreground selection:bg-primary/30 pb-4"
      style={{ overflowX: "hidden", paddingTop: contentTopOffset }}
    >
      {(dragBarHeight > 0 || useAppWindowControls) && (
        <div
          className="fixed top-0 left-0 right-0 z-[70] flex items-center justify-end px-2"
          data-tauri-drag-region
          style={{ WebkitAppRegion: "drag", height: dragBarHeight } as any}
        >
          {useAppWindowControls && (
            <div
              className="flex items-center gap-1"
              style={{ WebkitAppRegion: "no-drag" } as any}
            >
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void handleWindowMinimize()}
                title={t("header.windowMinimize")}
                className="h-7 w-7"
              >
                <Minus className="w-4 h-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void handleWindowToggleMaximize()}
                title={
                  isWindowMaximized
                    ? t("header.windowRestore")
                    : t("header.windowMaximize")
                }
                className="h-7 w-7"
              >
                {isWindowMaximized ? (
                  <Minimize2 className="w-4 h-4" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => void handleWindowClose()}
                title={t("header.windowClose")}
                className="h-7 w-7 hover:bg-red-500/15 hover:text-red-500"
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
          )}
        </div>
      )}

      <header
        className="fixed z-50 w-full transition-all duration-300 bg-background"
        {...DRAG_REGION_ATTR}
        style={
          {
            ...DRAG_REGION_STYLE,
            top: dragBarHeight,
            height: HEADER_HEIGHT,
          } as any
        }
      >
        <div
          className="flex h-full items-center justify-between gap-2 px-6"
          {...DRAG_REGION_ATTR}
          style={{ ...DRAG_REGION_STYLE } as any}
        >
          <div
            className="flex items-center gap-1"
            style={{ WebkitAppRegion: "no-drag" } as any}
          >
            {!MAIN_VIEWS.includes(currentView) ? (
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  disabled={managementBusy}
                  aria-label={t("common.back")}
                  onClick={() => setCurrentView("skills")}
                  className={cn(
                    "mr-2 rounded-lg",
                    managementBusy && "disabled:opacity-100",
                  )}
                >
                  <ArrowLeft className="w-4 h-4" />
                </Button>
                <h1 className="text-lg font-semibold">
                  {currentView === "settings" && t("settings.title")}
                  {currentView === "skillsDiscovery" && t("skills.title")}
                </h1>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <img
                  src={appIcon}
                  alt="MSkills"
                  className="h-10 w-10 object-contain"
                  draggable={false}
                />
                {/* 技能组：整套全部 Agent 的 Skill 启用配置快照 */}
                {currentView === "skills" && (
                  <>
                    <SkillGroupSwitcher
                      appIds={
                        settingsData?.skillsFollowVisibleApps
                          ? SKILLS_APP_IDS.filter((app) =>
                              app === "claude"
                                ? visibleApps.claude ||
                                  visibleApps["claude-desktop"]
                                : Boolean(visibleApps[app]),
                            )
                          : SKILLS_APP_IDS
                      }
                    />
                    <div aria-hidden className="mx-1 h-5 w-px bg-border" />
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-1 min-w-0 items-center gap-1.5">
            {/* 当前页操作紧跟左侧分组，shrink-0 不被挤出 */}
            <div className="flex shrink-0 items-center py-4">
              <div
                className="flex shrink-0 items-center gap-1.5"
                style={{ WebkitAppRegion: "no-drag" } as any}
              >
                {currentView === "prompts" &&
                  promptSubView !== "rtk" &&
                  promptPrimaryAction && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={promptManagementBusy}
                      onClick={() => promptPanelRef.current?.openAdd()}
                      className="hover:bg-black/5 disabled:opacity-100 dark:hover:bg-white/5"
                    >
                      <Plus className="w-4 h-4 mr-2" />
                      {t(
                        promptPrimaryAction === "template"
                          ? "pi.prompts.newTemplate"
                          : "prompts.add",
                      )}
                    </Button>
                  )}
                {currentView === "mcp" && (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={mcpManagementBusy}
                      onClick={() => mcpPanelRef.current?.openAdd()}
                      className="gap-1 px-2.5 hover:bg-black/5 disabled:opacity-100 dark:hover:bg-white/5"
                    >
                      <Plus className="w-4 h-4" />
                      {t("mcp.addMcp")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={mcpManagementBusy}
                      onClick={() => mcpPanelRef.current?.openImport()}
                      className="gap-1 px-2.5 hover:bg-black/5 disabled:opacity-100 dark:hover:bg-white/5"
                    >
                      <Download className="w-4 h-4" />
                      {t("mcp.importExisting")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={mcpManagementBusy}
                      onClick={() =>
                        mcpBatchState.running
                          ? mcpPanelRef.current?.stopTestAll()
                          : mcpPanelRef.current?.testAll()
                      }
                      className="gap-1 px-2.5 hover:bg-black/5 disabled:opacity-100 dark:hover:bg-white/5"
                    >
                      {mcpBatchState.running ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Activity className="w-4 h-4" />
                      )}
                      {mcpBatchState.running
                        ? mcpBatchState.total > 0
                          ? `${t("mcp.health.testingAll")} ${mcpBatchState.completed}/${mcpBatchState.total}`
                          : t("mcp.health.testingAll")
                        : t("mcp.health.testAll")}
                    </Button>
                  </>
                )}
                {currentView === "skills" && (
                  <>
                    {/* 往列表里加 Skill 的入口收进一个菜单，工具栏只留添加 / 发现 / 检查更新 */}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={
                            skillsManagementBusy || shareBasket.isLocalShare
                          }
                          className="relative hover:bg-black/5 disabled:opacity-100 dark:hover:bg-white/5"
                          title={
                            hasUnmanagedSkills
                              ? t("skills.unmanagedAvailable")
                              : undefined
                          }
                        >
                          <PackagePlus className="w-4 h-4" />
                          {t("skills.add")}
                          <ChevronDown className="w-3.5 h-3.5 -ml-0.5 opacity-60" />
                          {hasUnmanagedSkills && (
                            <span
                              className="absolute top-1 right-1 h-2 w-2 rounded-full bg-green-500"
                              aria-hidden="true"
                            />
                          )}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="min-w-44">
                        <DropdownMenuItem
                          onSelect={() =>
                            unifiedSkillsPanelRef.current?.openCreate()
                          }
                        >
                          <Plus className="w-4 h-4 mr-2" />
                          {t("skills.create.button")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() =>
                            unifiedSkillsPanelRef.current?.openInstallFromZip()
                          }
                        >
                          <FolderArchive className="w-4 h-4 mr-2" />
                          {t("skills.installFromZip.button")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() =>
                            unifiedSkillsPanelRef.current?.openImport()
                          }
                        >
                          <Download className="w-4 h-4 mr-2" />
                          {t("skills.import")}
                          {hasUnmanagedSkills && (
                            <span
                              className="ml-auto h-2 w-2 rounded-full bg-green-500"
                              aria-hidden="true"
                            />
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onSelect={() =>
                            unifiedSkillsPanelRef.current?.openRestoreFromBackup()
                          }
                        >
                          <History className="w-4 h-4 mr-2" />
                          {t("skills.restoreFromBackup.button")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={
                        skillsManagementBusy || shareBasket.isLocalShare
                      }
                      onClick={() =>
                        unifiedSkillsPanelRef.current?.openDiscovery()
                      }
                      className="hover:bg-black/5 disabled:opacity-100 dark:hover:bg-white/5"
                    >
                      <Sparkles className="w-4 h-4" />
                      {t("skills.discover")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={
                        skillsManagementBusy ||
                        shareBasket.isLocalShare ||
                        skillsCheckUpdatesState.isChecking ||
                        !skillsCheckUpdatesState.hasSkills
                      }
                      onClick={() =>
                        unifiedSkillsPanelRef.current?.checkUpdates()
                      }
                      className={cn(
                        "relative hover:bg-black/5 dark:hover:bg-white/5",
                        skillsManagementBusy && "disabled:opacity-100",
                      )}
                    >
                      {skillsCheckUpdatesState.isChecking ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <RefreshCw className="w-4 h-4" />
                      )}
                      {skillsCheckUpdatesState.isChecking
                        ? t("skills.checkingUpdates")
                        : t("skills.checkUpdates")}
                      {skillUpdateCount > 0 &&
                        !skillsCheckUpdatesState.isChecking &&
                        !skillsUpdateNoticeVisible && (
                          <span className="pointer-events-none absolute -right-1.5 -top-1.5 z-10 min-w-3.5 rounded-full bg-orange-500 px-1 text-center text-[10px] font-medium leading-[15px] text-white">
                            {skillUpdateCount}
                          </span>
                        )}
                    </Button>
                  </>
                )}
                {currentView === "skillsDiscovery" && (
                  <>
                    {getSkillsPageHeaderActions(skillsDiscoverySource).map(
                      ({ key, labelKey, Icon, execute }) => (
                        <Button
                          key={key}
                          variant="ghost"
                          size="sm"
                          onClick={() => execute(skillsPageRef.current)}
                          className="hover:bg-black/5 dark:hover:bg-white/5"
                        >
                          <Icon className="w-4 h-4 mr-2" />
                          {t(labelKey)}
                        </Button>
                      ),
                    )}
                  </>
                )}
              </div>
            </div>
            {/* 弹性中段兼作留白：空间不足时由 AppSwitcher 自行收纳溢出应用 */}
            <div className="flex flex-1 min-w-0 items-center overflow-hidden py-4">
              {(currentView === "prompts" || currentView === "sessions") && (
                <AppSwitcher
                  activeApp={activeApp}
                  onSwitch={(app) => {
                    setActiveApp(app);
                    if (currentView === "prompts" && promptSubView === "rtk") {
                      setPromptSubView("default");
                    }
                  }}
                  visibleApps={visibleApps}
                  suppressActiveHighlight={
                    currentView === "prompts" && promptSubView === "rtk"
                  }
                />
              )}
            </div>
            {/* Skills 中间工具槽：三态可回收三角切换器（平铺 / 路由 / 混合） */}
            {currentView === "skills" && !shareBasket.isLocalShare && (
              <div
                className="flex shrink-0 items-center gap-1.5 px-1 mr-1"
                style={{ WebkitAppRegion: "no-drag" } as any}
              >
                <SkillDeliveryModeSwitcher
                  currentMode={deliveryMode}
                  disabled={
                    skillsManagementBusy || switchDeliveryModeMutation.isPending
                  }
                  onSelectMode={(mode) => {
                    const needsInitialSetupDialog =
                      (mode === "router" || mode === "hybrid") &&
                      !routerState?.bidirectionalSync &&
                      !Object.values(routerState?.foldApps ?? {}).some((apps) =>
                        Object.values(apps ?? {}).some(Boolean),
                      );
                    if (needsInitialSetupDialog) {
                      setModeSwitchTarget(mode);
                      return;
                    }
                    void switchDeliveryModeMutation.mutateAsync({
                      mode,
                      syncFromMain: false,
                    });
                  }}
                />
              </div>
            )}
            {/* 提示词中间工具槽：RTK（未来可在此并排扩展其它工具） */}
            {currentView === "prompts" && (
              <div
                className="flex shrink-0 items-center gap-1.5 px-1 mr-1"
                style={{ WebkitAppRegion: "no-drag" } as any}
              >
                <button
                  type="button"
                  onClick={() =>
                    setPromptSubView((prev) =>
                      prev === "rtk" ? "default" : "rtk",
                    )
                  }
                  className={cn(
                    "h-7 px-3 text-xs font-semibold rounded-lg border transition-all cursor-pointer select-none",
                    promptSubView === "rtk"
                      ? "bg-foreground text-background border-foreground shadow-xs"
                      : "bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground border-border/60",
                  )}
                  title="RTK 终端命令输出优化与统计"
                >
                  RTK
                </button>
              </div>
            )}
            {/* 页面导航和设置固定在最右，切页时位置不动 */}
            {MAIN_VIEWS.includes(currentView) && (
              <div
                className="flex shrink-0 items-center gap-2"
                style={{ WebkitAppRegion: "no-drag" } as any}
              >
                <nav className="flex items-center gap-1 p-1 bg-muted rounded-xl">
                  {(
                    [
                      [
                        "skills",
                        skillsButtonTitle,
                        <Sparkles key="i" className="w-4 h-4" />,
                      ],
                      [
                        "projects",
                        t("projects.title"),
                        <FolderGit2 key="i" className="w-4 h-4" />,
                      ],
                      ["mcp", t("mcp.title"), <McpIcon key="i" size={16} />],
                      [
                        "prompts",
                        t("prompts.manage"),
                        <Book key="i" className="w-4 h-4" />,
                      ],
                      [
                        "sessions",
                        t("sessionManager.title"),
                        <History key="i" className="w-4 h-4" />,
                      ],
                    ] as const
                  ).map(([view, title, icon]) => {
                    const disabledForShare = shareBasket.isLocalShare
                      ? view !== "skills"
                      : shareBasket.isOpen && !SHAREABLE_VIEWS.includes(view);
                    return (
                      <Button
                        key={view}
                        variant="ghost"
                        size="sm"
                        disabled={
                          (managementBusy && currentView !== view) ||
                          disabledForShare
                        }
                        onClick={() => {
                          if (view === "prompts" && currentView === "prompts") {
                            setPromptSubView("default");
                          } else if (
                            view === "skills" &&
                            currentView === "skills"
                          ) {
                            if (skillsSubView === "routing") {
                              setModeSwitchTarget("main");
                            }
                          } else {
                            setCurrentView(view);
                            if (view === "prompts") {
                              setPromptSubView("default");
                            }
                          }
                        }}
                        aria-current={currentView === view ? "page" : undefined}
                        className={cn(
                          "relative w-8 px-2 text-muted-foreground hover:text-foreground",
                          disabledForShare && "disabled:opacity-30",
                          currentView === view &&
                            "bg-background text-foreground shadow-sm hover:bg-background",
                        )}
                        title={title}
                      >
                        {icon}
                        {view === "skills" && skillUpdateBadge}
                      </Button>
                    );
                  })}
                </nav>
                <div aria-hidden className="h-5 w-px bg-border" />
                <UpdateBadge
                  onClick={() => {
                    if (shareBasket.isOpen) return;
                    setSettingsDefaultTab("about");
                    setCurrentView("settings");
                  }}
                />
                <div className="flex items-center gap-0.5">
                  <Popover
                    open={shareMenuOpen && !shareBasket.isOpen}
                    onOpenChange={(open) => {
                      clearShareMenuTimers();
                      setShareMenuOpen(open);
                    }}
                  >
                    <PopoverTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={managementBusy}
                        aria-label={t("share.toolbarShare")}
                        onMouseEnter={scheduleShareMenuOpen}
                        onMouseLeave={scheduleShareMenuClose}
                        onClick={(e) => {
                          e.preventDefault();
                          clearShareMenuTimers();
                          if (shareBasket.isOpen) {
                            setShareMenuOpen(false);
                            shareBasket.closeBasket();
                          } else {
                            setShareMenuOpen(true);
                          }
                        }}
                        className={cn(
                          "relative h-8 w-8 rounded-lg hover:bg-black/5 dark:hover:bg-white/5",
                          (shareBasket.isOpen || shareMenuOpen) &&
                            "bg-primary/15 text-primary hover:bg-primary/20",
                        )}
                      >
                        <Share2 className="w-4 h-4" />
                        {shareBasket.totalCount > 0 && (
                          <span className="pointer-events-none absolute -right-1 -top-1 z-10 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-[16px] text-primary-foreground tabular-nums">
                            {shareBasket.totalCount}
                          </span>
                        )}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="end"
                      alignOffset={-48}
                      collisionPadding={8}
                      sideOffset={6}
                      onMouseEnter={() => {
                        if (shareMenuCloseTimerRef.current) {
                          clearTimeout(shareMenuCloseTimerRef.current);
                          shareMenuCloseTimerRef.current = null;
                        }
                      }}
                      onMouseLeave={scheduleShareMenuClose}
                      className="w-auto min-w-[126px] p-1"
                    >
                      <div className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            clearShareMenuTimers();
                            setShareMenuOpen(false);
                            setCurrentView("skills");
                            shareBasket.openLocalBasket();
                          }}
                          className="group flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2 py-1.5 text-sm text-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                        >
                          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground transition-colors group-hover:bg-primary/15 group-hover:text-primary">
                            <FolderArchive className="w-3.5 h-3.5" />
                          </span>
                          {t("share.toolbarLocalShare")}
                        </button>
                        <div
                          role="button"
                          tabIndex={0}
                          className="group flex w-full cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm text-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                          onClick={() => {
                            clearShareMenuTimers();
                            setShareMenuOpen(false);
                            if (shareBasket.isOpen) {
                              shareBasket.closeBasket();
                            } else {
                              if (!SHAREABLE_VIEWS.includes(currentView)) {
                                setCurrentView("skills");
                              }
                              shareBasket.openBasket();
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              e.currentTarget.click();
                            }
                          }}
                        >
                          <span className="inline-flex items-center gap-2">
                            <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-muted text-muted-foreground transition-colors group-hover:bg-primary/15 group-hover:text-primary">
                              <Link2 className="w-3.5 h-3.5" />
                            </span>
                            <span>
                              {shareBasket.isOpen
                                ? t("share.menuCloseBasket")
                                : t("share.toolbarLinkShare")}
                            </span>
                          </span>
                          {shareBasket.totalCount > 0 && (
                            <button
                              type="button"
                              title={t("share.cancelShareTitle")}
                              onClick={(e) => {
                                e.stopPropagation();
                                clearShareMenuTimers();
                                setShareMenuOpen(false);
                                setClearShareConfirmOpen(true);
                              }}
                              className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-semibold text-primary tabular-nums transition-colors hover:bg-destructive/15 hover:text-destructive"
                            >
                              {t("share.selectedCountBadge", {
                                count: shareBasket.totalCount,
                              })}
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          className={cn(
                            "group flex w-full items-center justify-between gap-2.5 whitespace-nowrap rounded-md px-2 py-1.5 text-sm transition-colors",
                            clipboardHasShareLink
                              ? "bg-emerald-500/10 font-medium text-foreground hover:bg-emerald-500/16"
                              : "text-foreground hover:bg-accent hover:text-accent-foreground",
                          )}
                          onClick={() => {
                            clearShareMenuTimers();
                            setShareMenuOpen(false);
                            setPasteImportOpen(true);
                          }}
                        >
                          <span className="inline-flex items-center gap-2">
                            <span
                              className={cn(
                                "inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md transition-colors",
                                clipboardHasShareLink
                                  ? "bg-emerald-500/18 text-emerald-600 dark:text-emerald-400"
                                  : "bg-muted text-muted-foreground group-hover:bg-primary/15 group-hover:text-primary",
                              )}
                            >
                              <Import className="w-3.5 h-3.5" />
                            </span>
                            <span
                              className={cn(
                                "relative inline-flex items-center",
                                clipboardHasShareLink && "pr-3",
                              )}
                            >
                              <span>
                                {clipboardHasShareLink
                                  ? t("share.importDetectedClick")
                                  : t("share.toolbarImport")}
                              </span>
                              {clipboardHasShareLink && (
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute -bottom-[3px] -right-[3px] h-3.5 w-3.5"
                                >
                                  <span className="share-ripple-ring" />
                                  <Pointer className="share-hand-tap relative h-[13px] w-[13px] fill-white text-emerald-600 drop-shadow-[0_1px_1px_rgba(255,255,255,0.9)] dark:fill-background dark:text-emerald-400 dark:drop-shadow-none" />
                                </span>
                              )}
                            </span>
                          </span>
                        </button>
                      </div>
                    </PopoverContent>
                  </Popover>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={shareBasket.isOpen}
                    onClick={() => {
                      setSettingsDefaultTab("general");
                      setCurrentView("settings");
                    }}
                    title={t("common.settings")}
                    aria-label={t("common.settings")}
                    className="h-8 w-8 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-35"
                  >
                    <Settings className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <main
          ref={mainScrollRef}
          className="flex-1 min-w-0 min-h-0 flex flex-col overflow-y-auto animate-fade-in"
        >
          {renderContent()}
        </main>
        {SHAREABLE_VIEWS.includes(currentView) && <ShareBasketDrawer />}
      </div>

      <PasteImportDialog
        open={pasteImportOpen}
        onOpenChange={setPasteImportOpen}
        onParsed={(req) => dispatchOpenDeeplinkImport(req)}
      />
      <ConfirmDialog
        isOpen={clearShareConfirmOpen}
        title={t("share.cancelShareTitle")}
        message={t("share.cancelShareMessage", {
          count: shareBasket.totalCount,
        })}
        confirmText={t("share.cancelShareConfirm")}
        onConfirm={() => {
          shareBasket.clearAll();
          setClearShareConfirmOpen(false);
        }}
        onCancel={() => setClearShareConfirmOpen(false)}
      />
      <SkillModeSwitchDialog
        open={modeSwitchTarget !== null}
        targetMode={modeSwitchTarget}
        routerState={routerState}
        visibleApps={
          settingsData?.skillsFollowVisibleApps ? visibleApps : undefined
        }
        isSubmitting={switchDeliveryModeMutation.isPending}
        onCancel={() => setModeSwitchTarget(null)}
        onConfirm={async (syncFromMain) => {
          if (!modeSwitchTarget) return;
          try {
            await switchDeliveryModeMutation.mutateAsync({
              mode: modeSwitchTarget,
              syncFromMain,
            });
            setModeSwitchTarget(null);
          } catch {
            // 错误已由 mutation onError 提示
          }
        }}
      />
      <DeepLinkImportDialog />
      <FirstRunNoticeDialog />
    </div>
  );
}

function App() {
  return (
    <ShareBasketProvider>
      <AppContent />
    </ShareBasketProvider>
  );
}

export default App;
