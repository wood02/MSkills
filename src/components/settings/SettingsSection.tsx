import type { ReactNode } from "react";
import { CornerDownRight } from "lucide-react";
import { cn } from "@/lib/utils";

interface SettingsGroupProps {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function SettingsGroup({
  title,
  meta,
  children,
  className,
}: SettingsGroupProps) {
  return (
    <section className={cn("space-y-2", className)}>
      <div className="flex items-center justify-between gap-2 px-0.5">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground">
          {title}
        </h3>
        {meta ? (
          <span className="truncate font-mono text-[11px] text-muted-foreground/85">
            {meta}
          </span>
        ) : null}
      </div>
      <div className="overflow-hidden rounded-xl border border-border/80 bg-card/60 divide-y divide-border/60">
        {children}
      </div>
    </section>
  );
}

interface SettingsRowProps {
  title: string;
  titleBadge?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  layout?: "row" | "stacked";
  variant?: "default" | "sub";
  className?: string;
}

export function SettingsRow({
  title,
  titleBadge,
  description,
  action,
  children,
  layout = "row",
  variant = "default",
  className,
}: SettingsRowProps) {
  const isStacked = layout === "stacked";
  const isSub = variant === "sub";

  return (
    <div
      className={cn(
        "px-4 py-3.5 transition-colors",
        isStacked
          ? "flex flex-col gap-3"
          : "flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4",
        isSub &&
          "border-t border-dashed border-border/60 bg-muted/25 pl-7 sm:pl-8",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        {isSub ? (
          <CornerDownRight
            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/70"
            aria-hidden="true"
          />
        ) : null}
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-medium leading-snug text-foreground">
                {title}
              </h4>
              {titleBadge}
            </div>
            {isStacked && action ? (
              <div className="shrink-0">{action}</div>
            ) : null}
          </div>
          {description ? (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {description}
            </p>
          ) : null}
        </div>
      </div>

      {!isStacked && action ? (
        <div className="flex shrink-0 items-center gap-2">{action}</div>
      ) : null}

      {isStacked && children ? <div>{children}</div> : null}
    </div>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  className?: string;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-border/85 bg-muted/75 p-1",
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            disabled={option.disabled}
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
              active
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-background/50 hover:text-foreground",
              option.className,
            )}
          >
            {option.icon}
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
