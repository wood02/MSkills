import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SkillRouterTreeSidebar } from "@/components/skills/SkillRouterTreeSidebar";
import { SkillModeSwitchDialog } from "@/components/skills/SkillModeSwitchDialog";
import { SkillDeliveryModeSwitcher } from "@/components/skills/SkillDeliveryModeSwitcher";
import UnifiedSkillsPanel from "@/components/skills/UnifiedSkillsPanel";
import { ShareBasketProvider } from "@/contexts/ShareBasketContext";
import { server } from "../msw/server";
import type { InstalledSkill } from "@/lib/api/skills";
import type { SkillRouterStateSnapshot } from "@/lib/api/skillRoutes";
import type { AppId } from "@/lib/api/types";

const TAURI_ENDPOINT = "http://tauri.local";

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <ShareBasketProvider>{ui}</ShareBasketProvider>
    </QueryClientProvider>,
  );
}

const SUPPORTED_FOLD_APPS: AppId[] = [
  "claude",
  "codex",
  "gemini",
  "antigravity",
  "dsh",
];

const SAMPLE_SKILLS: InstalledSkill[] = [
  {
    id: "local:frontend-design",
    name: "frontend-design",
    directory: "frontend-design",
    description: "Visual UI craft skill",
    apps: {
      claude: true,
      codex: true,
      gemini: false,
      antigravity: true,
      grokbuild: false,
      opencode: false,
      openclaw: false,
      hermes: false,
      pi: false,
      mcode: false,
      dsh: false,
    },
    installedAt: 1,
    updatedAt: 1,
  },
  {
    id: "local:python-expert",
    name: "python-expert",
    directory: "python-expert",
    description: "Python engineering assistant",
    apps: {
      claude: false,
      codex: true,
      gemini: false,
      antigravity: false,
      grokbuild: false,
      opencode: false,
      openclaw: false,
      hermes: false,
      pi: false,
      mcode: false,
      dsh: false,
    },
    installedAt: 2,
    updatedAt: 2,
  },
];

describe("SkillRouterTreeSidebar, inline UnifiedSkillsPanel fold mode & SkillModeSwitchDialog", () => {
  let routerState: SkillRouterStateSnapshot;

  let copiedText: string | null = null;
  let openedDirApp: string | null = null;

  beforeEach(() => {
    copiedText = null;
    openedDirApp = null;
    routerState = {
      deliveryMode: "router",
      bidirectionalSync: false,
      foldApps: {
        "local:frontend-design": {
          claude: true,
          codex: false,
          gemini: false,
          antigravity: true,
          grokbuild: false,
          opencode: false,
          openclaw: false,
          hermes: false,
          pi: false,
          mcode: false,
          dsh: false,
        },
      },
      hybridPinnedSkillIds: [],
      supportedFoldApps: SUPPORTED_FOLD_APPS,
    };

    server.use(
      http.post(`${TAURI_ENDPOINT}/get_settings`, () =>
        HttpResponse.json({
          skillFlatModeTreeView: false,
        }),
      ),
      http.post(`${TAURI_ENDPOINT}/get_installed_skills`, () =>
        HttpResponse.json(SAMPLE_SKILLS),
      ),
      http.post(`${TAURI_ENDPOINT}/get_skill_usage`, () =>
        HttpResponse.json({
          completed: true,
          records: [],
        }),
      ),
      http.post(`${TAURI_ENDPOINT}/get_skill_usage_week_mode`, () =>
        HttpResponse.json("rolling_7d"),
      ),
      http.post(`${TAURI_ENDPOINT}/get_plugin_states`, () =>
        HttpResponse.json({}),
      ),
      http.post(`${TAURI_ENDPOINT}/get_skill_backups`, () =>
        HttpResponse.json([]),
      ),
      http.post(`${TAURI_ENDPOINT}/get_skill_router_state`, () =>
        HttpResponse.json(routerState),
      ),
      http.post(
        `${TAURI_ENDPOINT}/toggle_skill_router_fold_app`,
        async ({ request }) => {
          const body = (await request.json()) as {
            skillId: string;
            app: keyof InstalledSkill["apps"];
            enabled: boolean;
          };
          const current = routerState.foldApps[body.skillId] ?? {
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
          routerState = {
            ...routerState,
            foldApps: {
              ...routerState.foldApps,
              [body.skillId]: {
                ...current,
                [body.app]: body.enabled,
              },
            },
          };
          return HttpResponse.json(routerState);
        },
      ),
      http.post(`${TAURI_ENDPOINT}/sync_main_skills_to_fold`, () => {
        const nextFold: SkillRouterStateSnapshot["foldApps"] = {};
        for (const skill of SAMPLE_SKILLS) {
          nextFold[skill.id] = { ...skill.apps };
        }
        routerState = { ...routerState, foldApps: nextFold };
        return HttpResponse.json(routerState);
      }),
      http.post(
        `${TAURI_ENDPOINT}/preview_skill_router_fold`,
        async ({ request }) => {
          const body = (await request.json()) as {
            app: keyof InstalledSkill["apps"];
          };
          const pinSet = new Set(
            routerState.deliveryMode === "hybrid"
              ? routerState.hybridPinnedSkillIds
              : [],
          );
          const enabledSkills = SAMPLE_SKILLS.filter(
            (s) => routerState.foldApps[s.id]?.[body.app],
          );
          const flatDirectories = enabledSkills
            .filter((s) => pinSet.has(s.id))
            .map((s) => s.directory);
          const foldedDirectories = enabledSkills
            .filter((s) => !pinSet.has(s.id))
            .map((s) => s.directory);
          const estimatedFoldTokens =
            foldedDirectories.length === 0
              ? 0
              : 90 + foldedDirectories.length * 22;
          return HttpResponse.json({
            app: body.app,
            deliveryMode: routerState.deliveryMode,
            appSkillsDir: `~/.${body.app}/skills`,
            routerDir: `~/.${body.app}/skills/mskills-router`,
            skillMdPath: `~/.${body.app}/skills/mskills-router/SKILL.md`,
            skillMdContent:
              foldedDirectories.length > 0
                ? `---\nname: mskills-router\n---\n\n${foldedDirectories.map((d) => `### ${d}\nSKILL.md: ~/.${body.app}/skills/mskills-router/.skills/${d}/SKILL.md`).join("\n\n")}`
                : "",
            flatDirectories,
            flatCount: flatDirectories.length,
            foldedDirectories,
            foldedCount: foldedDirectories.length,
            estimatedFlatTokens: enabledSkills.length * 160,
            estimatedFoldTokens,
            estimatedHybridTokens:
              flatDirectories.length * 160 + estimatedFoldTokens,
          });
        },
      ),
      http.post(
        `${TAURI_ENDPOINT}/toggle_skill_router_hybrid_pin`,
        async ({ request }) => {
          const body = (await request.json()) as {
            skillId: string;
            pinned: boolean;
          };
          const next = new Set(routerState.hybridPinnedSkillIds);
          if (body.pinned) {
            next.add(body.skillId);
          } else {
            next.delete(body.skillId);
          }
          routerState = {
            ...routerState,
            hybridPinnedSkillIds: Array.from(next),
          };
          return HttpResponse.json(routerState);
        },
      ),
      http.post(
        `${TAURI_ENDPOINT}/copy_text_to_clipboard`,
        async ({ request }) => {
          const body = (await request.json()) as { text: string };
          copiedText = body.text;
          return HttpResponse.json(true);
        },
      ),
      http.post(
        `${TAURI_ENDPOINT}/open_skill_router_fold_dir`,
        async ({ request }) => {
          const body = (await request.json()) as { app: string };
          openedDirApp = body.app;
          return HttpResponse.json(true);
        },
      ),
    );
  });

  it("renders sidebar directory tree, switches preview tabs, syncs main list, and collapses", async () => {
    const user = userEvent.setup();
    const onCollapse = vi.fn();
    renderWithClient(
      <SkillRouterTreeSidebar
        installedSkills={SAMPLE_SKILLS}
        routerState={routerState}
        supportedFoldAppIds={SUPPORTED_FOLD_APPS}
        onCollapse={onCollapse}
      />,
    );

    expect(
      screen.queryByText("skills.routing.foldActiveBadgeShort"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/skills\.routing\.treeHeader/),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/mskills-router\//)).toBeInTheDocument();
    expect(screen.getByText("skills.routing.foldedCountTitle")).toBeInTheDocument();
    expect(screen.getByText("skills.routing.residentSavedBadge")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "skills.routing.syncShort" }),
    ).toBeInTheDocument();

    // Copy path and open dir buttons invoke backend commands cleanly
    await user.click(
      screen.getByRole("button", { name: "skills.routing.copyPath" }),
    );
    await waitFor(() => {
      expect(copiedText).toBe("~/.claude/skills/mskills-router");
      expect(
        screen.getByRole("button", { name: "skills.routing.copiedPath" }),
      ).toBeInTheDocument();
    });

    await user.click(
      screen.getByRole("button", { name: "skills.routing.openDir" }),
    );
    await waitFor(() => {
      expect(openedDirApp).toBe("claude");
    });

    // Overview button opens full-width dialog and copies active content
    await user.click(
      screen.getByRole("button", { name: "skills.routing.overviewButton" }),
    );
    expect(
      await screen.findByText(/skills\.routing\.overviewTitle/),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "skills.routing.copyContent" }),
    );
    await waitFor(() => {
      expect(copiedText).toContain("mskills-router/");
    });
    await user.click(
      screen.getByRole("button", { name: "common.close" }),
    );
    expect(
      screen.queryByText(/skills\.routing\.overviewTitle/),
    ).not.toBeInTheDocument();

    // Switch preview to mskills-router/SKILL.md tab
    await user.click(
      screen.getByRole("button", { name: "mskills-router/SKILL.md" }),
    );
    await waitFor(() => {
      expect(screen.getByText(/name: mskills-router/)).toBeInTheDocument();
    });

    // Sync from main list copies python-expert's Codex toggle as well
    await user.click(
      screen.getByRole("button", { name: "skills.routing.syncShort" }),
    );
    await waitFor(() => {
      expect(routerState.foldApps["local:python-expert"]?.codex).toBe(true);
    });

    // Collapse button notifies parent
    await user.click(
      screen.getByRole("button", { name: "skills.routing.collapseTree" }),
    );
    expect(onCollapse).toHaveBeenCalledTimes(1);
  });

  it("hides manual sync button when bidirectional sync is enabled", () => {
    routerState = { ...routerState, bidirectionalSync: true };
    renderWithClient(
      <SkillRouterTreeSidebar
        installedSkills={SAMPLE_SKILLS}
        routerState={routerState}
        supportedFoldAppIds={SUPPORTED_FOLD_APPS}
        onCollapse={() => {}}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "skills.routing.syncShort" }),
    ).not.toBeInTheDocument();
  });

  it("renders inline directory tree in UnifiedSkillsPanel during router mode and toggles sparklines on collapse/expand", async () => {
    const user = userEvent.setup();
    renderWithClient(
      <UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="claude" />,
    );

    expect(await screen.findByText("frontend-design")).toBeInTheDocument();
    expect(screen.getByText("python-expert")).toBeInTheDocument();

    // Right tree sidebar is expanded by default in router mode, rendered after the skill list and hiding bar charts in favor of compact callUnit labels
    const collapseBtn = screen.getByRole("button", {
      name: "skills.routing.collapseTree",
    });
    expect(collapseBtn).toBeInTheDocument();
    const skillListItem = screen.getByText("frontend-design");
    const aside = collapseBtn.closest("aside");
    expect(aside).not.toBeNull();
    expect(
      skillListItem.compareDocumentPosition(aside as HTMLElement) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getAllByText("skills.routing.callUnit").length).toBeGreaterThan(0);
    // Plan C: inline 4-button action bar is hidden when directory tree is expanded;
    // keyboard users still get a focusable preview trigger + sr-only menu trigger (0px visual width)
    const rowEl = skillListItem.closest(".group");
    expect(rowEl).not.toBeNull();
    expect(
      rowEl?.querySelector('button[title="skills.uninstall"]'),
    ).toBeNull();
    expect(
      screen.getAllByRole("button", { name: "skills.document.open" }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole("separator", { name: "skills.routing.resizeTree" }),
    ).toBeInTheDocument();

    // Right-clicking a row opens the context menu with icons in front of every item
    fireEvent.contextMenu(skillListItem);
    const menu = await screen.findByRole("menu");
    const menuItems = menu.querySelectorAll('[role="menuitem"]');
    expect(menuItems.length).toBe(4);
    for (const item of menuItems) {
      expect(item.querySelector("svg")).not.toBeNull();
    }
    expect(
      screen.getByRole("menuitem", { name: "skills.routing.previewAction" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // Collapsing the right sidebar shows the toolbar "treeButton" and restores sparklines + inline actions
    await user.click(collapseBtn);
    expect(
      screen.queryByRole("button", { name: "skills.routing.collapseTree" }),
    ).not.toBeInTheDocument();
    const expandBtn = screen.getByRole("button", {
      name: "skills.routing.treeButton",
    });
    expect(expandBtn).toBeInTheDocument();
    expect(screen.queryByText("skills.routing.callUnit")).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: "skills.document.open" }).length,
    ).toBe(2);

    // Expanding brings the sidebar and compact call labels back
    await user.click(expandBtn);
    expect(
      screen.getByRole("button", { name: "skills.routing.collapseTree" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("skills.routing.callUnit").length).toBeGreaterThan(0);
  });

  it("shows mode switch dialog with initial sync checkbox when fold is empty and bidirectional sync is off", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const emptyRouterState: SkillRouterStateSnapshot = {
      ...routerState,
      deliveryMode: "main",
      bidirectionalSync: false,
      foldApps: {},
    };

    renderWithClient(
      <SkillModeSwitchDialog
        open={true}
        targetMode="router"
        routerState={emptyRouterState}
        onConfirm={onConfirm}
        onCancel={() => {}}
      />,
    );

    expect(
      screen.getByText("skills.routing.switchToRouterTitle"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("skills.routing.switchDiagramAfterFold"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("skills.routing.switchToRouterImpact2"),
    ).toBeInTheDocument();
    const checkbox = screen.getByRole("checkbox");
    expect(checkbox).toBeChecked();

    await user.click(
      screen.getByRole("button", {
        name: "skills.routing.confirmSwitchToRouter",
      }),
    );
    expect(onConfirm).toHaveBeenCalledWith(true);
  });

  it("hides initial sync checkbox in mode switch dialog when bidirectional sync is enabled", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const bidirState: SkillRouterStateSnapshot = {
      ...routerState,
      deliveryMode: "main",
      bidirectionalSync: true,
      foldApps: {},
    };

    renderWithClient(
      <SkillModeSwitchDialog
        open={true}
        targetMode="router"
        routerState={bidirState}
        onConfirm={onConfirm}
        onCancel={() => {}}
      />,
    );

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", {
        name: "skills.routing.confirmSwitchToRouter",
      }),
    );
    expect(onConfirm).toHaveBeenCalledWith(false);
  });

  it("opens collapsible triangle mode switcher and emits selected mode", async () => {
    const user = userEvent.setup();
    const onSelectMode = vi.fn();
    renderWithClient(
      <SkillDeliveryModeSwitcher
        currentMode="router"
        onSelectMode={onSelectMode}
      />,
    );

    const trigger = screen.getByRole("button", {
      name: "skills.routing.navTitle",
    });
    expect(trigger).toHaveTextContent("skills.routing.modeRouterLabel");

    await user.click(trigger);
    const hybridBtn = await screen.findByRole("button", {
      name: "skills.routing.modeHybridLabel",
    });
    await user.click(hybridBtn);

    expect(onSelectMode).toHaveBeenCalledWith("hybrid");
    expect(
      screen.getByRole("button", { name: "skills.routing.modeMainLabel" }),
    ).toBeInTheDocument();
  });

  it("supports hybrid mode Pin controls and shows flat + folded sections in sidebar", async () => {
    const user = userEvent.setup();
    routerState = {
      ...routerState,
      deliveryMode: "hybrid",
      hybridPinnedSkillIds: [],
    };
    renderWithClient(
      <UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="claude" />,
    );

    expect(await screen.findByText("frontend-design")).toBeInTheDocument();
    expect(screen.getByText("skills.routing.hybridCountTitle")).toBeInTheDocument();

    const pinButtons = screen.getAllByRole("button", {
      name: "skills.routing.pinToFlat",
    });
    expect(pinButtons.length).toBeGreaterThan(0);

    await user.click(pinButtons[0]);
    await waitFor(() => {
      expect(routerState.hybridPinnedSkillIds).toContain("local:frontend-design");
    });
    await waitFor(() => {
      expect(screen.getByText(/skills\.routing\.treeFlatEntry/)).toBeInTheDocument();
    });
  });

  it("renders hybrid mode confirmation diagram in SkillModeSwitchDialog", () => {
    renderWithClient(
      <SkillModeSwitchDialog
        open={true}
        targetMode="hybrid"
        routerState={{ ...routerState, deliveryMode: "router" }}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(
      screen.getByText("skills.routing.switchToHybridTitle"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("skills.routing.switchDiagramAfterHybrid"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "skills.routing.confirmSwitchToHybrid",
      }),
    ).toBeInTheDocument();
  });

  it("shows disk drift alert and resyncs single Agent when preview reports missing files", async () => {
    const user = userEvent.setup();
    const resyncedApps: string[] = [];

    server.use(
      http.post(`${TAURI_ENDPOINT}/preview_skill_router_fold`, () =>
        HttpResponse.json({
          app: "claude",
          deliveryMode: "hybrid",
          appSkillsDir: "/Users/test/.claude/skills",
          routerDir: "/Users/test/.claude/skills/mskills-router",
          skillMdPath: "/Users/test/.claude/skills/mskills-router/SKILL.md",
          skillMdContent: "# MSkills Router (Claude)",
          flatDirectories: ["alpha"],
          flatCount: 1,
          foldedDirectories: ["beta"],
          foldedCount: 1,
          estimatedFlatTokens: 320,
          estimatedFoldTokens: 112,
          estimatedHybridTokens: 272,
          diskSynced: false,
          missingRouterEntry: true,
          missingFlatDirectories: ["alpha"],
          missingFoldedDirectories: [],
        }),
      ),
      http.post(
        `${TAURI_ENDPOINT}/resync_skill_router_app`,
        async ({ request }) => {
          const body = (await request.json()) as { app: string };
          resyncedApps.push(body.app);
          return HttpResponse.json({
            ...routerState,
            deliveryMode: "hybrid",
            hybridPinnedSkillIds: ["local:alpha"],
          });
        },
      ),
    );

    renderWithClient(
      <SkillRouterTreeSidebar
        installedSkills={SAMPLE_SKILLS}
        routerState={{
          ...routerState,
          deliveryMode: "hybrid",
          hybridPinnedSkillIds: ["local:alpha"],
        }}
        supportedFoldAppIds={["claude", "codex"]}
        onCollapse={vi.fn()}
      />,
    );

    const resyncBtn = await screen.findByRole("button", {
      name: "skills.routing.resyncAppButton",
    });
    expect(screen.getByRole("status")).toBeInTheDocument();
    await user.click(resyncBtn);
    await waitFor(() => {
      expect(resyncedApps).toEqual(["claude"]);
    });
  });

  it("hides tree sidebar in main mode by default and enables it when skillFlatModeTreeView is on", async () => {
    const user = userEvent.setup();
    routerState = {
      ...routerState,
      deliveryMode: "main",
    };

    const { unmount } = renderWithClient(
      <UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="claude" />,
    );
    expect(await screen.findByText("frontend-design")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "skills.routing.collapseTree" }),
    ).not.toBeInTheDocument();
    unmount();

    server.use(
      http.post(`${TAURI_ENDPOINT}/get_settings`, () =>
        HttpResponse.json({
          skillFlatModeTreeView: true,
        }),
      ),
    );

    renderWithClient(
      <UnifiedSkillsPanel onOpenDiscovery={() => {}} currentApp="claude" />,
    );

    expect(await screen.findByText("frontend-design")).toBeInTheDocument();
    expect(
      await screen.findByText("skills.routing.flatCountTitle"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("mskills-router/SKILL.md"),
    ).not.toBeInTheDocument();

    const collapseBtn = screen.getByRole("button", {
      name: "skills.routing.collapseTree",
    });
    await user.click(collapseBtn);

    const expandBtn = await screen.findByRole("button", {
      name: "skills.routing.treeButton",
    });
    await user.click(expandBtn);

    expect(
      await screen.findByRole("button", {
        name: "skills.routing.collapseTree",
      }),
    ).toBeInTheDocument();
  });
});
