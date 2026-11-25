import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom";
import { createContext, useContext, type ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { SettingsPage } from "@/components/settings/SettingsPage";
import { server } from "../msw/server";

const toastSuccessMock = vi.fn();
const toastErrorMock = vi.fn();

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccessMock(...args),
    error: (...args: unknown[]) => toastErrorMock(...args),
  },
}));

const tMock = vi.fn((key: string) => key);
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: tMock }),
}));

interface SettingsMock {
  settings: any;
  isLoading: boolean;
  isSaving: boolean;
  isPortable: boolean;
  appConfigDir?: string;
  appConfigDirChanged?: boolean;
  currentActiveAppConfigDir?: string;
  resolvedDirs: Record<string, string>;
  requiresRestart: boolean;
  updateSettings: ReturnType<typeof vi.fn>;
  updateDirectory: ReturnType<typeof vi.fn>;
  updateAppConfigDir: ReturnType<typeof vi.fn>;
  browseDirectory: ReturnType<typeof vi.fn>;
  browseAppConfigDir: ReturnType<typeof vi.fn>;
  resetDirectory: ReturnType<typeof vi.fn>;
  resetAppConfigDir: ReturnType<typeof vi.fn>;
  saveSettings: ReturnType<typeof vi.fn>;
  autoSaveSettings: ReturnType<typeof vi.fn>;
  resetSettings: ReturnType<typeof vi.fn>;
  acknowledgeRestart: ReturnType<typeof vi.fn>;
}

const createSettingsMock = (overrides: Partial<SettingsMock> = {}) => {
  const base: SettingsMock = {
    settings: {
      showInTray: true,
      minimizeToTrayOnClose: true,
      language: "zh",
      claudeConfigDir: "/claude",
      codexConfigDir: "/codex",
    },
    isLoading: false,
    isSaving: false,
    isPortable: false,
    appConfigDir: "/app-config",
    resolvedDirs: {
      claude: "/claude",
      codex: "/codex",
    },
    requiresRestart: false,
    updateSettings: vi.fn(),
    updateDirectory: vi.fn(),
    updateAppConfigDir: vi.fn(),
    browseDirectory: vi.fn(),
    browseAppConfigDir: vi.fn(),
    resetDirectory: vi.fn(),
    resetAppConfigDir: vi.fn(),
    saveSettings: vi.fn().mockResolvedValue({ requiresRestart: false }),
    autoSaveSettings: vi.fn().mockResolvedValue({ requiresRestart: false }),
    resetSettings: vi.fn(),
    acknowledgeRestart: vi.fn(),
  };

  return { ...base, ...overrides };
};

interface ImportExportMock {
  selectedFile: string;
  status: string;
  errorMessage: string | null;
  backupId: string | null;
  isImporting: boolean;
  selectImportFile: ReturnType<typeof vi.fn>;
  importConfig: ReturnType<typeof vi.fn>;
  exportConfig: ReturnType<typeof vi.fn>;
  clearSelection: ReturnType<typeof vi.fn>;
  resetStatus: ReturnType<typeof vi.fn>;
}

const createImportExportMock = (overrides: Partial<ImportExportMock> = {}) => {
  const base: ImportExportMock = {
    selectedFile: "",
    status: "idle",
    errorMessage: null,
    backupId: null,
    isImporting: false,
    selectImportFile: vi.fn(),
    importConfig: vi.fn(),
    exportConfig: vi.fn(),
    clearSelection: vi.fn(),
    resetStatus: vi.fn(),
  };

  return { ...base, ...overrides };
};

let settingsMock = createSettingsMock();
let importExportMock = createImportExportMock();
const useImportExportSpy = vi.fn();
let lastUseImportExportOptions: Record<string, unknown> | undefined;

vi.mock("@/hooks/useSettings", () => ({
  useSettings: () => settingsMock,
}));

vi.mock("@/hooks/useImportExport", () => ({
  useImportExport: (options?: Record<string, unknown>) =>
    useImportExportSpy(options),
}));

vi.mock("@/lib/api", () => ({
  settingsApi: {
    restart: vi.fn().mockResolvedValue(true),
  },
}));

const TabsContext = createContext<{
  value: string;
  onValueChange?: (value: string) => void;
}>({
  value: "general",
});

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: any) =>
    open ? <div data-testid="dialog-root">{children}</div> : null,
  DialogContent: ({ children }: any) => <div>{children}</div>,
  DialogHeader: ({ children }: any) => <div>{children}</div>,
  DialogFooter: ({ children }: any) => <div>{children}</div>,
  DialogTitle: ({ children }: any) => <h2>{children}</h2>,
  DialogDescription: ({ children }: any) => <div>{children}</div>,
}));

vi.mock("@/components/ui/tabs", () => {
  return {
    Tabs: ({ value, onValueChange, children }: any) => (
      <TabsContext.Provider value={{ value, onValueChange }}>
        <div data-testid="tabs">{children}</div>
      </TabsContext.Provider>
    ),
    TabsList: ({ children }: any) => <div>{children}</div>,
    TabsTrigger: ({ value, children }: any) => {
      const ctx = useContext(TabsContext);
      return (
        <button type="button" onClick={() => ctx.onValueChange?.(value)}>
          {children}
        </button>
      );
    },
    TabsContent: ({ value, children }: any) => {
      const ctx = useContext(TabsContext);
      if (ctx.value !== value) return null;
      return <div data-testid={`tab-${value}`}>{children}</div>;
    },
  };
});

vi.mock("@/components/settings/LanguageSettings", () => ({
  LanguageSettings: ({ value, onChange }: any) => (
    <div>
      <span>language:{value}</span>
      <button onClick={() => onChange("en")}>change-language</button>
    </div>
  ),
}));

vi.mock("@/components/settings/ThemeSettings", () => ({
  ThemeSettings: () => <div>theme-settings</div>,
}));

vi.mock("@/components/settings/WindowSettings", () => ({
  WindowSettings: ({ onChange }: any) => (
    <button onClick={() => onChange({ minimizeToTrayOnClose: false })}>
      window-settings
    </button>
  ),
}));

vi.mock("@/components/settings/DirectorySettings", () => ({
  DirectorySettings: ({
    onBrowseDirectory,
    onResetDirectory,
    onDirectoryChange,
  }: any) => (
    <div>
      <button onClick={() => onBrowseDirectory("claude")}>
        browse-directory
      </button>
      <button onClick={() => onResetDirectory("claude")}>
        reset-directory
      </button>
      <button onClick={() => onDirectoryChange("codex", "/new/path")}>
        change-directory
      </button>
    </div>
  ),
}));

vi.mock("@/components/settings/AboutSection", () => ({
  AboutSection: ({ isPortable }: any) => <div>about:{String(isPortable)}</div>,
}));

vi.mock("@/components/settings/WebdavSyncSection", () => ({
  WebdavSyncSection: ({ config }: any) => (
    <div>webdav-sync-section:{config?.baseUrl ?? "none"}</div>
  ),
}));

let settingsApi: any;

const renderSettingsPage = (
  props?: Partial<ComponentProps<typeof SettingsPage>>,
) => {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <SettingsPage open={true} onOpenChange={vi.fn()} {...props} />
    </QueryClientProvider>,
  );
};

describe("SettingsPage Component", () => {
  beforeEach(async () => {
    tMock.mockImplementation((key: string) => key);
    settingsMock = createSettingsMock();
    importExportMock = createImportExportMock();
    useImportExportSpy.mockReset();
    useImportExportSpy.mockImplementation(
      (options?: Record<string, unknown>) => {
        lastUseImportExportOptions = options;
        return importExportMock;
      },
    );
    lastUseImportExportOptions = undefined;
    toastSuccessMock.mockReset();
    toastErrorMock.mockReset();
    settingsApi = (await import("@/lib/api")).settingsApi;
    settingsApi.restart.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("should not render form content when loading", () => {
    settingsMock = createSettingsMock({ settings: null, isLoading: true });

    renderSettingsPage();

    expect(screen.queryByText("language:zh")).not.toBeInTheDocument();
    // 加载状态下显示 spinner 而不是表单内容
    expect(document.querySelector(".animate-spin")).toBeInTheDocument();
  });

  it.each([undefined, false, true])(
    "saves the Skills app visibility switch from its %s state",
    async (enabled) => {
      settingsMock.settings.skillsFollowVisibleApps = enabled;
      renderSettingsPage();
      const toggle = screen.getByRole("switch", {
        name: "settings.appVisibility.skillsFollowVisibleApps",
      });
      if (enabled) expect(toggle).toBeChecked();
      else expect(toggle).not.toBeChecked();
      fireEvent.click(toggle);
      await waitFor(() =>
        expect(settingsMock.autoSaveSettings).toHaveBeenCalledWith({
          skillsFollowVisibleApps: !enabled,
        }),
      );
    },
  );

  it("should reset import/export status when dialog transitions to open", () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <SettingsPage open={false} onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    );

    importExportMock.resetStatus.mockClear();

    rerender(
      <QueryClientProvider client={client}>
        <SettingsPage open={true} onOpenChange={vi.fn()} />
      </QueryClientProvider>,
    );

    expect(importExportMock.resetStatus).toHaveBeenCalledTimes(1);
  });

  it("should render general and advanced tabs and trigger child callbacks", () => {
    const onOpenChange = vi.fn();
    // 设置 selectedFile 后，按钮显示 settings.import（可执行导入）
    importExportMock = createImportExportMock({
      selectedFile: "/tmp/config.json",
    });

    renderSettingsPage({ onOpenChange });

    expect(screen.getByText("language:zh")).toBeInTheDocument();
    expect(screen.getByText("theme-settings")).toBeInTheDocument();

    fireEvent.click(screen.getByText("change-language"));
    expect(settingsMock.updateSettings).toHaveBeenCalledWith({
      language: "en",
    });

    fireEvent.click(screen.getByText("window-settings"));
    expect(settingsMock.updateSettings).toHaveBeenCalledWith({
      minimizeToTrayOnClose: false,
    });

    fireEvent.click(screen.getByText("settings.tabAdvanced"));
    fireEvent.click(screen.getByText("settings.advanced.cloudSync.title"));
    expect(screen.getByText("webdav-sync-section:none")).toBeInTheDocument();
    fireEvent.click(screen.getByText("settings.advanced.backup.title"));

    // 有文件时，点击导入按钮执行 importConfig
    fireEvent.click(screen.getByRole("button", { name: /settings\.import/ }));
    expect(importExportMock.importConfig).toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "settings.exportConfig" }),
    );
    expect(importExportMock.exportConfig).toHaveBeenCalled();

    // 清除选择按钮
    fireEvent.click(screen.getByRole("button", { name: "common.clear" }));
    expect(importExportMock.clearSelection).toHaveBeenCalled();
  });

  it("should reset tab content scroll position when switching settings tabs", () => {
    const { container } = renderSettingsPage();
    const scrollContainer = container.querySelector(
      ".overflow-y-auto",
    ) as HTMLDivElement | null;

    expect(scrollContainer).not.toBeNull();

    scrollContainer!.scrollTop = 640;
    fireEvent.click(screen.getByText("settings.tabAdvanced"));

    expect(scrollContainer!.scrollTop).toBe(0);
  });

  it("should pass onImportSuccess callback to useImportExport hook", async () => {
    const onImportSuccess = vi.fn();

    renderSettingsPage({ onImportSuccess });

    expect(useImportExportSpy).toHaveBeenCalledWith(
      expect.objectContaining({ onImportSuccess }),
    );
    expect(lastUseImportExportOptions?.onImportSuccess).toBe(onImportSuccess);

    if (typeof lastUseImportExportOptions?.onImportSuccess === "function") {
      await lastUseImportExportOptions.onImportSuccess();
    }
    expect(onImportSuccess).toHaveBeenCalledTimes(1);
  });

  it("should call saveSettings and close dialog when clicking save", async () => {
    const onOpenChange = vi.fn();
    importExportMock = createImportExportMock();

    renderSettingsPage({ onOpenChange });

    // 保存按钮在 advanced tab 的目录配置折叠项中
    fireEvent.click(screen.getByText("settings.tabAdvanced"));
    fireEvent.click(screen.getByText("settings.advanced.configDir.title"));
    fireEvent.click(screen.getByRole("button", { name: /common\.save/ }));

    await waitFor(() => {
      expect(settingsMock.saveSettings).toHaveBeenCalledTimes(1);
      expect(importExportMock.clearSelection).toHaveBeenCalledTimes(1);
      expect(importExportMock.resetStatus).toHaveBeenCalledTimes(2);
      expect(settingsMock.acknowledgeRestart).toHaveBeenCalledTimes(1);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("should show restart prompt and allow immediate restart after save", async () => {
    settingsMock = createSettingsMock({
      requiresRestart: true,
      saveSettings: vi.fn().mockResolvedValue({ requiresRestart: true }),
    });

    renderSettingsPage();

    expect(
      await screen.findByText("settings.restartRequired"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText("settings.restartNow"));

    await waitFor(() => {
      expect(toastSuccessMock).toHaveBeenCalledWith(
        "settings.devModeRestartHint",
        expect.objectContaining({ closeButton: true }),
      );
    });
  });

  it("should allow postponing restart and close dialog without restarting", async () => {
    const onOpenChange = vi.fn();
    settingsMock = createSettingsMock({ requiresRestart: true });

    renderSettingsPage({ onOpenChange });

    expect(
      await screen.findByText("settings.restartRequired"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText("settings.restartLater"));

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
      expect(settingsMock.acknowledgeRestart).toHaveBeenCalledTimes(1);
    });

    expect(settingsApi.restart).not.toHaveBeenCalled();
    expect(toastSuccessMock).not.toHaveBeenCalled();
    expect(toastErrorMock).not.toHaveBeenCalled();
  });

  it("should trigger directory management callbacks in general and advanced tabs", () => {
    renderSettingsPage();

    fireEvent.click(screen.getByTitle("settings.browseDirectory"));
    expect(settingsMock.browseAppConfigDir).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTitle("settings.resetDefault"));
    expect(settingsMock.resetAppConfigDir).toHaveBeenCalledTimes(1);

    fireEvent.change(
      screen.getByPlaceholderText("settings.browsePlaceholderApp"),
      { target: { value: "/app/new" } },
    );
    expect(settingsMock.updateAppConfigDir).toHaveBeenCalledWith("/app/new");

    fireEvent.click(screen.getByText("settings.tabAdvanced"));
    fireEvent.click(screen.getByText("settings.advanced.configDir.title"));

    fireEvent.click(screen.getByText("browse-directory"));
    expect(settingsMock.browseDirectory).toHaveBeenCalledWith("claude");

    fireEvent.click(screen.getByText("reset-directory"));
    expect(settingsMock.resetDirectory).toHaveBeenCalledWith("claude");

    fireEvent.click(screen.getByText("change-directory"));
    expect(settingsMock.updateDirectory).toHaveBeenCalledWith(
      "codex",
      "/new/path",
    );
  });

  it("keeps skills groups in general tab and removes global proxy from advanced tab", () => {
    renderSettingsPage();

    expect(screen.getByText("settings.appConfigDir")).toBeInTheDocument();
    expect(screen.getByText("settings.skillStorage.title")).toBeInTheDocument();
    expect(
      Boolean(
        screen
          .getByText("settings.appConfigDir")
          .compareDocumentPosition(
            screen.getByText("settings.skillStorage.title"),
          ) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
    expect(tMock).toHaveBeenCalledWith("settings.skillStorage.mskillsHint", {
      path: "/app-config/skills/",
    });
    expect(screen.getByText("settings.skillSync.title")).toBeInTheDocument();
    expect(
      screen.getByText("settings.skillUsageWeekMode.title"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("settings.advanced.globalProxy.title"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("settings.tabAdvanced"));
    expect(
      screen.queryByText("settings.advanced.globalProxy.title"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("settings.advanced.configDir.title"),
    ).toBeInTheDocument();
  });

  it("shows inline migration confirmation when switching skill storage with installed skills", async () => {
    server.use(
      http.post("http://tauri.local/get_installed_skills", () =>
        HttpResponse.json([{ id: "skill-1", name: "Demo Skill" }]),
      ),
    );
    renderSettingsPage();

    expect(
      await screen.findByText("settings.skillStorage.migratesBadge"),
    ).toBeInTheDocument();

    const unifiedBtn = screen.getByRole("button", {
      name: "settings.skillStorage.unified",
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.click(unifiedBtn);
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "common.cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
  });

  it("allows selecting all visible apps from app visibility header", async () => {
    const autoSaveSettings = vi.fn().mockResolvedValue(undefined);
    settingsMock = createSettingsMock({
      autoSaveSettings,
      settings: {
        ...createSettingsMock().settings,
        visibleApps: {
          claude: false,
          "claude-desktop": true,
          codex: false,
        },
      },
    });

    renderSettingsPage();

    const selectAllBtn = screen.getByRole("button", {
      name: "settings.appVisibility.selectAll",
    });
    expect(selectAllBtn).not.toBeDisabled();
    fireEvent.click(selectAllBtn);

    await waitFor(() =>
      expect(autoSaveSettings).toHaveBeenCalledWith({
        visibleApps: {
          claude: true,
          "claude-desktop": true,
          codex: true,
          gemini: true,
          antigravity: true,
          grokbuild: true,
          opencode: true,
          openclaw: true,
          hermes: true,
          pi: true,
          dsh: true,
          mcode: true,
        },
      }),
    );

    settingsMock = createSettingsMock({
      settings: {
        ...createSettingsMock().settings,
        visibleApps: undefined,
      },
    });
    renderSettingsPage();
    const disabledBtns = screen.getAllByRole("button", {
      name: "settings.appVisibility.selectAll",
    });
    expect(disabledBtns.at(-1)).toBeDisabled();
  });

  it("prompts confirmation and passes migrate flag when appConfigDir changed", async () => {
    const saveSettings = vi.fn().mockResolvedValue({ requiresRestart: true });
    settingsMock = createSettingsMock({
      appConfigDir: "/new/app-config",
      appConfigDirChanged: true,
      currentActiveAppConfigDir: "/old/app-config",
      resolvedDirs: {
        ...createSettingsMock().resolvedDirs,
        appConfig: "/new/app-config",
      },
      saveSettings,
    });

    renderSettingsPage();

    fireEvent.click(screen.getByRole("button", { name: "common.save" }));
    expect(saveSettings).not.toHaveBeenCalled();
    expect(
      screen.getByText("settings.appConfigDirConfirm.title"),
    ).toBeInTheDocument();

    const checkbox = screen.getByRole("checkbox") as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);

    fireEvent.click(
      screen.getByRole("button", {
        name: "settings.appConfigDirConfirm.confirmSwitchOnly",
      }),
    );

    await waitFor(() =>
      expect(saveSettings).toHaveBeenCalledWith(undefined, {
        silent: false,
        migrateAppConfigDir: false,
      }),
    );
  });
});
