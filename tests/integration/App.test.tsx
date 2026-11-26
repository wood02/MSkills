import { Suspense, type ComponentType } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  render,
  screen,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { resetProviderState, getSettings, setSettings } from "../msw/state";
import { emitTauriEvent } from "../msw/tauriMocks";
import { server } from "../msw/server";

const toastSuccessMock = vi.fn();
const toastErrorMock = vi.fn();
const skillsPanelMocks = vi.hoisted(() => ({
  checkUpdates: vi.fn(),
  openDiscovery: vi.fn(),
  openInstallFromZip: vi.fn(),
  openRestoreFromBackup: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccessMock(...args),
    error: (...args: unknown[]) => toastErrorMock(...args),
  },
}));

vi.mock("@/components/ConfirmDialog", () => ({
  ConfirmDialog: ({ isOpen, message, onConfirm, onCancel }: any) =>
    isOpen ? (
      <div data-testid="confirm-dialog">
        <div data-testid="confirm-message">{message}</div>
        <button onClick={() => onConfirm()}>confirm-delete</button>
        <button onClick={() => onCancel()}>cancel-delete</button>
      </div>
    ) : null,
}));

vi.mock("@/components/AppSwitcher", () => ({
  AppSwitcher: ({ activeApp, onSwitch }: any) => (
    <div data-testid="app-switcher">
      <span>{activeApp}</span>
      <button onClick={() => onSwitch("claude")}>switch-claude</button>
      <button onClick={() => onSwitch("codex")}>switch-codex</button>
      <button onClick={() => onSwitch("openclaw")}>switch-openclaw</button>
    </div>
  ),
}));

vi.mock("@/components/skills/UnifiedSkillsPanel", async () => {
  const React = await import("react");
  const MockUnifiedSkillsPanel = React.forwardRef(
    ({ onCheckUpdatesStateChange, visibleApps }: any, ref) => {
      React.useEffect(() => {
        onCheckUpdatesStateChange?.({ isChecking: false, hasSkills: true });
        return () =>
          onCheckUpdatesStateChange?.({
            isChecking: false,
            hasSkills: false,
          });
      }, [onCheckUpdatesStateChange]);
      React.useImperativeHandle(ref, () => ({
        openDiscovery: skillsPanelMocks.openDiscovery,
        openImport: vi.fn(),
        openInstallFromZip: skillsPanelMocks.openInstallFromZip,
        openRestoreFromBackup: skillsPanelMocks.openRestoreFromBackup,
        checkUpdates: skillsPanelMocks.checkUpdates,
      }));
      return (
        <div data-testid="unified-skills-panel">
          <span data-testid="skills-visible-apps">
            {JSON.stringify(visibleApps ?? null)}
          </span>
        </div>
      );
    },
  );
  MockUnifiedSkillsPanel.displayName = "MockUnifiedSkillsPanel";
  return { default: MockUnifiedSkillsPanel };
});

vi.mock("@/components/UpdateBadge", () => ({
  UpdateBadge: ({ onClick }: any) => (
    <button onClick={onClick}>update-badge</button>
  ),
}));

vi.mock("@/components/prompts/PromptPanel", async () => {
  const React = await import("react");
  const MockPromptPanel = React.forwardRef((_props: any, ref) => {
    React.useImperativeHandle(ref, () => ({
      openCreate: vi.fn(),
      openImport: vi.fn(),
      openEditFile: vi.fn(),
    }));
    return <div data-testid="prompt-panel" />;
  });
  MockPromptPanel.displayName = "MockPromptPanel";
  return { default: MockPromptPanel };
});

vi.mock("@/components/prompts/rtk/RtkDashboard", () => ({
  RtkDashboard: () => <div data-testid="rtk-dashboard" />,
}));

const renderApp = (AppComponent: ComponentType) => {
  const client = new QueryClient();
  const result = render(
    <QueryClientProvider client={client}>
      <Suspense fallback={<div data-testid="loading">loading</div>}>
        <AppComponent />
      </Suspense>
    </QueryClientProvider>,
  );
  return { ...result, client };
};

describe("App integration with MSW", () => {
  let App: ComponentType;

  beforeAll(async () => {
    ({ default: App } = await import("@/App"));
  });

  beforeEach(() => {
    resetProviderState();
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
    skillsPanelMocks.checkUpdates.mockReset();
    skillsPanelMocks.openDiscovery.mockReset();
    skillsPanelMocks.openInstallFromZip.mockReset();
    skillsPanelMocks.openRestoreFromBackup.mockReset();
    localStorage.removeItem("mskills-last-view");
    localStorage.removeItem("mskills-last-app");
  });

  it("opens local sharing in Skills and locks the other tabs until the basket closes", async () => {
    setSettings({ firstRunNoticeConfirmed: true });
    const user = userEvent.setup();
    renderApp(App);
    await screen.findByTestId("unified-skills-panel");
    const mcpTab = screen.getByRole("button", { name: "mcp.title" });
    await user.click(mcpTab);
    expect(mcpTab).toHaveAttribute("aria-current", "page");

    const share = screen.getByRole("button", { name: "share.toolbarShare" });
    await user.click(share);
    const localShare = screen.getByRole("button", {
      name: "share.toolbarLocalShare",
    });
    expect(
      screen.getByRole("button", { name: "share.toolbarLinkShare" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "share.toolbarImport" }),
    ).toBeInTheDocument();
    await user.click(localShare);

    expect(
      await screen.findByTestId("unified-skills-panel"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("complementary", { name: "share.localBasketTitle" }),
    ).toBeInTheDocument();
    expect(mcpTab).toBeDisabled();
    expect(screen.getByRole("button", { name: "prompts.manage" })).toBeDisabled();

    await user.click(share);
    expect(mcpTab).toBeEnabled();
    await user.click(share);
    await user.click(
      screen.getByRole("button", { name: "share.toolbarImport" }),
    );
    expect(await screen.findByText("share.pasteImportTitle")).toBeInTheDocument();
  });

  it("shows toast when auto sync fails in background", async () => {
    renderApp(App);

    expect(
      await screen.findByTestId("unified-skills-panel"),
    ).toBeInTheDocument();

    expect(() => {
      emitTauriEvent("webdav-sync-status-updated", null);
    }).not.toThrow();
    expect(toastErrorMock).not.toHaveBeenCalled();

    emitTauriEvent("webdav-sync-status-updated", {
      source: "auto",
      status: "error",
      error: "network timeout",
    });

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalled();
    });

    toastErrorMock.mockReset();
    expect(() => {
      emitTauriEvent("s3-sync-status-updated", null);
    }).not.toThrow();
    expect(toastErrorMock).not.toHaveBeenCalled();

    emitTauriEvent("s3-sync-status-updated", {
      source: "auto",
      status: "error",
      error: "s3 timeout",
    });

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalled();
    });
  });

  it("lands on Skills instead of the removed provider page", async () => {
    setSettings({ firstRunNoticeConfirmed: true });
    localStorage.setItem("mskills-last-view", "providers");
    renderApp(App);

    expect(
      await screen.findByTestId("unified-skills-panel"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("provider-list")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "common.back" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "provider.addNewProvider" }),
    ).not.toBeInTheDocument();
  });

  it.each([undefined, false])(
    "keeps the remembered page when startup Skills is %s",
    async (enabled) => {
      setSettings({ openSkillsOnStartup: enabled });
      localStorage.setItem("mskills-last-view", "skills");
      const { client } = renderApp(App);

      expect(
        await screen.findByTestId("unified-skills-panel"),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(client.getQueryData(["settings"])).toBeDefined(),
      );
      expect(screen.getByTestId("unified-skills-panel")).toBeInTheDocument();
    },
  );

  it("passes the selected apps to Skills only while the display preference is enabled", async () => {
    setSettings({
      skillsFollowVisibleApps: true,
      firstRunNoticeConfirmed: true,
      visibleApps: {
        claude: true,
        "claude-desktop": false,
        codex: true,
        hermes: true,
        gemini: false,
        grokbuild: false,
        opencode: false,
        openclaw: false,
        pi: false,
        mcode: false,
        dsh: false,
        antigravity: false,
      },
    });
    localStorage.setItem("mskills-last-view", "skills");
    const { client } = renderApp(App);
    await waitFor(() =>
      expect(
        JSON.parse(screen.getByTestId("skills-visible-apps").textContent!),
      ).toEqual(getSettings().visibleApps),
    );
    act(() => {
      client.setQueryData(["settings"], {
        ...getSettings(),
        skillsFollowVisibleApps: false,
      });
    });
    await waitFor(() =>
      expect(screen.getByTestId("skills-visible-apps")).toHaveTextContent(
        "null",
      ),
    );
  });

  it("hosts the Skills check-update action in the App toolbar", async () => {
    localStorage.setItem("mskills-last-view", "skills");
    renderApp(App);

    expect(
      await screen.findByTestId("unified-skills-panel"),
    ).toBeInTheDocument();
    const checkUpdatesButton = await screen.findByRole("button", {
      name: "skills.checkUpdates",
    });
    await waitFor(() => expect(checkUpdatesButton).toBeEnabled());

    fireEvent.click(checkUpdatesButton);
    expect(skillsPanelMocks.checkUpdates).toHaveBeenCalledTimes(1);
  });

  it("applies a skill group across all agents from the Skills page", async () => {
    const skill = (id: string, pi: boolean) => ({
      id,
      name: id,
      directory: id.replace("local:", ""),
      apps: { claude: false, codex: false, pi },
      installedAt: 1,
    });
    const applied: Array<{ id: string; app?: string }> = [];
    let currentGroup = "fe";
    let profileCalls = 0;
    server.use(
      http.post("http://tauri.local/get_current_skill_group", () =>
        HttpResponse.json(currentGroup),
      ),
      http.post("http://tauri.local/list_skill_groups", () =>
        HttpResponse.json([
          {
            id: "fe",
            name: "Frontend",
            skills: ["local:a"],
            appSkills: { claude: ["local:a"], pi: ["local:a"] },
          },
          {
            id: "docs",
            name: "Docs",
            skills: ["local:b", "local:gone"],
            appSkills: { claude: ["local:b"], pi: ["local:b", "local:gone"] },
          },
        ]),
      ),
      http.post("http://tauri.local/get_installed_skills", () =>
        HttpResponse.json([skill("local:a", true), skill("local:b", false)]),
      ),
      http.post("http://tauri.local/apply_skill_group", async ({ request }) => {
        const body = (await request.json()) as { id: string; app?: string };
        applied.push(body);
        currentGroup = body.id;
        return HttpResponse.json([]);
      }),
      http.post("http://tauri.local/apply_profile", () => {
        profileCalls += 1;
        return HttpResponse.json([]);
      }),
    );
    localStorage.setItem("mskills-last-view", "skills");
    renderApp(App);

    const trigger = await screen.findByRole("combobox", {
      name: "skills.group.ariaLabel",
    });
    expect(trigger).toHaveAttribute("title", "skills.group.tooltip");
    await waitFor(() => expect(trigger).toHaveTextContent("Frontend"));

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByText("Docs"));

    await waitFor(() => expect(applied).toEqual([{ id: "docs" }]));
    await waitFor(() => expect(trigger).toHaveTextContent("Docs"));
    expect(profileCalls).toBe(0);
  });

  it("badges the Skills button when the startup check finds updates", async () => {
    server.use(
      http.post("http://tauri.local/check_skill_updates", () =>
        HttpResponse.json([
          { id: "local:demo", name: "demo", remoteHash: "h" },
        ]),
      ),
    );
    renderApp(App);

    expect(
      (await screen.findAllByTitle(/skills\.updatesFound/)).length,
    ).toBeGreaterThan(0);
  });

  it("routes the Skills discover toolbar action through the panel guard", async () => {
    localStorage.setItem("mskills-last-view", "skills");
    renderApp(App);

    expect(
      await screen.findByTestId("unified-skills-panel"),
    ).toBeInTheDocument();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "skills.discover",
      }),
    );

    expect(skillsPanelMocks.openDiscovery).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("unified-skills-panel")).toBeInTheDocument();
  });

  it("groups the Skills add actions under one toolbar menu", async () => {
    localStorage.setItem("mskills-last-view", "skills");
    renderApp(App);
    const user = userEvent.setup({ pointerEventsCheck: 0 });

    expect(
      await screen.findByTestId("unified-skills-panel"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "skills.installFromZip.button" }),
    ).not.toBeInTheDocument();

    await user.click(
      await screen.findByRole("button", { name: /skills\.add/ }),
    );
    for (const name of [
      "skills.create.button",
      "skills.import",
      "skills.restoreFromBackup.button",
    ]) {
      expect(screen.getByRole("menuitem", { name })).toBeInTheDocument();
    }
    await user.click(
      screen.getByRole("menuitem", { name: "skills.installFromZip.button" }),
    );
    expect(skillsPanelMocks.openInstallFromZip).toHaveBeenCalledTimes(1);
  });
});
