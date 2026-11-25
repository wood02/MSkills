import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SettingsRow } from "@/components/settings/SettingsSection";
import type { SettingsFormState } from "@/hooks/useSettings";

export interface McpSettingsProps {
  settings: SettingsFormState;
  onChange: (updates: Partial<SettingsFormState>) => void;
}

const DEFAULT_PROBE_TIMEOUT_SECS = 20;

const TIMEOUT_OPTIONS = [
  { value: "10", labelKey: "settings.mcp.probeTimeout.options.10s" },
  { value: "20", labelKey: "settings.mcp.probeTimeout.options.20s" },
  { value: "30", labelKey: "settings.mcp.probeTimeout.options.30s" },
  { value: "60", labelKey: "settings.mcp.probeTimeout.options.60s" },
  { value: "90", labelKey: "settings.mcp.probeTimeout.options.90s" },
] as const;

export function McpSettings({ settings, onChange }: McpSettingsProps) {
  const { t } = useTranslation();

  const timeoutValue = String(
    settings.mcpProbeTimeoutSecs ?? DEFAULT_PROBE_TIMEOUT_SECS,
  );

  return (
    <>
      <SettingsRow
        title={t("settings.mcp.autoProbeRemote.title")}
        description={t("settings.mcp.autoProbeRemote.description")}
        action={
          <Switch
            checked={settings.mcpAutoProbeRemote ?? true}
            onCheckedChange={(checked) =>
              onChange({ mcpAutoProbeRemote: checked })
            }
            aria-label={t("settings.mcp.autoProbeRemote.title")}
          />
        }
      />

      <SettingsRow
        title={t("settings.mcp.probeTimeout.title")}
        description={t("settings.mcp.probeTimeout.description")}
        action={
          <Select
            value={timeoutValue}
            onValueChange={(next) => {
              const secs = Number(next);
              onChange({
                mcpProbeTimeoutSecs:
                  secs === DEFAULT_PROBE_TIMEOUT_SECS ? undefined : secs,
              });
            }}
          >
            <SelectTrigger
              className="w-[152px]"
              aria-label={t("settings.mcp.probeTimeout.title")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="min-w-[152px]">
              {TIMEOUT_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {t(option.labelKey)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
    </>
  );
}
