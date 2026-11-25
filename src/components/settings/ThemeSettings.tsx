import { Monitor, Moon, Sun } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useTheme } from "@/components/theme-provider";
import {
  SegmentedControl,
  SettingsRow,
} from "@/components/settings/SettingsSection";

type ThemeOption = "light" | "dark" | "system";

export function ThemeSettings() {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const activeTheme: ThemeOption =
    theme === "light" || theme === "dark" ? theme : "system";

  return (
    <SettingsRow
      title={t("settings.theme")}
      description={t("settings.themeHint")}
      action={
        <SegmentedControl<ThemeOption>
          value={activeTheme}
          onChange={(next) => setTheme(next)}
          ariaLabel={t("settings.theme")}
          options={[
            {
              value: "light",
              label: t("settings.themeLight"),
              icon: <Sun className="h-3.5 w-3.5" />,
            },
            {
              value: "dark",
              label: t("settings.themeDark"),
              icon: <Moon className="h-3.5 w-3.5" />,
            },
            {
              value: "system",
              label: t("settings.themeSystem"),
              icon: <Monitor className="h-3.5 w-3.5" />,
            },
          ]}
        />
      }
    />
  );
}
