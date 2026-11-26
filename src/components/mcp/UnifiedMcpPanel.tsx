import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Activity,
  Edit3,
  ExternalLink,
  Filter,
  Loader2,
  Search,
  Server,
  Share2,
  Tag,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  useAllMcpServers,
  useBulkToggleMcpApp,
  useToggleMcpApp,
  useDeleteMcpServer,
  useImportMcpFromApps,
  useMcpHealth,
  isMcpErrorStatus,
  isMcpHealthResultFresh,
  isMcpRemoteTransport,
} from "@/hooks/useMcp";
import { useViewState } from "@/hooks/useViewState";
import type {
  McpBatchTestState,
  McpServer,
  McpTestResult,
  VisibleApps,
} from "@/types";
import type { AppId } from "@/lib/api/types";
import McpFormModal from "./McpFormModal";
import {
  McpHealthDrawer,
  McpHealthStatusPill,
  getMcpItemToneClass,
} from "./McpHealthStatusPill";
import { ConfirmDialog } from "../ConfirmDialog";
import { settingsApi } from "@/lib/api";
import { mcpPresets } from "@/config/mcpPresets";
import { toast } from "sonner";
import { isMcpAppId, MCP_APP_IDS } from "@/config/appConfig";
import { AppCountBar } from "@/components/common/AppCountBar";
import { AppToggleGroup } from "@/components/common/AppToggleGroup";
import { ManagementListSearch } from "@/components/common/ManagementListSearch";
import { getMcpServerTags, getMcpTagBadgeClass } from "@/utils/mcpTags";
import { ShareSelectionBar } from "@/components/share/ShareSelectionBar";
import { useShareBasket } from "@/contexts/ShareBasketContext";
import { hasPendingPlaceholders } from "@/utils/shareLink";
import { cn } from "@/lib/utils";

function getMcpSearchText(id: string, server: McpServer): string {
  const spec = server.server ?? {};
  const values: unknown[] = [
    id,
    server.id,
    server.name,
    server.description,
    ...(Array.isArray(server.tags) ? server.tags : []),
    spec.type,
    spec.command,
    ...(Array.isArray(spec.args) ? spec.args : []),
    spec.cwd,
    spec.url,
    server.homepage,
    server.docs,
    server.source,
  ];

  // Keep this an explicit allow-list. In particular, env and headers may
  // contain credentials and must never become part of the searchable text.
  return values
    .filter((value): value is string => typeof value === "string")
    .join("\n")
    .toLowerCase();
}

function getTransportKind(server: McpServer): "stdio" | "http" | "sse" {
  const t = server.server?.type;
  if (t === "http" || t === "sse") return t;
  return "stdio";
}

function getTransportLabel(server: McpServer): string {
  return getTransportKind(server).toUpperCase();
}

function getMcpEndpointSummary(server: McpServer): string {
  const spec = server.server ?? {};
  if (typeof spec.url === "string" && spec.url.trim()) {
    return spec.url.trim().replace(/:\/\/[^/@]+@/, "://***@");
  }
  if (typeof spec.command === "string" && spec.command.trim()) {
    const args = Array.isArray(spec.args)
      ? spec.args.filter(
          (a): a is string => typeof a === "string" && a.length > 0,
        )
      : [];
    return [spec.command.trim(), ...args].join(" ");
  }
  return "";
}

interface UnifiedMcpPanelProps {
  onOpenChange: (open: boolean) => void;
  onInteractionBlockedChange?: (blocked: boolean) => void;
  onBatchStateChange?: (state: McpBatchTestState) => void;
  visibleApps?: VisibleApps;
  autoProbeRemote?: boolean;
}

export interface UnifiedMcpPanelHandle {
  openAdd: () => void;
  openImport: () => void;
  testAll: () => void;
  stopTestAll: () => void;
}

const UnifiedMcpPanel = React.forwardRef<
  UnifiedMcpPanelHandle,
  UnifiedMcpPanelProps
>(
  (
    {
      onOpenChange: _onOpenChange,
      onInteractionBlockedChange,
      onBatchStateChange,
      visibleApps,
      autoProbeRemote = true,
    },
    ref,
  ) => {
    const { t } = useTranslation();
    const shareBasket = useShareBasket();
    const [isFormOpen, setIsFormOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useViewState("mcp.search", "");
    const [transportFilter, setTransportFilter] = useViewState<
      "all" | "stdio" | "http" | "sse"
    >("mcp.transportFilter", "all");
    const [tagFilter, setTagFilter] = useViewState<string>(
      "mcp.tagFilter",
      "all",
    );
    const [statusFilter, setStatusFilter] = useState<"all" | "ok" | "failed">(
      "all",
    );
    const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
    const [writePending, setWritePending] = useState(false);
    const writeLockRef = React.useRef(false);
    const [confirmDialog, setConfirmDialog] = useState<{
      isOpen: boolean;
      title: string;
      message: string;
      onConfirm: () => void;
    } | null>(null);

    const { data: serversMap, isLoading } = useAllMcpServers();
    const toggleAppMutation = useToggleMcpApp();
    const bulkToggleAppMutation = useBulkToggleMcpApp();
    const deleteServerMutation = useDeleteMcpServer();
    const importMutation = useImportMcpFromApps();
    const {
      results: healthResults,
      testingIds,
      batchState,
      testServer,
      testAllServers,
      stopBatchTest,
      reconcileCache,
    } = useMcpHealth();

    const mutationPending =
      toggleAppMutation.isPending ||
      bulkToggleAppMutation.isPending ||
      deleteServerMutation.isPending ||
      importMutation.isPending;
    const interactionBlocked =
      writePending || mutationPending || isFormOpen || confirmDialog !== null;

    React.useEffect(() => {
      onInteractionBlockedChange?.(interactionBlocked);
    }, [interactionBlocked, onInteractionBlockedChange]);

    React.useEffect(
      () => () => onInteractionBlockedChange?.(false),
      [onInteractionBlockedChange],
    );

    React.useEffect(() => {
      onBatchStateChange?.(batchState);
    }, [batchState, onBatchStateChange]);

    const beginWrite = (allowOpenConfirmation = false) => {
      if (
        writeLockRef.current ||
        mutationPending ||
        isFormOpen ||
        (!allowOpenConfirmation && confirmDialog !== null)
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

    const serverEntries = useMemo((): Array<[string, McpServer]> => {
      if (!serversMap) return [];
      return Object.entries(serversMap);
    }, [serversMap]);

    const visibleMcpAppIds = useMemo(() => {
      if (!visibleApps) return MCP_APP_IDS;
      const filtered = MCP_APP_IDS.filter((app) =>
        app === "claude"
          ? visibleApps.claude || visibleApps["claude-desktop"]
          : Boolean(visibleApps[app]),
      );
      return filtered.length > 0 ? filtered : MCP_APP_IDS;
    }, [visibleApps]);

    React.useEffect(() => {
      if (serversMap) {
        reconcileCache?.(serversMap);
      }
    }, [serversMap, reconcileCache]);

    const autoTestedOnEnterRef = React.useRef(false);
    React.useEffect(() => {
      if (
        !autoProbeRemote ||
        autoTestedOnEnterRef.current ||
        isLoading ||
        serverEntries.length === 0
      ) {
        return;
      }
      autoTestedOnEnterRef.current = true;
      // 仅对缓存缺失或超过 30 分钟 TTL 的远程 HTTP/SSE 服务静默探测；STDIO 本地命令不自动拉起
      const staleRemoteIds = serverEntries
        .filter(([, server]) => isMcpRemoteTransport(server))
        .map(([id]) => id)
        .filter(
          (id) => !testingIds[id] && !isMcpHealthResultFresh(healthResults[id]),
        );
      if (staleRemoteIds.length > 0 && !batchState.running) {
        void testAllServers(staleRemoteIds);
      }
    }, [
      autoProbeRemote,
      isLoading,
      serverEntries,
      healthResults,
      testingIds,
      batchState.running,
      testAllServers,
    ]);

    const healthCounts = useMemo(() => {
      let ok = 0;
      let failed = 0;
      let idle = 0;
      for (const [id] of serverEntries) {
        const res = healthResults[id];
        if (!res) {
          idle += 1;
        } else if (res.status === "ok") {
          ok += 1;
        } else {
          failed += 1;
        }
      }
      return { ok, failed, idle, tested: ok + failed };
    }, [serverEntries, healthResults]);

    React.useEffect(() => {
      if (statusFilter === "failed" && healthCounts.failed === 0) {
        setStatusFilter("all");
      } else if (statusFilter === "ok" && healthCounts.ok === 0) {
        setStatusFilter("all");
      }
    }, [statusFilter, healthCounts.failed, healthCounts.ok]);

    const transportCounts = useMemo(() => {
      const counts = { stdio: 0, http: 0, sse: 0 };
      for (const [, server] of serverEntries) {
        counts[getTransportKind(server)] += 1;
      }
      return counts;
    }, [serverEntries]);

    const availableTags = useMemo(() => {
      const map = new Map<string, { tag: string; count: number }>();
      for (const [id, server] of serverEntries) {
        for (const tag of getMcpServerTags(id, server)) {
          const key = tag.toLowerCase();
          const existing = map.get(key);
          if (existing) {
            existing.count += 1;
          } else {
            map.set(key, { tag, count: 1 });
          }
        }
      }
      return Array.from(map.values()).sort(
        (a, b) => b.count - a.count || a.tag.localeCompare(b.tag),
      );
    }, [serverEntries]);

    React.useEffect(() => {
      if (transportFilter !== "all" && transportCounts[transportFilter] === 0) {
        setTransportFilter("all");
      }
    }, [transportFilter, transportCounts, setTransportFilter]);

    React.useEffect(() => {
      if (
        tagFilter !== "all" &&
        !availableTags.some(
          (item) => item.tag.toLowerCase() === tagFilter.toLowerCase(),
        )
      ) {
        setTagFilter("all");
      }
    }, [tagFilter, availableTags, setTagFilter]);

    const normalizedSearchQuery = searchQuery.trim().toLowerCase();
    const filteredServerEntries = useMemo(() => {
      return serverEntries.filter(([id, server]) => {
        if (statusFilter === "ok" && healthResults[id]?.status !== "ok") {
          return false;
        }
        if (
          statusFilter === "failed" &&
          !isMcpErrorStatus(healthResults[id]?.status)
        ) {
          return false;
        }
        if (
          transportFilter !== "all" &&
          getTransportKind(server) !== transportFilter
        ) {
          return false;
        }
        if (tagFilter !== "all") {
          const serverTags = getMcpServerTags(id, server);
          const target = tagFilter.toLowerCase();
          if (!serverTags.some((t) => t.toLowerCase() === target)) {
            return false;
          }
        }
        if (
          normalizedSearchQuery &&
          !getMcpSearchText(id, server).includes(normalizedSearchQuery)
        ) {
          return false;
        }
        return true;
      });
    }, [
      normalizedSearchQuery,
      statusFilter,
      transportFilter,
      tagFilter,
      serverEntries,
      healthResults,
    ]);

    const enabledCounts = useMemo(() => {
      const counts = {
        claude: 0,
        "claude-desktop": 0,
        codex: 0,
        gemini: 0,
        grokbuild: 0,
        opencode: 0,
        openclaw: 0,
        hermes: 0,
        mcode: 0,
        dsh: 0,
        antigravity: 0,
      };
      serverEntries.forEach(([_, server]) => {
        for (const app of MCP_APP_IDS) {
          if (server.apps[app]) counts[app]++;
        }
      });
      return counts;
    }, [serverEntries]);

    const pendingApp = bulkToggleAppMutation.isPending
      ? (bulkToggleAppMutation.variables?.app ?? null)
      : toggleAppMutation.isPending
        ? (toggleAppMutation.variables?.app ?? null)
        : null;

    const handleToggleApp = async (
      serverId: string,
      app: AppId,
      enabled: boolean,
    ) => {
      if (!isMcpAppId(app)) return;
      if (!beginWrite()) return;
      try {
        await toggleAppMutation.mutateAsync({ serverId, app, enabled });
      } catch (error) {
        toast.error(t("common.error"), { description: String(error) });
      } finally {
        endWrite();
      }
    };

    const handleToggleAll = async (app: AppId, enabled: boolean) => {
      if (!isMcpAppId(app)) return;
      if (!beginWrite()) return;

      // AppCountBar summarizes the complete collection, so its bulk action must
      // use the complete collection too, even while a search filter is active.
      const serverIds = serverEntries
        .filter(([_, server]) => Boolean(server.apps[app]) !== enabled)
        .map(([id]) => id);
      if (serverIds.length === 0) {
        endWrite();
        return;
      }

      try {
        const result = await bulkToggleAppMutation.mutateAsync({
          serverIds,
          app,
          enabled,
        });
        if (result.failed.length > 0) {
          toast.error(
            t("common.bulkToggleFailed", { count: result.failed.length }),
            { closeButton: true },
          );
        }
      } catch (error) {
        toast.error(t("common.bulkToggleFailed", { count: serverIds.length }), {
          description: String(error),
          closeButton: true,
        });
      } finally {
        endWrite();
      }
    };

    const handleEdit = (id: string) => {
      if (writeLockRef.current || interactionBlocked) return;
      setEditingId(id);
      setIsFormOpen(true);
    };

    const handleAdd = () => {
      if (writeLockRef.current || interactionBlocked) return;
      setEditingId(null);
      setIsFormOpen(true);
    };

    const handleImport = async () => {
      if (!beginWrite()) return;
      try {
        const count = await importMutation.mutateAsync();
        if (count === 0) {
          toast.success(t("mcp.unifiedPanel.noImportFound"), {
            closeButton: true,
          });
        } else {
          toast.success(t("mcp.unifiedPanel.importSuccess", { count }), {
            closeButton: true,
          });
        }
      } catch (error) {
        toast.error(t("common.error"), { description: String(error) });
      } finally {
        endWrite();
      }
    };

    const handleTestSingle = async (id: string) => {
      setExpandedIds((prev) => ({ ...prev, [id]: false }));
      const res = await testServer(id);
      if (res && isMcpErrorStatus(res.status)) {
        setExpandedIds((prev) => ({ ...prev, [id]: true }));
      }
    };

    const handleTestAll = async () => {
      const ids = serverEntries.map(([id]) => id);
      if (ids.length === 0) return;
      setExpandedIds({});
      const summary = await testAllServers(ids);
      if (summary.cancelled) {
        toast.info(t("mcp.health.batchCancelled"), { closeButton: true });
      } else {
        toast.success(
          t("mcp.health.batchComplete", {
            ok: summary.ok,
            failed: summary.failed,
          }),
          { closeButton: true },
        );
      }
    };

    const handleStopTestAll = async () => {
      await stopBatchTest();
    };

    React.useImperativeHandle(ref, () => ({
      openAdd: handleAdd,
      openImport: handleImport,
      testAll: handleTestAll,
      stopTestAll: handleStopTestAll,
    }));

    const handleDelete = (id: string) => {
      if (writeLockRef.current || interactionBlocked) return;
      setConfirmDialog({
        isOpen: true,
        title: t("mcp.unifiedPanel.deleteServer"),
        message: t("mcp.unifiedPanel.deleteConfirm", { id }),
        onConfirm: async () => {
          if (!beginWrite(true)) return;
          try {
            await deleteServerMutation.mutateAsync(id);
            setConfirmDialog(null);
            toast.success(t("common.success"), { closeButton: true });
          } catch (error) {
            toast.error(t("common.error"), { description: String(error) });
          } finally {
            endWrite();
          }
        },
      });
    };

    const handleCloseForm = () => {
      setIsFormOpen(false);
      setEditingId(null);
    };

    const toggleExpand = (id: string) => {
      setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
    };

    return (
      <div className="px-6 flex flex-col flex-1 min-h-0 overflow-hidden">
        <AppCountBar
          totalLabel={t("mcp.serverCount", { count: serverEntries.length })}
          hideAppLabels={shareBasket.isOpen}
          leading={
            <div className="flex items-center gap-2.5 flex-wrap">
              <Badge
                variant="outline"
                className="h-7 shrink-0 whitespace-nowrap bg-background/50 px-3"
              >
                {t("mcp.serverCount", { count: serverEntries.length })}
              </Badge>
              {healthCounts.tested > 0 && (
                <div className="flex items-center gap-1 border-l border-border/70 pl-2 text-xs tabular-nums">
                  <button
                    type="button"
                    disabled={healthCounts.ok === 0}
                    aria-pressed={statusFilter === "ok"}
                    onClick={() =>
                      setStatusFilter((prev) => (prev === "ok" ? "all" : "ok"))
                    }
                    className={cn(
                      "inline-flex h-6 items-center gap-1.5 rounded-full border px-2 transition-colors disabled:cursor-default disabled:opacity-55",
                      statusFilter === "ok"
                        ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                        : "border-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                    )}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    <strong className="font-semibold text-foreground">
                      {healthCounts.ok}
                    </strong>{" "}
                    {t("mcp.health.summaryOk", {
                      count: healthCounts.ok,
                    }).replace(`${healthCounts.ok} `, "")}
                  </button>
                  <button
                    type="button"
                    disabled={healthCounts.failed === 0}
                    aria-pressed={statusFilter === "failed"}
                    onClick={() =>
                      setStatusFilter((prev) =>
                        prev === "failed" ? "all" : "failed",
                      )
                    }
                    className={cn(
                      "inline-flex h-6 items-center gap-1.5 rounded-full border px-2 transition-colors disabled:cursor-default disabled:opacity-55",
                      statusFilter === "failed"
                        ? "border-red-500/40 bg-red-500/12 text-red-700 dark:text-red-300"
                        : "border-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                    )}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                    <strong className="font-semibold text-foreground">
                      {healthCounts.failed}
                    </strong>{" "}
                    {t("mcp.health.summaryFailed", {
                      count: healthCounts.failed,
                    }).replace(`${healthCounts.failed} `, "")}
                  </button>
                  {healthCounts.idle > 0 && (
                    <span className="inline-flex items-center gap-1.5 px-1.5 text-muted-foreground">
                      <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/45" />
                      <strong className="font-semibold text-foreground">
                        {healthCounts.idle}
                      </strong>{" "}
                      {t("mcp.health.summaryIdle", {
                        count: healthCounts.idle,
                      }).replace(`${healthCounts.idle} `, "")}
                    </span>
                  )}
                </div>
              )}
            </div>
          }
          counts={enabledCounts}
          appIds={visibleMcpAppIds}
          totalCount={serverEntries.length}
          onToggleAll={handleToggleAll}
          pendingApp={pendingApp}
          disabled={interactionBlocked}
        />

        <div className="mb-4 flex items-center gap-2 flex-shrink-0">
          <ManagementListSearch
            value={searchQuery}
            onValueChange={setSearchQuery}
            placeholder={t("mcp.unifiedPanel.searchPlaceholder")}
            ariaLabel={t("mcp.unifiedPanel.searchAriaLabel")}
            clearLabel={t("common.clear")}
            className="mb-0 flex-1"
          />
          <Select
            value={transportFilter}
            onValueChange={(value) =>
              setTransportFilter(value as "all" | "stdio" | "http" | "sse")
            }
          >
            <SelectTrigger
              aria-label={t("mcp.unifiedPanel.typeFilterAriaLabel")}
              className={cn(
                "h-9 w-auto min-w-[112px] shrink-0 gap-2 rounded-lg px-2.5 text-[12.5px] font-medium tabular-nums",
                transportFilter !== "all" &&
                  "border-blue-500/45 bg-blue-500/[0.08] text-blue-700 dark:border-blue-400/45 dark:bg-blue-500/15 dark:text-blue-300",
              )}
            >
              <span className="inline-flex items-center gap-1.5">
                <Filter
                  className="h-3.5 w-3.5 shrink-0 opacity-75"
                  aria-hidden="true"
                />
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                {t("mcp.unifiedPanel.allTypes", {
                  count: serverEntries.length,
                })}
              </SelectItem>
              {(["stdio", "http", "sse"] as const)
                .filter((kind) => transportCounts[kind] > 0)
                .map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {kind.toUpperCase()} ({transportCounts[kind]})
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          {availableTags.length > 0 && (
            <Select value={tagFilter} onValueChange={setTagFilter}>
              <SelectTrigger
                aria-label={t("mcp.unifiedPanel.tagFilterAriaLabel")}
                className={cn(
                  "h-9 w-auto min-w-[112px] max-w-[170px] shrink-0 gap-2 rounded-lg px-2.5 text-[12.5px] font-medium tabular-nums",
                  tagFilter !== "all" &&
                    "border-blue-500/45 bg-blue-500/[0.08] text-blue-700 dark:border-blue-400/45 dark:bg-blue-500/15 dark:text-blue-300",
                )}
              >
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Tag
                    className="h-3.5 w-3.5 shrink-0 opacity-75"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    <SelectValue />
                  </span>
                </span>
              </SelectTrigger>
              <SelectContent className="max-h-64">
                <SelectItem value="all">
                  {t("mcp.unifiedPanel.allTags", {
                    count: availableTags.length,
                  })}
                </SelectItem>
                {availableTags.map(({ tag, count }) => (
                  <SelectItem key={tag} value={tag}>
                    #{tag} ({count})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {(healthCounts.failed > 0 || statusFilter === "failed") && (
            <button
              type="button"
              onClick={() =>
                setStatusFilter((prev) =>
                  prev === "failed" ? "all" : "failed",
                )
              }
              aria-pressed={statusFilter === "failed"}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors tabular-nums",
                statusFilter === "failed"
                  ? "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300"
                  : "border-border-default bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <span>{t("mcp.health.onlyFailed")}</span>
              <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-red-500/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-red-700 dark:text-red-300">
                {healthCounts.failed}
              </span>
            </button>
          )}
        </div>

        <ScrollArea type="auto" className="-mr-3 flex-1 min-h-0">
          <div className="pb-24 pr-3">
            {isLoading ? (
              <div className="text-center py-12 text-muted-foreground">
                {t("mcp.loading")}
              </div>
            ) : serverEntries.length === 0 ? (
              <div className="text-center py-12">
                <div className="w-16 h-16 mx-auto mb-4 bg-muted rounded-full flex items-center justify-center">
                  <Server size={24} className="text-muted-foreground" />
                </div>
                <h3 className="text-lg font-medium text-foreground mb-2">
                  {t("mcp.unifiedPanel.noServers")}
                </h3>
                <p className="text-muted-foreground text-sm">
                  {t("mcp.emptyDescription")}
                </p>
              </div>
            ) : filteredServerEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center text-muted-foreground">
                <Search className="mb-4 h-10 w-10 opacity-40" />
                <p className="text-sm">
                  {t("mcp.unifiedPanel.noSearchResults")}
                </p>
              </div>
            ) : (
              <TooltipProvider delayDuration={250}>
                {shareBasket.isOpen && (
                  <ShareSelectionBar
                    selectedCount={
                      filteredServerEntries.filter(([id]) =>
                        shareBasket.isMcpSelected(id),
                      ).length
                    }
                    totalCount={filteredServerEntries.length}
                    onSelectAll={() =>
                      shareBasket.selectAllMcps(filteredServerEntries)
                    }
                    onDeselectAll={() =>
                      shareBasket.deselectMcps(
                        filteredServerEntries.map(([id]) => id),
                      )
                    }
                  />
                )}
                <div className="rounded-xl border border-border-default overflow-hidden">
                  {filteredServerEntries.map(([id, server], index) => (
                    <UnifiedMcpListItem
                      key={id}
                      id={id}
                      server={server}
                      healthResult={healthResults[id]}
                      isTesting={Boolean(testingIds[id])}
                      expanded={Boolean(expandedIds[id])}
                      onToggleExpand={() => toggleExpand(id)}
                      onTest={() => handleTestSingle(id)}
                      onToggleApp={handleToggleApp}
                      onEdit={handleEdit}
                      onDelete={handleDelete}
                      appIds={visibleMcpAppIds}
                      activeTagFilter={tagFilter}
                      onTagClick={(tag) =>
                        setTagFilter((prev) =>
                          prev.toLowerCase() === tag.toLowerCase()
                            ? "all"
                            : tag,
                        )
                      }
                      disabled={interactionBlocked}
                      isLast={index === filteredServerEntries.length - 1}
                    />
                  ))}
                </div>
              </TooltipProvider>
            )}
          </div>
        </ScrollArea>

        {isFormOpen && (
          <McpFormModal
            editingId={editingId || undefined}
            initialData={
              editingId && serversMap ? serversMap[editingId] : undefined
            }
            existingIds={serversMap ? Object.keys(serversMap) : []}
            existingTags={availableTags.map((item) => item.tag)}
            defaultFormat="json"
            visibleApps={visibleApps}
            onSave={async () => {
              setIsFormOpen(false);
              setEditingId(null);
            }}
            onClose={handleCloseForm}
          />
        )}

        {confirmDialog && (
          <ConfirmDialog
            isOpen={confirmDialog.isOpen}
            title={confirmDialog.title}
            message={confirmDialog.message}
            pending={writePending}
            onConfirm={confirmDialog.onConfirm}
            onCancel={() => setConfirmDialog(null)}
          />
        )}
      </div>
    );
  },
);

UnifiedMcpPanel.displayName = "UnifiedMcpPanel";

interface UnifiedMcpListItemProps {
  id: string;
  server: McpServer;
  healthResult?: McpTestResult;
  isTesting: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  onTest: () => void;
  onToggleApp: (serverId: string, app: AppId, enabled: boolean) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  appIds: AppId[];
  activeTagFilter?: string;
  onTagClick?: (tag: string) => void;
  disabled?: boolean;
  isLast?: boolean;
}

const UnifiedMcpListItem: React.FC<UnifiedMcpListItemProps> = ({
  id,
  server,
  healthResult,
  isTesting,
  expanded,
  onToggleExpand,
  onTest,
  onToggleApp,
  onEdit,
  onDelete,
  appIds,
  activeTagFilter,
  onTagClick,
  disabled,
  isLast,
}) => {
  const { t } = useTranslation();
  const shareBasket = useShareBasket();
  const inBasket = shareBasket.isMcpSelected(id);
  const pendingPlaceholders = useMemo(
    () => hasPendingPlaceholders(server),
    [server],
  );
  const name = server.name || id;
  const description = server.description || "";
  const endpointSummary = getMcpEndpointSummary(server);

  const meta = mcpPresets.find((p) => p.id === id);
  const docsUrl = server.docs || meta?.docs;
  const homepageUrl = server.homepage || meta?.homepage;
  const tags = useMemo(() => getMcpServerTags(id, server), [id, server]);

  const openDocs = async () => {
    const url = docsUrl || homepageUrl;
    if (!url) return;
    try {
      await settingsApi.openExternal(url);
    } catch {
      // ignore
    }
  };

  const canExpand = !isTesting && Boolean(healthResult);
  const isExpanded = canExpand && expanded;

  return (
    <div
      className={cn(
        "transition-colors",
        !isLast && "border-b border-border-default",
        getMcpItemToneClass(healthResult, isExpanded),
      )}
    >
      <div
        className={cn(
          "group flex items-center gap-3 px-4 py-2.5 transition-colors",
          !isExpanded && "hover:bg-muted/50",
        )}
      >
        {shareBasket.isOpen && (
          <div className="shrink-0 flex items-center">
            <Checkbox
              checked={inBasket}
              onCheckedChange={() => shareBasket.toggleMcp(id, server)}
              aria-label={t("share.toggleItemInBasket", { name })}
            />
          </div>
        )}
        <div className="flex-1 min-w-0 overflow-hidden">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-medium text-sm text-foreground truncate">
              {name}
            </span>
            <span className="inline-flex shrink-0 items-center rounded border border-border-default bg-muted/70 px-1.5 py-0 font-mono text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              {getTransportLabel(server)}
            </span>
            {pendingPlaceholders && (
              <Badge
                variant="outline"
                className="h-[19px] px-1.5 py-0 text-[10.5px] border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
              >
                {t("share.pendingPlaceholderBadge")}
              </Badge>
            )}
            {docsUrl && (
              <button
                type="button"
                onClick={openDocs}
                className="text-muted-foreground/60 hover:text-foreground flex-shrink-0"
                title={t("mcp.presets.docs")}
              >
                <ExternalLink size={12} />
              </button>
            )}
            <McpHealthStatusPill
              result={healthResult}
              isTesting={isTesting}
              expanded={isExpanded}
              onToggleExpand={onToggleExpand}
            />
            {tags.map((tag) => {
              const isSelected =
                activeTagFilter &&
                activeTagFilter.toLowerCase() === tag.toLowerCase();
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => onTagClick?.(tag)}
                  className={cn(
                    "inline-flex h-[19px] shrink-0 items-center rounded-[5px] border px-1.5 text-[10.5px] font-medium transition-colors",
                    getMcpTagBadgeClass(tag),
                    isSelected && "ring-1 ring-current",
                  )}
                >
                  #{tag}
                </button>
              );
            })}
          </div>
          {description ? (
            <p
              className="mt-0.5 text-xs text-muted-foreground truncate"
              title={description}
            >
              {description}
            </p>
          ) : endpointSummary ? (
            <p
              className="mt-0.5 font-mono text-[11.5px] text-muted-foreground/80 truncate"
              title={endpointSummary}
            >
              {endpointSummary}
            </p>
          ) : tags && tags.length > 0 ? (
            <p className="mt-0.5 text-xs text-muted-foreground/60 truncate">
              {tags.join(", ")}
            </p>
          ) : null}
        </div>

        <AppToggleGroup
          apps={server.apps}
          onToggle={(app, enabled) => onToggleApp(id, app, enabled)}
          appIds={appIds}
          disabled={disabled}
        />

        {!shareBasket.isOpen && (
          <div
            className={cn(
              "flex-shrink-0 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity",
              isTesting && "opacity-100",
            )}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => shareBasket.addAndOpenMcp(id, server)}
              disabled={disabled}
              title={t("share.shareItem")}
              aria-label={t("share.shareItem")}
            >
              <Share2 size={14} />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={onTest}
              disabled={isTesting}
              title={t("mcp.health.testServer")}
              aria-label={t("mcp.health.testServer")}
            >
              {isTesting ? (
                <Loader2 size={14} className="animate-spin text-blue-500" />
              ) : (
                <Activity size={14} />
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 disabled:opacity-100"
              onClick={() => onEdit(id)}
              disabled={disabled}
              title={t("common.edit")}
            >
              <Edit3 size={14} />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 hover:text-red-500 hover:bg-red-100 disabled:opacity-100 dark:hover:text-red-400 dark:hover:bg-red-500/10"
              onClick={() => onDelete(id)}
              disabled={disabled}
              title={t("common.delete")}
            >
              <Trash2 size={14} />
            </Button>
          </div>
        )}
      </div>

      {isExpanded && healthResult && <McpHealthDrawer result={healthResult} />}
    </div>
  );
};

export default UnifiedMcpPanel;
