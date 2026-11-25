import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion } from "framer-motion";
import { Book, FolderGit2, History, RotateCcw, Sparkles } from "lucide-react";
import { McpIcon } from "@/components/BrandIcons";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SettingsRow } from "@/components/settings/SettingsSection";
import { isLinux } from "@/lib/platform";
import type { SettingsFormState } from "@/hooks/useSettings";
import type { StartupPage } from "@/types";

interface WindowSettingsProps {
  settings: SettingsFormState;
  onChange: (updates: Partial<SettingsFormState>) => void;
}

const STARTUP_PAGE_OPTIONS: Array<{
  value: StartupPage;
  labelKey: string;
  icon: ReactNode;
}> = [
  {
    value: "last",
    labelKey: "settings.startupPage.options.last",
    icon: <RotateCcw className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />,
  },
  {
    value: "skills",
    labelKey: "settings.startupPage.options.skills",
    icon: <Sparkles className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />,
  },
  {
    value: "projects",
    labelKey: "settings.startupPage.options.projects",
    icon: <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />,
  },
  {
    value: "mcp",
    labelKey: "settings.startupPage.options.mcp",
    icon: <McpIcon size={14} className="shrink-0 text-muted-foreground" />,
  },
  {
    value: "prompts",
    labelKey: "settings.startupPage.options.prompts",
    icon: <Book className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />,
  },
  {
    value: "sessions",
    labelKey: "settings.startupPage.options.sessions",
    icon: <History className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />,
  },
];

export function WindowSettings({ settings, onChange }: WindowSettingsProps) {
  const { t } = useTranslation();

  const currentStartupPage: StartupPage =
    settings.startupPage ?? (settings.openSkillsOnStartup ? "skills" : "last");

  return (
    <>
      <SettingsRow
        title={t("settings.startupPage.title")}
        description={t("settings.startupPage.description")}
        action={
          <Select
            value={currentStartupPage}
            onValueChange={(value) => {
              const next = value as StartupPage;
              onChange({
                startupPage: next,
                openSkillsOnStartup: next === "skills",
              });
            }}
          >
            <SelectTrigger
              className="w-[132px]"
              aria-label={t("settings.startupPage.title")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="min-w-[132px]">
              {STARTUP_PAGE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  <span className="inline-flex items-center gap-2">
                    {option.icon}
                    <span>{t(option.labelKey)}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />

      <SettingsRow
        title={t("settings.autoCheckUpdates.title")}
        description={t("settings.autoCheckUpdates.description")}
        action={
          <Switch
            checked={settings.autoCheckUpdates ?? true}
            onCheckedChange={(value) => onChange({ autoCheckUpdates: value })}
            aria-label={t("settings.autoCheckUpdates.title")}
          />
        }
      />

      <SettingsRow
        title={t("settings.launchOnStartup")}
        description={t("settings.launchOnStartupDescription")}
        action={
          <Switch
            checked={!!settings.launchOnStartup}
            onCheckedChange={(value) =>
              onChange(
                value
                  ? { launchOnStartup: true }
                  : { launchOnStartup: false, silentStartup: false },
              )
            }
            aria-label={t("settings.launchOnStartup")}
          />
        }
      />

      <AnimatePresence initial={false}>
        {settings.launchOnStartup ? (
          <motion.div
            key="silent-startup"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <SettingsRow
              variant="sub"
              title={t("settings.silentStartup")}
              description={t("settings.silentStartupDescription")}
              action={
                <Switch
                  checked={!!settings.silentStartup}
                  onCheckedChange={(value) =>
                    onChange({ silentStartup: value })
                  }
                  aria-label={t("settings.silentStartup")}
                />
              }
            />
          </motion.div>
        ) : null}
      </AnimatePresence>

      <SettingsRow
        title={t("settings.minimizeToTray")}
        titleBadge={
          <span className="inline-flex items-center rounded-full border border-border/80 bg-secondary px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
            {settings.minimizeToTrayOnClose
              ? t("settings.minimizeToTrayBadgeHide")
              : t("settings.minimizeToTrayBadgeQuit")}
          </span>
        }
        description={
          settings.minimizeToTrayOnClose
            ? t("settings.minimizeToTrayEnabledDescription")
            : t("settings.minimizeToTrayDisabledDescription")
        }
        action={
          <Switch
            checked={settings.minimizeToTrayOnClose}
            onCheckedChange={(value) =>
              onChange({ minimizeToTrayOnClose: value })
            }
            aria-label={t("settings.minimizeToTray")}
          />
        }
      />

      {isLinux() ? (
        <SettingsRow
          title={t("settings.useAppWindowControls")}
          description={t("settings.useAppWindowControlsDescription")}
          action={
            <Switch
              checked={!!settings.useAppWindowControls}
              onCheckedChange={(value) =>
                onChange({ useAppWindowControls: value })
              }
              aria-label={t("settings.useAppWindowControls")}
            />
          }
        />
      ) : null}
    </>
  );
}
