import { useTranslation } from "react-i18next";
import {
  SegmentedControl,
  SettingsRow,
} from "@/components/settings/SettingsSection";

type LanguageOption = "zh" | "zh-TW" | "en" | "ja";

interface LanguageSettingsProps {
  value: LanguageOption;
  onChange: (value: LanguageOption) => void;
}

export function LanguageSettings({ value, onChange }: LanguageSettingsProps) {
  const { t } = useTranslation();

  return (
    <SettingsRow
      title={t("settings.language")}
      description={t("settings.languageHint")}
      action={
        <SegmentedControl<LanguageOption>
          value={value}
          onChange={onChange}
          ariaLabel={t("settings.language")}
          options={[
            { value: "zh", label: t("settings.languageOptionChinese") },
            {
              value: "zh-TW",
              label: t("settings.languageOptionTraditionalChinese"),
            },
            { value: "en", label: t("settings.languageOptionEnglish") },
            { value: "ja", label: t("settings.languageOptionJapanese") },
          ]}
        />
      }
    />
  );
}
