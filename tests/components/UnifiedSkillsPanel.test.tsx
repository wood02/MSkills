import { createRef } from "react";
import {
  render,
  screen,
  waitFor,
  act,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach } from "vitest";

import UnifiedSkillsPanel, {
  type UnifiedSkillsPanelHandle,
} from "@/components/skills/UnifiedSkillsPanel";
import { ShareBasketDrawer } from "@/components/share/ShareBasketDrawer";
import {
  ShareBasketProvider,
  useShareBasket,
} from "@/contexts/ShareBasketContext";
import { skillsApi } from "@/lib/api/skills";
import type {
  InstalledSkill,
  SkillBackupEntry,
  SkillUpdateInfo,
  SkillUsageRange,
  SkillUsageSnapshot,
} from "@/lib/api/skills";
import type { VisibleApps } from "@/types";
import { settleSkillUsage, type SkillUsageData } from "@/lib/skillUsage";

vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useIsMutating: () => 0,
}));

const selectedVisibleApps: VisibleApps = {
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
};

const scanUnmanagedMock = vi.fn();
vi.mock("@/components/skills/SkillDocumentPanel", () => ({
  SkillDocumentPanel: ({
    skill,
    onClose,
    startEditing,
  }: {
    skill: InstalledSkill;
    onClose: () => void;
    startEditing?: boolean;
  }) => (
    <div data-testid="skill-document" data-editing={String(!!startEditing)}>
      <span>{skill.directory}</span>
      <button onClick={onClose}>Close preview</button>
    </div>
  ),
}));
const toggleSkillAppMock = vi.fn();
const uninstallSkillMock = vi.fn();
const importSkillsMock = vi.fn();
const createSkillMock = vi.fn();
const installFromZipMock = vi.fn();
const deleteSkillBackupMock = vi.fn();
const restoreSkillBackupMock = vi.fn();
const bulkToggleSkillAppMock = vi.fn();
const checkUpdatesMock = vi.fn();
const updateSkillMock = vi.fn();
const refetchSkillBackupsMock = vi.fn();
const togglePluginMock = vi.fn();
let pluginStatesMock: Record<string, Record<string, boolean>> = {};
const { toastErrorMock, toastSuccessMock, toastWarningMock } = vi.hoisted(
  () => ({
    toastErrorMock: vi.fn(),
    toastSuccessMock: vi.fn(),
    toastWarningMock: vi.fn(),
  }),
);
let installedSkillsMock: InstalledSkill[] = [];
let skillBackupsMock: SkillBackupEntry[] = [];
let skillUpdatesMock: SkillUpdateInfo[] = [];
let usageDataMock: Record<SkillUsageRange, SkillUsageSnapshot>;
let settledUsageDataMock: SkillUsageData | undefined;
let checkUpdatesFetching = false;
let toggleSkillAppPending = false;
let toggleSkillAppVariables:
  | { id: string; app: "claude"; enabled: boolean }
  | undefined;
let bulkToggleSkillAppPending = false;
let bulkToggleSkillAppVariables:
  | { ids: string[]; app: "claude"; enabled: boolean }
  | undefined;
let weekModeMock: "rolling_7d" | "calendar_week" = "rolling_7d";
const toggleWeekModeMock = vi.fn(async () => {
  weekModeMock =
    weekModeMock === "calendar_week" ? "rolling_7d" : "calendar_week";
  return weekModeMock;
});

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccessMock,
    error: toastErrorMock,
    warning: toastWarningMock,
    info: vi.fn(),
  },
}));

vi.mock("@/hooks/useSkills", () => ({
  useSkillUsageWeekMode: () => ({
    weekMode: weekModeMock,
    setWeekMode: vi.fn(),
    toggleWeekMode: toggleWeekModeMock,
    isSaving: false,
  }),
  useSkillUsage: (weekMode = weekModeMock) => {
    settledUsageDataMock = settleSkillUsage(settledUsageDataMock, {
      ...usageDataMock,
    });
    return {
      data: settledUsageDataMock,
      weekMode,
      boundaries: {
        day: Array.from(
          { length: 13 },
          (_, index) => 1792108800 + index * 7200,
        ),
        week: Array.from(
          { length: 8 },
          (_, index) => 1792108800 + index * 86400,
        ),
      },
      isError: false,
    };
  },
  usePluginStates: () => ({ data: pluginStatesMock }),
  useTogglePlugin: () => ({ mutate: togglePluginMock, isPending: false }),
  useInstalledSkills: () => ({
    data: installedSkillsMock,
    isLoading: false,
  }),
  useSkillBackups: () => ({
    data: skillBackupsMock,
    refetch: refetchSkillBackupsMock,
    isFetching: false,
  }),
  useDeleteSkillBackup: () => ({
    mutateAsync: deleteSkillBackupMock,
    isPending: false,
  }),
  useToggleSkillApp: () => ({
    mutateAsync: toggleSkillAppMock,
    isPending: toggleSkillAppPending,
    variables: toggleSkillAppVariables,
  }),
  useBulkToggleSkillApp: () => ({
    mutateAsync: bulkToggleSkillAppMock,
    isPending: bulkToggleSkillAppPending,
    variables: bulkToggleSkillAppVariables,
  }),
  useRestoreSkillBackup: () => ({
    mutateAsync: restoreSkillBackupMock,
    isPending: false,
  }),
  useUninstallSkill: () => ({
    mutateAsync: uninstallSkillMock,
  }),
  useScanUnmanagedSkills: () => ({
    data: [
      {
        directory: "shared-skill",
        name: "Shared Skill",
        description: "Imported from Grok Build",
        foundIn: ["grokbuild"],
        path: "/tmp/shared-skill",
      },
    ],
    refetch: scanUnmanagedMock,
  }),
  useImportSkillsFromApps: () => ({
    mutateAsync: importSkillsMock,
  }),
  useCreateLocalSkill: () => ({
    mutateAsync: createSkillMock,
    isPending: false,
  }),
  useInstallSkillsFromZip: () => ({
    mutateAsync: installFromZipMock,
  }),
  useCheckSkillUpdates: () => ({
    data: skillUpdatesMock,
    refetch: checkUpdatesMock,
    isFetching: checkUpdatesFetching,
  }),
  useUpdateSkill: () => ({
    mutateAsync: updateSkillMock,
    isPending: false,
  }),
}));

vi.mock("@/lib/query", () => ({
  useSettingsQuery: () => ({
    data: {
      skillFlatModeTreeView: false,
    },
  }),
}));

vi.mock("@/lib/query/skillRoutes", () => ({
  useSkillRouterStateQuery: () => ({
    data: {
      deliveryMode: "main",
      bidirectionalSync: false,
      foldApps: {},
      hybridPinnedSkillIds: [],
      supportedFoldApps: ["claude", "codex", "gemini", "antigravity", "dsh"],
    },
  }),
  useToggleSkillRouterFoldAppMutation: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useToggleSkillRouterHybridPinMutation: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useBulkToggleSkillRouterFoldAppMutation: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useSkillRouterFoldPreviewQuery: () => ({
    data: undefined,
    isFetching: false,
  }),
  useSyncMainSkillsToFoldMutation: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
}));

type InstalledSkillOverrides = Omit<Partial<InstalledSkill>, "apps"> & {
  apps?: Partial<InstalledSkill["apps"]>;
};

const makeInstalledSkill = (
  overrides: InstalledSkillOverrides = {},
): InstalledSkill => {
  const defaultApps: InstalledSkill["apps"] = {
    claude: false,
    codex: false,
    gemini: false,
    grokbuild: false,
    opencode: false,
    openclaw: false,
    hermes: false,
    pi: false,
  };
  const { apps, ...skillOverrides } = overrides;

  return {
    id: "owner/repo:alpha-skill",
    name: "Alpha Skill",
    description: "Alpha description",
    directory: "alpha-skill",
    repoOwner: "owner",
    repoName: "repo",
    repoBranch: "main",
    apps: { ...defaultApps, ...apps },
    installedAt: 1,
    updatedAt: 1,
    ...skillOverrides,
  };
};

const appCountControl = (app: string) =>
  screen
    .getAllByRole("checkbox")
    .find(
      (element) =>
        element.querySelector("[data-app-label]")?.textContent === app,
    )!;

const renderPanel = () =>
  render(<UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="claude" />);

const usageRecord = (skillName: string, count: number, length = 12) => ({
  skillName,
  app: "codex" as const,
  count,
  sessions: 1,
  lastUsed: 1792112400,
  manualCount: 0,
  agentCount: count,
  buckets: Array.from({ length }, (_, index) => (index === 0 ? count : 0)),
});

describe("UnifiedSkillsPanel", () => {
  it("shows clipped installed skill descriptions in the reading tooltip", async () => {
    installedSkillsMock = [makeInstalledSkill()];
    const scrollWidth = vi
      .spyOn(HTMLElement.prototype, "scrollWidth", "get")
      .mockReturnValue(600);
    const clientWidth = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(240);
    try {
      const view = renderPanel();
      const description = screen.getByText("Alpha description");
      expect(description).not.toHaveAttribute("title");
      await userEvent.setup().hover(description);
      const tooltip = await screen.findByRole("tooltip");
      expect(tooltip).toHaveTextContent("Alpha Skill");
      expect(tooltip).toHaveTextContent("owner/repo");
      expect(tooltip).toHaveTextContent("Alpha description");
      expect(view.container).not.toContainElement(tooltip);
    } finally {
      scrollWidth.mockRestore();
      clientWidth.mockRestore();
    }
  });

  it("keeps scan failures visible and retains the last completed usage", () => {
    installedSkillsMock = [makeInstalledSkill()];
    usageDataMock.day.records = [usageRecord("alpha-skill", 3)];
    const view = renderPanel();
    usageDataMock.day = {
      ...usageDataMock.day,
      completed: false,
      error: "Unable to read session log",
    };
    view.rerender(
      <UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="claude" />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "skills.usage.incomplete",
    );
    expect(screen.getByTestId("skill-usage-trend")).toHaveTextContent("3");
  });

  it("includes hidden agents with recorded calls in the total, trend, and tooltip", async () => {
    installedSkillsMock = [makeInstalledSkill()];
    usageDataMock.day.records = [usageRecord("alpha-skill", 3)];
    render(
      <UnifiedSkillsPanel
        currentApp="claude"
        onOpenDiscovery={() => {}}
        visibleApps={{ ...selectedVisibleApps, codex: false }}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Codex" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("skill-usage-trend")).toHaveTextContent("3");
    expect(document.querySelector('[data-usage-segment="codex"]')).toHaveClass(
      "bg-blue-500",
    );
    expect(
      screen.getByRole("button", { name: /skills\.usage\.today/ }),
    ).toHaveTextContent("3");
    const [firstBucket] = within(
      screen.getByTestId("skill-usage-trend"),
    ).getAllByRole("button");
    await userEvent.setup().hover(firstBucket);
    const tooltip = await screen.findByRole("tooltip");
    expect(within(tooltip).getByText("Codex").closest("div")).toHaveTextContent(
      "3 skills.usage.times",
    );
  });

  it("sorts by the selected period's total, keeps ties alphabetical and freezes order during scans", async () => {
    installedSkillsMock = ["Zeta", "beta", "Alpha", "Gamma"].map((name) =>
      makeInstalledSkill({ id: name, name, directory: name.toLowerCase() }),
    );
    usageDataMock.day.records = [
      usageRecord("alpha", 1),
      usageRecord("beta", 3),
      usageRecord("zeta", 3),
    ];
    usageDataMock.week.records = [
      usageRecord("alpha", 8, 7),
      usageRecord("beta", 3, 7),
      usageRecord("zeta", 1, 7),
    ];
    const view = renderPanel();
    const user = userEvent.setup();
    const names = () =>
      screen
        .getAllByText(/^(Alpha|beta|Gamma|Zeta)$/)
        .map((element) => element.textContent);
    expect(names()).toEqual(["beta", "Zeta", "Alpha", "Gamma"]);
    await user.click(
      screen.getByRole("combobox", { name: "skills.usage.sort" }),
    );
    await user.click(
      screen.getByRole("option", { name: "skills.usage.sortName" }),
    );
    expect(names()).toEqual(["Alpha", "beta", "Gamma", "Zeta"]);
    await user.click(
      screen.getByRole("combobox", { name: "skills.usage.sort" }),
    );
    await user.click(
      screen.getByRole("option", { name: "skills.usage.sortUsage" }),
    );
    expect(names()).toEqual(["beta", "Zeta", "Alpha", "Gamma"]);

    const betaRow = screen.getByText("beta").closest(".group")!;
    await user.hover(
      within(betaRow as HTMLElement).getByRole("button", { name: "Claude" }),
    );
    expect(names()).toEqual(["beta", "Zeta", "Alpha", "Gamma"]);
    await user.unhover(
      within(betaRow as HTMLElement).getByRole("button", { name: "Claude" }),
    );

    usageDataMock.day = {
      ...usageDataMock.day,
      scanning: true,
      completed: false,
      records: [usageRecord("alpha", 100)],
    };
    view.rerender(
      <UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="claude" />,
    );
    expect(names()).toEqual(["beta", "Zeta", "Alpha", "Gamma"]);
    expect(
      screen.getByRole("button", { name: /skills\.usage\.today/ }),
    ).toHaveTextContent("7");
    expect(
      screen.queryByText("skills.usage.unusedToday"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "skills.usage.unusedToday" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText("skills.usage.scanning")).not.toBeInTheDocument();

    usageDataMock.day = {
      ...usageDataMock.day,
      scanning: false,
      completed: true,
    };
    view.rerender(
      <UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="claude" />,
    );
    expect(names()).toEqual(["Alpha", "beta", "Gamma", "Zeta"]);
    expect(
      screen.getByRole("button", { name: /skills\.usage\.today/ }),
    ).toHaveTextContent("100");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText("skills.usage.updated")).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: /skills\.usage\.week/ }),
    );
    expect(names()).toEqual(["Alpha", "beta", "Zeta", "Gamma"]);
    await user.type(
      screen.getByRole("textbox", { name: "skills.installedSearchAriaLabel" }),
      "gamma",
    );
    expect(names()).toEqual(["Gamma"]);
    expect(
      screen.getByRole("button", { name: /skills\.usage\.week/ }),
    ).toHaveTextContent("0");
  });

  it("defaults to today, filters one row on hover, and changes badges and buckets with the range", async () => {
    installedSkillsMock = [
      makeInstalledSkill({ apps: { claude: true, codex: false } }),
    ];
    const record = (
      app: "claude" | "codex",
      count: number,
      length: number,
    ) => ({
      skillName: "alpha-skill",
      app,
      count,
      sessions: 1,
      lastUsed: 1792112400,
      manualCount: 0,
      agentCount: count,
      buckets: Array.from({ length }, (_, index) => (index === 0 ? count : 0)),
    });
    usageDataMock.day!.records = [
      record("claude", 2, 12),
      record("codex", 3, 12),
    ];
    usageDataMock.week!.records = [
      record("claude", 4, 7),
      record("codex", 7, 7),
    ];
    render(
      <UnifiedSkillsPanel
        currentApp="claude"
        onOpenDiscovery={() => {}}
        visibleApps={selectedVisibleApps}
      />,
    );
    const user = userEvent.setup();
    const trend = screen.getByTestId("skill-usage-trend");
    expect(
      screen.getByRole("button", { name: /skills\.usage\.today/ }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(trend.querySelectorAll("[data-usage-bucket]")).toHaveLength(12);
    expect(trend.querySelector('[data-usage-segment="claude"]')).toHaveClass(
      "bg-orange-500",
    );
    expect(trend.querySelector('[data-usage-segment="codex"]')).toHaveClass(
      "bg-blue-500",
    );
    expect(trend.querySelector('[data-usage-segment="claude"]')).toHaveStyle({
      height: "40%",
    });
    expect(trend.querySelector('[data-usage-segment="codex"]')).toHaveStyle({
      height: "60%",
    });
    expect(
      screen.getByRole("button", { name: /skills\.usage\.today/ }),
    ).toHaveTextContent("5");
    expect(
      screen.getByRole("button", { name: /skills\.usage\.week/ }),
    ).toHaveTextContent("11");
    expect(trend).toHaveTextContent("5");
    expect(
      document.querySelector('[data-usage-app="codex"]'),
    ).toHaveTextContent("3");
    expect(document.querySelector('[data-usage-app="codex"]')).toHaveAttribute(
      "data-usage-warning",
      "true",
    );
    expect(document.querySelector('[data-usage-app="codex"]')).toHaveClass(
      "bg-zinc-200",
      "text-zinc-700",
    );
    expect(document.querySelector('[data-usage-app="claude"]')).toHaveClass(
      "bg-[#D97757]",
      "text-white",
    );

    const [firstBucket] = within(trend).getAllByRole("button");
    await user.hover(firstBucket);
    const bucketTooltip = await screen.findByRole("tooltip");
    const hermesRow = within(bucketTooltip).getByText("Hermes").closest("div");
    expect(hermesRow).toHaveTextContent("0 skills.usage.times");
    expect(hermesRow).toHaveClass("text-muted-foreground/75");
    expect(hermesRow?.querySelector('[aria-hidden="true"]')).toHaveClass(
      "bg-muted-foreground/40",
    );
    expect(bucketTooltip).not.toHaveTextContent("Antigravity");
    expect(
      within(bucketTooltip).getByText("Codex").closest("div"),
    ).toHaveTextContent("3 skills.usage.times");
    await user.unhover(firstBucket);

    const codex = screen.getByRole("button", { name: "Codex" });
    await user.hover(codex);
    expect(trend).toHaveTextContent("3");
    expect(codex).toHaveClass("ring-2");
    await user.unhover(codex);
    expect(trend).toHaveTextContent("5");

    await user.click(
      screen.getByRole("button", { name: /skills\.usage\.week/ }),
    );
    expect(trend.querySelectorAll("[data-usage-bucket]")).toHaveLength(7);
    expect(trend).toHaveTextContent("11");
    expect(
      document.querySelector('[data-usage-app="codex"]'),
    ).toHaveTextContent("7");

    await user.hover(screen.getByRole("button", { name: "Hermes" }));
    expect(trend).toHaveTextContent("skills.usage.unsupported");
    expect(trend.querySelectorAll("[data-usage-bucket]")).toHaveLength(0);
    await user.click(codex);
    await waitFor(() =>
      expect(toggleSkillAppMock).toHaveBeenCalledWith({
        id: "owner/repo:alpha-skill",
        app: "codex",
        enabled: true,
      }),
    );
  });

  it("uses purple theme in Token mode and reports real usage for Antigravity", async () => {
    installedSkillsMock = [
      makeInstalledSkill({ apps: { antigravity: true } }),
    ];
    usageDataMock.day!.records = [
      {
        skillName: "alpha-skill",
        app: "antigravity",
        count: 3,
        sessions: 1,
        lastUsed: Math.floor(new Date(2026, 9, 17, 10, 0).getTime() / 1000),
        manualCount: 1,
        agentCount: 2,
        buckets: [3, ...Array(11).fill(0)],
        inputTokens: 460000,
        outputTokens: 5400,
        cacheReadTokens: 0,
        tokenBuckets: [465400, ...Array(11).fill(0)],
      },
    ];

    renderPanel();
    const user = userEvent.setup();
    const antigravity = screen.getByRole("button", { name: "Antigravity" });
    await user.hover(antigravity);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("Antigravity");
    expect(tooltip).toHaveTextContent("skills.usage.statusEnabled");
    expect(tooltip).toHaveTextContent("skills.usage.callsSessions");
    expect(tooltip).toHaveTextContent("skills.usage.sessionCount");
    expect(tooltip).toHaveTextContent("465.4k");
    expect(tooltip).toHaveTextContent("skills.usage.lastUsedLabel");
    expect(tooltip).not.toHaveTextContent("skills.usage.unsupported");
    await user.unhover(antigravity);

    const tokenModeBtn = screen.getByRole("button", { name: "Token" });
    await user.click(tokenModeBtn);
    expect(tokenModeBtn).toHaveClass("bg-purple-50", "text-purple-700");
    const tokenLabels = screen.getAllByText("465.4k");
    expect(tokenLabels[0]).toHaveClass("text-purple-600");
    expect(tokenLabels[1].closest("span")).toHaveClass("text-purple-700");
  });

  it("excludes hidden plugin Skills from totals and group charts after searching", async () => {
    installedSkillsMock = [];
    usageDataMock.day.records = [
      usageRecord("plugin:one", 2),
      usageRecord("plugin:two", 7),
    ];
    usageDataMock.day.pluginHookRecords = [usageRecord("plugin", 1)];
    renderPanel();
    const user = userEvent.setup();
    const total = screen.getByRole("button", { name: /skills\.usage\.today/ });
    expect(total).toHaveTextContent("10");

    await user.type(
      screen.getByRole("textbox", { name: "skills.installedSearchAriaLabel" }),
      "plugin:one",
    );
    expect(total).toHaveTextContent("3");
    expect(screen.getByTestId("skill-usage-trend")).toHaveTextContent(
      "3skills.usage.times",
    );
  });

  it("lists used plugin Skills separately and counts them in the totals", async () => {
    installedSkillsMock = [makeInstalledSkill()];
    usageDataMock.day!.records = [
      usageRecord("alpha-skill", 2),
      usageRecord("ponytail:ponytail-review", 5),
    ];
    usageDataMock.day!.pluginHookRecords = [usageRecord("ponytail", 1)];
    usageDataMock.day!.pluginSkills = {
      "ponytail:ponytail-gain": "Show measured savings",
      "ponytail:ponytail-review": "",
      "karpathy-skills:karpathy-guidelines": "Fewer LLM mistakes",
    };
    usageDataMock.day!.pluginDescriptions = { ponytail: "Lazy senior dev" };
    usageDataMock.day!.pluginSources = {
      ponytail: [
        {
          app: "claude",
          marketplace: "ponytail",
          version: "1.0.0",
          commands: 2,
        },
        {
          app: "codex",
          marketplace: "ponytail",
          version: "1.0.0",
          commands: 0,
        },
      ],
    };
    pluginStatesMock = {
      claude: { "ponytail@ponytail": true },
      codex: { "ponytail@ponytail": false },
    };
    const user = userEvent.setup();
    renderPanel();
    expect(screen.getByText("skills.usage.pluginSkills")).toBeInTheDocument();
    const group = screen.getByRole("button", { name: /^ponytail/ });
    expect(group).toHaveTextContent(
      "ponytail · 1.0.0 · skills.usage.pluginSkillCount · skills.usage.pluginCommandCount",
    );
    // Each agent icon toggles the plugin in that agent's own config.
    expect(screen.getByTitle("skills.usage.pluginEnabledIn")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByTitle("skills.usage.pluginDisabledIn"));
    expect(togglePluginMock).toHaveBeenCalledWith(
      { app: "codex", id: "ponytail@ponytail", enabled: true },
      expect.anything(),
    );
    expect(group).toHaveAttribute("aria-expanded", "false");
    // A one-Skill plugin is a flat row named after its Skill, with no toggle.
    expect(screen.getByText("karpathy-guidelines")).toBeInTheDocument();
    expect(screen.getByText("karpathy-skills")).toBeInTheDocument();
    expect(screen.getByText("Fewer LLM mistakes")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^karpathy/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("ponytail-gain")).not.toBeInTheDocument();
    await user.click(group);
    expect(screen.getByText("ponytail-review")).toBeInTheDocument();
    expect(screen.getByText("ponytail-gain")).toBeInTheDocument();
    expect(screen.getByText("Lazy senior dev")).toBeInTheDocument();
    expect(screen.getByText("Show measured savings")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /skills\.usage\.today/ }),
    ).toHaveTextContent("8");
    expect(
      screen
        .getAllByTestId("skill-usage-trend")
        .map((trend) => trend.textContent),
    ).toContain("6skills.usage.times");
    await user.type(
      screen.getByRole("textbox", { name: "skills.installedSearchAriaLabel" }),
      "alpha",
    );
    expect(
      screen.queryByText("skills.usage.pluginSkills"),
    ).not.toBeInTheDocument();
    await user.clear(
      screen.getByRole("textbox", { name: "skills.installedSearchAriaLabel" }),
    );
    await user.click(
      screen.getByRole("button", { name: "skills.filter.triggerAriaLabel" }),
    );
    await user.click(
      screen.getByRole("option", { name: /skills\.usage\.pluginSkills.*3/ }),
    );
    expect(screen.queryByText("alpha-skill")).not.toBeInTheDocument();
    expect(
      screen.queryByText("skills.noInstalledSearchResults"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^ponytail/ }),
    ).toBeInTheDocument();
  });

  it("does not label a skill unused while the first background scan is unfinished", () => {
    installedSkillsMock = [makeInstalledSkill()];
    usageDataMock.day = {
      scanning: true,
      completed: false,
      filesScanned: 1,
      filesTotal: 10,
      error: null,
      records: [],
    };
    renderPanel();
    expect(screen.getByTestId("skill-usage-placeholder")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText("skills.usage.scanning")).not.toBeInTheDocument();
    expect(
      screen.queryByText("skills.usage.unusedToday"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "skills.filter.triggerAriaLabel" }),
    ).toHaveTextContent("skills.filter.trigger");
  });

  it("opens the selected Skill document and blocks management until it closes", async () => {
    installedSkillsMock = [makeInstalledSkill()];
    const user = userEvent.setup();
    renderPanel();
    await user.click(
      screen.getByRole("button", { name: "skills.document.open" }),
    );
    expect(screen.getByTestId("skill-document")).toHaveTextContent(
      "alpha-skill",
    );
    expect(
      screen.getByRole("button", { name: "skills.document.open" }),
    ).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Close preview" }));
    expect(screen.queryByTestId("skill-document")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "skills.document.open" }),
    ).toBeEnabled();
  });
  beforeEach(() => {
    installedSkillsMock = [];
    skillBackupsMock = [];
    skillUpdatesMock = [];
    const snapshot = {
      scanning: false,
      completed: true,
      filesScanned: 1,
      filesTotal: 1,
      error: null,
      records: [],
    };
    usageDataMock = { day: { ...snapshot }, week: { ...snapshot } };
    settledUsageDataMock = undefined;
    checkUpdatesFetching = false;
    toggleSkillAppPending = false;
    toggleSkillAppVariables = undefined;
    bulkToggleSkillAppPending = false;
    bulkToggleSkillAppVariables = undefined;
    weekModeMock = "rolling_7d";
    toggleWeekModeMock.mockClear();
    scanUnmanagedMock.mockReset();
    scanUnmanagedMock.mockResolvedValue({
      data: [
        {
          directory: "shared-skill",
          name: "Shared Skill",
          description: "Imported from Grok Build",
          foundIn: ["grokbuild"],
          path: "/tmp/shared-skill",
        },
      ],
    });
    toggleSkillAppMock.mockReset();
    toggleSkillAppMock.mockResolvedValue(true);
    bulkToggleSkillAppMock.mockReset();
    bulkToggleSkillAppMock.mockResolvedValue({ succeeded: [], failed: [] });
    toastErrorMock.mockReset();
    toastSuccessMock.mockReset();
    toastWarningMock.mockReset();
    uninstallSkillMock.mockReset();
    importSkillsMock.mockReset();
    installFromZipMock.mockReset();
    deleteSkillBackupMock.mockReset();
    refetchSkillBackupsMock.mockReset();
    refetchSkillBackupsMock.mockResolvedValue({ data: skillBackupsMock });
    restoreSkillBackupMock.mockReset();
    checkUpdatesMock.mockReset();
    checkUpdatesMock.mockResolvedValue({ data: [] });
    updateSkillMock.mockReset();
    updateSkillMock.mockImplementation(async (id: string) =>
      makeInstalledSkill({ id }),
    );
  });

  it("filters count badges and row controls while preserving every skill and enabled state", () => {
    installedSkillsMock = [
      makeInstalledSkill({ apps: { gemini: true } }),
      makeInstalledSkill({
        id: "local:beta",
        name: "Beta Skill",
        directory: "beta",
        apps: { gemini: true },
      }),
    ];
    const { rerender } = render(
      <UnifiedSkillsPanel
        currentApp="claude"
        onOpenDiscovery={vi.fn()}
        visibleApps={selectedVisibleApps}
      />,
    );
    expect(screen.getByText("Alpha Skill")).toBeInTheDocument();
    expect(screen.getByText("Beta Skill")).toBeInTheDocument();
    expect(appCountControl("Claude")).toBeInTheDocument();
    expect(appCountControl("Codex")).toBeInTheDocument();
    expect(appCountControl("Hermes")).toBeInTheDocument();
    expect(screen.queryByText("Gemini:")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Gemini" }),
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Claude" })).toHaveLength(2);
    rerender(
      <UnifiedSkillsPanel currentApp="claude" onOpenDiscovery={vi.fn()} />,
    );
    expect(appCountControl("Gemini")).toBeInTheDocument();
    screen
      .getAllByRole("button", { name: "Gemini" })
      .forEach((button) =>
        expect(button).toHaveAttribute("aria-pressed", "true"),
      );
    expect(toggleSkillAppMock).not.toHaveBeenCalled();
    expect(bulkToggleSkillAppMock).not.toHaveBeenCalled();
  });

  it("shares the Claude Desktop skills entry and includes a selected Pi without inventing OpenClaw support", () => {
    installedSkillsMock = [makeInstalledSkill({ apps: { pi: true } })];
    const desktopVisible = {
      ...selectedVisibleApps,
      claude: false,
      codex: false,
      hermes: false,
      "claude-desktop": true,
      openclaw: true,
    };
    const { rerender } = render(
      <UnifiedSkillsPanel
        currentApp="claude"
        onOpenDiscovery={vi.fn()}
        visibleApps={desktopVisible}
      />,
    );
    expect(screen.getByRole("button", { name: "Claude" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "OpenClaw" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Codex" }),
    ).not.toBeInTheDocument();
    rerender(
      <UnifiedSkillsPanel
        currentApp="claude"
        onOpenDiscovery={vi.fn()}
        visibleApps={{ ...desktopVisible, "claude-desktop": false, pi: true }}
      />,
    );
    expect(screen.getByRole("button", { name: "Pi" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.queryByRole("button", { name: "Claude" }),
    ).not.toBeInTheDocument();
  });

  it("uses the same visible app controls in the import dialog without rewriting hidden source flags", async () => {
    const ref = createRef<UnifiedSkillsPanelHandle>();
    importSkillsMock.mockResolvedValue([]);
    render(
      <UnifiedSkillsPanel
        ref={ref}
        currentApp="claude"
        onOpenDiscovery={vi.fn()}
        visibleApps={selectedVisibleApps}
      />,
    );
    await act(async () => {
      ref.current?.openImport();
    });
    expect(await screen.findByText("Shared Skill")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Claude" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Grok Build" }),
    ).not.toBeInTheDocument();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "skills.importSelected" }));
    await waitFor(() =>
      expect(importSkillsMock).toHaveBeenCalledWith([
        expect.objectContaining({
          directory: "shared-skill",
          apps: expect.objectContaining({ grokbuild: true }),
        }),
      ]),
    );
  });

  it("creates a local Skill and opens its document in edit mode", async () => {
    const ref = createRef<UnifiedSkillsPanelHandle>();
    createSkillMock.mockResolvedValue(
      makeInstalledSkill({ id: "local:my-skill", directory: "my-skill" }),
    );
    render(
      <UnifiedSkillsPanel
        ref={ref}
        currentApp="claude"
        onOpenDiscovery={vi.fn()}
      />,
    );
    act(() => ref.current?.openCreate());
    const user = userEvent.setup();
    const submit = screen.getByRole("button", { name: "skills.create.submit" });
    await user.type(screen.getByPlaceholderText("my-skill"), "My Skill");
    expect(submit).toBeDisabled();
    await user.clear(screen.getByPlaceholderText("my-skill"));
    await user.type(screen.getByPlaceholderText("my-skill"), "my-skill");
    await user.click(submit);

    expect(createSkillMock).toHaveBeenCalledWith({
      directory: "my-skill",
      description: "",
    });
    const document = await screen.findByTestId("skill-document");
    expect(document).toHaveAttribute("data-editing", "true");
    expect(within(document).getByText("my-skill")).toBeInTheDocument();
  });

  it("opens the import dialog without crashing when app toggles render", async () => {
    const ref = createRef<UnifiedSkillsPanelHandle>();

    render(
      <UnifiedSkillsPanel
        ref={ref}
        onOpenDiscovery={() => {}}
        currentApp="claude"
      />,
    );

    await act(async () => {
      await ref.current?.openImport();
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "skills.import" }),
      ).toBeInTheDocument();
      expect(screen.getByText("Shared Skill")).toBeInTheDocument();
      expect(screen.getByText("/tmp/shared-skill")).toBeInTheDocument();
    });

    await act(async () => {
      screen.getByText("skills.importSelected").click();
    });

    await waitFor(() => {
      expect(importSkillsMock).toHaveBeenCalledWith([
        {
          directory: "shared-skill",
          apps: expect.objectContaining({ grokbuild: true }),
        },
      ]);
    });
  });

  it("passes only the installed Skill ID to uninstall", async () => {
    installedSkillsMock = [
      makeInstalledSkill({
        id: "owner/repo:skill-id",
        directory: "nested/skill-directory",
        repoOwner: "owner",
        repoName: "repo",
      }),
    ];
    uninstallSkillMock.mockResolvedValueOnce({ backupPath: undefined });
    renderPanel();

    const user = userEvent.setup();
    await user.click(screen.getByTitle("skills.uninstall"));
    await user.click(
      screen.getByRole("button", {
        name: "common.confirm",
      }),
    );

    await waitFor(() => {
      expect(uninstallSkillMock).toHaveBeenCalledWith("owner/repo:skill-id");
    });
  });

  it("warns when uninstall preserves an unverified Pi directory", async () => {
    installedSkillsMock = [makeInstalledSkill({ name: "Pi Skill" })];
    uninstallSkillMock.mockResolvedValueOnce({
      backupPath: "/tmp/backup",
      preservedPiPath: "/tmp/pi/skills/pi-skill",
    });
    renderPanel();

    const user = userEvent.setup();
    await user.click(screen.getByTitle("skills.uninstall"));
    await user.click(screen.getByRole("button", { name: "common.confirm" }));

    await waitFor(() => {
      expect(toastWarningMock).toHaveBeenCalledWith("skills.uninstallSuccess", {
        description: "skills.uninstallPiPreserved",
        closeButton: true,
      });
    });
    expect(toastSuccessMock).not.toHaveBeenCalled();
  });

  it("warns when the Pi Skills directory could not be resolved", async () => {
    installedSkillsMock = [makeInstalledSkill({ name: "Pi Skill" })];
    uninstallSkillMock.mockResolvedValueOnce({ piCleanupIncomplete: true });
    renderPanel();

    const user = userEvent.setup();
    await user.click(screen.getByTitle("skills.uninstall"));
    await user.click(screen.getByRole("button", { name: "common.confirm" }));

    await waitFor(() => {
      expect(toastWarningMock).toHaveBeenCalledWith("skills.uninstallSuccess", {
        description: "skills.uninstallPiCleanupIncomplete",
        closeButton: true,
      });
    });
    expect(toastSuccessMock).not.toHaveBeenCalled();
  });

  it("reports where a differing shared copy was backed up", async () => {
    installedSkillsMock = [makeInstalledSkill({ name: "Shared Skill" })];
    uninstallSkillMock.mockResolvedValueOnce({
      backupPath: "/tmp/backup",
      sharedBackupPath: "/tmp/backup/shared",
    });
    renderPanel();

    const user = userEvent.setup();
    await user.click(screen.getByTitle("skills.uninstall"));
    await user.click(screen.getByRole("button", { name: "common.confirm" }));

    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith("skills.uninstallSuccess", {
        description: "skills.uninstallSharedBackedUp",
        closeButton: true,
      });
    });
  });

  it.each([
    ["name", "searchable name"],
    ["id", "opaque-id-token"],
    ["description", "descriptive-token"],
    ["directory", "directory-token"],
    ["repo owner", "owner-token"],
    ["repo name", "repository-token"],
  ])("filters installed Skills by %s", async (_field, query) => {
    installedSkillsMock = [
      makeInstalledSkill({
        id: "opaque-id-token",
        name: "Searchable Name",
        description: "Contains descriptive-token",
        directory: "nested/directory-token",
        repoOwner: "owner-token",
        repoName: "repository-token",
      }),
      makeInstalledSkill({
        id: "unrelated-id",
        name: "Unrelated Skill",
        description: "Nothing to match",
        directory: "other-directory",
        repoOwner: "another-owner",
        repoName: "another-repo",
      }),
    ];
    renderPanel();

    const user = userEvent.setup();
    await user.type(
      screen.getByRole("textbox", {
        name: "skills.installedSearchAriaLabel",
      }),
      `  ${query.toUpperCase()}  `,
    );

    expect(screen.getByText("Searchable Name")).toBeInTheDocument();
    expect(screen.queryByText("Unrelated Skill")).not.toBeInTheDocument();
  });

  it("offers discover and import from the empty list", async () => {
    const onOpenDiscovery = vi.fn();
    const user = userEvent.setup();
    render(
      <UnifiedSkillsPanel
        onOpenDiscovery={onOpenDiscovery}
        currentApp="claude"
      />,
    );

    await user.click(screen.getByRole("button", { name: "skills.discover" }));
    expect(onOpenDiscovery).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "skills.import" })).toBeEnabled();
  });

  it("distinguishes an empty list from an installed-Skill search miss", async () => {
    const { rerender } = renderPanel();

    expect(screen.getByText("skills.noInstalled")).toBeInTheDocument();
    expect(
      screen.queryByText("skills.noInstalledSearchResults"),
    ).not.toBeInTheDocument();

    installedSkillsMock = [makeInstalledSkill()];
    rerender(
      <UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="claude" />,
    );
    const user = userEvent.setup();
    await user.type(
      screen.getByRole("textbox", {
        name: "skills.installedSearchAriaLabel",
      }),
      "missing",
    );

    expect(
      screen.getByText("skills.noInstalledSearchResults"),
    ).toBeInTheDocument();
    expect(screen.queryByText("skills.noInstalled")).not.toBeInTheDocument();
  });

  it("keeps the search control outside the visible scroll viewport", () => {
    installedSkillsMock = [makeInstalledSkill()];
    const { container } = renderPanel();

    const searchInput = screen.getByRole("textbox", {
      name: "skills.installedSearchAriaLabel",
    });
    const viewport = container.querySelector(
      "[data-radix-scroll-area-viewport]",
    );

    expect(viewport).not.toBeNull();
    expect(viewport).not.toContainElement(searchInput);
  });

  it("scopes bulk toggles to the searched Skills", async () => {
    installedSkillsMock = [
      makeInstalledSkill({
        id: "enabled-id",
        name: "Visible Skill",
        apps: { claude: true },
      }),
      makeInstalledSkill({ id: "visible-off-id", name: "Visible Skill Two" }),
      makeInstalledSkill({ id: "hidden-id", name: "Hidden Skill" }),
    ];
    renderPanel();

    const user = userEvent.setup();
    await user.type(
      screen.getByRole("textbox", {
        name: "skills.installedSearchAriaLabel",
      }),
      "Visible Skill",
    );
    expect(
      screen.getByRole("button", { name: "skills.filter.triggerAriaLabel" }),
    ).toHaveTextContent("skills.filter.trigger");
    await user.click(appCountControl("Claude"));
    expect(bulkToggleSkillAppMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "common.confirm" }));

    await waitFor(() => {
      expect(bulkToggleSkillAppMock).toHaveBeenCalledWith({
        ids: ["visible-off-id"],
        app: "claude",
        enabled: true,
      });
    });
  });

  it("filters by source and scopes bulk toggles to that source", async () => {
    installedSkillsMock = [
      makeInstalledSkill({ id: "repo-a-id", name: "Repo A Skill" }),
      makeInstalledSkill({
        id: "repo-b-id",
        name: "Repo B Skill",
        repoOwner: "other",
        repoName: "pack",
      }),
      makeInstalledSkill({
        id: "local-id",
        name: "Local Skill",
        repoOwner: undefined,
        repoName: undefined,
      }),
      makeInstalledSkill({
        id: "upper-id",
        name: "Upper Skill",
        repoOwner: "Zed",
        repoName: "pack",
      }),
    ];
    renderPanel();

    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "skills.filter.triggerAriaLabel" }),
    );
    // 全部、本地在前，仓库按 a-z 排序且不区分大小写，右侧显示实时计数
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual([
      "skills.filter.all4",
      "skills.local1",
      "other/pack1",
      "owner/repo1",
      "Zed/pack1",
    ]);
    await user.click(screen.getByRole("option", { name: /skills\.local/ }));

    expect(screen.getByText("Local Skill")).toBeInTheDocument();
    expect(screen.queryByText("Repo A Skill")).not.toBeInTheDocument();
    expect(screen.getByTestId("skills-filter-badge")).toHaveTextContent("1");

    // Multi-select other/pack alongside local -> shows both Local Skill and Repo B Skill
    await user.click(screen.getByRole("option", { name: /other\/pack/ }));

    expect(screen.getByText("Local Skill")).toBeInTheDocument();
    expect(screen.getByText("Repo B Skill")).toBeInTheDocument();
    expect(screen.queryByText("Repo A Skill")).not.toBeInTheDocument();
    expect(screen.getByTestId("skills-filter-badge")).toHaveTextContent("2");

    // Toggle local off -> leaves only other/pack (Repo B Skill)
    await user.click(screen.getByRole("option", { name: /skills\.local/ }));
    expect(screen.getByText("Repo B Skill")).toBeInTheDocument();
    expect(screen.queryByText("Local Skill")).not.toBeInTheDocument();
    expect(screen.getByTestId("skills-filter-badge")).toHaveTextContent("1");
    // Close popover before clicking top bar bulk control
    await user.keyboard("{Escape}");
    await user.click(appCountControl("Claude"));
    expect(bulkToggleSkillAppMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "common.confirm" }));

    await waitFor(() => {
      expect(bulkToggleSkillAppMock).toHaveBeenCalledWith({
        ids: ["repo-b-id"],
        app: "claude",
        enabled: true,
      });
    });
  });

  it("enables all Skills when none are enabled for an app", async () => {
    installedSkillsMock = [
      makeInstalledSkill({ id: "first-id" }),
      makeInstalledSkill({ id: "second-id" }),
    ];
    renderPanel();

    const user = userEvent.setup();
    await user.click(appCountControl("Claude"));
    expect(bulkToggleSkillAppMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "common.confirm" }));

    await waitFor(() => {
      expect(bulkToggleSkillAppMock).toHaveBeenCalledWith({
        ids: ["first-id", "second-id"],
        app: "claude",
        enabled: true,
      });
    });
  });

  it("disables all Skills when every Skill is enabled for an app", async () => {
    installedSkillsMock = [
      makeInstalledSkill({ id: "first-id", apps: { claude: true } }),
      makeInstalledSkill({ id: "second-id", apps: { claude: true } }),
    ];
    renderPanel();

    const user = userEvent.setup();
    await user.click(appCountControl("Claude"));
    expect(bulkToggleSkillAppMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "common.confirm" }));

    await waitFor(() => {
      expect(bulkToggleSkillAppMock).toHaveBeenCalledWith({
        ids: ["first-id", "second-id"],
        app: "claude",
        enabled: false,
      });
    });
  });

  it("reports partial bulk-toggle failures", async () => {
    installedSkillsMock = [
      makeInstalledSkill({ id: "first-id" }),
      makeInstalledSkill({ id: "second-id" }),
    ];
    bulkToggleSkillAppMock.mockResolvedValue({
      succeeded: ["first-id"],
      failed: [{ item: "second-id", error: new Error("permission denied") }],
    });
    renderPanel();

    const user = userEvent.setup();
    await user.click(appCountControl("Claude"));
    expect(bulkToggleSkillAppMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "common.confirm" }));

    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith("common.bulkToggleFailed", {
        description: "Error: permission denied",
      });
    });
  });

  it.each([true, false])(
    "requires confirmation before setting all skills to %s",
    async (enabled) => {
      installedSkillsMock = [
        makeInstalledSkill({ id: "first-id", apps: { claude: !enabled } }),
        makeInstalledSkill({ id: "second-id", apps: { claude: !enabled } }),
      ];
      renderPanel();
      const user = userEvent.setup();
      const title = enabled
        ? "common.enableAllForApp"
        : "common.disableAllForApp";
      const message = enabled
        ? "skills.bulkEnableConfirm"
        : "skills.bulkDisableConfirm";

      await user.click(appCountControl("Claude"));
      expect(screen.getByRole("dialog", { name: title })).toBeInTheDocument();
      expect(screen.getByText(message)).toBeInTheDocument();
      expect(bulkToggleSkillAppMock).not.toHaveBeenCalled();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(bulkToggleSkillAppMock).not.toHaveBeenCalled();

      await user.click(appCountControl("Claude"));
      await user.click(screen.getByRole("button", { name: "common.cancel" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(bulkToggleSkillAppMock).not.toHaveBeenCalled();

      await user.click(appCountControl("Claude"));
      await user.click(screen.getByRole("button", { name: "common.confirm" }));
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(bulkToggleSkillAppMock).toHaveBeenCalledTimes(1);
      expect(bulkToggleSkillAppMock).toHaveBeenCalledWith({
        ids: ["first-id", "second-id"],
        app: "claude",
        enabled,
      });
    },
  );

  it("keeps bulk confirmation locked until the write completes", async () => {
    installedSkillsMock = [makeInstalledSkill({ id: "first-id" })];
    let resolveToggle!: (value: {
      succeeded: string[];
      failed: never[];
    }) => void;
    bulkToggleSkillAppMock.mockReturnValue(
      new Promise((resolve) => {
        resolveToggle = resolve;
      }),
    );
    renderPanel();
    const user = userEvent.setup();
    await user.click(appCountControl("Claude"));
    await user.click(screen.getByRole("button", { name: "common.confirm" }));
    expect(
      screen.getByRole("button", { name: "common.confirm" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "common.cancel" }),
    ).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(bulkToggleSkillAppMock).toHaveBeenCalledTimes(1);
    await act(async () =>
      resolveToggle({ succeeded: ["first-id"], failed: [] }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it.each(["single", "bulk"] as const)(
    "disables row app toggles while a %s toggle is pending",
    async (pendingKind) => {
      installedSkillsMock = [makeInstalledSkill()];
      if (pendingKind === "single") {
        toggleSkillAppPending = true;
        toggleSkillAppVariables = {
          id: "owner/repo:alpha-skill",
          app: "claude",
          enabled: true,
        };
      } else {
        bulkToggleSkillAppPending = true;
        bulkToggleSkillAppVariables = {
          ids: ["owner/repo:alpha-skill"],
          app: "claude",
          enabled: true,
        };
      }
      renderPanel();

      const row = screen.getByText("Alpha Skill").closest(".group");
      const appToggleButtons = Array.from(
        row!.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
      );

      expect(appToggleButtons).toHaveLength(9);
      appToggleButtons.forEach((button) => expect(button).toBeDisabled());
      expect(screen.getByTitle("skills.uninstall")).toBeDisabled();
      await userEvent.setup().click(appToggleButtons[0]);
      expect(toggleSkillAppMock).not.toHaveBeenCalled();
    },
  );

  it("reports check-update availability and clears it on unmount", async () => {
    installedSkillsMock = [makeInstalledSkill()];
    const onCheckUpdatesStateChange = vi.fn();

    const { unmount } = render(
      <UnifiedSkillsPanel
        onOpenDiscovery={() => {}}
        currentApp="claude"
        onCheckUpdatesStateChange={onCheckUpdatesStateChange}
      />,
    );

    await waitFor(() => {
      expect(onCheckUpdatesStateChange).toHaveBeenLastCalledWith({
        isChecking: false,
        hasSkills: true,
      });
    });
    expect(screen.queryByText("skills.checkUpdates")).not.toBeInTheDocument();

    unmount();
    expect(onCheckUpdatesStateChange).toHaveBeenLastCalledWith({
      isChecking: false,
      hasSkills: false,
    });
  });

  it("ignores rapid duplicate check-update ref calls", async () => {
    installedSkillsMock = [makeInstalledSkill()];
    let resolveCheck!: (value: { data: never[] }) => void;
    checkUpdatesMock.mockReturnValue(
      new Promise((resolve) => {
        resolveCheck = resolve;
      }),
    );
    const ref = createRef<UnifiedSkillsPanelHandle>();

    render(
      <UnifiedSkillsPanel
        ref={ref}
        onOpenDiscovery={() => {}}
        currentApp="claude"
      />,
    );

    act(() => {
      ref.current?.checkUpdates();
      ref.current?.checkUpdates();
    });
    expect(checkUpdatesMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveCheck({ data: [] });
      await Promise.resolve();
    });
  });

  it("does not block actions during a background update check", async () => {
    installedSkillsMock = [makeInstalledSkill()];
    checkUpdatesFetching = true;
    const onInteractionBlockedChange = vi.fn();

    render(
      <UnifiedSkillsPanel
        onOpenDiscovery={() => {}}
        currentApp="claude"
        onInteractionBlockedChange={onInteractionBlockedChange}
      />,
    );

    await waitFor(() => {
      expect(onInteractionBlockedChange).toHaveBeenLastCalledWith(false);
    });
    expect(screen.getByTitle("skills.uninstall")).toBeEnabled();
  });

  it("blocks actions but not navigation while checking updates", async () => {
    installedSkillsMock = [makeInstalledSkill()];
    let resolveCheck!: (value: { data: never[] }) => void;
    checkUpdatesMock.mockReturnValue(
      new Promise((resolve) => {
        resolveCheck = resolve;
      }),
    );
    const ref = createRef<UnifiedSkillsPanelHandle>();
    const onInteractionBlockedChange = vi.fn();
    const onNavigationBlockedChange = vi.fn();

    render(
      <UnifiedSkillsPanel
        ref={ref}
        onOpenDiscovery={() => {}}
        currentApp="claude"
        onInteractionBlockedChange={onInteractionBlockedChange}
        onNavigationBlockedChange={onNavigationBlockedChange}
      />,
    );

    act(() => {
      ref.current?.checkUpdates();
    });

    await waitFor(() => {
      expect(onInteractionBlockedChange).toHaveBeenLastCalledWith(true);
      expect(onNavigationBlockedChange).toHaveBeenLastCalledWith(false);
    });
    expect(appCountControl("Claude")).toBeDisabled();
    expect(screen.getByTitle("skills.uninstall")).toBeDisabled();

    await act(async () => {
      await ref.current?.openImport();
    });
    expect(scanUnmanagedMock).not.toHaveBeenCalled();

    await act(async () => {
      resolveCheck({ data: [] });
      await Promise.resolve();
    });
  });

  it("closes the backup dialog and reports an explicit refresh failure", async () => {
    refetchSkillBackupsMock.mockRejectedValueOnce(new Error("refresh failed"));
    const ref = createRef<UnifiedSkillsPanelHandle>();
    render(
      <UnifiedSkillsPanel
        ref={ref}
        onOpenDiscovery={() => {}}
        currentApp="claude"
      />,
    );

    await act(async () => {
      await ref.current?.openRestoreFromBackup();
    });

    expect(refetchSkillBackupsMock).toHaveBeenCalledWith({
      throwOnError: true,
    });
    expect(toastErrorMock).toHaveBeenCalledWith("common.error", {
      description: "Error: refresh failed",
    });
    expect(
      screen.queryByText("skills.restoreFromBackup.title"),
    ).not.toBeInTheDocument();
  });

  it("blocks writes immediately when an update check starts", async () => {
    installedSkillsMock = [makeInstalledSkill()];
    let resolveCheck!: (value: { data: never[] }) => void;
    checkUpdatesMock.mockReturnValue(
      new Promise((resolve) => {
        resolveCheck = resolve;
      }),
    );
    const ref = createRef<UnifiedSkillsPanelHandle>();
    render(
      <UnifiedSkillsPanel
        ref={ref}
        onOpenDiscovery={() => {}}
        currentApp="claude"
      />,
    );

    act(() => {
      ref.current?.checkUpdates();
    });
    expect(checkUpdatesMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await ref.current?.openImport();
    });
    await userEvent.setup().click(screen.getByTitle("skills.uninstall"));
    await userEvent.setup().click(appCountControl("Claude"));

    expect(scanUnmanagedMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(bulkToggleSkillAppMock).not.toHaveBeenCalled();

    await act(async () => {
      resolveCheck({ data: [] });
      await Promise.resolve();
    });
  });

  it("places sharing before delete and opens local share when sharing a local Skill", async () => {
    installedSkillsMock = [
      makeInstalledSkill(),
      makeInstalledSkill({
        id: "local-skill",
        name: "Local Skill",
        directory: "local-skill",
        repoOwner: undefined,
        repoName: undefined,
      }),
    ];
    skillUpdatesMock = [
      { id: installedSkillsMock[0].id, name: "Alpha Skill", remoteHash: "h1" },
    ];
    render(
      <ShareBasketProvider>
        <UnifiedSkillsPanel currentApp="claude" onOpenDiscovery={() => {}} />
        <ShareBasketDrawer />
      </ShareBasketProvider>,
    );

    const shareButtons = screen.getAllByRole("button", {
      name: "share.shareItem",
    });
    expect(shareButtons).toHaveLength(2);
    const [repoShare, localShare] = shareButtons;
    expect(repoShare).toBeEnabled();
    expect(localShare).toBeEnabled();
    expect(repoShare.nextElementSibling).toHaveAttribute(
      "title",
      "skills.uninstall",
    );
    expect(localShare.nextElementSibling).toHaveAttribute(
      "title",
      "skills.uninstall",
    );
    expect(repoShare.previousElementSibling).toHaveAttribute(
      "title",
      "skills.update",
    );
    expect(localShare.previousElementSibling).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getAllByTitle("skills.update")).toHaveLength(1);

    await userEvent.setup().click(localShare);
    const drawer = screen.getByRole("complementary", {
      name: "share.localBasketTitle",
    });
    expect(within(drawer).getByText("Local Skill")).toBeInTheDocument();
  });

  it("locks the local source, exports the checked Skills, and restores the link draft and source filter", async () => {
    const localSkill = (id: string, name: string) =>
      makeInstalledSkill({
        id: `local:${id}`,
        directory: id,
        name,
        repoOwner: undefined,
        repoName: undefined,
      });
    installedSkillsMock = [
      makeInstalledSkill(),
      localSkill("one", "Local One"),
      localSkill("two", "Local Two"),
    ];
    const exportZip = vi
      .spyOn(skillsApi, "exportLocalSkillsZip")
      .mockResolvedValue(true);
    function ShareModeControls() {
      const { openBasket, openLocalBasket, closeBasket } = useShareBasket();
      return (
        <>
          <button onClick={openLocalBasket}>Local Share</button>
          <button onClick={openBasket}>Share Link</button>
          <button onClick={closeBasket}>Close Share</button>
        </>
      );
    }
    const user = userEvent.setup();
    try {
      render(
        <ShareBasketProvider>
          <ShareModeControls />
          <UnifiedSkillsPanel currentApp="claude" onOpenDiscovery={() => {}} />
          <ShareBasketDrawer />
        </ShareBasketProvider>,
      );
      const filters = () =>
        screen.getByRole("button", { name: "skills.filter.triggerAriaLabel" });
      await user.click(filters());
      await user.click(screen.getByRole("option", { name: /owner\/repo/ }));
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("button", { name: "share.shareItem" }));
      expect(
        screen.getByRole("heading", { name: "Skills 1" }),
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Close Share" }));

      await user.click(screen.getByRole("button", { name: "Local Share" }));
      expect(screen.queryByText("Alpha Skill")).not.toBeInTheDocument();
      expect(screen.getByText("Local One")).toBeInTheDocument();
      expect(screen.getByText("Local Two")).toBeInTheDocument();
      await user.click(filters());
      const localSource = screen.getByRole("option", { name: /skills\.local/ });
      expect(localSource).toBeDisabled();
      expect(localSource).toHaveAttribute("aria-selected", "true");
      expect(
        screen.queryByRole("option", { name: /owner\/repo/ }),
      ).not.toBeInTheDocument();
      await user.keyboard("{Escape}");
      expect(
        within(screen.getByTestId("skills-active-filter-strip")).queryByRole(
          "button",
        ),
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "share.selectAll" }));
      expect(
        screen.getByRole("heading", { name: "Skills 2" }),
      ).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "share.exportZip" }));
      expect(exportZip).toHaveBeenCalledTimes(1);
      expect(exportZip).toHaveBeenCalledWith(["local:one", "local:two"]);
      expect(
        screen.queryByRole("button", { name: "share.copyUrlOnly" }),
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Share Link" }));
      expect(
        screen.getByRole("heading", { name: "Skills 1" }),
      ).toBeInTheDocument();
      expect(
        within(screen.getByTestId("skills-active-filter-strip")).getByText(
          "owner/repo",
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText("Local One")).not.toBeInTheDocument();
    } finally {
      exportZip.mockRestore();
    }
  });

  it("ignores stale update entries for uninstalled Skills", async () => {
    installedSkillsMock = [makeInstalledSkill({ id: "installed-id" })];
    skillUpdatesMock = [
      { id: "removed-id", name: "Removed Skill", remoteHash: "removed" },
      { id: "installed-id", name: "Alpha Skill", remoteHash: "current" },
    ];
    renderPanel();

    expect(screen.getAllByText("skills.updateAvailable")).toHaveLength(1);
    await userEvent.setup().click(
      screen.getByRole("button", {
        name: "skills.updateAll",
      }),
    );

    await waitFor(() => {
      expect(updateSkillMock).toHaveBeenCalledTimes(1);
      expect(updateSkillMock).toHaveBeenCalledWith("installed-id");
    });
  });

  it("filters updatable skills, collapses overflow chips, and restores dismissed update notice on re-check", async () => {
    installedSkillsMock = [
      makeInstalledSkill({ id: "s1", name: "Alpha", directory: "s1" }),
      makeInstalledSkill({ id: "s2", name: "Beta", directory: "s2" }),
      makeInstalledSkill({ id: "s3", name: "Gamma", directory: "s3" }),
      makeInstalledSkill({ id: "s4", name: "Delta", directory: "s4" }),
      makeInstalledSkill({ id: "s5", name: "Epsilon", directory: "s5" }),
    ];
    skillUpdatesMock = [
      { id: "s1", name: "Alpha", remoteHash: "h1" },
      { id: "s2", name: "Beta", remoteHash: "h2" },
      { id: "s3", name: "Gamma", remoteHash: "h3" },
      { id: "s4", name: "Delta", remoteHash: "h4" },
    ];
    const ref = createRef<UnifiedSkillsPanelHandle>();
    render(
      <UnifiedSkillsPanel
        ref={ref}
        onOpenDiscovery={() => {}}
        currentApp="claude"
      />,
    );

    const user = userEvent.setup();
    expect(
      screen.getByRole("button", { name: "skills.updateNotice.moreCount" }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "skills.updateNotice.onlyUpdatable" }),
    );
    expect(screen.queryByText("Epsilon")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "skills.updateNotice.dismiss" }),
    );
    expect(
      screen.queryByRole("button", { name: "skills.updateAll" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Epsilon")).toBeInTheDocument();

    checkUpdatesMock.mockResolvedValueOnce({ data: skillUpdatesMock });
    await act(async () => {
      ref.current?.checkUpdates();
    });
    expect(
      await screen.findByRole("button", { name: "skills.updateAll" }),
    ).toBeInTheDocument();
  });

  it("waits for an explicit backup refresh before reporting deletion failure", async () => {
    skillBackupsMock = [
      {
        backupId: "backup-1",
        backupPath: "C:\\backups\\backup-1",
        createdAt: 1,
        skill: makeInstalledSkill({ name: "Backup Skill" }),
      },
    ];
    deleteSkillBackupMock.mockRejectedValueOnce(undefined);
    let releaseRefresh: (() => void) | undefined;
    const refreshPending = new Promise((resolve) => {
      releaseRefresh = () => resolve({ data: [] });
    });
    refetchSkillBackupsMock
      .mockResolvedValueOnce({ data: skillBackupsMock })
      .mockReturnValueOnce(refreshPending);
    const ref = createRef<UnifiedSkillsPanelHandle>();
    render(
      <UnifiedSkillsPanel
        ref={ref}
        onOpenDiscovery={() => {}}
        currentApp="claude"
      />,
    );

    await act(async () => {
      await ref.current?.openRestoreFromBackup();
    });
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", {
        name: "skills.restoreFromBackup.delete",
      }),
    );
    const confirmDialog = screen
      .getByText("skills.restoreFromBackup.deleteConfirmTitle")
      .closest<HTMLElement>('[role="dialog"]');
    expect(confirmDialog).not.toBeNull();
    await user.click(
      within(confirmDialog!).getByRole("button", {
        name: "skills.restoreFromBackup.delete",
      }),
    );

    await waitFor(() => {
      expect(deleteSkillBackupMock).toHaveBeenCalledWith("backup-1");
      expect(refetchSkillBackupsMock).toHaveBeenCalledTimes(2);
    });
    expect(toastErrorMock).not.toHaveBeenCalled();

    releaseRefresh?.();
    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledTimes(1);
      expect(toastErrorMock).toHaveBeenCalledWith(
        "skills.restoreFromBackup.deleteFailed",
        { description: "undefined" },
      );
    });
    expect(toastSuccessMock).not.toHaveBeenCalled();
    expect(
      screen.queryByText("skills.restoreFromBackup.deleteConfirmTitle"),
    ).not.toBeInTheDocument();
  });

  it("does not report a completed deletion as failed when refresh rejects", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    skillBackupsMock = [
      {
        backupId: "backup-1",
        backupPath: "C:\\backups\\backup-1",
        createdAt: 1,
        skill: makeInstalledSkill({ name: "Backup Skill" }),
      },
    ];
    deleteSkillBackupMock.mockResolvedValueOnce(true);
    refetchSkillBackupsMock
      .mockResolvedValueOnce({ data: skillBackupsMock })
      .mockRejectedValueOnce(new Error("refresh failed"));
    const ref = createRef<UnifiedSkillsPanelHandle>();
    render(
      <UnifiedSkillsPanel
        ref={ref}
        onOpenDiscovery={() => {}}
        currentApp="claude"
      />,
    );

    await act(async () => {
      await ref.current?.openRestoreFromBackup();
    });
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", {
        name: "skills.restoreFromBackup.delete",
      }),
    );
    const confirmDialog = screen
      .getByText("skills.restoreFromBackup.deleteConfirmTitle")
      .closest<HTMLElement>('[role="dialog"]');
    expect(confirmDialog).not.toBeNull();
    await user.click(
      within(confirmDialog!).getByRole("button", {
        name: "skills.restoreFromBackup.delete",
      }),
    );

    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith(
        "skills.restoreFromBackup.deleteSuccess",
        { closeButton: true },
      );
    });
    expect(refetchSkillBackupsMock).toHaveBeenCalledTimes(2);
    expect(toastErrorMock).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Failed to refresh Skill backups after deletion:",
      expect.any(Error),
    );
    consoleErrorSpy.mockRestore();
  });

  it("renders and toggles the Pi app state like the other apps", async () => {
    installedSkillsMock = [
      makeInstalledSkill({
        id: "skill-1",
        name: "Pi Skill",
        directory: "pi-skill",
        apps: { pi: true },
      }),
    ];

    render(<UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="pi" />);

    const piToggle = screen.getByRole("button", { name: "Pi" });
    expect(piToggle).toHaveAttribute("aria-pressed", "true");

    await userEvent.setup().click(piToggle);

    await waitFor(() => {
      expect(toggleSkillAppMock).toHaveBeenCalledWith({
        id: "skill-1",
        app: "pi",
        enabled: false,
      });
    });
  });

  it("renders an inactive Pi state like the other apps", () => {
    installedSkillsMock = [
      makeInstalledSkill({
        id: "skill-1",
        name: "Claude Skill",
        directory: "claude-skill",
        apps: { claude: true, pi: false },
      }),
    ];

    render(<UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="pi" />);

    expect(screen.getByRole("button", { name: "Pi" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("does not add an inactive Pi toggle outside the Pi context", () => {
    installedSkillsMock = [
      makeInstalledSkill({
        name: "Claude Skill",
        apps: { claude: true, pi: false },
      }),
    ];

    render(
      <UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="claude" />,
    );

    expect(
      screen.queryByRole("button", { name: "Pi" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Claude" })).toBeInTheDocument();
  });

  it("selects week via left side and toggles rolling 7d / calendar week via split icon button", async () => {
    installedSkillsMock = [
      makeInstalledSkill({ name: "Alpha Skill", directory: "alpha-skill" }),
    ];
    usageDataMock.week.records = [
      {
        ...usageRecord("alpha-skill", 4),
        inputTokens: 1000,
        outputTokens: 500,
      },
    ];

    const { rerender } = renderPanel();
    const user = userEvent.setup();
    const weekBtn = screen.getByRole("button", { name: /skills\.usage\.week/ });
    const switchModeBtn = screen.getByRole("button", {
      name: "skills.usage.switchWeekMode",
    });
    expect(weekBtn).toHaveAttribute("aria-pressed", "false");

    await user.click(weekBtn);
    expect(weekBtn).toHaveAttribute("aria-pressed", "true");
    expect(toggleWeekModeMock).not.toHaveBeenCalled();

    await user.click(switchModeBtn);

    await waitFor(() => {
      expect(toggleWeekModeMock).toHaveBeenCalledTimes(1);
    });
    expect(toastSuccessMock).toHaveBeenCalledWith(
      "skills.usage.weekModeSwitched",
    );

    rerender(
      <UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="claude" />,
    );
    const calBtn = screen.getByRole("button", {
      name: /skills\.usage\.calendarWeek/,
    });
    expect(calBtn).toHaveAttribute("aria-pressed", "true");
  });

  it("filters installed skills by idle, unused, and enabled app, and sorts by lastUsed and installedAt", async () => {
    installedSkillsMock = [
      makeInstalledSkill({
        id: "s-active",
        name: "Active Skill",
        directory: "active-skill",
        installedAt: 100,
        apps: { claude: true },
      }),
      makeInstalledSkill({
        id: "s-idle",
        name: "Idle Skill",
        directory: "idle-skill",
        installedAt: 300,
        apps: {},
      }),
      makeInstalledSkill({
        id: "s-codex",
        name: "Codex Skill",
        directory: "codex-skill",
        installedAt: 200,
        apps: { codex: true },
      }),
    ];
    usageDataMock.day.records = [
      { ...usageRecord("active-skill", 1), lastUsed: 1792119000 },
      { ...usageRecord("codex-skill", 5), lastUsed: 1792112000 },
    ];

    renderPanel();
    const user = userEvent.setup();

    // Sort by lastUsed: Active Skill (1792119000) before Codex Skill (1792112000)
    await user.click(
      screen.getByRole("combobox", { name: "skills.usage.sort" }),
    );
    await user.click(
      screen.getByRole("option", { name: "skills.usage.sortLastUsed" }),
    );
    const orderedByLastUsed = screen
      .getAllByText(/^(Active Skill|Codex Skill|Idle Skill)$/)
      .map((el) => el.textContent);
    expect(orderedByLastUsed).toEqual([
      "Active Skill",
      "Codex Skill",
      "Idle Skill",
    ]);

    // Sort by installedAt: Idle (300), Codex (200), Active (100)
    await user.click(
      screen.getByRole("combobox", { name: "skills.usage.sort" }),
    );
    await user.click(
      screen.getByRole("option", { name: "skills.usage.sortInstalledAt" }),
    );
    const orderedByInstalled = screen
      .getAllByText(/^(Active Skill|Codex Skill|Idle Skill)$/)
      .map((el) => el.textContent);
    expect(orderedByInstalled).toEqual([
      "Idle Skill",
      "Codex Skill",
      "Active Skill",
    ]);

    // Sort by name Z->A: Idle, Codex, Active
    await user.click(
      screen.getByRole("combobox", { name: "skills.usage.sort" }),
    );
    await user.click(
      screen.getByRole("option", { name: "skills.usage.sortNameDesc" }),
    );
    expect(
      screen
        .getAllByText(/^(Active Skill|Codex Skill|Idle Skill)$/)
        .map((el) => el.textContent),
    ).toEqual(["Idle Skill", "Codex Skill", "Active Skill"]);

    // Open unified filter popover
    await user.click(
      screen.getByRole("button", { name: "skills.filter.triggerAriaLabel" }),
    );
    const filterDialog = screen.getByRole("dialog");

    // Enable axis: idle (disabled everywhere)
    await user.click(
      within(filterDialog).getByRole("button", { name: /skills\.filter\.idle/ }),
    );
    expect(screen.getByText("Idle Skill")).toBeInTheDocument();
    expect(screen.queryByText("Active Skill")).not.toBeInTheDocument();
    expect(screen.queryByText("Codex Skill")).not.toBeInTheDocument();
    expect(screen.getByTestId("skills-filter-badge")).toHaveTextContent("1");

    // Enable axis: partialEnabled (enabled in some visible apps, not all)
    await user.click(
      within(filterDialog).getByRole("button", {
        name: /skills\.filter\.partialEnabled/,
      }),
    );
    expect(screen.getByText("Active Skill")).toBeInTheDocument();
    expect(screen.getByText("Codex Skill")).toBeInTheDocument();
    expect(screen.queryByText("Idle Skill")).not.toBeInTheDocument();

    // Reset enable axis to unlimited
    const enableGroup = within(filterDialog).getByRole("group", {
      name: "skills.filter.enableSection",
    });
    await user.click(
      within(enableGroup).getByRole("button", {
        name: "skills.filter.unlimited",
      }),
    );

    // Call axis: called today -> shows Active Skill & Codex Skill (both have calls), hides Idle Skill
    await user.click(
      within(filterDialog).getByRole("button", {
        name: /skills\.filter\.called/,
      }),
    );
    expect(screen.getByText("Active Skill")).toBeInTheDocument();
    expect(screen.getByText("Codex Skill")).toBeInTheDocument();
    expect(screen.queryByText("Idle Skill")).not.toBeInTheDocument();

    // Call axis: uncalled today -> shows only Idle Skill
    await user.click(
      within(filterDialog).getByRole("button", {
        name: /skills\.filter\.uncalled/,
      }),
    );
    expect(screen.getByText("Idle Skill")).toBeInTheDocument();
    expect(screen.queryByText("Active Skill")).not.toBeInTheDocument();

    // Combine uncalled + enabled in Claude -> yields 0 results
    await user.click(
      within(filterDialog).getByRole("button", { name: /Claude/ }),
    );
    expect(screen.getByTestId("skills-filter-badge")).toHaveTextContent("2");
    expect(
      screen.getByText("skills.noInstalledSearchResults"),
    ).toBeInTheDocument();

    // Reset call axis to unlimited so only Claude app filter remains
    const callGroup = within(filterDialog).getByRole("group", {
      name: "skills.filter.callSectionToday",
    });
    await user.click(
      within(callGroup).getByRole("button", {
        name: "skills.filter.unlimited",
      }),
    );
    expect(screen.getByText("Active Skill")).toBeInTheDocument();
    expect(screen.queryByText("Codex Skill")).not.toBeInTheDocument();
    expect(screen.queryByText("Idle Skill")).not.toBeInTheDocument();

    // Multi-select Codex alongside Claude -> shows both Active Skill and Codex Skill (OR default)
    await user.click(
      within(filterDialog).getByRole("button", { name: /Codex/ }),
    );
    expect(screen.getByTestId("skills-filter-badge")).toHaveTextContent("2");
    expect(screen.getByText("Active Skill")).toBeInTheDocument();
    expect(screen.getByText("Codex Skill")).toBeInTheDocument();
    expect(screen.queryByText("Idle Skill")).not.toBeInTheDocument();

    // Switch app multi-select logic to AND via the toggle pill inside popover -> Active Skill is Claude-only, Codex Skill is Codex-only, so intersection is 0
    const logicToggle = within(filterDialog).getByRole("button", {
      name: "skills.filter.appLogicAriaLabel",
    });
    expect(logicToggle).toHaveTextContent("OR");
    await user.click(logicToggle);
    expect(logicToggle).toHaveTextContent("AND");
    expect(
      screen.getByText("skills.noInstalledSearchResults"),
    ).toBeInTheDocument();

    // Close popover, verify grouped cluster pill without "OR · 任一" prefix, click "且" connector to flip back to OR
    await user.keyboard("{Escape}");
    const cluster = screen.getByTestId("skills-app-cluster");
    expect(cluster).toHaveTextContent("skills.filter.appLogicAnd");
    await user.click(
      within(cluster).getByRole("button", { name: "skills.filter.switchToOr" }),
    );
    expect(screen.getByText("Active Skill")).toBeInTheDocument();
    expect(screen.getByText("Codex Skill")).toBeInTheDocument();
    expect(cluster).toHaveTextContent("skills.filter.appLogicOr");

    // Remove only Claude chip by clicking its icon inside the flat cluster -> Codex remains as a single chip
    const claudeChip = screen.getByTestId("skills-app-chip-claude");
    expect(claudeChip).toHaveTextContent("");
    await user.click(claudeChip);
    expect(screen.queryByText("Active Skill")).not.toBeInTheDocument();
    expect(screen.getByText("Codex Skill")).toBeInTheDocument();
    expect(screen.queryByTestId("skills-app-cluster")).not.toBeInTheDocument();

    // Add Claude back so cluster re-appears alongside another filter (local source), then clear ONLY the app group in one click
    await user.click(
      screen.getByRole("button", { name: "skills.filter.triggerAriaLabel" }),
    );
    const dialog2 = screen.getByRole("dialog");
    await user.click(within(dialog2).getByRole("button", { name: /Claude/ }));
    await user.click(
      within(dialog2).getByRole("button", { name: /skills\.filter\.called/ }),
    );
    await user.keyboard("{Escape}");
    const clusterAgain = screen.getByTestId("skills-app-cluster");
    await user.click(
      within(clusterAgain).getByRole("button", {
        name: "skills.filter.clearAppGroup",
      }),
    );
    expect(screen.queryByTestId("skills-app-cluster")).not.toBeInTheDocument();
    expect(screen.getByTestId("skills-filter-badge")).toHaveTextContent("1");
    expect(
      screen.getByTestId("skills-active-filter-strip"),
    ).toHaveTextContent("skills.filter.usedToday");

    // Clear all from active filter strip
    await user.click(
      within(screen.getByTestId("skills-active-filter-strip")).getByRole(
        "button",
        { name: "skills.filter.clearAll" },
      ),
    );
    expect(screen.getByText("Active Skill")).toBeInTheDocument();
    expect(screen.getByText("Idle Skill")).toBeInTheDocument();
    expect(screen.getByText("Codex Skill")).toBeInTheDocument();
    expect(
      screen.queryByTestId("skills-active-filter-strip"),
    ).not.toBeInTheDocument();
  });

  it("groups app pills above enable range and keeps allEnabled/idle mutually exclusive with app filters while allowing zero-count clicks", async () => {
    installedSkillsMock = [
      makeInstalledSkill({
        id: "s-all",
        name: "Everywhere Skill",
        directory: "everywhere-skill",
        apps: { claude: true, codex: true },
      }),
      makeInstalledSkill({
        id: "s-claude",
        name: "Claude Only Skill",
        directory: "claude-only-skill",
        apps: { claude: true, codex: false },
      }),
      makeInstalledSkill({
        id: "s-idle",
        name: "Disabled Skill",
        directory: "disabled-skill",
        apps: { claude: false, codex: false },
      }),
    ];

    render(
      <UnifiedSkillsPanel
        onOpenDiscovery={() => {}}
        currentApp="claude"
        visibleApps={{
          claude: true,
          "claude-desktop": false,
          codex: true,
          gemini: false,
          opencode: false,
          openclaw: false,
          antigravity: false,
          grokbuild: false,
          hermes: false,
          dsh: false,
          mcode: false,
          pi: false,
        }}
      />,
    );
    const user = userEvent.setup();

    await user.click(
      screen.getByRole("button", { name: "skills.filter.triggerAriaLabel" }),
    );
    const filterDialog = screen.getByRole("dialog");

    // Layout 3: app multi-select row sits directly before the enable status segmented group
    const appRow = within(filterDialog).getByTestId("skills-filter-app-row");
    const enableGroup = within(filterDialog).getByRole("group", {
      name: "skills.filter.enableSection",
    });
    expect(
      Boolean(
        appRow.compareDocumentPosition(enableGroup) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);

    // Select Claude (2 skills: Everywhere + Claude Only), then combine with partialEnabled (1 skill: Claude Only)
    const claudeBtn = within(appRow).getByRole("button", { name: /Claude/ });
    const allEnabledBtn = within(enableGroup).getByRole("button", {
      name: /skills\.filter\.allEnabled/,
    });
    const partialBtn = within(enableGroup).getByRole("button", {
      name: /skills\.filter\.partialEnabled/,
    });
    const idleBtn = within(enableGroup).getByRole("button", {
      name: /skills\.filter\.idle/,
    });

    await user.click(claudeBtn);
    await user.click(partialBtn);
    expect(screen.getByTestId("skills-filter-badge")).toHaveTextContent("2");
    expect(screen.getByText("Claude Only Skill")).toBeInTheDocument();
    expect(screen.queryByText("Everywhere Skill")).not.toBeInTheDocument();
    expect(screen.queryByText("Disabled Skill")).not.toBeInTheDocument();

    // Selecting allEnabled clears appFilters (symmetric with idle) and shows only Everywhere Skill
    await user.click(allEnabledBtn);
    expect(screen.getByTestId("skills-filter-badge")).toHaveTextContent("1");
    expect(claudeBtn).toHaveAttribute("aria-pressed", "false");
    expect(claudeBtn).not.toBeDisabled();
    // Preview count for Claude reflects switching back to "all" (2 skills)
    expect(claudeBtn).toHaveTextContent("2");
    expect(screen.getByText("Everywhere Skill")).toBeInTheDocument();
    expect(screen.queryByText("Claude Only Skill")).not.toBeInTheDocument();

    // Clicking Claude while in allEnabled switches enableFilter back to unlimited and selects Claude
    await user.click(claudeBtn);
    expect(allEnabledBtn).toHaveAttribute("aria-pressed", "false");
    expect(claudeBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("skills-filter-badge")).toHaveTextContent("1");
    expect(screen.getByText("Everywhere Skill")).toBeInTheDocument();
    expect(screen.getByText("Claude Only Skill")).toBeInTheDocument();

    // Selecting idle also clears appFilters and keeps app pills clickable
    await user.click(idleBtn);
    expect(claudeBtn).toHaveAttribute("aria-pressed", "false");
    expect(claudeBtn).not.toBeDisabled();
    expect(screen.getByText("Disabled Skill")).toBeInTheDocument();

    // Zero-count option (e.g. Codex under partialEnabled when only Claude-only is partial) remains clickable (Strategy A)
    await user.click(partialBtn);
    const codexBtn = within(appRow).getByRole("button", { name: /Codex/ });
    expect(codexBtn).toHaveTextContent("0");
    expect(codexBtn).not.toBeDisabled();
    await user.click(codexBtn);
    expect(codexBtn).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByText("skills.noInstalledSearchResults"),
    ).toBeInTheDocument();
  });

  it("initializes antigravity state in ImportSkillsDialog and supports select/deselect all", async () => {
    const unmanagedTwo = [
      {
        directory: "ag-skill",
        name: "AG Skill",
        description: "Found in Antigravity",
        foundIn: ["antigravity"],
        path: "/tmp/ag-skill",
      },
      {
        directory: "cl-skill",
        name: "CL Skill",
        description: "Found in Claude",
        foundIn: ["claude"],
        path: "/tmp/cl-skill",
      },
    ];
    scanUnmanagedMock.mockResolvedValue({ data: unmanagedTwo });
    importSkillsMock.mockResolvedValue([]);

    // Override hook return by rendering directly through ImportSkillsDialog check via openImport
    const { ImportSkillsDialog } = await import(
      "@/components/skills/ImportSkillsDialog"
    );
    const onImport = vi.fn();
    const onClose = vi.fn();
    render(
      <ImportSkillsDialog
        skills={unmanagedTwo}
        appIds={["claude", "antigravity"]}
        isImporting={false}
        onImport={onImport}
        onClose={onClose}
      />,
    );
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "skills.deselectAll" }));
    expect(
      screen.getByRole("button", { name: "skills.importSelected" }),
    ).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "skills.selectAll" }));
    await user.click(
      screen.getByRole("button", { name: "skills.importSelected" }),
    );

    expect(onImport).toHaveBeenCalledWith([
      expect.objectContaining({
        directory: "ag-skill",
        apps: expect.objectContaining({ antigravity: true, claude: false }),
      }),
      expect.objectContaining({
        directory: "cl-skill",
        apps: expect.objectContaining({ antigravity: false, claude: true }),
      }),
    ]);
  });
});
