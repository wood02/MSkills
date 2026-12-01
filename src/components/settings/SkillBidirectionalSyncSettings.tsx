import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { SettingsRow } from "@/components/settings/SettingsSection";
import { useSetSkillRouterBidirectionalSyncMutation } from "@/lib/query/skillRoutes";

export interface SkillBidirectionalSyncSettingsProps {
  value: boolean;
  onUpdated: (enabled: boolean) => void;
}

export function SkillBidirectionalSyncSettings({
  value,
  onUpdated,
}: SkillBidirectionalSyncSettingsProps) {
  const { t } = useTranslation();
  const mutation = useSetSkillRouterBidirectionalSyncMutation();

  const handleToggle = async (checked: boolean) => {
    try {
      const snapshot = await mutation.mutateAsync(checked);
      onUpdated(snapshot.bidirectionalSync);
    } catch {
      // 错误提示由 mutation onError 统一弹出
    }
  };

  return (
    <SettingsRow
      title={t("settings.skillRouterBidirectionalSync.title")}
      description={t("settings.skillRouterBidirectionalSync.description")}
      action={
        <Switch
          checked={value}
          disabled={mutation.isPending}
          onCheckedChange={(checked) => {
            void handleToggle(checked);
          }}
          aria-label={t("settings.skillRouterBidirectionalSync.title")}
        />
      }
    />
  );
}
