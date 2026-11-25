import React from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpCircle, Loader2, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { InstalledSkill, SkillUpdateInfo } from "@/lib/api/skills";
import { cn } from "@/lib/utils";

interface SkillUpdateNoticeBannerProps {
  updates: SkillUpdateInfo[];
  skills?: InstalledSkill[];
  isUpdatingAll: boolean;
  updateProgress: { current: number; total: number } | null;
  chipsExpanded: boolean;
  onToggleChipsExpanded: () => void;
  onlyUpdatableActive: boolean;
  onToggleOnlyUpdatable: () => void;
  onUpdateAll: () => void;
  onDismiss: () => void;
  onPreviewSkill: (skill: InstalledSkill) => void;
  interactionBlocked: boolean;
}

export const SkillUpdateNoticeBanner: React.FC<
  SkillUpdateNoticeBannerProps
> = ({
  updates,
  skills,
  isUpdatingAll,
  updateProgress,
  chipsExpanded,
  onToggleChipsExpanded,
  onlyUpdatableActive,
  onToggleOnlyUpdatable,
  onUpdateAll,
  onDismiss,
  onPreviewSkill,
  interactionBlocked,
}) => {
  const { t } = useTranslation();
  const visibleUpdateChips = chipsExpanded ? updates : updates.slice(0, 3);
  const hiddenUpdateCount = Math.max(0, updates.length - 3);
  const progressPercent =
    isUpdatingAll && updateProgress && updateProgress.total > 0
      ? Math.min(
          100,
          Math.round((updateProgress.current / updateProgress.total) * 100),
        )
      : 0;

  return (
    <div
      role="region"
      aria-label={t("skills.updateNotice.title", {
        count: updates.length,
      })}
      className="relative flex flex-wrap items-center justify-between gap-3 border-b border-[#ede9e0] bg-[#fdfbf7] px-4 py-2.5 dark:border-[#38332c] dark:bg-[#262421]"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold tabular-nums text-foreground">
          {isUpdatingAll ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600 dark:text-amber-400" />
          ) : (
            <ArrowUpCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
          )}
          <span>
            {isUpdatingAll && updateProgress
              ? t("skills.updateNotice.updatingTitle", updateProgress)
              : t("skills.updateNotice.title", {
                  count: updates.length,
                })}
          </span>
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {visibleUpdateChips.map((update) => {
            const matchedSkill = skills?.find((s) => s.id === update.id);
            return (
              <button
                key={update.id}
                type="button"
                disabled={!matchedSkill || interactionBlocked}
                onClick={() => {
                  if (matchedSkill) onPreviewSkill(matchedSkill);
                }}
                title={t("skills.updateNotice.viewSkillHint", {
                  name: update.name,
                })}
                className="inline-flex h-5 max-w-[11rem] items-center truncate rounded border border-[#e7e2d7] bg-background/95 px-1.5 font-mono text-[11px] text-foreground shadow-[0_1px_0_rgba(0,0,0,0.025)] transition-colors hover:border-amber-500/50 hover:text-amber-800 disabled:cursor-default disabled:opacity-70 dark:border-[#403a32] dark:shadow-none dark:hover:border-amber-400/50 dark:hover:text-amber-300"
              >
                {update.name}
              </button>
            );
          })}
          {hiddenUpdateCount > 0 && (
            <button
              type="button"
              onClick={onToggleChipsExpanded}
              className="inline-flex h-5 items-center rounded border border-dashed border-amber-500/35 px-1.5 text-[11px] font-medium tabular-nums text-amber-800 transition-colors hover:bg-amber-500/10 dark:border-amber-400/35 dark:text-amber-300"
            >
              {chipsExpanded
                ? t("skills.updateNotice.collapse")
                : t("skills.updateNotice.moreCount", {
                    count: hiddenUpdateCount,
                  })}
            </button>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          aria-pressed={onlyUpdatableActive}
          disabled={isUpdatingAll}
          onClick={onToggleOnlyUpdatable}
          className={cn(
            "h-7 rounded-md border px-2.5 text-xs font-medium transition-colors disabled:opacity-60",
            onlyUpdatableActive
              ? "border-amber-600/35 bg-amber-500/[0.12] text-amber-800 dark:border-amber-400/35 dark:bg-amber-500/15 dark:text-amber-300"
              : "border-border bg-background text-muted-foreground hover:border-amber-500/35 hover:text-foreground",
          )}
        >
          {t("skills.updateNotice.onlyUpdatable")}
        </button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(
            "h-7 gap-1 px-2.5 text-xs tabular-nums transition-colors disabled:opacity-90",
            isUpdatingAll
              ? "border-amber-600/22 bg-amber-500/[0.07] font-medium text-amber-900/85 dark:border-amber-400/22 dark:bg-amber-500/10 dark:text-amber-200/90"
              : "border-amber-600/30 bg-amber-500/[0.12] font-semibold text-amber-800 hover:border-amber-600/45 hover:bg-amber-500/[0.18] hover:text-amber-900 dark:border-amber-400/35 dark:bg-amber-500/[0.16] dark:text-amber-300 dark:hover:border-amber-400/50 dark:hover:bg-amber-500/[0.22] dark:hover:text-amber-200",
          )}
          onClick={onUpdateAll}
          disabled={interactionBlocked}
        >
          {isUpdatingAll ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <RefreshCw size={12} />
          )}
          {isUpdatingAll && updateProgress
            ? t("skills.updateNotice.updatingProgress", updateProgress)
            : isUpdatingAll
              ? t("skills.updatingAll")
              : t("skills.updateAll", {
                  count: updates.length,
                })}
        </Button>
        {!isUpdatingAll && (
          <button
            type="button"
            onClick={onDismiss}
            title={t("skills.updateNotice.dismiss")}
            aria-label={t("skills.updateNotice.dismiss")}
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.08]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {isUpdatingAll && updateProgress && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden bg-amber-600/10 dark:bg-amber-400/12"
        >
          <div
            className="h-full bg-amber-600/80 transition-all duration-300 ease-out dark:bg-amber-400/80"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      )}
    </div>
  );
};
