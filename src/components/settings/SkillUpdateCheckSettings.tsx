import { useTranslation } from "react-i18next";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SettingsRow } from "@/components/settings/SettingsSection";
import type { SkillUpdateCheckInterval } from "@/types";

export interface SkillUpdateCheckSettingsProps {
  value: SkillUpdateCheckInterval;
  onChange: (value: SkillUpdateCheckInterval) => void;
}

const INTERVAL_OPTIONS: Array<{
  value: SkillUpdateCheckInterval;
  labelKey: string;
}> = [
  { value: "off", labelKey: "settings.skillUpdateCheck.options.off" },
  { value: "startup", labelKey: "settings.skillUpdateCheck.options.startup" },
  { value: "1h", labelKey: "settings.skillUpdateCheck.options.1h" },
  { value: "3h", labelKey: "settings.skillUpdateCheck.options.3h" },
  { value: "6h", labelKey: "settings.skillUpdateCheck.options.6h" },
  { value: "12h", labelKey: "settings.skillUpdateCheck.options.12h" },
  { value: "24h", labelKey: "settings.skillUpdateCheck.options.24h" },
  { value: "7d", labelKey: "settings.skillUpdateCheck.options.7d" },
];

export function SkillUpdateCheckSettings({
  value,
  onChange,
}: SkillUpdateCheckSettingsProps) {
  const { t } = useTranslation();

  return (
    <SettingsRow
      title={t("settings.skillUpdateCheck.title")}
      description={t("settings.skillUpdateCheck.description")}
      action={
        <Select
          value={value}
          onValueChange={(next) => onChange(next as SkillUpdateCheckInterval)}
        >
          <SelectTrigger
            className="w-[152px]"
            aria-label={t("settings.skillUpdateCheck.title")}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="min-w-[152px]">
            {INTERVAL_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {t(option.labelKey)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    />
  );
}
