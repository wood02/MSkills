import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { APP_ICON_MAP } from "@/config/appConfig";
import {
  skillRoutesApi,
  type SkillDeliveryMode,
  type SkillRouteInput,
  type SkillRouteSimulationRequest,
  type SkillRouterStateSnapshot,
} from "@/lib/api/skillRoutes";
import type { AppId } from "@/lib/api/types";
import { extractErrorMessage } from "@/utils/errorUtils";

interface ParsedSyncWarning {
  appLabel: string;
  summary: string;
}

function parseSyncWarning(raw: string): ParsedSyncWarning {
  const colonIdx = raw.indexOf(":");
  const rawApp = colonIdx > 0 ? raw.slice(0, colonIdx).trim() : "";
  const rest = colonIdx > 0 ? raw.slice(colonIdx + 1).trim() : raw.trim();
  const appLabel =
    rawApp === "dsh"
      ? "DSH"
      : (APP_ICON_MAP[rawApp as AppId]?.label ?? (rawApp || "Agent"));

  // 将重复冗余的后端冲突堆栈压缩为简明可读原因
  const conflictMatch = rest.match(
    /已保留未托管或冲突目录:\s*([^:：]+):\s*目标目录中存在无法验证为托管副本的同名 Skill/,
  );
  if (conflictMatch) {
    return {
      appLabel,
      summary: `保留未托管同名目录 ${conflictMatch[1].trim()}`,
    };
  }
  const routerConflictMatch = rest.match(
    /目录\s+(.+?)\s+非 MSkills 托管的路由目录/,
  );
  if (routerConflictMatch) {
    return {
      appLabel,
      summary: `保留非托管 mskills-router 目录`,
    };
  }
  return { appLabel, summary: rest };
}

export const SKILL_ROUTES_KEY = ["skillRoutes"] as const;
export const SKILL_ROUTER_STATE_KEY = [
  ...SKILL_ROUTES_KEY,
  "routerState",
] as const;

export const useSkillRouterStateQuery = () =>
  useQuery({
    queryKey: SKILL_ROUTER_STATE_KEY,
    queryFn: () => skillRoutesApi.getRouterState(),
  });

export const useSkillRouterFoldPreviewQuery = (app: AppId, enabled = true) =>
  useQuery({
    queryKey: [...SKILL_ROUTES_KEY, "foldPreview", app],
    queryFn: () => skillRoutesApi.previewFold(app),
    enabled,
  });

export const useSwitchSkillDeliveryModeMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationKey: ["skills", "write"],
    mutationFn: ({
      mode,
      syncFromMain = false,
    }: {
      mode: SkillDeliveryMode;
      syncFromMain?: boolean;
    }) => skillRoutesApi.switchDeliveryMode(mode, syncFromMain),
    onSuccess: async (snapshot) => {
      queryClient.setQueryData<SkillRouterStateSnapshot>(
        SKILL_ROUTER_STATE_KEY,
        snapshot,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: SKILL_ROUTES_KEY }),
        queryClient.invalidateQueries({ queryKey: ["skills", "installed"] }),
        queryClient.invalidateQueries({ queryKey: ["skills", "unmanaged"] }),
      ]);
      if (snapshot.syncWarnings && snapshot.syncWarnings.length > 0) {
        const items = snapshot.syncWarnings.map(parseSyncWarning);
        toast.warning(t("skills.routing.switchModePartialWarningTitle"), {
          description: React.createElement(
            "ul",
            { className: "mt-1.5 space-y-1 text-[12px] leading-snug" },
            items.map((item, idx) =>
              React.createElement(
                "li",
                {
                  key: `${item.appLabel}-${idx}`,
                  className: "flex items-start gap-1.5",
                },
                React.createElement(
                  "span",
                  {
                    className:
                      "mt-0.5 inline-flex shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-amber-900 dark:text-amber-200",
                  },
                  item.appLabel,
                ),
                React.createElement(
                  "span",
                  { className: "min-w-0 break-words opacity-90" },
                  item.summary,
                ),
              ),
            ),
          ),
          duration: 6000,
          closeButton: true,
        });
      } else {
        toast.success(
          snapshot.deliveryMode === "router"
            ? t("skills.routing.switchedToRouterSuccess")
            : snapshot.deliveryMode === "hybrid"
              ? t("skills.routing.switchedToHybridSuccess")
              : t("skills.routing.switchedToMainSuccess"),
          { closeButton: true },
        );
      }
    },
    onError: (error: Error) => {
      toast.error(
        t("skills.routing.switchModeFailed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
        { closeButton: true },
      );
    },
  });
};

export const useToggleSkillRouterFoldAppMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationKey: ["skills", "write"],
    mutationFn: ({
      skillId,
      app,
      enabled,
    }: {
      skillId: string;
      app: AppId;
      enabled: boolean;
    }) => skillRoutesApi.toggleFoldApp(skillId, app, enabled),
    onSuccess: async (snapshot) => {
      queryClient.setQueryData<SkillRouterStateSnapshot>(
        SKILL_ROUTER_STATE_KEY,
        snapshot,
      );
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: [...SKILL_ROUTES_KEY, "foldPreview"],
        }),
        queryClient.invalidateQueries({ queryKey: ["skills", "installed"] }),
        queryClient.invalidateQueries({ queryKey: ["skillGroups"] }),
      ]);
    },
    onError: (error: Error) => {
      toast.error(
        t("skills.routing.toggleFoldFailed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
        { closeButton: true },
      );
    },
  });
};

export const useToggleSkillRouterHybridPinMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationKey: ["skills", "routing", "pin"],
    mutationFn: ({ skillId, pinned }: { skillId: string; pinned: boolean }) =>
      skillRoutesApi.toggleHybridPin(skillId, pinned),
    onMutate: async ({ skillId, pinned }) => {
      const previous = queryClient.getQueryData<SkillRouterStateSnapshot>(
        SKILL_ROUTER_STATE_KEY,
      );
      if (previous) {
        const nextSet = new Set(previous.hybridPinnedSkillIds ?? []);
        if (pinned) {
          nextSet.add(skillId);
        } else {
          nextSet.delete(skillId);
        }
        queryClient.setQueryData<SkillRouterStateSnapshot>(
          SKILL_ROUTER_STATE_KEY,
          {
            ...previous,
            hybridPinnedSkillIds: Array.from(nextSet),
          },
        );
      }
      return { previous };
    },
    onSuccess: async (snapshot) => {
      queryClient.setQueryData<SkillRouterStateSnapshot>(
        SKILL_ROUTER_STATE_KEY,
        snapshot,
      );
      await queryClient.invalidateQueries({
        queryKey: [...SKILL_ROUTES_KEY, "foldPreview"],
      });
    },
    onError: (error: Error, _variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData<SkillRouterStateSnapshot>(
          SKILL_ROUTER_STATE_KEY,
          context.previous,
        );
      }
      toast.error(
        t("skills.routing.togglePinFailed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
        { closeButton: true },
      );
    },
  });
};

export const useBulkToggleSkillRouterFoldAppMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: ["skills", "write"],
    mutationFn: async ({
      ids,
      app,
      enabled,
    }: {
      ids: string[];
      app: AppId;
      enabled: boolean;
    }) => {
      if (ids.length === 0) {
        return {
          failed: [] as Array<{ id: string; error: unknown }>,
          latestSnapshot: undefined,
        };
      }
      try {
        const latestSnapshot = await skillRoutesApi.bulkToggleFoldApp(
          ids,
          app,
          enabled,
        );
        return {
          failed: [] as Array<{ id: string; error: unknown }>,
          latestSnapshot,
        };
      } catch (error) {
        return {
          failed: ids.map((id) => ({ id, error })),
          latestSnapshot: undefined,
        };
      }
    },
    onSuccess: async ({ latestSnapshot }) => {
      if (latestSnapshot) {
        queryClient.setQueryData<SkillRouterStateSnapshot>(
          SKILL_ROUTER_STATE_KEY,
          latestSnapshot,
        );
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: SKILL_ROUTER_STATE_KEY }),
        queryClient.invalidateQueries({
          queryKey: [...SKILL_ROUTES_KEY, "foldPreview"],
        }),
        queryClient.invalidateQueries({ queryKey: ["skills", "installed"] }),
        queryClient.invalidateQueries({ queryKey: ["skillGroups"] }),
      ]);
    },
  });
};

export const useSyncMainSkillsToFoldMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationKey: ["skills", "write"],
    mutationFn: () => skillRoutesApi.syncMainToFold(),
    onSuccess: async (snapshot) => {
      queryClient.setQueryData<SkillRouterStateSnapshot>(
        SKILL_ROUTER_STATE_KEY,
        snapshot,
      );
      await queryClient.invalidateQueries({
        queryKey: [...SKILL_ROUTES_KEY, "foldPreview"],
      });
      toast.success(t("skills.routing.syncMainToFoldSuccess"), {
        closeButton: true,
      });
    },
    onError: (error: Error) => {
      toast.error(
        t("skills.routing.syncMainToFoldFailed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
        { closeButton: true },
      );
    },
  });
};

export const useResyncSkillRouterAppMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationKey: ["skills", "routing", "resync"],
    mutationFn: (app: AppId) => skillRoutesApi.resyncApp(app),
    onSuccess: async (snapshot) => {
      queryClient.setQueryData<SkillRouterStateSnapshot>(
        SKILL_ROUTER_STATE_KEY,
        snapshot,
      );
      await queryClient.invalidateQueries({
        queryKey: [...SKILL_ROUTES_KEY, "foldPreview"],
      });
      toast.success(t("skills.routing.resyncAppSuccess"), {
        closeButton: true,
      });
    },
    onError: (error: Error) => {
      toast.error(
        t("skills.routing.resyncAppFailed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
        { closeButton: true },
      );
    },
  });
};

export const useSetSkillRouterBidirectionalSyncMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationKey: ["skills", "write"],
    mutationFn: (enabled: boolean) =>
      skillRoutesApi.setBidirectionalSync(enabled),
    onSuccess: async (snapshot) => {
      queryClient.setQueryData<SkillRouterStateSnapshot>(
        SKILL_ROUTER_STATE_KEY,
        snapshot,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: SKILL_ROUTES_KEY }),
        queryClient.invalidateQueries({ queryKey: ["settings"] }),
        queryClient.invalidateQueries({ queryKey: ["skills", "installed"] }),
      ]);
      toast.success(
        snapshot.bidirectionalSync
          ? t("settings.skillRouterBidirectionalSync.enabledToast")
          : t("settings.skillRouterBidirectionalSync.disabledToast"),
        { closeButton: true },
      );
    },
    onError: (error: Error) => {
      toast.error(
        t("settings.skillRouterBidirectionalSync.failedToast", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
        { closeButton: true },
      );
    },
  });
};

export const useSkillRoutesQuery = (scope?: string, projectId?: string) =>
  useQuery({
    queryKey: [...SKILL_ROUTES_KEY, "list", scope ?? "all", projectId ?? ""],
    queryFn: () => skillRoutesApi.list(scope, projectId),
  });

export const useSkillRouteDiagnosticsQuery = (enabled = true) =>
  useQuery({
    queryKey: [...SKILL_ROUTES_KEY, "diagnostics"],
    queryFn: () => skillRoutesApi.diagnose(),
    enabled,
  });

export const useSkillRouterPreviewQuery = (app: AppId, enabled = true) =>
  useQuery({
    queryKey: [...SKILL_ROUTES_KEY, "preview", app],
    queryFn: () => skillRoutesApi.previewOutput(app),
    enabled,
  });

export const useUpsertSkillRouteMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationKey: ["skills", "routing", "write"],
    mutationFn: (route: SkillRouteInput) => skillRoutesApi.upsert(route),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: SKILL_ROUTES_KEY });
      toast.success(t("skills.routing.saveSuccess"), { closeButton: true });
    },
    onError: (error: Error) => {
      toast.error(
        t("skills.routing.saveFailed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
        { closeButton: true },
      );
    },
  });
};

export const useDeleteSkillRouteMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationKey: ["skills", "routing", "write"],
    mutationFn: (id: string) => skillRoutesApi.delete(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: SKILL_ROUTES_KEY });
      toast.success(t("skills.routing.deleteSuccess"), { closeButton: true });
    },
    onError: (error: Error) => {
      toast.error(
        t("skills.routing.deleteFailed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
        { closeButton: true },
      );
    },
  });
};

export const useReorderSkillRoutesMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationKey: ["skills", "routing", "write"],
    mutationFn: (ids: string[]) => skillRoutesApi.reorder(ids),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: SKILL_ROUTES_KEY });
    },
    onError: (error: Error) => {
      toast.error(
        t("skills.routing.reorderFailed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
        { closeButton: true },
      );
    },
  });
};

export const useSyncSkillRouterMutation = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    mutationKey: ["skills", "routing", "sync"],
    mutationFn: (apps?: AppId[]) => skillRoutesApi.sync(apps),
    onSuccess: async (report) => {
      await queryClient.invalidateQueries({ queryKey: SKILL_ROUTES_KEY });
      const errorEntries = Object.entries(report.errors);
      if (errorEntries.length > 0) {
        toast.warning(
          t("skills.routing.syncPartial", {
            count: errorEntries.length,
            detail: errorEntries
              .map(([app, msg]) => `${app}: ${msg}`)
              .join("\n"),
          }),
          { closeButton: true, duration: 9000 },
        );
      } else {
        toast.success(
          t("skills.routing.syncSuccess", {
            count: report.syncedApps.length + report.removedApps.length,
          }),
          { closeButton: true },
        );
      }
    },
    onError: (error: Error) => {
      toast.error(
        t("skills.routing.syncFailed", {
          detail: extractErrorMessage(error) || t("common.unknown"),
        }),
        { closeButton: true },
      );
    },
  });
};

export const useSimulateSkillRouteMutation = () =>
  useMutation({
    mutationFn: (req: SkillRouteSimulationRequest) =>
      skillRoutesApi.simulate(req),
  });
