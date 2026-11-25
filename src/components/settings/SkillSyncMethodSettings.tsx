import { useTranslation } from "react-i18next";
import {
  SegmentedControl,
  SettingsRow,
} from "@/components/settings/SettingsSection";
import type { SkillSyncMethod } from "@/types";

export interface SkillSyncMethodSettingsProps {
  value: SkillSyncMethod;
  onChange: (value: SkillSyncMethod) => void;
}

type DisplaySyncMethod = "symlink" | "copy";

export function SkillSyncMethodSettings({
  value,
  onChange,
}: SkillSyncMethodSettingsProps) {
  const { t } = useTranslation();
  // Handle default values: undefined or "auto" defaults to symlink display
  const displayValue: DisplaySyncMethod = value === "copy" ? "copy" : "symlink";

  return (
    <SettingsRow
      title={t("settings.skillSync.title")}
      description={
        displayValue === "symlink"
          ? t("settings.skillSync.symlinkHint")
          : t("settings.skillSync.description")
      }
      action={
        <SegmentedControl<DisplaySyncMethod>
          value={displayValue}
          onChange={onChange}
          ariaLabel={t("settings.skillSync.title")}
          options={[
            { value: "symlink", label: t("settings.skillSync.symlink") },
            { value: "copy", label: t("settings.skillSync.copy") },
          ]}
        />
      }
    />
  );
}
