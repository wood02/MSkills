import { useCallback } from "react";
import {
  useMutation,
  useQuery,
  useInfiniteQuery,
  useQueryClient,
  keepPreviousData,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  skillsApi,
  type BatchInstallFailure,
  type BatchInstallResult,
  type SkillBackupEntry,
  type DiscoverableSkill,
  type ImportSkillSelection,
  type InstalledSkill,
  type SkillUpdateInfo,
  type SkillsShSearchResult,
  type SkillsShLeaderboardView,
} from "@/lib/api/skills";
import { settingsApi } from "@/lib/api/settings";
import { useSaveSettingsMutation, useSettingsQuery } from "@/lib/query";
import type { AppId } from "@/lib/api/types";
import type { Settings, SkillUsageWeekMode } from "@/types";
import { mergeImportedSkills } from "@/hooks/useSkills.helpers";
import { runSequentialBulkAction } from "@/lib/utils/sequentialBulkAction";
import { parseBestSkills, type BestSkillsRanking } from "@/lib/bestSkills";
import {
  settleSkillUsage,
  skillUsageBoundaries,
  type SkillUsageData,
} from "@/lib/skillUsage";

export function useSkillUsageWeekMode() {
  const queryClient = useQueryClient();
  const settingsQuery = useSettingsQuery();
  const saveSettingsMutation = useSaveSettingsMutation();
  const weekMode: SkillUsageWeekMode =
    settingsQuery.data?.skillUsageWeekMode === "calendar_week"
      ? "calendar_week"
      : "rolling_7d";

  const setWeekMode = useCallback(
    async (nextMode: SkillUsageWeekMode): Promise<SkillUsageWeekMode> => {
      const base =
        settingsQuery.data ??
        queryClient.getQueryData<Settings>(["settings"]) ??
        (await settingsApi.get());
      const previous = queryClient.getQueryData<Settings>(["settings"]);
      const updated: Settings = { ...base, skillUsageWeekMode: nextMode };
      queryClient.setQueryData<Settings>(["settings"], updated);
      try {
        await saveSettingsMutation.mutateAsync(updated);
        return nextMode;
      } catch (error) {
        if (previous !== undefined) {
          queryClient.setQueryData<Settings>(["settings"], previous);
        }
        throw error;
      }
    },
    [queryClient, saveSettingsMutation, settingsQuery.data],
  );

  const toggleWeekMode = useCallback(async () => {
    const nextMode: SkillUsageWeekMode =
      weekMode === "calendar_week" ? "rolling_7d" : "calendar_week";
    return setWeekMode(nextMode);
  }, [setWeekMode, weekMode]);

  return {
    weekMode,
    setWeekMode,
    toggleWeekMode,
    isSaving: saveSettingsMutation.isPending,
  };
}

export function useSkillUsage(weekModeOverride?: SkillUsageWeekMode) {
  const queryClient = useQueryClient();
  const settingsQuery = useSettingsQuery();
  const resolvedWeekMode: SkillUsageWeekMode =
    weekModeOverride ??
    (settingsQuery.data?.skillUsageWeekMode === "calendar_week"
      ? "calendar_week"
      : "rolling_7d");
  const boundaries = {
    day: skillUsageBoundaries("day"),
    week: skillUsageBoundaries("week", new Date(), resolvedWeekMode),
  };
  const queryKey = ["skills", "usage", resolvedWeekMode, boundaries];
  const query = useQuery({
    queryKey,
    queryFn: async () => {
      const [day, week] = await Promise.all([
        skillsApi.getUsage(boundaries.day),
        skillsApi.getUsage(boundaries.week),
      ]);
      return settleSkillUsage(
        queryClient.getQueryData<SkillUsageData>(queryKey),
        { day, week },
      );
    },
    refetchInterval: (query) =>
      query.state.data?.status.scanning ? 1500 : 30_000,
  });
  return { ...query, boundaries, weekMode: resolvedWeekMode };
}

/**
 * 查询所有已安装的 Skills
 * 使用 staleTime: Infinity 和 placeholderData: keepPreviousData
 * 实现首次进入使用缓存，只有刷新时才重新获取
 */
export function useInstalledSkills() {
  return useQuery({
    queryKey: ["skills", "installed"],
    queryFn: () => skillsApi.getInstalled(),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
}

export function useSkillBackups() {
  return useQuery({
    queryKey: ["skills", "backups"],
    queryFn: () => skillsApi.getBackups(),
    enabled: false,
  });
}

export function useDeleteSkillBackup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (backupId: string) => skillsApi.deleteBackup(backupId),
    onSuccess: (_result, backupId) => {
      queryClient.setQueryData<SkillBackupEntry[]>(
        ["skills", "backups"],
        (oldData) => oldData?.filter((backup) => backup.backupId !== backupId),
      );
    },
    // remove_dir_all can partially change the backup directory before
    // returning an error, so reconcile the authoritative list either way.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["skills", "backups"] }),
  });
}

/**
 * 发现可安装的 Skills（从仓库获取）
 * 使用 staleTime: Infinity 和 placeholderData: keepPreviousData
 * 实现首次进入使用缓存，只有刷新时才重新获取
 */
export function useDiscoverableSkills() {
  return useQuery({
    queryKey: ["skills", "discoverable"],
    queryFn: () => skillsApi.discoverAvailable(),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
}

/**
 * 安装 Skill
 * 成功后先合并缓存，并在结束后刷新权威列表
 */
export function useInstallSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      skill,
      currentApp,
    }: {
      skill: DiscoverableSkill;
      currentApp: AppId;
    }) => skillsApi.installUnified(skill, currentApp),
    onSuccess: (installedSkill) => {
      queryClient.setQueryData<InstalledSkill[]>(
        ["skills", "installed"],
        (oldData) => mergeImportedSkills(oldData, [installedSkill]),
      );
    },
    // The backend can persist the installation before live-config sync fails.
    // Always refresh the authoritative list, including rejected mutations.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["skills", "installed"] }),
        queryClient.invalidateQueries({ queryKey: ["skills", "unmanaged"] }),
      ]),
  });
}

/**
 * 批量安装 Skills
 * 按仓库分组复用下载归档，成功后合并缓存并刷新权威列表
 */
export function useInstallSkillsBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      skills,
      currentApp,
    }: {
      skills: DiscoverableSkill[];
      currentApp: AppId;
    }) => skillsApi.installBatch(skills, currentApp),
    onSuccess: (result) => {
      if (result.installed.length > 0) {
        queryClient.setQueryData<InstalledSkill[]>(
          ["skills", "installed"],
          (oldData) => mergeImportedSkills(oldData, result.installed),
        );
      }
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["skills", "installed"] }),
        queryClient.invalidateQueries({ queryKey: ["skills", "unmanaged"] }),
      ]),
  });
}

/**
 * 卸载 Skill
 * 成功后直接移除已安装缓存，并在结束后收敛备份与未管理列表
 */
export function useUninstallSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      input: string | { id: string; unlinkProjectSymlinks?: boolean },
    ) => {
      if (typeof input === "string") {
        return skillsApi.uninstallUnified(input);
      }
      return skillsApi.uninstallWithOptions(
        input.id,
        input.unlinkProjectSymlinks ?? false,
      );
    },
    onSuccess: (_result, input) => {
      const id = typeof input === "string" ? input : input.id;
      // 直接更新 installed 缓存，移除该 skill
      queryClient.setQueryData<InstalledSkill[]>(
        ["skills", "installed"],
        (oldData) => {
          if (!oldData) return oldData;
          return oldData.filter((s) => s.id !== id);
        },
      );

      // A completed update check may still contain this Skill. Remove it so
      // Update All cannot target an ID that was just uninstalled.
      queryClient.setQueryData<SkillUpdateInfo[]>(
        ["skills", "updates"],
        (oldData) => oldData?.filter((update) => update.id !== id),
      );

      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
    // Uninstall creates a backup before removing SSOT/DB state. It may reject
    // after that backup exists, and best-effort app cleanup can also leave an
    // unmanaged copy after a successful uninstall.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["skills", "backups"] }),
        queryClient.invalidateQueries({ queryKey: ["skills", "unmanaged"] }),
      ]),
  });
}

export function useRestoreSkillBackup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      backupId,
      currentApp,
    }: {
      backupId: string;
      currentApp: AppId;
    }) => skillsApi.restoreBackup(backupId, currentApp),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["skills", "installed"] }),
        queryClient.invalidateQueries({ queryKey: ["skills", "backups"] }),
      ]),
  });
}

/** 插件在各 agent 的启用状态，键为 `name@marketplace`；没有的键表示该 agent 未安装 */
export function usePluginStates() {
  return useQuery({
    queryKey: ["plugins", "states"],
    queryFn: async (): Promise<
      Partial<Record<AppId, Record<string, boolean>>>
    > => {
      const [claude, codex] = await Promise.all([
        settingsApi.listClaudeCodePlugins(),
        settingsApi.listCodexPluginStates(),
      ]);
      return {
        claude: Object.fromEntries(
          claude.filter((p) => p.installed).map((p) => [p.id, p.enabled]),
        ),
        codex,
      };
    },
  });
}

export function useTogglePlugin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["plugins", "write"],
    mutationFn: ({
      app,
      id,
      enabled,
    }: {
      app: AppId;
      id: string;
      enabled: boolean;
    }) =>
      app === "claude"
        ? settingsApi.setClaudeCodePluginEnabled(id, enabled)
        : settingsApi.setCodexPluginEnabled(id, enabled),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["plugins", "states"] }),
  });
}

/**
 * 切换 Skill 在特定应用的启用状态
 */
export function useToggleSkillApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["skills", "write"],
    mutationFn: ({
      id,
      app,
      enabled,
    }: {
      id: string;
      app: AppId;
      enabled: boolean;
    }) => skillsApi.toggleApp(id, app, enabled),
    onSettled: () => {
      const routerState = queryClient.getQueryData<{
        bidirectionalSync?: boolean;
      }>(["skillRoutes", "routerState"]);
      const invalidations = [
        queryClient.invalidateQueries({ queryKey: ["skills", "installed"] }),
        queryClient.invalidateQueries({ queryKey: ["skillGroups"] }),
        queryClient.invalidateQueries({
          queryKey: ["skillRoutes", "foldPreview"],
        }),
      ];
      if (routerState?.bidirectionalSync) {
        invalidations.push(
          queryClient.invalidateQueries({ queryKey: ["skillRoutes"] }),
        );
      }
      return Promise.all(invalidations);
    },
  });
}

/** Toggle multiple Skills serially because each operation writes app files. */
export function useBulkToggleSkillApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["skills", "write"],
    mutationFn: ({
      ids,
      app,
      enabled,
    }: {
      ids: string[];
      app: AppId;
      enabled: boolean;
    }) =>
      runSequentialBulkAction(ids, (id) =>
        skillsApi.toggleApp(id, app, enabled),
      ),
    onSettled: () => {
      const routerState = queryClient.getQueryData<{
        bidirectionalSync?: boolean;
      }>(["skillRoutes", "routerState"]);
      const invalidations = [
        queryClient.invalidateQueries({ queryKey: ["skills", "installed"] }),
        queryClient.invalidateQueries({ queryKey: ["skillGroups"] }),
        queryClient.invalidateQueries({
          queryKey: ["skillRoutes", "foldPreview"],
        }),
      ];
      if (routerState?.bidirectionalSync) {
        invalidations.push(
          queryClient.invalidateQueries({ queryKey: ["skillRoutes"] }),
        );
      }
      return Promise.all(invalidations);
    },
  });
}

/**
 * 扫描未管理的 Skills
 *
 * - 传 { enabled: true }（Skill 面板挂载时）会在进入页面时自动静默扫描一次，
 *   30s 内复用结果，避免来回切页时重复磁盘 IO。
 * - 默认 enabled: false：仅订阅共享缓存（如顶栏「导入」按钮的绿点提示），
 *   不主动触发扫描。两者共用同一 queryKey，面板扫描完成后绿点会自动亮起。
 */
export function useScanUnmanagedSkills(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: ["skills", "unmanaged"],
    queryFn: () => skillsApi.scanUnmanaged(),
    enabled: options?.enabled ?? false,
    staleTime: 30 * 1000,
    placeholderData: keepPreviousData,
  });
}

/**
 * 从应用目录导入 Skills
 * 成功后先合并缓存，并在结束后刷新所有可能受影响的列表
 */
export function useCreateLocalSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      directory,
      description,
    }: {
      directory: string;
      description: string;
    }) => skillsApi.createLocal(directory, description),
    onSuccess: (skill) => {
      queryClient.setQueryData<InstalledSkill[]>(
        ["skills", "installed"],
        (oldData) => oldData && [...oldData, skill],
      );
    },
  });
}

export function useImportSkillsFromApps() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (imports: ImportSkillSelection[]) =>
      skillsApi.importFromApps(imports),
    onSuccess: (importedSkills) => {
      queryClient.setQueryData<InstalledSkill[]>(
        ["skills", "installed"],
        (oldData) => mergeImportedSkills(oldData, importedSkills),
      );
    },
    // Import may persist Skills or auto-discovered repositories before a
    // later item fails, so refresh every affected authoritative collection.
    // 只等导入弹窗关心的两个列表：mutation 要等 onSettled 返回的 Promise
    // 才结束，「发现」重拉要从 GitHub 下载仓库，等它会让弹窗一直锁着（#7994）
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["skills", "repos"] });
      void queryClient.invalidateQueries({
        queryKey: ["skills", "discoverable"],
      });
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: ["skills", "installed"] }),
        queryClient.invalidateQueries({ queryKey: ["skills", "unmanaged"] }),
      ]);
    },
  });
}

/**
 * 获取仓库列表
 */
export function useSkillRepos() {
  return useQuery({
    queryKey: ["skills", "repos"],
    queryFn: () => skillsApi.getRepos(),
  });
}

/**
 * 添加仓库
 */
export function useAddSkillRepo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: skillsApi.addRepo,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["skills", "repos"] });
      queryClient.invalidateQueries({ queryKey: ["skills", "discoverable"] });
    },
  });
}

/**
 * 删除仓库
 */
export function useRemoveSkillRepo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ owner, name }: { owner: string; name: string }) =>
      skillsApi.removeRepo(owner, name),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["skills", "repos"] });
      queryClient.invalidateQueries({ queryKey: ["skills", "discoverable"] });
    },
  });
}

/**
 * 切换仓库启用状态
 */
export function useToggleSkillRepo() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: skillsApi.addRepo,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["skills", "repos"] });
      queryClient.invalidateQueries({ queryKey: ["skills", "discoverable"] });
    },
  });
}

/**
 * 从 ZIP 文件安装 Skills
 * 成功后先合并缓存，并在结束后刷新权威列表
 */
export function useInstallSkillsFromZip() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      filePath,
      currentApp,
    }: {
      filePath: string;
      currentApp: AppId;
    }) => skillsApi.installFromZip(filePath, currentApp),
    onSuccess: (installedSkills) => {
      queryClient.setQueryData<InstalledSkill[]>(
        ["skills", "installed"],
        (oldData) => mergeImportedSkills(oldData, installedSkills),
      );
    },
    // A ZIP can install multiple Skills before a later item or config sync
    // fails, so refresh even when the mutation rejects.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["skills", "installed"] }),
        queryClient.invalidateQueries({ queryKey: ["skills", "unmanaged"] }),
      ]),
  });
}

// ========== 更新检测 ==========

/**
 * 检查 Skills 更新（手动触发）
 */
export function useCheckSkillUpdates() {
  return useQuery({
    queryKey: ["skills", "updates"],
    queryFn: () => skillsApi.checkUpdates(),
    enabled: false,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * 更新单个 Skill
 */
export function useUpdateSkill() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => skillsApi.updateSkill(id),
    onSuccess: (updatedSkill) => {
      queryClient.setQueryData<InstalledSkill[]>(
        ["skills", "installed"],
        (oldData) => {
          if (!oldData) return [updatedSkill];
          return oldData.map((s) =>
            s.id === updatedSkill.id ? updatedSkill : s,
          );
        },
      );
      queryClient.setQueryData<SkillUpdateInfo[]>(
        ["skills", "updates"],
        (oldData) => {
          if (!oldData) return oldData;
          return oldData.filter((u) => u.id !== updatedSkill.id);
        },
      );
    },
    // Updating creates an uninstall-style backup before replacing SSOT files;
    // refresh even when replacement or persistence fails later.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["skills", "backups"] }),
  });
}

// ========== skills.sh 搜索 ==========

/**
 * 搜索 skills.sh 公共目录
 * 使用 300ms staleTime 和 keepPreviousData 实现平滑搜索体验
 */
export function useSearchSkillsSh(
  query: string,
  limit: number,
  offset: number,
  enabled = true,
) {
  return useQuery({
    queryKey: ["skills", "skillssh", query, limit, offset],
    queryFn: () => skillsApi.searchSkillsSh(query, limit, offset),
    enabled: enabled && query.length >= 2,
    staleTime: 5 * 60 * 1000,
    placeholderData: keepPreviousData,
  });
}

export function useSkillsShLeaderboard(
  view: SkillsShLeaderboardView,
  enabled: boolean,
) {
  return useInfiniteQuery({
    queryKey: ["skills", "skillssh-leaderboard", view],
    queryFn: ({ pageParam }) =>
      skillsApi.getSkillsShLeaderboard(view, pageParam),
    initialPageParam: 0,
    getNextPageParam: (lastPage, _pages, pageParam) =>
      lastPage.hasMore ? pageParam + 1 : undefined,
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

// ========== Custom 榜单 ==========

export function useBestSkillsDates(enabled: boolean) {
  return useQuery({
    queryKey: ["skills", "bestSkills", "dates"],
    queryFn: () => skillsApi.getBestSkillsDates(),
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export function useBestSkillsRanking(
  ranking: BestSkillsRanking,
  date: string,
  enabled: boolean,
) {
  // Labels are resolved while parsing, so a language switch needs its own cache entry.
  const { i18n } = useTranslation();
  return useQuery({
    queryKey: ["skills", "bestSkills", "ranking", ranking, date, i18n.language],
    queryFn: async () => {
      const csv = await skillsApi.getBestSkillsRanking(ranking, date);
      return csv === null ? null : parseBestSkills(csv, ranking);
    },
    enabled,
    staleTime: date === "latest" ? 0 : 5 * 60 * 1000,
    retry: false,
  });
}

// ========== 辅助类型 ==========

export type {
  BatchInstallFailure,
  BatchInstallResult,
  InstalledSkill,
  DiscoverableSkill,
  ImportSkillSelection,
  SkillBackupEntry,
  SkillUpdateInfo,
  SkillsShSearchResult,
  AppId,
};
