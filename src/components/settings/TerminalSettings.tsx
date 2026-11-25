import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SettingsRow } from "@/components/settings/SettingsSection";
import { settingsApi } from "@/lib/api";
import { isMac, isWindows, isLinux } from "@/lib/platform";

// Terminal options per platform
const MACOS_TERMINALS = [
  { value: "terminal", labelKey: "settings.terminal.options.macos.terminal" },
  { value: "iterm2", labelKey: "settings.terminal.options.macos.iterm2" },
  { value: "alacritty", labelKey: "settings.terminal.options.macos.alacritty" },
  { value: "kitty", labelKey: "settings.terminal.options.macos.kitty" },
  { value: "ghostty", labelKey: "settings.terminal.options.macos.ghostty" },
  { value: "otty", labelKey: "settings.terminal.options.macos.otty" },
  { value: "wezterm", labelKey: "settings.terminal.options.macos.wezterm" },
  { value: "kaku", labelKey: "settings.terminal.options.macos.kaku" },
  { value: "warp", labelKey: "settings.terminal.options.macos.warp" },
  { value: "netcatty", labelKey: "settings.terminal.options.macos.netcatty" },
] as const;

const WINDOWS_TERMINALS = [
  { value: "cmd", labelKey: "settings.terminal.options.windows.cmd" },
  {
    value: "powershell",
    labelKey: "settings.terminal.options.windows.powershell",
  },
  { value: "wt", labelKey: "settings.terminal.options.windows.wt" },
  { value: "netcatty", labelKey: "settings.terminal.options.windows.netcatty" },
] as const;

const LINUX_TERMINALS = [
  {
    value: "gnome-terminal",
    labelKey: "settings.terminal.options.linux.gnomeTerminal",
  },
  { value: "konsole", labelKey: "settings.terminal.options.linux.konsole" },
  {
    value: "xfce4-terminal",
    labelKey: "settings.terminal.options.linux.xfce4Terminal",
  },
  { value: "alacritty", labelKey: "settings.terminal.options.linux.alacritty" },
  { value: "kitty", labelKey: "settings.terminal.options.linux.kitty" },
  { value: "ghostty", labelKey: "settings.terminal.options.linux.ghostty" },
  { value: "netcatty", labelKey: "settings.terminal.options.linux.netcatty" },
] as const;

function getTerminalOptions() {
  if (isMac()) return MACOS_TERMINALS;
  if (isWindows()) return WINDOWS_TERMINALS;
  if (isLinux()) return LINUX_TERMINALS;
  return MACOS_TERMINALS;
}

function getDefaultTerminal(): string {
  if (isMac()) return "terminal";
  if (isWindows()) return "cmd";
  if (isLinux()) return "gnome-terminal";
  return "terminal";
}

export interface TerminalSettingsProps {
  value?: string;
  onChange: (value: string) => void;
}

export function TerminalSettings({ value, onChange }: TerminalSettingsProps) {
  const { t } = useTranslation();
  const terminals = getTerminalOptions();
  const currentValue = value || getDefaultTerminal();
  const [installedSet, setInstalledSet] = useState<Set<string> | null>(null);

  useEffect(() => {
    let active = true;
    if (typeof settingsApi.detectInstalledTerminals !== "function") {
      return;
    }
    settingsApi
      .detectInstalledTerminals()
      .then((list) => {
        if (active && Array.isArray(list)) {
          setInstalledSet(new Set(list));
        }
      })
      .catch(() => {
        // 忽略检测失败，按静态列表展示
      });
    return () => {
      active = false;
    };
  }, []);

  const orderedTerminals = useMemo(() => {
    if (!installedSet || installedSet.size === 0) return [...terminals];
    const installed = terminals.filter((item) => installedSet.has(item.value));
    const others = terminals.filter((item) => !installedSet.has(item.value));
    return [...installed, ...others];
  }, [installedSet, terminals]);

  const isSelectedUnavailable =
    installedSet !== null &&
    installedSet.size > 0 &&
    !installedSet.has(currentValue);

  return (
    <SettingsRow
      title={t("settings.terminal.title")}
      description={
        isSelectedUnavailable ? (
          <>
            <span>{t("settings.terminal.description")}</span>
            {" · "}
            <span className="text-amber-600 dark:text-amber-400">
              {t("settings.terminal.notInstalledFallback")}
            </span>
          </>
        ) : (
          `${t("settings.terminal.description")} · ${t("settings.terminal.fallbackHint")}`
        )
      }
      action={
        <Select value={currentValue} onValueChange={onChange}>
          <SelectTrigger
            className="w-[200px]"
            aria-label={t("settings.terminal.title")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {orderedTerminals.map((terminal) => {
              const isInstalled = installedSet?.has(terminal.value) ?? false;
              const showUninstalledDim =
                installedSet !== null && installedSet.size > 0 && !isInstalled;
              return (
                <SelectItem key={terminal.value} value={terminal.value}>
                  <span className="inline-flex items-center gap-2">
                    <span
                      className={
                        showUninstalledDim ? "text-muted-foreground" : undefined
                      }
                    >
                      {t(terminal.labelKey)}
                    </span>
                    {isInstalled ? (
                      <span className="rounded-full bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                        {t("settings.terminal.installedBadge")}
                      </span>
                    ) : null}
                  </span>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      }
    />
  );
}
