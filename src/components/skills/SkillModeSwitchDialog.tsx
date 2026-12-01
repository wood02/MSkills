import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  BookmarkCheck,
  GitFork,
  Loader2,
  Route,
  ShieldCheck,
  Undo2,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SKILLS_APP_IDS } from "@/config/appConfig";
import type {
  SkillDeliveryMode,
  SkillRouterStateSnapshot,
} from "@/lib/api/skillRoutes";
import type { AppId } from "@/lib/api/types";
import type { VisibleApps } from "@/types";

interface SkillModeSwitchDialogProps {
  open: boolean;
  targetMode: SkillDeliveryMode | null;
  routerState?: SkillRouterStateSnapshot;
  visibleApps?: VisibleApps;
  isSubmitting?: boolean;
  onConfirm: (syncFromMain: boolean) => void;
  onCancel: () => void;
}

export const SkillModeSwitchDialog: React.FC<SkillModeSwitchDialogProps> = ({
  open,
  targetMode,
  routerState,
  visibleApps,
  isSubmitting = false,
  onConfirm,
  onCancel,
}) => {
  const { t } = useTranslation();
  const [syncFromMain, setSyncFromMain] = useState(true);

  const supportedAppIds = useMemo(() => {
    const supportedSet = new Set<AppId>(
      routerState?.supportedFoldApps ??
        SKILLS_APP_IDS.filter((app) => app !== "pi"),
    );
    return SKILLS_APP_IDS.filter((app) => {
      if (!supportedSet.has(app)) return false;
      if (!visibleApps) return true;
      return app === "claude"
        ? Boolean(visibleApps.claude || visibleApps["claude-desktop"])
        : Boolean(visibleApps[app]);
    });
  }, [routerState?.supportedFoldApps, visibleApps]);

  const totalFoldEnabledCount = useMemo(() => {
    const foldApps = routerState?.foldApps ?? {};
    let total = 0;
    for (const apps of Object.values(foldApps)) {
      for (const app of supportedAppIds) {
        if (apps?.[app]) total += 1;
      }
    }
    return total;
  }, [routerState?.foldApps, supportedAppIds]);

  const currentMode: SkillDeliveryMode = routerState?.deliveryMode ?? "main";
  const isToRouter = targetMode === "router";
  const isToHybrid = targetMode === "hybrid";
  const isToRouterManaged = isToRouter || isToHybrid;

  const showSyncCheckbox =
    isToRouterManaged &&
    !routerState?.bidirectionalSync &&
    totalFoldEnabledCount === 0;

  useEffect(() => {
    if (open) {
      setSyncFromMain(true);
    }
  }, [open, targetMode]);

  const renderDiagramBody = (mode: SkillDeliveryMode, isTarget: boolean) => {
    if (mode === "router") {
      return (
        <div
          className={
            isTarget
              ? "font-mono text-[11px] leading-[1.7] text-foreground"
              : "font-mono text-[11px] leading-[1.7] text-muted-foreground"
          }
        >
          <div
            className={
              isTarget ? "text-muted-foreground" : "text-foreground/75"
            }
          >
            skills/
          </div>
          <div className={isTarget ? "pl-1.5 font-semibold" : "pl-2"}>
            └─ mskills-router/
          </div>
          <div className="pl-3.5 flex items-center justify-between gap-1.5">
            <span className="whitespace-nowrap">├─ SKILL.md</span>
            {isTarget && (
              <span className="font-sans text-[10px] font-semibold rounded bg-foreground text-background px-1.5 py-0.5 whitespace-nowrap shrink-0">
                {t("skills.routing.switchDiagramIndexNote")}
              </span>
            )}
          </div>
          <div className="pl-3.5 flex items-center justify-between gap-1.5 text-muted-foreground">
            <span className="whitespace-nowrap">└─ .skills/</span>
            {isTarget && (
              <span className="font-sans text-[10px] rounded bg-muted px-1.5 py-0.5 whitespace-nowrap shrink-0">
                {t("skills.routing.switchDiagramOnDemandNote")}
              </span>
            )}
          </div>
        </div>
      );
    }

    if (mode === "hybrid") {
      return (
        <div
          className={
            isTarget
              ? "font-mono text-[11px] leading-[1.7] text-foreground"
              : "font-mono text-[11px] leading-[1.7] text-muted-foreground"
          }
        >
          <div
            className={
              isTarget ? "text-muted-foreground" : "text-foreground/75"
            }
          >
            skills/
          </div>
          <div className="pl-1.5 flex items-center justify-between gap-1.5">
            <span
              className={
                isTarget
                  ? "whitespace-nowrap font-semibold"
                  : "whitespace-nowrap"
              }
            >
              ├─ pinned-skill/
            </span>
            {isTarget && (
              <span className="font-sans text-[10px] font-semibold rounded bg-foreground text-background px-1.5 py-0.5 whitespace-nowrap shrink-0">
                {t("skills.routing.switchDiagramPinnedNote")}
              </span>
            )}
          </div>
          <div className="pl-1.5 flex items-center justify-between gap-1.5 text-muted-foreground">
            <span className="whitespace-nowrap">└─ mskills-router/</span>
            {isTarget && (
              <span className="font-sans text-[10px] rounded bg-muted px-1.5 py-0.5 whitespace-nowrap shrink-0">
                {t("skills.routing.switchDiagramRestFoldNote")}
              </span>
            )}
          </div>
        </div>
      );
    }

    return (
      <div
        className={
          isTarget
            ? "font-mono text-[11px] leading-[1.7] text-foreground"
            : "font-mono text-[11px] leading-[1.7] text-muted-foreground"
        }
      >
        <div
          className={isTarget ? "text-muted-foreground" : "text-foreground/75"}
        >
          skills/
        </div>
        <div className="pl-2">├─ skill-a/</div>
        <div className="pl-2">├─ skill-b/</div>
        <div className="pl-2 flex items-center justify-between gap-1.5">
          <span className="whitespace-nowrap">└─ ...</span>
          <span
            className={
              isTarget
                ? "font-sans text-[10px] font-medium rounded bg-foreground text-background px-1.5 py-0.5 whitespace-nowrap shrink-0"
                : "font-sans text-[10px] rounded bg-muted px-1.5 py-0.5 text-muted-foreground whitespace-nowrap shrink-0"
            }
          >
            {isTarget
              ? t("skills.routing.switchDiagramRestoreNote")
              : t("skills.routing.switchDiagramFlatNote")}
          </span>
        </div>
      </div>
    );
  };

  const beforeLabel =
    currentMode === "router"
      ? t("skills.routing.switchDiagramBeforeFold")
      : currentMode === "hybrid"
        ? t("skills.routing.modeHybridLabel")
        : t("skills.routing.switchDiagramBeforeFlat");

  const afterLabel = isToRouter
    ? t("skills.routing.switchDiagramAfterFold")
    : isToHybrid
      ? t("skills.routing.switchDiagramAfterHybrid")
      : t("skills.routing.switchDiagramAfterFlat");

  const titleText = isToRouter
    ? t("skills.routing.switchToRouterTitle")
    : isToHybrid
      ? t("skills.routing.switchToHybridTitle")
      : t("skills.routing.switchToMainTitle");

  const subtitleText = isToRouter
    ? t("skills.routing.switchToRouterSubtitle")
    : isToHybrid
      ? t("skills.routing.switchToHybridSubtitle")
      : t("skills.routing.switchToMainSubtitle");

  const impact1Text = isToRouter
    ? t("skills.routing.switchToRouterImpact1")
    : isToHybrid
      ? t("skills.routing.switchToHybridImpact1")
      : t("skills.routing.switchToMainImpact1");

  const impact2Text = isToRouter
    ? t("skills.routing.switchToRouterImpact2")
    : isToHybrid
      ? t("skills.routing.switchToHybridImpact2")
      : t("skills.routing.switchToMainImpact2");

  const confirmText = isToRouter
    ? t("skills.routing.confirmSwitchToRouter")
    : isToHybrid
      ? t("skills.routing.confirmSwitchToHybrid")
      : t("skills.routing.confirmSwitchToMain");

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isSubmitting) {
          onCancel();
        }
      }}
    >
      <DialogContent
        className="max-w-[540px] p-0 overflow-hidden"
        zIndex="alert"
      >
        <DialogHeader className="px-5 pt-5 pb-3 border-b-0 bg-transparent space-y-0">
          <div className="flex items-start gap-3">
            <div
              className={
                isToRouterManaged
                  ? "h-9 w-9 shrink-0 rounded-xl bg-foreground text-background flex items-center justify-center shadow-xs"
                  : "h-9 w-9 shrink-0 rounded-xl bg-muted text-foreground border border-border flex items-center justify-center"
              }
            >
              {isToRouter ? (
                <Route className="h-4 w-4" />
              ) : isToHybrid ? (
                <GitFork className="h-4 w-4" />
              ) : (
                <Undo2 className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold leading-snug text-foreground">
                {titleText}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground mt-1">
                {subtitleText}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="px-5 pb-4 space-y-3">
          {/* Before → After visual structure comparison */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
            {/* Before card */}
            <div className="rounded-xl border border-border bg-muted/35 p-2.5 flex flex-col justify-between min-w-0">
              <div className="text-[11px] font-medium text-muted-foreground mb-1.5 truncate">
                {beforeLabel}
              </div>
              {renderDiagramBody(currentMode, false)}
            </div>

            <div className="flex items-center justify-center px-0.5">
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
            </div>

            {/* After card */}
            <div className="rounded-xl border border-foreground/25 bg-foreground/[0.03] p-2.5 flex flex-col justify-between min-w-0">
              <div className="text-[11px] font-semibold text-foreground mb-1.5 truncate">
                {afterLabel}
              </div>
              {renderDiagramBody(targetMode ?? "main", true)}
            </div>
          </div>

          {/* Concise guarantees */}
          <div className="rounded-xl border border-border bg-muted/30 px-3 py-2.5 space-y-1.5 text-xs text-muted-foreground">
            <div className="flex items-start gap-2">
              <BookmarkCheck className="h-3.5 w-3.5 shrink-0 text-foreground mt-0.5" />
              <span>{impact1Text}</span>
            </div>
            <div className="flex items-start gap-2">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-foreground mt-0.5" />
              <span>{impact2Text}</span>
            </div>
          </div>

          {showSyncCheckbox && (
            <label className="flex cursor-pointer select-none items-center gap-2.5 rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-xs text-foreground">
              <Checkbox
                checked={syncFromMain}
                disabled={isSubmitting}
                onCheckedChange={(value) => setSyncFromMain(value === true)}
              />
              <span>{t("skills.routing.syncMainAsInitialLabel")}</span>
            </label>
          )}
        </div>

        <DialogFooter className="border-t border-border bg-muted/30 px-5 py-3 flex gap-2 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={isSubmitting}
            onClick={() => onConfirm(showSyncCheckbox ? syncFromMain : false)}
            className="bg-foreground text-background hover:bg-foreground/90 gap-1.5"
          >
            {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {confirmText}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
