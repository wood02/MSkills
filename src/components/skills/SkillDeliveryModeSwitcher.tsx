import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { GitFork, Layers, Recycle, Route } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { SkillDeliveryMode } from "@/lib/api/skillRoutes";
import { cn } from "@/lib/utils";

interface SkillDeliveryModeSwitcherProps {
  currentMode: SkillDeliveryMode;
  disabled?: boolean;
  onSelectMode: (mode: SkillDeliveryMode) => void;
}

const CYCLE_ORDER: SkillDeliveryMode[] = ["main", "hybrid", "router"];

const MODE_META: Record<
  SkillDeliveryMode,
  {
    labelKey: string;
    titleKey: string;
    descKey: string;
    chipKey: string;
    chipTone: "emerald" | "neutral";
    positionClass: string;
    icon: React.ReactNode;
  }
> = {
  main: {
    labelKey: "skills.routing.modeMainLabel",
    titleKey: "skills.routing.modeMainTitle",
    descKey: "skills.routing.modeMainDesc",
    chipKey: "skills.routing.modeMainChip",
    chipTone: "neutral",
    positionClass: "left-1/2 top-[28px]",
    icon: <Layers className="h-3 w-3 shrink-0" />,
  },
  router: {
    labelKey: "skills.routing.modeRouterLabel",
    titleKey: "skills.routing.modeRouterTitle",
    descKey: "skills.routing.modeRouterDesc",
    chipKey: "skills.routing.modeRouterChip",
    chipTone: "emerald",
    positionClass: "left-[24%] top-[106px]",
    icon: <Route className="h-3 w-3 shrink-0" />,
  },
  hybrid: {
    labelKey: "skills.routing.modeHybridLabel",
    titleKey: "skills.routing.modeHybridTitle",
    descKey: "skills.routing.modeHybridDesc",
    chipKey: "skills.routing.modeHybridChip",
    chipTone: "emerald",
    positionClass: "left-[76%] top-[106px]",
    icon: <GitFork className="h-3 w-3 shrink-0" />,
  },
};

const MODE_LIST: SkillDeliveryMode[] = ["main", "router", "hybrid"];

export const SkillDeliveryModeSwitcher: React.FC<
  SkillDeliveryModeSwitcherProps
> = ({ currentMode, disabled = false, onSelectMode }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [hoveredMode, setHoveredMode] = useState<SkillDeliveryMode | null>(
    null,
  );
  const [hubSpinDeg, setHubSpinDeg] = useState(0);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = () => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => () => clearTimers(), []);

  const scheduleOpen = () => {
    if (disabled) return;
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (open) return;
    if (openTimerRef.current) clearTimeout(openTimerRef.current);
    openTimerRef.current = setTimeout(() => {
      openTimerRef.current = null;
      setOpen(true);
    }, 110);
  };

  const scheduleClose = () => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
      setHoveredMode(null);
    }, 160);
  };

  const handleSelect = (mode: SkillDeliveryMode) => {
    clearTimers();
    setOpen(false);
    setHoveredMode(null);
    if (mode !== currentMode) {
      onSelectMode(mode);
    }
  };

  const handleCycleNext = () => {
    const idx = CYCLE_ORDER.indexOf(currentMode);
    const nextMode = CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length];
    setHubSpinDeg((prev) => prev + 120);
    setHoveredMode(null);
    onSelectMode(nextMode);
  };

  const activePreviewMode = hoveredMode ?? currentMode;
  const activeMeta = MODE_META[activePreviewMode];
  const currentMeta = MODE_META[currentMode];
  const currentLabel = t(currentMeta.labelKey);
  const isHighlighted = currentMode !== "main";

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        clearTimers();
        setOpen(nextOpen);
        if (!nextOpen) setHoveredMode(null);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={t("skills.routing.navTitle")}
          title={t("skills.routing.navTitle")}
          onMouseEnter={scheduleOpen}
          onMouseLeave={scheduleClose}
          onClick={(e) => {
            e.preventDefault();
            clearTimers();
            setOpen((prev) => !prev);
          }}
          className={cn(
            "h-7 px-3 text-xs font-semibold rounded-full border transition-all cursor-pointer select-none inline-flex items-center gap-1.5 disabled:opacity-50",
            isHighlighted
              ? "bg-foreground text-background border-foreground shadow-xs"
              : "bg-muted/40 hover:bg-muted text-muted-foreground hover:text-foreground border-border/60",
          )}
        >
          <span className="inline-flex items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5">
            {currentMeta.icon}
          </span>
          <span>{currentLabel}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="center"
        sideOffset={8}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onMouseEnter={() => {
          if (closeTimerRef.current) {
            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
          }
        }}
        onMouseLeave={scheduleClose}
        className="w-[232px] overflow-hidden rounded-2xl border border-border-default bg-popover p-0 shadow-xl"
      >
        <div className="relative h-[136px] w-full">
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full text-foreground"
            viewBox="0 0 232 136"
            fill="none"
            aria-hidden="true"
          >
            {/* 顺时针三段柔和圆弧轨道 */}
            <path
              d="M 148 34 Q 178 52 178 84"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <path
              d="M 174 80 L 178 86 L 182 79"
              stroke="currentColor"
              strokeOpacity="0.4"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            <path
              d="M 142 110 Q 116 117 90 110"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <path
              d="M 95 107 L 89 110 L 94 114"
              stroke="currentColor"
              strokeOpacity="0.4"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            <path
              d="M 54 84 Q 54 52 84 34"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <path
              d="M 78 33 L 85 34 L 82 40"
              stroke="currentColor"
              strokeOpacity="0.4"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>

          {MODE_LIST.map((mode) => {
            const meta = MODE_META[mode];
            const isActive = mode === currentMode;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={isActive}
                onMouseEnter={() => setHoveredMode(mode)}
                onMouseLeave={() => setHoveredMode(null)}
                onFocus={() => setHoveredMode(mode)}
                onBlur={() => setHoveredMode(null)}
                onClick={() => handleSelect(mode)}
                className={cn(
                  "absolute -translate-x-1/2 -translate-y-1/2 inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11.5px] font-semibold whitespace-nowrap transition-all cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                  meta.positionClass,
                  isActive
                    ? "border-foreground bg-foreground text-background shadow-sm"
                    : "border-border-default bg-background text-muted-foreground hover:border-foreground hover:text-foreground hover:scale-105",
                )}
              >
                {meta.icon}
                <span>{t(meta.labelKey)}</span>
              </button>
            );
          })}

          <button
            type="button"
            aria-label={t("skills.routing.cycleNextMode")}
            title={t("skills.routing.cycleNextMode")}
            onClick={handleCycleNext}
            className="group absolute left-1/2 top-[74px] -translate-x-1/2 -translate-y-1/2 inline-flex h-[30px] w-[30px] items-center justify-center rounded-full border border-border-default bg-background text-foreground shadow-sm transition-[background-color,color,border-color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-foreground hover:bg-foreground hover:text-background hover:rotate-[120deg] cursor-pointer"
          >
            <Recycle
              className="h-3.5 w-3.5 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ transform: `rotate(${hubSpinDeg}deg)` }}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border-default bg-muted/35 px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold text-foreground leading-tight">
              {t(activeMeta.titleKey)}
            </div>
            <div className="mt-0.5 truncate text-[10.5px] text-muted-foreground leading-tight">
              {t(activeMeta.descKey)}
            </div>
          </div>
          <span
            className={cn(
              "shrink-0 rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold whitespace-nowrap",
              activeMeta.chipTone === "emerald"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : "border-border-default bg-background text-muted-foreground",
            )}
          >
            {t(activeMeta.chipKey)}
          </span>
        </div>
      </PopoverContent>
    </Popover>
  );
};
