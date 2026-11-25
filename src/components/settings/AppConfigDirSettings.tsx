import { FolderOpen, FolderSearch, Loader2, Save, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { SettingsRow } from "@/components/settings/SettingsSection";
import { settingsApi } from "@/lib/api";

interface AppConfigDirSettingsProps {
  value?: string;
  resolvedValue: string;
  isSaving?: boolean;
  onChange: (value?: string) => void;
  onBrowse: () => Promise<void>;
  onReset: () => Promise<void>;
  onSave: () => Promise<void>;
}

export function AppConfigDirSettings({
  value,
  resolvedValue,
  isSaving = false,
  onChange,
  onBrowse,
  onReset,
  onSave,
}: AppConfigDirSettingsProps) {
  const { t } = useTranslation();

  const handleOpenFolder = async () => {
    try {
      await settingsApi.openAppConfigFolder();
    } catch (error) {
      toast.error(
        t("settings.openDirectoryFailed", {
          error: String(error),
        }),
      );
    }
  };

  return (
    <SettingsRow
      layout="stacked"
      title={t("settings.appConfigDir")}
      description={t("settings.appConfigDirDescription")}
    >
      <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
        <Input
          aria-label={t("settings.appConfigDir")}
          value={value ?? resolvedValue ?? ""}
          placeholder={t("settings.browsePlaceholderApp")}
          className="font-mono text-xs flex-1 min-w-[200px]"
          onChange={(event) => onChange(event.target.value)}
        />
        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => void handleOpenFolder()}
            title={t("settings.openDirectory")}
          >
            <FolderOpen className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => void onBrowse()}
            title={t("settings.browseDirectory")}
          >
            <FolderSearch className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => void onReset()}
            title={t("settings.resetDefault")}
          >
            <Undo2 className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void onSave()}
            disabled={isSaving}
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {t("common.save")}
          </Button>
        </div>
      </div>
    </SettingsRow>
  );
}
