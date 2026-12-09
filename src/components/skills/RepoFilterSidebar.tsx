import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { RepoAvatar } from "./RepoAvatar";

export interface RepoFacet {
  owner: string;
  name: string;
  count: number;
}

interface RepoFilterSidebarProps {
  repos: RepoFacet[];
  total: number;
  selected: string[];
  allSelected: boolean;
  onToggle: (repo: string) => void;
  onSelectAll: () => void;
  onClear: () => void;
}

interface RepoRowProps {
  owner: string;
  name: string;
  count: number;
  total: number;
  selected: boolean;
  onClick: () => void;
}

function RepoRow({
  owner,
  name,
  count,
  total,
  selected,
  onClick,
}: RepoRowProps) {
  const fullName = `${owner}/${name}`;
  const pct = total > 0 ? Math.max(2, Math.round((count / total) * 100)) : 0;

  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={fullName}
      title={fullName}
      onClick={onClick}
      className="group relative flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 pb-2 text-left text-foreground transition-colors hover:bg-muted/70"
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
          selected
            ? "border-transparent bg-transparent text-foreground/70"
            : "border-border-default bg-background group-hover:border-muted-foreground/60",
        )}
      >
        {selected && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
      </span>
      <RepoAvatar owner={owner} size="xs" className="h-6 w-6 rounded-md" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[12.5px] font-medium leading-tight">
          {name}
        </span>
        <span className="truncate text-[11px] leading-tight text-muted-foreground">
          {owner}
        </span>
      </span>
      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
        {count}
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0.5 left-[36px] right-2.5 h-[2px] overflow-hidden rounded-full"
      >
        <span
          className="block h-full rounded-full bg-blue-500/25 dark:bg-blue-400/25"
          style={{ width: `${pct}%` }}
        />
      </span>
    </button>
  );
}

export function RepoFilterSidebar({
  repos,
  total,
  selected,
  allSelected,
  onToggle,
  onSelectAll,
  onClear,
}: RepoFilterSidebarProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");

  const visibleRepos = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return repos
      .filter(
        (repo) =>
          !keyword ||
          `${repo.owner}/${repo.name}`.toLowerCase().includes(keyword),
      )
      .sort(
        (a, b) =>
          b.count - a.count ||
          `${a.owner}/${a.name}`.localeCompare(`${b.owner}/${b.name}`),
      );
  }, [repos, query]);

  const noneSelected = !allSelected && selected.length === 0;

  return (
    <aside className="flex w-[252px] shrink-0 flex-col border-r border-border-default pr-5">
      <div className="flex h-8 items-center gap-1.5">
        <span className="text-[13px] font-semibold text-foreground">
          {t("skills.filter.repo")}
        </span>
        <div className="ml-auto flex items-center gap-1.5 text-[11px]">
          <button
            type="button"
            disabled={allSelected}
            onClick={onSelectAll}
            className={cn(
              "rounded px-1 py-0.5 transition-colors",
              allSelected
                ? "cursor-default text-muted-foreground/50"
                : "text-blue-600 hover:bg-blue-500/10 dark:text-blue-400",
            )}
          >
            {t("skills.filter.selectAll")}
          </button>
          <span aria-hidden="true" className="text-border-default">
            |
          </span>
          <button
            type="button"
            disabled={noneSelected}
            onClick={onClear}
            className={cn(
              "rounded px-1 py-0.5 transition-colors",
              noneSelected
                ? "cursor-default text-muted-foreground/50"
                : "text-blue-600 hover:bg-blue-500/10 dark:text-blue-400",
            )}
          >
            {t("common.clear")}
          </button>
        </div>
      </div>

      <div className="relative mt-2.5">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("skills.filter.searchRepos")}
          className="h-7 rounded-md pl-7 pr-6 text-xs shadow-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label={t("common.clear")}
            title={t("common.clear")}
            className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X aria-hidden="true" className="h-3 w-3" />
          </button>
        )}
      </div>

      <div className="mt-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
        {visibleRepos.map((repo) => {
          const fullName = `${repo.owner}/${repo.name}`;
          return (
            <RepoRow
              key={fullName}
              owner={repo.owner}
              name={repo.name}
              count={repo.count}
              total={total}
              selected={allSelected || selected.includes(fullName)}
              onClick={() => onToggle(fullName)}
            />
          );
        })}
        {visibleRepos.length === 0 && (
          <p className="px-2 py-4 text-xs text-muted-foreground">
            {t("skills.noResults")}
          </p>
        )}
      </div>

      {!allSelected && (
        <div className="mt-2 flex items-center justify-between border-t border-border-default pt-2 text-xs text-muted-foreground">
          <span>
            {t("skills.filter.selectedRepos", { count: selected.length })}
          </span>
          <button
            type="button"
            onClick={onSelectAll}
            className="rounded px-1.5 py-0.5 text-blue-600 hover:bg-blue-500/10 dark:text-blue-400"
          >
            {t("skills.filter.selectAll")}
          </button>
        </div>
      )}
    </aside>
  );
}
