import { useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { mcpApi } from "@/lib/api/mcp";
import type { McpBatchTestState, McpServer, McpTestResult } from "@/types";
import type { AppId } from "@/lib/api/types";
import { runSequentialBulkAction } from "@/lib/utils/sequentialBulkAction";

// ============================================================================
// 会话 + 本地持久化 MCP 连通性状态 Store（localStorage 缓存 + 30 分钟 TTL）
// ============================================================================

const MAX_CONCURRENT_TESTS = 3;
const MCP_HEALTH_CACHE_KEY = "mskills.mcpHealthCache.v1";
export const MCP_HEALTH_TTL_MS = 30 * 60 * 1000;

interface CachedMcpHealthEntry {
  result: McpTestResult;
  fingerprint?: string;
}

interface McpHealthSnapshot {
  results: Record<string, McpTestResult>;
  testingIds: Record<string, true>;
  batchState: McpBatchTestState;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(",")}}`;
}

export function getMcpServerFingerprint(server: McpServer): string {
  return stableStringify(server.server ?? {});
}

export function isMcpRemoteTransport(server: McpServer): boolean {
  const transport = server.server?.type;
  return transport === "http" || transport === "sse";
}

export function isMcpHealthResultFresh(
  result: McpTestResult | undefined,
  now = Date.now(),
): boolean {
  if (
    !result ||
    typeof result.checkedAt !== "number" ||
    result.checkedAt <= 0
  ) {
    return false;
  }
  return now - result.checkedAt <= MCP_HEALTH_TTL_MS;
}

let cachedFingerprints: Record<string, string> = {};
let latestServerFingerprints: Record<string, string> = {};

function loadHealthCacheFromStorage(): {
  results: Record<string, McpTestResult>;
  fingerprints: Record<string, string>;
} {
  if (typeof window === "undefined" || !window.localStorage) {
    return { results: {}, fingerprints: {} };
  }
  try {
    const raw = window.localStorage.getItem(MCP_HEALTH_CACHE_KEY);
    if (!raw) return { results: {}, fingerprints: {} };
    const parsed = JSON.parse(raw) as Record<string, CachedMcpHealthEntry>;
    if (!parsed || typeof parsed !== "object") {
      return { results: {}, fingerprints: {} };
    }
    const results: Record<string, McpTestResult> = {};
    const fingerprints: Record<string, string> = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (entry && entry.result && typeof entry.result.status === "string") {
        results[id] = entry.result;
        if (typeof entry.fingerprint === "string") {
          fingerprints[id] = entry.fingerprint;
        }
      }
    }
    return { results, fingerprints };
  } catch {
    return { results: {}, fingerprints: {} };
  }
}

function saveHealthCacheToStorage() {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const payload: Record<string, CachedMcpHealthEntry> = {};
    for (const [id, result] of Object.entries(healthSnapshot.results)) {
      const fingerprint =
        cachedFingerprints[id] ?? latestServerFingerprints[id];
      payload[id] = fingerprint ? { result, fingerprint } : { result };
    }
    window.localStorage.setItem(MCP_HEALTH_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // 忽略 storage 配额或隐私模式异常
  }
}

const initialCache = loadHealthCacheFromStorage();
cachedFingerprints = initialCache.fingerprints;

let healthSnapshot: McpHealthSnapshot = {
  results: initialCache.results,
  testingIds: {},
  batchState: { running: false, completed: 0, total: 0 },
};

const listeners = new Set<() => void>();
const activeTestIds = new Map<string, string>(); // serverId -> testId
let batchAborted = false;
let batchRunToken = 0;

function emitHealthChange() {
  listeners.forEach((listener) => listener());
}

function subscribeHealth(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getHealthSnapshot() {
  return healthSnapshot;
}

function createTestId(serverId: string) {
  return `${serverId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
}

export function isMcpErrorStatus(status?: McpTestResult["status"]): boolean {
  return (
    status === "auth_error" ||
    status === "command_not_found" ||
    status === "timeout" ||
    status === "protocol_error" ||
    status === "failed"
  );
}

export function setMcpHealthResult(id: string, result: McpTestResult) {
  if (latestServerFingerprints[id]) {
    cachedFingerprints[id] = latestServerFingerprints[id];
  }
  healthSnapshot = {
    ...healthSnapshot,
    results: {
      ...healthSnapshot.results,
      [id]: result,
    },
  };
  saveHealthCacheToStorage();
  emitHealthChange();
}

export function clearMcpHealthResult(id: string) {
  delete cachedFingerprints[id];
  if (!(id in healthSnapshot.results)) {
    saveHealthCacheToStorage();
    return;
  }
  const nextResults = { ...healthSnapshot.results };
  delete nextResults[id];
  healthSnapshot = {
    ...healthSnapshot,
    results: nextResults,
  };
  saveHealthCacheToStorage();
  emitHealthChange();
}

export function reconcileMcpHealthCache(
  serversMap: Record<string, McpServer> | undefined,
) {
  if (!serversMap) return;
  const nextFingerprints: Record<string, string> = {};
  for (const [id, server] of Object.entries(serversMap)) {
    nextFingerprints[id] = getMcpServerFingerprint(server);
  }
  latestServerFingerprints = nextFingerprints;

  let changed = false;
  const nextResults = { ...healthSnapshot.results };
  for (const id of Object.keys(nextResults)) {
    if (!(id in nextFingerprints)) {
      delete nextResults[id];
      delete cachedFingerprints[id];
      changed = true;
      continue;
    }
    const storedFp = cachedFingerprints[id];
    if (storedFp && storedFp !== nextFingerprints[id]) {
      delete nextResults[id];
      delete cachedFingerprints[id];
      changed = true;
    } else if (!storedFp) {
      cachedFingerprints[id] = nextFingerprints[id];
      changed = true;
    }
  }

  if (changed) {
    healthSnapshot = {
      ...healthSnapshot,
      results: nextResults,
    };
    saveHealthCacheToStorage();
    emitHealthChange();
  }
}

export async function testSingleMcpServer(
  id: string,
): Promise<McpTestResult | null> {
  if (healthSnapshot.testingIds[id]) {
    return null;
  }

  const testId = createTestId(id);
  activeTestIds.set(id, testId);
  healthSnapshot = {
    ...healthSnapshot,
    testingIds: { ...healthSnapshot.testingIds, [id]: true },
  };
  emitHealthChange();

  try {
    const result = await mcpApi.testServer(id, testId);
    // 如果是在取消后返回的结果，仍需清理 testingIds；若未取消则更新结果
    const stillActive = activeTestIds.get(id) === testId;
    const nextTesting = { ...healthSnapshot.testingIds };
    delete nextTesting[id];
    if (stillActive && latestServerFingerprints[id]) {
      cachedFingerprints[id] = latestServerFingerprints[id];
    }
    healthSnapshot = {
      ...healthSnapshot,
      testingIds: nextTesting,
      results: stillActive
        ? { ...healthSnapshot.results, [id]: result }
        : healthSnapshot.results,
    };
    if (stillActive) {
      saveHealthCacheToStorage();
    }
    emitHealthChange();
    return result;
  } catch (error) {
    const nextTesting = { ...healthSnapshot.testingIds };
    delete nextTesting[id];
    const fallbackResult: McpTestResult = {
      status: "failed",
      transport: "stdio",
      latencyMs: 0,
      checkedAt: Date.now(),
      errorSummary: error instanceof Error ? error.message : String(error),
    };
    if (latestServerFingerprints[id]) {
      cachedFingerprints[id] = latestServerFingerprints[id];
    }
    healthSnapshot = {
      ...healthSnapshot,
      testingIds: nextTesting,
      results: { ...healthSnapshot.results, [id]: fallbackResult },
    };
    saveHealthCacheToStorage();
    emitHealthChange();
    return fallbackResult;
  } finally {
    if (activeTestIds.get(id) === testId) {
      activeTestIds.delete(id);
    }
  }
}

export async function stopMcpBatchTest() {
  batchAborted = true;
  batchRunToken += 1;
  const inFlight = Array.from(activeTestIds.values());
  activeTestIds.clear();

  healthSnapshot = {
    ...healthSnapshot,
    testingIds: {},
    batchState: { running: false, completed: 0, total: 0 },
  };
  emitHealthChange();

  await Promise.allSettled(inFlight.map((tid) => mcpApi.cancelTest(tid)));
}

export async function testAllMcpServers(
  ids: string[],
): Promise<{ ok: number; failed: number; cancelled: boolean }> {
  if (ids.length === 0) {
    return { ok: 0, failed: 0, cancelled: false };
  }
  if (healthSnapshot.batchState.running) {
    return { ok: 0, failed: 0, cancelled: false };
  }

  batchAborted = false;
  const currentToken = ++batchRunToken;
  let completed = 0;
  let okCount = 0;
  let failedCount = 0;

  healthSnapshot = {
    ...healthSnapshot,
    batchState: { running: true, completed: 0, total: ids.length },
  };
  emitHealthChange();

  const queue = [...ids];
  const workerCount = Math.min(MAX_CONCURRENT_TESTS, queue.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (
      queue.length > 0 &&
      !batchAborted &&
      batchRunToken === currentToken
    ) {
      const id = queue.shift();
      if (!id) break;
      const res = await testSingleMcpServer(id);
      if (batchAborted || batchRunToken !== currentToken) break;
      completed += 1;
      if (res?.status === "ok") {
        okCount += 1;
      } else if (res) {
        failedCount += 1;
      }
      healthSnapshot = {
        ...healthSnapshot,
        batchState: { running: true, completed, total: ids.length },
      };
      emitHealthChange();
    }
  });

  await Promise.all(workers);

  const wasCancelled = batchAborted || batchRunToken !== currentToken;
  if (batchRunToken === currentToken) {
    healthSnapshot = {
      ...healthSnapshot,
      batchState: { running: false, completed: 0, total: 0 },
    };
    emitHealthChange();
  }

  return { ok: okCount, failed: failedCount, cancelled: wasCancelled };
}

export function resetMcpHealthStoreForTests() {
  batchAborted = false;
  batchRunToken += 1;
  activeTestIds.clear();
  cachedFingerprints = {};
  latestServerFingerprints = {};
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      window.localStorage.removeItem(MCP_HEALTH_CACHE_KEY);
    } catch {
      // ignore
    }
  }
  healthSnapshot = {
    results: {},
    testingIds: {},
    batchState: { running: false, completed: 0, total: 0 },
  };
  emitHealthChange();
}

export function useMcpHealth() {
  const snapshot = useSyncExternalStore(
    subscribeHealth,
    getHealthSnapshot,
    getHealthSnapshot,
  );
  return {
    results: snapshot.results,
    testingIds: snapshot.testingIds,
    batchState: snapshot.batchState,
    testServer: testSingleMcpServer,
    testAllServers: testAllMcpServers,
    stopBatchTest: stopMcpBatchTest,
    setResult: setMcpHealthResult,
    clearResult: clearMcpHealthResult,
    reconcileCache: reconcileMcpHealthCache,
  };
}

// ============================================================================
// React Query Hooks
// ============================================================================

/**
 * 查询所有 MCP 服务器（统一管理）
 */
export function useAllMcpServers() {
  return useQuery({
    queryKey: ["mcp", "all"],
    queryFn: () => mcpApi.getAllServers(),
  });
}

/**
 * 添加或更新 MCP 服务器
 */
export function useUpsertMcpServer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (server: McpServer) => mcpApi.upsertUnifiedServer(server),
    // The database is updated before live configs are synchronized, so an
    // error can still leave a persisted change that the list must reflect.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["mcp", "all"] }),
  });
}

/** Toggle multiple MCP servers serially to avoid lost whole-file writes. */
export function useBulkToggleMcpApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      serverIds,
      app,
      enabled,
    }: {
      serverIds: string[];
      app: AppId;
      enabled: boolean;
    }) =>
      runSequentialBulkAction(serverIds, (serverId) =>
        mcpApi.toggleApp(serverId, app, enabled),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["mcp", "all"] }),
  });
}

/**
 * 切换 MCP 服务器在特定应用的启用状态
 */
export function useToggleMcpApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      serverId,
      app,
      enabled,
    }: {
      serverId: string;
      app: AppId;
      enabled: boolean;
    }) => mcpApi.toggleApp(serverId, app, enabled),
    // The backend may update the database before a live-config write fails.
    // Always refresh so the UI reflects the persisted state after an error.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["mcp", "all"] }),
  });
}

/**
 * 删除 MCP 服务器
 */
export function useDeleteMcpServer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mcpApi.deleteUnifiedServer(id),
    onSuccess: (_deleted, id) => {
      clearMcpHealthResult(id);
    },
    // Deletion reaches the database before live-config cleanup, so refresh
    // after both success and failure to avoid operating on a removed entry.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["mcp", "all"] }),
  });
}

/**
 * 从所有应用导入 MCP 服务器
 */
export function useImportMcpFromApps() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => mcpApi.importFromApps(),
    // 后端是 best-effort 导入：部分应用失败会返回错误，但其余应用的
    // 服务器已经入库，失败时也要刷新列表。
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ["mcp", "all"] }),
  });
}
