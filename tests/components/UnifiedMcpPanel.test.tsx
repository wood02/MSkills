import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import UnifiedMcpPanel from "@/components/mcp/UnifiedMcpPanel";
import type {
  McpApps,
  McpBatchTestState,
  McpServer,
  McpServerSpec,
  McpTestResult,
} from "@/types";

const mocks = vi.hoisted(() => ({
  serversMap: {} as Record<string, McpServer>,
  isLoading: false,
  togglePending: false,
  toggleVariables: undefined as
    | { serverId: string; app: string; enabled: boolean }
    | undefined,
  bulkPending: false,
  bulkVariables: undefined as
    | { serverIds: string[]; app: string; enabled: boolean }
    | undefined,
  healthResults: {} as Record<string, McpTestResult>,
  testingIds: {} as Record<string, true>,
  batchState: { running: false, completed: 0, total: 0 } as McpBatchTestState,
  toggle: vi.fn(),
  bulkToggle: vi.fn(),
  deleteServer: vi.fn(),
  importServers: vi.fn(),
  testServer: vi.fn(),
  testAllServers: vi.fn(),
  stopBatchTest: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock("@/hooks/useMcp", () => ({
  useAllMcpServers: () => ({
    data: mocks.serversMap,
    isLoading: mocks.isLoading,
  }),
  useToggleMcpApp: () => ({
    mutateAsync: mocks.toggle,
    isPending: mocks.togglePending,
    variables: mocks.toggleVariables,
  }),
  useBulkToggleMcpApp: () => ({
    mutateAsync: mocks.bulkToggle,
    isPending: mocks.bulkPending,
    variables: mocks.bulkVariables,
  }),
  useDeleteMcpServer: () => ({ mutateAsync: mocks.deleteServer }),
  useImportMcpFromApps: () => ({ mutateAsync: mocks.importServers }),
  useMcpHealth: () => ({
    results: mocks.healthResults,
    testingIds: mocks.testingIds,
    batchState: mocks.batchState,
    testServer: mocks.testServer,
    testAllServers: mocks.testAllServers,
    stopBatchTest: mocks.stopBatchTest,
    setResult: vi.fn(),
    clearResult: vi.fn(),
    reconcileCache: vi.fn(),
  }),
  isMcpRemoteTransport: (server: McpServer) =>
    server.server?.type === "http" || server.server?.type === "sse",
  isMcpHealthResultFresh: (result?: McpTestResult, now = Date.now()) =>
    Boolean(
      result &&
        typeof result.checkedAt === "number" &&
        result.checkedAt > 0 &&
        now - result.checkedAt <= 30 * 60 * 1000,
    ),
  isMcpErrorStatus: (status?: McpTestResult["status"]) =>
    status === "auth_error" ||
    status === "command_not_found" ||
    status === "timeout" ||
    status === "protocol_error" ||
    status === "failed",
}));

vi.mock("@/components/mcp/McpFormModal", () => ({
  default: () => null,
}));

vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
    info: mocks.toastInfo,
  },
}));

type ServerOverrides = Partial<Omit<McpServer, "apps" | "server">> & {
  apps?: Partial<McpApps>;
  server?: Partial<McpServerSpec>;
};

function makeServer(id: string, overrides: ServerOverrides = {}): McpServer {
  const { apps, server, ...metadata } = overrides;
  return {
    id,
    name: id,
    ...metadata,
    server: {
      type: "stdio",
      command: "default-command",
      ...server,
    },
    apps: {
      claude: false,
      codex: false,
      gemini: false,
      grokbuild: false,
      opencode: false,
      openclaw: false,
      hermes: false,
      ...apps,
    },
  } as McpServer;
}

function renderPanel(
  onInteractionBlockedChange?: (blocked: boolean) => void,
  visibleApps?: React.ComponentProps<typeof UnifiedMcpPanel>["visibleApps"],
  autoProbeRemote?: boolean,
) {
  return render(
    <UnifiedMcpPanel
      onOpenChange={vi.fn()}
      onInteractionBlockedChange={onInteractionBlockedChange}
      visibleApps={visibleApps}
      autoProbeRemote={autoProbeRemote}
    />,
  );
}

describe("UnifiedMcpPanel", () => {
  beforeEach(() => {
    mocks.serversMap = {};
    mocks.isLoading = false;
    mocks.togglePending = false;
    mocks.toggleVariables = undefined;
    mocks.bulkPending = false;
    mocks.bulkVariables = undefined;
    mocks.healthResults = {};
    mocks.testingIds = {};
    mocks.batchState = { running: false, completed: 0, total: 0 };
    mocks.testServer.mockReset();
    mocks.testAllServers.mockReset();
    mocks.stopBatchTest.mockReset();
    mocks.toggle.mockReset();
    mocks.bulkToggle.mockReset();
    mocks.deleteServer.mockReset();
    mocks.importServers.mockReset();
    mocks.toastError.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toggle.mockResolvedValue(undefined);
    mocks.bulkToggle.mockResolvedValue({ succeeded: [], failed: [] });
  });

  it("searches the explicit non-sensitive MCP fields and renders a visible ScrollArea", () => {
    mocks.serversMap = {
      "map-key-hit": makeServer("internal-id-hit", {
        name: "Display Name Hit",
        description: "description-hit",
        tags: ["tag-hit"],
        homepage: "https://homepage-hit.example",
        docs: "https://docs-hit.example",
        source: "source-hit",
        server: {
          type: "sse",
          command: "command-hit",
          args: ["--arg-hit"],
          cwd: "/cwd-hit",
          url: "https://url-hit.example",
        },
      }),
      control: makeServer("control", { name: "Control Server" }),
    };

    const { container } = renderPanel();
    const input = screen.getByLabelText("mcp.unifiedPanel.searchAriaLabel");

    expect(
      container.querySelector("[data-radix-scroll-area-viewport]"),
    ).toBeInTheDocument();

    for (const query of [
      "map-key-hit",
      "internal-id-hit",
      "  DISPLAY NAME HIT  ",
      "description-hit",
      "tag-hit",
      "sse",
      "command-hit",
      "arg-hit",
      "cwd-hit",
      "url-hit.example",
      "homepage-hit.example",
      "docs-hit.example",
      "source-hit",
    ]) {
      fireEvent.change(input, { target: { value: query } });
      expect(screen.getByText("Display Name Hit")).toBeInTheDocument();
      expect(screen.queryByText("Control Server")).not.toBeInTheDocument();
    }
  });

  it("does not index MCP env or headers keys and values", () => {
    mocks.serversMap = {
      secret: makeServer("secret", {
        name: "Secret Holder",
        server: {
          env: { ONLY_ENV_SECRET: "env-value-needle" },
          headers: { Authorization: "header-value-needle" },
        },
      }),
    };

    renderPanel();
    const input = screen.getByLabelText("mcp.unifiedPanel.searchAriaLabel");

    for (const query of [
      "only_env_secret",
      "env-value-needle",
      "authorization",
      "header-value-needle",
    ]) {
      fireEvent.change(input, { target: { value: query } });
      expect(screen.queryByText("Secret Holder")).not.toBeInTheDocument();
      expect(
        screen.getByText("mcp.unifiedPanel.noSearchResults"),
      ).toBeInTheDocument();
    }
  });

  it("keeps the original empty state distinct from an empty search result", () => {
    renderPanel();

    expect(screen.getByText("mcp.unifiedPanel.noServers")).toBeInTheDocument();
    expect(
      screen.queryByText("mcp.unifiedPanel.noSearchResults"),
    ).not.toBeInTheDocument();

    fireEvent.change(
      screen.getByLabelText("mcp.unifiedPanel.searchAriaLabel"),
      { target: { value: "anything" } },
    );

    expect(screen.getByText("mcp.unifiedPanel.noServers")).toBeInTheDocument();
    expect(
      screen.queryByText("mcp.unifiedPanel.noSearchResults"),
    ).not.toBeInTheDocument();
  });

  it("bulk toggles the full collection and submits only servers whose state differs", async () => {
    mocks.serversMap = {
      visible: makeServer("visible", {
        name: "Visible Needle",
        apps: { claude: false },
      }),
      "hidden-disabled": makeServer("hidden-disabled", {
        name: "Hidden Disabled",
        apps: { claude: false },
      }),
      "hidden-enabled": makeServer("hidden-enabled", {
        name: "Hidden Enabled",
        apps: { claude: true },
      }),
    };
    mocks.bulkToggle.mockResolvedValue({
      succeeded: ["visible", "hidden-disabled"],
      failed: [],
    });

    renderPanel();
    fireEvent.change(
      screen.getByLabelText("mcp.unifiedPanel.searchAriaLabel"),
      { target: { value: "visible needle" } },
    );

    expect(screen.getByText("Visible Needle")).toBeInTheDocument();
    expect(screen.queryByText("Hidden Disabled")).not.toBeInTheDocument();
    expect(screen.queryByText("Hidden Enabled")).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("checkbox")[0]);

    await waitFor(() => {
      expect(mocks.bulkToggle).toHaveBeenCalledWith({
        serverIds: ["visible", "hidden-disabled"],
        app: "claude",
        enabled: true,
      });
    });
  });

  it("blocks edit and delete while a toggle write is pending", async () => {
    mocks.serversMap = {
      server: makeServer("server", { name: "Managed Server" }),
    };
    mocks.bulkPending = true;
    mocks.bulkVariables = {
      serverIds: ["server"],
      app: "claude",
      enabled: true,
    };
    const onInteractionBlockedChange = vi.fn();

    renderPanel(onInteractionBlockedChange);

    expect(screen.getByTitle("common.edit")).toBeDisabled();
    expect(screen.getByTitle("common.delete")).toBeDisabled();
    for (const bulkControl of screen.getAllByRole("checkbox")) {
      expect(bulkControl).toBeDisabled();
    }
    await waitFor(() =>
      expect(onInteractionBlockedChange).toHaveBeenCalledWith(true),
    );
  });

  it("triggers single server health test without triggering write interaction block", async () => {
    mocks.serversMap = {
      fetch: makeServer("fetch", { name: "Fetch MCP" }),
    };
    mocks.testServer.mockResolvedValue({
      status: "ok",
      transport: "stdio",
      latencyMs: 120,
      checkedAt: 1000,
      tools: [{ name: "fetch_url", description: "Fetch a web page" }],
      toolCount: 1,
    });

    const onInteractionBlockedChange = vi.fn();
    renderPanel(onInteractionBlockedChange);

    fireEvent.click(screen.getByLabelText("mcp.health.testServer"));

    await waitFor(() => {
      expect(mocks.testServer).toHaveBeenCalledWith("fetch");
    });
    expect(onInteractionBlockedChange).not.toHaveBeenCalledWith(true);
  });

  it("toggles inline health drawer and filters failed servers", () => {
    mocks.serversMap = {
      okSrv: makeServer("okSrv", { name: "Healthy Server" }),
      badSrv: makeServer("badSrv", { name: "Broken Server" }),
    };
    mocks.healthResults = {
      okSrv: {
        status: "ok",
        transport: "stdio",
        latencyMs: 240,
        checkedAt: 1000,
        serverInfo: {
          name: "ok-srv",
          version: "1.0.0",
          protocolVersion: "2025-03-26",
        },
        toolCount: 1,
        tools: [{ name: "ping", description: "Ping tool" }],
      },
      badSrv: {
        status: "auth_error",
        transport: "http",
        latencyMs: 150,
        checkedAt: 1000,
        httpStatus: 401,
        errorSummary: "HTTP 401 Unauthorized",
      },
    };

    renderPanel();

    // 展开 okSrv 详情
    const okPill = screen.getByRole("button", {
      name: /mcp\.health\.statusOk/,
    });
    expect(okPill).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(okPill);
    expect(okPill).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("ping")).toBeInTheDocument();

    // 仅看异常筛选
    const filterChip = screen.getByRole("button", {
      name: /mcp\.health\.onlyFailed/,
    });
    fireEvent.click(filterChip);
    expect(screen.getByText("Broken Server")).toBeInTheDocument();
    expect(screen.queryByText("Healthy Server")).not.toBeInTheDocument();
  });

  it("auto-tests only stale/untested remote (http/sse) servers on mount and filters visibleApps", async () => {
    const now = Date.now();
    mocks.serversMap = {
      stdioSrv: makeServer("stdioSrv", {
        name: "Stdio Server",
        server: { type: "stdio", command: "npx", args: ["mcp"] },
      }),
      freshHttp: makeServer("freshHttp", {
        name: "Fresh HTTP",
        server: { type: "http", url: "https://fresh.example.com/mcp" },
      }),
      staleHttp: makeServer("staleHttp", {
        name: "Stale HTTP",
        server: { type: "http", url: "https://stale.example.com/mcp" },
      }),
      untestedSse: makeServer("untestedSse", {
        name: "Untested SSE",
        server: { type: "sse", url: "https://sse.example.com/mcp" },
      }),
    };
    mocks.healthResults = {
      freshHttp: {
        status: "ok",
        transport: "http",
        latencyMs: 120,
        checkedAt: now - 5 * 60 * 1000,
        toolCount: 2,
      },
      staleHttp: {
        status: "ok",
        transport: "http",
        latencyMs: 120,
        checkedAt: now - 31 * 60 * 1000,
        toolCount: 2,
      },
    };

    renderPanel(undefined, {
      claude: false,
      "claude-desktop": false,
      codex: true,
      gemini: false,
      antigravity: true,
      grokbuild: false,
      opencode: false,
      openclaw: false,
      hermes: false,
      pi: false,
      mcode: false,
      dsh: true,
    });

    await waitFor(() => {
      expect(mocks.testAllServers).toHaveBeenCalledWith([
        "staleHttp",
        "untestedSse",
      ]);
    });

    expect(
      screen.getAllByRole("button", { name: "Codex" }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("button", { name: "Antigravity" }).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Gemini" })).toBeNull();
  });

  it("skips automatic remote probing on mount when autoProbeRemote is false", async () => {
    mocks.serversMap = {
      untestedHttp: makeServer("untestedHttp", {
        name: "Untested HTTP",
        server: { type: "http", url: "https://remote.example.com/mcp" },
      }),
    };

    renderPanel(undefined, undefined, false);

    await waitFor(() => {
      expect(screen.getByText("Untested HTTP")).toBeInTheDocument();
    });
    expect(mocks.testAllServers).not.toHaveBeenCalled();
  });

  it("filters by transport type, conditional tags, and clickable status summary", () => {
    mocks.serversMap = {
      srvStdio: makeServer("srvStdio", {
        name: "Stdio Tool",
        tags: ["utility"],
        server: { type: "stdio", command: "npx", args: ["a"] },
      }),
      srvHttp: makeServer("srvHttp", {
        name: "Http Docs",
        tags: ["docs"],
        server: { type: "http", url: "https://docs.example.com/mcp" },
      }),
    };
    mocks.healthResults = {
      srvStdio: {
        status: "ok",
        transport: "stdio",
        latencyMs: 50,
        checkedAt: Date.now(),
        toolCount: 1,
      },
      srvHttp: {
        status: "failed",
        transport: "http",
        latencyMs: 50,
        checkedAt: Date.now(),
        errorSummary: "Connection failed",
      },
    };

    renderPanel();

    // 标签筛选下拉存在，且行内展示彩色标签
    expect(
      screen.getByRole("combobox", {
        name: "mcp.unifiedPanel.typeFilterAriaLabel",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", {
        name: "mcp.unifiedPanel.tagFilterAriaLabel",
      }),
    ).toBeInTheDocument();

    // 点击行内 #utility 标签可筛选
    fireEvent.click(screen.getByRole("button", { name: "#utility" }));
    expect(screen.getByText("Stdio Tool")).toBeInTheDocument();
    expect(screen.queryByText("Http Docs")).not.toBeInTheDocument();

    // 再次点击取消标签筛选
    fireEvent.click(screen.getByRole("button", { name: "#utility" }));
    expect(screen.getByText("Http Docs")).toBeInTheDocument();

    // 顶栏点击「正常」可筛选
    const okSummaryBtn = screen.getByRole("button", {
      name: /mcp\.health\.summaryOk/,
    });
    fireEvent.click(okSummaryBtn);
    expect(screen.getByText("Stdio Tool")).toBeInTheDocument();
    expect(screen.queryByText("Http Docs")).not.toBeInTheDocument();
  });
});
