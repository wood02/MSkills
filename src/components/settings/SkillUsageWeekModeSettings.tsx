import { useTranslation } from "react-i18next";
import {
  SegmentedControl,
  SettingsRow,
} from "@/components/settings/SettingsSection";
import type { SkillUsageWeekMode } from "@/types";

export interface SkillUsageWeekModeSettingsProps {
  value: SkillUsageWeekMode;
  onChange: (value: SkillUsageWeekMode) => void;
}

export function SkillUsageWeekModeSettings({
  value,
  onChange,
}: SkillUsageWeekModeSettingsProps) {
  const { t } = useTranslation();
  const displayValue: SkillUsageWeekMode =
    value === "calendar_week" ? "calendar_week" : "rolling_7d";

  return (
    <SettingsRow
      title={t("settings.skillUsageWeekMode.title")}
      description={t(
        displayValue === "calendar_week"
          ? "settings.skillUsageWeekMode.calendarWeekHint"
          : "settings.skillUsageWeekMode.rolling7dHint",
      )}
      action={
        <SegmentedControl<SkillUsageWeekMode>
          value={displayValue}
          onChange={onChange}
          ariaLabel={t("settings.skillUsageWeekMode.title")}
          options={[
            {
              value: "rolling_7d",
              label: t("settings.skillUsageWeekMode.rolling7d"),
            },
            {
              value: "calendar_week",
              label: t("settings.skillUsageWeekMode.calendarWeek"),
            },
          ]}
        />
      }
    />
  );
}
