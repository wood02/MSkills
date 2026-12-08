import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { SettingsRow } from "@/components/settings/SettingsSection";

export interface SkillFlatModeTreeSettingsProps {
  value: boolean;
  onChange: (enabled: boolean) => void;
}

export function SkillFlatModeTreeSettings({
  value,
  onChange,
}: SkillFlatModeTreeSettingsProps) {
  const { t } = useTranslation();

  return (
    <SettingsRow
      title={t("settings.skillFlatModeTreeView.title")}
      description={t("settings.skillFlatModeTreeView.description")}
      action={
        <Switch
          checked={value}
          onCheckedChange={onChange}
          aria-label={t("settings.skillFlatModeTreeView.title")}
        />
      }
    />
  );
}
