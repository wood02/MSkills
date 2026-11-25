import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Loader2 } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  SegmentedControl,
  SettingsRow,
} from "@/components/settings/SettingsSection";
import { skillsApi, type MigrationResult } from "@/lib/api/skills";
import type { SkillStorageLocation } from "@/types";

export interface SkillStorageLocationSettingsProps {
  value: SkillStorageLocation;
  installedCount: number;
  appConfigDir?: string;
  onMigrated: (target: SkillStorageLocation) => void;
}

export function SkillStorageLocationSettings({
  value,
  installedCount,
  appConfigDir,
  onMigrated,
}: SkillStorageLocationSettingsProps) {
  const { t } = useTranslation();
  const [pendingTarget, setPendingTarget] =
    useState<SkillStorageLocation | null>(null);
  const [isMigrating, setIsMigrating] = useState(false);

  const trimmedConfigDir = (appConfigDir ?? "").trim();
  const pathSep = trimmedConfigDir.includes("\\") ? "\\" : "/";
  const normalizedConfigDir = trimmedConfigDir.replace(/[\\/]+$/, "");
  const mskillsSkillsPath = normalizedConfigDir
    ? `${normalizedConfigDir}${pathSep}skills${pathSep}`
    : "~/.mskills/skills/";

  const handleSelect = (target: SkillStorageLocation) => {
    if (target === value || isMigrating) return;
    if (installedCount > 0) {
      setPendingTarget(target);
    } else {
      void doMigrate(target);
    }
  };

  const doMigrate = async (target: SkillStorageLocation) => {
    setIsMigrating(true);
    setPendingTarget(null);
    try {
      const result: MigrationResult = await skillsApi.migrateStorage(target);
      if (result.errors.length > 0) {
        toast.warning(
          t("settings.skillStorage.migrationPartial", {
            migrated: result.migratedCount,
            errors: result.errors.length,
          }),
        );
      } else {
        toast.success(
          t("settings.skillStorage.migrationSuccess", {
            count: result.migratedCount,
          }),
        );
      }
      onMigrated(target);
    } catch (error) {
      toast.error(String(error));
    } finally {
      setIsMigrating(false);
    }
  };

  return (
    <>
      <SettingsRow
        title={t("settings.skillStorage.title")}
        titleBadge={
          installedCount > 0 ? (
            <span className="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
              {t("settings.skillStorage.migratesBadge", {
                defaultValue: "切换将迁移",
              })}
            </span>
          ) : null
        }
        description={
          value === "unified"
            ? t("settings.skillStorage.unifiedHint")
            : t("settings.skillStorage.mskillsHint", {
                path: mskillsSkillsPath,
              })
        }
        action={
          <SegmentedControl<SkillStorageLocation>
            value={value}
            onChange={handleSelect}
            ariaLabel={t("settings.skillStorage.title")}
            options={[
              {
                value: "cc_switch",
                label: t("settings.skillStorage.mskills"),
                disabled: isMigrating,
              },
              {
                value: "unified",
                label: t("settings.skillStorage.unified"),
                disabled: isMigrating,
                className: "font-mono",
                icon:
                  isMigrating && value !== "unified" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : undefined,
              },
            ]}
          />
        }
      />

      <AnimatePresence initial={false}>
        {pendingTarget !== null ? (
          <motion.div
            key="migration-confirm-bar"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden border-t border-amber-500/25 bg-amber-500/10"
          >
            <div
              role="alert"
              className="flex flex-col gap-3 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-center gap-2 text-xs text-foreground">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  {t("settings.skillStorage.confirmMessage", {
                    count: installedCount,
                  })}
                </span>
              </div>
              <div className="flex shrink-0 items-center justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setPendingTarget(null)}
                  disabled={isMigrating}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => pendingTarget && void doMigrate(pendingTarget)}
                  disabled={isMigrating}
                >
                  {isMigrating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  {t("common.confirm")}
                </Button>
              </div>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
