import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DeepLinkImportDialog } from "@/components/DeepLinkImportDialog";
import { deeplinkApi } from "@/lib/api/deeplink";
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
    {children}
  </QueryClientProvider>
);

describe("DeepLinkImportDialog", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("ignores removed provider deeplink payloads", async () => {
    render(<DeepLinkImportDialog />, { wrapper: Wrapper });

    act(() => {
      emitTauriEvent("deeplink-import", {
        version: "v1",
        resource: "provider",
        app: "claude",
        name: "Removed Provider",
      });
    });

    await waitFor(() => {
      expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    });
  });

  it("renders skill confirmation details and imports a skill deeplink", async () => {
    const importSpy = vi
      .spyOn(deeplinkApi, "importFromDeeplink")
      .mockResolvedValue({
        type: "skill",
        key: "owner/repo:my-skill",
      });

    render(<DeepLinkImportDialog />, { wrapper: Wrapper });

    act(() => {
      emitTauriEvent("deeplink-import", {
        version: "v1",
        resource: "skill",
        repo: "owner/repo",
        directory: "my-skill",
        branch: "main",
      });
    });

    expect(await screen.findByText("owner/repo")).toBeInTheDocument();
    expect(screen.getByText("my-skill")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "deeplink.import" }));

    await waitFor(() => {
      expect(importSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          resource: "skill",
          repo: "owner/repo",
          directory: "my-skill",
        }),
      );
    });
  });

  it("renders decoded prompt preview and dispatches prompt-imported on import", async () => {
    const importSpy = vi
      .spyOn(deeplinkApi, "importFromDeeplink")
      .mockResolvedValue({
        type: "prompt",
        id: "prompt-1",
      });
    const eventListener = vi.fn();
    window.addEventListener("prompt-imported", eventListener);

    render(<DeepLinkImportDialog />, { wrapper: Wrapper });

    act(() => {
      emitTauriEvent("deeplink-import", {
        version: "v1",
        resource: "prompt",
        app: "claude",
        name: "Code Reviewer",
        description: "Review diffs",
        content: btoa("Review carefully"),
        enabled: true,
      });
    });

    expect(await screen.findByText("Code Reviewer")).toBeInTheDocument();
    expect(screen.getByText("Review carefully")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "deeplink.import" }));

    await waitFor(() => {
      expect(importSpy).toHaveBeenCalledTimes(1);
      expect(eventListener).toHaveBeenCalledTimes(1);
    });

    window.removeEventListener("prompt-imported", eventListener);
  });

  it("renders mcp confirmation details for mcp deeplink imports", async () => {
    const importSpy = vi
      .spyOn(deeplinkApi, "importFromDeeplink")
      .mockResolvedValue({
        type: "mcp",
        importedCount: 1,
        importedIds: ["demo-mcp"],
        failed: [],
      });

    render(<DeepLinkImportDialog />, { wrapper: Wrapper });

    await act(async () => {
      emitTauriEvent("deeplink-import", {
        version: "v1",
        resource: "mcp",
        apps: "claude,codex",
        config: btoa(
          JSON.stringify({
            mcpServers: {
              "demo-mcp": {
                type: "stdio",
                command: "npx",
                args: ["-y", "@acme/mcp-server"],
              },
            },
          }),
        ),
        configFormat: "json",
      });
    });

    expect(await screen.findByText("demo-mcp")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "deeplink.import" }));

    await waitFor(() => {
      expect(importSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          resource: "mcp",
          apps: "claude,codex",
        }),
      );
    });
  });
});
