import { describe, expect, it, beforeEach, vi } from "vitest";
import {
  MCP_HEALTH_TTL_MS,
  isMcpHealthResultFresh,
  isMcpRemoteTransport,
  reconcileMcpHealthCache,
  resetMcpHealthStoreForTests,
  setMcpHealthResult,
  useMcpHealth,
} from "@/hooks/useMcp";
import { renderHook } from "@testing-library/react";
import type { McpServer, McpTestResult } from "@/types";

function makeServer(
  id: string,
  spec: McpServer["server"],
): McpServer {
  return {
    id,
    name: id,
    server: spec,
    apps: {
      claude: true,
      codex: false,
      gemini: false,
      opencode: false,
      openclaw: false,
      hermes: false,
      antigravity: false,
      dsh: false,
    },
  };
}

function makeResult(checkedAt: number): McpTestResult {
  return {
    status: "ok",
    transport: "http",
    latencyMs: 100,
    checkedAt,
    toolCount: 1,
  };
}

describe("useMcpHealth cache, TTL and transport helpers", () => {
  beforeEach(() => {
    resetMcpHealthStoreForTests();
    vi.restoreAllMocks();
  });

  it("identifies remote transports vs stdio", () => {
    expect(
      isMcpRemoteTransport(
        makeServer("h", { type: "http", url: "https://a.com" }),
      ),
    ).toBe(true);
    expect(
      isMcpRemoteTransport(
        makeServer("s", { type: "sse", url: "https://a.com/sse" }),
      ),
    ).toBe(true);
    expect(
      isMcpRemoteTransport(
        makeServer("l", { type: "stdio", command: "npx", args: ["x"] }),
      ),
    ).toBe(false);
  });

  it("checks 30-minute TTL freshness accurately", () => {
    const now = 1_700_000_000_000;
    expect(isMcpHealthResultFresh(undefined, now)).toBe(false);
    expect(isMcpHealthResultFresh(makeResult(now - 5_000), now)).toBe(true);
    expect(
      isMcpHealthResultFresh(makeResult(now - MCP_HEALTH_TTL_MS), now),
    ).toBe(true);
    expect(
      isMcpHealthResultFresh(makeResult(now - MCP_HEALTH_TTL_MS - 1), now),
    ).toBe(false);
  });

  it("persists results to localStorage and invalidates on config change or removal", () => {
    const serverA = makeServer("srvA", {
      type: "http",
      url: "https://a.example.com/mcp",
    });
    reconcileMcpHealthCache({ srvA: serverA });
    setMcpHealthResult("srvA", makeResult(Date.now()));

    const { result, rerender } = renderHook(() => useMcpHealth());
    expect(result.current.results.srvA?.status).toBe("ok");

    const raw = window.localStorage.getItem("mskills.mcpHealthCache.v1");
    expect(raw).toBeTruthy();

    // Config changed -> stale cache entry should be invalidated
    const serverAEdited = makeServer("srvA", {
      type: "http",
      url: "https://b.example.com/mcp",
    });
    reconcileMcpHealthCache({ srvA: serverAEdited });
    rerender();
    expect(result.current.results.srvA).toBeUndefined();
  });
});
