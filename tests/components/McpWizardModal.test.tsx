import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import McpWizardModal from "@/components/mcp/McpWizardModal";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) => (open ? <div>{children}</div> : null),
  DialogContent: ({ children }: any) => <div>{children}</div>,
  DialogHeader: ({ children }: any) => <div>{children}</div>,
  DialogTitle: ({ children }: any) => <h2>{children}</h2>,
  DialogFooter: ({ children }: any) => <div>{children}</div>,
}));

describe("McpWizardModal", () => {
  it("switches transport segmented options and outputs cwd/headers JSON preview", () => {
    const onApply = vi.fn();
    const onClose = vi.fn();

    render(
      <McpWizardModal
        isOpen={true}
        onClose={onClose}
        onApply={onApply}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("mcp.form.titlePlaceholder"), {
      target: { value: "demo-stdio" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("mcp.wizard.commandPlaceholder"),
      { target: { value: "uvx" } },
    );
    fireEvent.change(screen.getByPlaceholderText("mcp.wizard.cwdPlaceholder"), {
      target: { value: "/tmp/work" },
    });

    expect(screen.getByText("mcp.wizard.readyBadge")).toBeInTheDocument();

    fireEvent.click(screen.getByText("mcp.wizard.apply"));

    expect(onApply).toHaveBeenCalledTimes(1);
    const [title, jsonText] = onApply.mock.calls[0];
    expect(title).toBe("demo-stdio");
    expect(JSON.parse(jsonText)).toEqual({
      type: "stdio",
      command: "uvx",
      cwd: "/tmp/work",
    });
  });

  it("generates http spec with parsed headers", () => {
    const onApply = vi.fn();
    render(
      <McpWizardModal isOpen={true} onClose={vi.fn()} onApply={onApply} />,
    );

    fireEvent.click(screen.getByRole("radio", { name: /mcp\.wizard\.typeHttp/ }));
    fireEvent.change(screen.getByPlaceholderText("mcp.form.titlePlaceholder"), {
      target: { value: "remote-http" },
    });
    fireEvent.change(screen.getByPlaceholderText("mcp.wizard.urlPlaceholder"), {
      target: { value: "https://docs.agno.com/mcp" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("mcp.wizard.headersPlaceholder"),
      { target: { value: "Authorization: Bearer token123" } },
    );

    fireEvent.click(screen.getByText("mcp.wizard.apply"));

    const [, jsonText] = onApply.mock.calls[0];
    expect(JSON.parse(jsonText)).toEqual({
      type: "http",
      url: "https://docs.agno.com/mcp",
      headers: { Authorization: "Bearer token123" },
    });
  });
});
