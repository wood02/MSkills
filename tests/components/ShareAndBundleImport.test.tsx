import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { DeepLinkImportDialog } from "@/components/DeepLinkImportDialog";
import { ShareBasketDrawer } from "@/components/share/ShareBasketDrawer";
import { ShareSelectionBar } from "@/components/share/ShareSelectionBar";
import { PasteImportDialog } from "@/components/share/PasteImportDialog";
import {
  ShareBasketProvider,
  useShareBasket,
} from "@/contexts/ShareBasketContext";
import { deeplinkApi } from "@/lib/api/deeplink";
import { mcpApi } from "@/lib/api/mcp";
import zh from "@/i18n/locales/zh.json";
import * as clipboardLib from "@/lib/clipboard";
import { emitTauriEvent } from "../msw/tauriMocks";

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({
    open,
    children,
  }: {
    open?: boolean;
    children: React.ReactNode;
  }) => (open ? <div>{children}</div> : null),
  DialogContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogHeader: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children: React.ReactNode }) => (
    <h1>{children}</h1>
  ),
  DialogDescription: ({ children }: { children: React.ReactNode }) => (
    <p>{children}</p>
  ),
  DialogFooter: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

const Wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    <ShareBasketProvider>{children}</ShareBasketProvider>
  </QueryClientProvider>
);

function BasketHarness() {
  const basket = useShareBasket();
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          basket.addAndOpenSkill({
            id: "gh-skill",
            name: "impeccable",
            directory: "impeccable",
            repoOwner: "pbakaus",
            repoName: "impeccable",
            repoBranch: "main",
            apps: {
              claude: true,
              codex: false,
              gemini: false,
              opencode: false,
              openclaw: false,
              hermes: false,
              pi: false,
            },
            installedAt: 0,
            updatedAt: 0,
          })
        }
      >
        add-github-skill
      </button>
      <button
        type="button"
        onClick={() =>
          basket.addAndOpenSkill({
            id: "local-skill",
            name: "private-local",
            directory: "private-local",
            apps: {
              claude: true,
              codex: false,
              gemini: false,
              opencode: false,
              openclaw: false,
              hermes: false,
              pi: false,
            },
            installedAt: 0,
            updatedAt: 0,
          })
        }
      >
        add-local-skill
      </button>
      <button
        type="button"
        onClick={() =>
          basket.addAndOpenMcp("apifox", {
            id: "apifox",
            name: "apifox",
            server: {
              type: "stdio",
              command: "npx",
              cwd: "/Users/example/private-workspace",
              env: { APIFOX_TOKEN: "secret-123" },
            },
            apps: {
              claude: true,
              codex: true,
              gemini: false,
              opencode: false,
              openclaw: false,
              hermes: false,
            },
          })
        }
      >
        add-mcp
      </button>
      <ShareBasketDrawer />
    </div>
  );
}

describe("ShareBasketDrawer, PasteImportDialog & BundleConfirmation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  it("collects local skills for ZIP export, collects GitHub skills & MCPs for link share, shows redactions, and copies share message", async () => {
    const copySpy = vi
      .spyOn(clipboardLib, "copyText")
      .mockResolvedValue(undefined);
    render(<BasketHarness />, { wrapper: Wrapper });

    fireEvent.click(screen.getByText("add-local-skill"));
    expect(screen.getByText("private-local")).toBeInTheDocument();

    fireEvent.click(screen.getByText("add-github-skill"));
    fireEvent.click(screen.getByText("add-mcp"));
    expect(screen.queryByText("private-local")).not.toBeInTheDocument();

    expect(
      screen.getByRole("heading", { name: "Skills 1" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "MCP 1" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /Prompts/ }),
    ).not.toBeInTheDocument();
    const [skillList, mcpList] = screen.getAllByRole("list");
    expect(within(skillList).getByText("impeccable")).toBeInTheDocument();
    expect(within(mcpList).getByText("apifox")).toBeInTheDocument();
    const avatar = within(skillList).getByAltText("");
    expect(avatar).toHaveAttribute(
      "src",
      expect.stringContaining("https://github.com/pbakaus.png"),
    );
    fireEvent.error(avatar);
    expect(avatar).not.toBeInTheDocument();
    expect(skillList.querySelector('[data-initials="PB"]')).toBeInTheDocument();
    expect(screen.getByText("<YOUR_APIFOX_TOKEN>")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "share.copyGroupMessage" }),
    );

    await waitFor(() => {
      expect(copySpy).toHaveBeenCalledWith(
        expect.stringContaining("mskills://v1/import?resource=bundle"),
      );
    });

    fireEvent.click(
      within(skillList).getByRole("button", { name: "Remove impeccable" }),
    );
    expect(
      screen.queryByRole("heading", { name: "Skills 1" }),
    ).not.toBeInTheDocument();
  });

  it("appends editable instructions once and includes them in the copied link", async () => {
    const translation = createInstance();
    await translation.init({
      lng: "zh",
      resources: { zh: { translation: zh } },
      interpolation: { escapeValue: false },
    });
    const copySpy = vi
      .spyOn(clipboardLib, "copyText")
      .mockResolvedValue(undefined);
    render(
      <I18nextProvider i18n={translation}>
        <BasketHarness />
      </I18nextProvider>,
      { wrapper: Wrapper },
    );

    fireEvent.click(screen.getByText("add-mcp"));
    const audit = screen.getByRole("region", { name: "自动脱敏字段 (2 处)" });
    expect(within(audit).getByText("本机路径 · 访问令牌")).toBeVisible();
    expect(within(audit).getByText("查看脱敏占位符")).toBeVisible();
    const note = screen.getByRole("textbox", {
      name: "给对方的填写说明（可选）",
    });
    fireEvent.change(note, { target: { value: "请先联系我。" } });
    fireEvent.click(screen.getByRole("button", { name: "追加填写说明" }));
    const expectedNote =
      "请先联系我。\n\n• apifox：请用自己的凭据填写 APIFOX_TOKEN。 请将 cwd 换成你本机的路径。";
    expect(note).toHaveValue(expectedNote);
    expect(screen.getByRole("button", { name: "已填入" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "复制分享文案" }));
    await waitFor(() => expect(copySpy).toHaveBeenCalledTimes(1));
    const message = copySpy.mock.calls[0][0];
    expect(message).toContain(expectedNote);
    const url = new URL(message.split("\n").at(-1)!);
    expect(url.searchParams.get("note")).toBe(expectedNote);
    const rawConfigParam = url.searchParams.get("config")!;
    const config = atob(rawConfigParam.replace(/-/g, "+").replace(/_/g, "/"));
    expect(config).toContain("<YOUR_APIFOX_TOKEN>");
    expect(config).not.toContain("secret-123");
    expect(config).not.toContain("/Users/example");
  });

  it("extracts mskills:// link from chat message in PasteImportDialog", async () => {
    const parseSpy = vi.spyOn(deeplinkApi, "parseDeeplink").mockResolvedValue({
      version: "v1",
      resource: "skill",
      repo: "owner/repo",
      directory: "my-skill",
    });
    const onParsed = vi.fn();
    const onOpenChange = vi.fn();

    render(
      <PasteImportDialog
        open={true}
        onOpenChange={onOpenChange}
        onParsed={onParsed}
      />,
      { wrapper: Wrapper },
    );

    const textarea = screen.getByPlaceholderText(
      "share.pasteImportPlaceholder",
    );
    fireEvent.change(textarea, {
      target: {
        value:
          "发你一个 skill：mskills://v1/import?resource=skill&repo=owner/repo&directory=my-skill，点开就能用",
      },
    });

    expect(screen.getByText("share.pasteLinkDetected")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "share.parseAndReview" }),
    );

    await waitFor(() => {
      expect(parseSpy).toHaveBeenCalledWith(
        "mskills://v1/import?resource=skill&repo=owner/repo&directory=my-skill",
      );
      expect(onParsed).toHaveBeenCalledTimes(1);
    });
  });

  it("auto-fills clipboard text in PasteImportDialog only when mskills:// link is detected", async () => {
    const readSpy = vi
      .spyOn(clipboardLib, "readClipboardText")
      .mockResolvedValueOnce("unrelated secret text")
      .mockResolvedValueOnce(
        "share: mskills://v1/import?resource=skill&repo=owner/repo&directory=auto-skill",
      );

    const { rerender } = render(
      <PasteImportDialog
        open={true}
        onOpenChange={vi.fn()}
        onParsed={vi.fn()}
      />,
      { wrapper: Wrapper },
    );

    await waitFor(() => expect(readSpy).toHaveBeenCalledTimes(1));
    expect(
      screen.getByPlaceholderText("share.pasteImportPlaceholder"),
    ).toHaveValue("");

    rerender(
      <PasteImportDialog
        open={false}
        onOpenChange={vi.fn()}
        onParsed={vi.fn()}
      />,
    );
    rerender(
      <PasteImportDialog
        open={true}
        onOpenChange={vi.fn()}
        onParsed={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByPlaceholderText("share.pasteImportPlaceholder"),
      ).toHaveValue(
        "share: mskills://v1/import?resource=skill&repo=owner/repo&directory=auto-skill",
      );
      expect(screen.getByText("share.pasteLinkDetected")).toBeInTheDocument();
    });
  });

  it("renders grouped bundle confirmation with conflict policies and placeholder inputs", async () => {
    vi.spyOn(mcpApi, "getAllServers").mockResolvedValue({
      apifox: {
        id: "apifox",
        name: "apifox",
        server: { type: "stdio", command: "npx" },
        apps: {
          claude: true,
          codex: false,
          gemini: false,
          opencode: false,
          openclaw: false,
          hermes: false,
        },
      },
    });

    const importSpy = vi
      .spyOn(deeplinkApi, "importFromDeeplink")
      .mockResolvedValue({
        type: "bundle",
        skillsInstalled: ["pbakaus/impeccable:impeccable"],
        skillsReposAdded: ["pbakaus/impeccable"],
        skillsFailed: [],
        mcpImported: ["apifox", "rea"],
        mcpSkipped: [],
        mcpFailed: [],
        promptsImported: ["p1"],
        promptsFailed: [],
      });

    render(<DeepLinkImportDialog />, { wrapper: Wrapper });

    await act(async () => {
      emitTauriEvent("deeplink-import", {
        version: "v1",
        resource: "bundle",
        note: "Fill in REA path",
        apps: "claude,codex",
        bundle: {
          version: 1,
          note: "Fill in REA path",
          apps: "claude,codex",
          skills: [
            {
              name: "impeccable",
              repo: "pbakaus/impeccable",
              directory: "impeccable",
              branch: "main",
            },
          ],
          mcps: {
            apifox: {
              type: "stdio",
              command: "npx",
              env: { APIFOX_TOKEN: "<YOUR_APIFOX_TOKEN>" },
            },
            rea: {
              type: "stdio",
              command: "<LOCAL_PATH>/rea-mcp",
            },
          },
          prompts: [
            {
              name: "Team Rule",
              app: "claude",
              content: "Stay concise",
            },
          ],
        },
      });
    });

    // Sender note & local conflict badge should appear in auto-expanded MCP group
    expect(await screen.findByText("Fill in REA path")).toBeInTheDocument();
    expect(screen.getByText("share.localConflictBadge")).toBeInTheDocument();

    // Fill placeholder for new server `rea`
    const reaInput = screen.getByPlaceholderText("<LOCAL_PATH>/rea-mcp");
    fireEvent.change(reaInput, {
      target: { value: "/opt/homebrew/bin/rea-mcp" },
    });

    // Switch conflict policy for `apifox` to skip
    fireEvent.click(
      screen.getByRole("button", { name: "share.conflictPolicy.skip" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "deeplink.import" }));

    await waitFor(() => {
      expect(importSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          resource: "bundle",
          conflictPolicies: expect.objectContaining({ apifox: "skip" }),
          bundle: expect.objectContaining({
            mcps: expect.objectContaining({
              rea: expect.objectContaining({
                command: "/opt/homebrew/bin/rea-mcp",
              }),
            }),
          }),
        }),
      );
    });
  });

  it("supports select all and deselect all in ShareSelectionBar", () => {
    const onSelectAll = vi.fn();
    const onDeselectAll = vi.fn();

    render(
      <ShareSelectionBar
        selectedCount={1}
        totalCount={3}
        onSelectAll={onSelectAll}
        onDeselectAll={onDeselectAll}
      />,
      { wrapper: Wrapper },
    );

    fireEvent.click(screen.getByRole("button", { name: "share.selectAll" }));
    expect(onSelectAll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "share.deselectAll" }));
    expect(onDeselectAll).toHaveBeenCalledTimes(1);
  });
});
