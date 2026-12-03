import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Undo2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { ProviderIcon } from "@/components/ProviderIcon";
import { SettingsRow } from "@/components/settings/SettingsSection";
import type { SettingsFormState } from "@/hooks/useSettings";
import type { VisibleApps } from "@/types";
import type { AppId } from "@/lib/api";
import { DEFAULT_VISIBLE_APPS } from "@/config/appConfig";

interface AppVisibilitySettingsProps {
  settings: SettingsFormState;
  onChange: (updates: Partial<SettingsFormState>) => void;
}

const APP_CONFIG: Array<{
  id: AppId;
  icon: string;
  nameKey: string;
}> = [
  { id: "claude", icon: "claude", nameKey: "apps.claudeCode" },
  {
    id: "claude-desktop",
    icon: "claude",
    nameKey: "apps.claudeDesktop",
  },
  { id: "codex", icon: "codex", nameKey: "apps.codex" },
  { id: "gemini", icon: "gemini", nameKey: "apps.gemini" },
  { id: "antigravity", icon: "antigravity", nameKey: "apps.antigravity" },
  { id: "grokbuild", icon: "grok", nameKey: "apps.grokbuild" },
  { id: "opencode", icon: "opencode", nameKey: "apps.opencode" },
  { id: "openclaw", icon: "openclaw", nameKey: "apps.openclaw" },
  { id: "hermes", icon: "hermes", nameKey: "apps.hermes" },
  { id: "pi", icon: "pi", nameKey: "apps.pi" },
  { id: "dsh", icon: "deepseek", nameKey: "apps.dsh" },
  { id: "mcode", icon: "minimax", nameKey: "apps.mcode" },
];

export function AppVisibilitySettings({
  settings,
  onChange,
}: AppVisibilitySettingsProps) {
  const { t } = useTranslation();
  const [history, setHistory] = useState<VisibleApps[]>([]);

  const visibleApps: VisibleApps = settings.visibleApps ?? DEFAULT_VISIBLE_APPS;
  const visibleCount = APP_CONFIG.filter(
    (app) => visibleApps[app.id] ?? DEFAULT_VISIBLE_APPS[app.id] ?? true,
  ).length;

  const allSelected = visibleCount === APP_CONFIG.length;
  const canDeselectAll = visibleCount > 1;
  const canUndo = history.length > 0;

  const commitVisibleApps = (nextVisibleApps: VisibleApps) => {
    setHistory((prev) => [...prev.slice(-19), { ...visibleApps }]);
    onChange({ visibleApps: nextVisibleApps });
  };

  const handleSelectAll = () => {
    if (allSelected) return;

    const nextVisibleApps: VisibleApps = { ...visibleApps };
    for (const app of APP_CONFIG) {
      nextVisibleApps[app.id] = true;
    }

    commitVisibleApps(nextVisibleApps);
  };

  const handleDeselectAll = () => {
    if (!canDeselectAll) return;

    // Preserve the first currently visible app so at least one app stays enabled.
    const keptAppId =
      APP_CONFIG.find(
        (app) => visibleApps[app.id] ?? DEFAULT_VISIBLE_APPS[app.id] ?? true,
      )?.id ?? APP_CONFIG[0].id;

    const nextVisibleApps: VisibleApps = { ...visibleApps };
    for (const app of APP_CONFIG) {
      nextVisibleApps[app.id] = app.id === keptAppId;
    }

    commitVisibleApps(nextVisibleApps);
  };

  const handleUndo = () => {
    if (history.length === 0) return;

    const previous = history[history.length - 1];
    setHistory((prev) => prev.slice(0, -1));
    onChange({ visibleApps: previous });
  };

  const handleToggle = (appId: AppId) => {
    const isCurrentlyVisible =
      visibleApps[appId] ?? DEFAULT_VISIBLE_APPS[appId] ?? true;
    // Prevent disabling the last visible app
    if (isCurrentlyVisible && visibleCount <= 1) return;

    commitVisibleApps({
      ...visibleApps,
      [appId]: !isCurrentlyVisible,
    });
  };

  return (
    <>
      <SettingsRow
        layout="stacked"
        title={t("settings.appVisibility.title")}
        description={t("settings.appVisibility.description")}
        action={
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center rounded-full border border-border/80 bg-secondary px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
              {t("settings.appVisibility.selectedCount", {
                selected: visibleCount,
                total: APP_CONFIG.length,
                defaultValue: "已选 {{selected}} / {{total}}",
              })}
            </span>
            {canUndo && (
              <button
                type="button"
                onClick={handleUndo}
                className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-background px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Undo2 className="h-3 w-3" />
                {t("settings.appVisibility.undo", {
                  defaultValue: "撤回",
                })}
              </button>
            )}
            <button
              type="button"
              onClick={allSelected ? handleDeselectAll : handleSelectAll}
              disabled={allSelected ? !canDeselectAll : false}
              className="inline-flex items-center rounded-full border border-border/80 bg-background px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-border/80 disabled:hover:bg-background disabled:hover:text-foreground"
            >
              {allSelected
                ? t("settings.appVisibility.deselectAll", {
                    defaultValue: "取消全选",
                  })
                : t("settings.appVisibility.selectAll", {
                    defaultValue: "全选",
                  })}
            </button>
          </div>
        }
      >
        <div className="flex flex-wrap gap-1.5">
          {APP_CONFIG.map((app) => {
            const isVisible =
              visibleApps[app.id] ?? DEFAULT_VISIBLE_APPS[app.id] ?? true;
            const isDisabled = isVisible && visibleCount <= 1;
            const name = t(app.nameKey);

            return (
              <button
                key={app.id}
                type="button"
                aria-pressed={isVisible}
                disabled={isDisabled}
                onClick={() => handleToggle(app.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-65",
                  isVisible
                    ? "border-primary/45 bg-primary/10 text-foreground hover:border-primary/65"
                    : "border-border bg-transparent text-muted-foreground hover:border-primary/35 hover:text-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
                    isVisible
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-muted-foreground/45 bg-transparent",
                  )}
                >
                  {isVisible ? (
                    <Check className="h-2.5 w-2.5 stroke-[3]" />
                  ) : null}
                </span>
                <ProviderIcon icon={app.icon} name={name} size={14} />
                <span>{name}</span>
              </button>
            );
          })}
        </div>
      </SettingsRow>

      <SettingsRow
        title={t("settings.appVisibility.skillsFollowVisibleApps")}
        description={t(
          "settings.appVisibility.skillsFollowVisibleAppsDescription",
        )}
        action={
          <Switch
            checked={settings.skillsFollowVisibleApps ?? false}
            onCheckedChange={(value) =>
              onChange({ skillsFollowVisibleApps: value })
            }
            aria-label={t("settings.appVisibility.skillsFollowVisibleApps")}
          />
        }
      />
    </>
  );
}
