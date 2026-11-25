import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Trash2, ExternalLink, Plus, Loader2 } from "lucide-react";
import { settingsApi } from "@/lib/api";
import { FullScreenPanel } from "@/components/common/FullScreenPanel";
import type { DiscoverableSkill, SkillRepo } from "@/lib/api/skills";
import { cn } from "@/lib/utils";

interface RepoManagerPanelProps {
  repos: SkillRepo[];
  skills: DiscoverableSkill[];
  onAdd: (repo: SkillRepo) => Promise<void>;
  onRemove: (owner: string, name: string) => Promise<void>;
  onToggle?: (repo: SkillRepo, enabled: boolean) => Promise<void>;
  onClose: () => void;
}

export function RepoManagerPanel({
  repos,
  skills,
  onAdd,
  onRemove,
  onToggle,
  onClose,
}: RepoManagerPanelProps) {
  const { t } = useTranslation();
  const [repoUrl, setRepoUrl] = useState("");
  const [branch, setBranch] = useState("");
  const [error, setError] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const [busyRepoKey, setBusyRepoKey] = useState<string | null>(null);

  const getSkillCount = (repo: SkillRepo) =>
    skills.filter(
      (skill) =>
        skill.repoOwner === repo.owner &&
        skill.repoName === repo.name &&
        (skill.repoBranch || "main") === (repo.branch || "main"),
    ).length;

  const parseRepoUrl = (
    url: string,
  ): { owner: string; name: string } | null => {
    let cleaned = url.trim();
    cleaned = cleaned.replace(/^https?:\/\/github\.com\//, "");
    cleaned = cleaned.replace(/\.git$/, "");

    const parts = cleaned.split("/");
    if (parts.length === 2 && parts[0] && parts[1]) {
      return { owner: parts[0], name: parts[1] };
    }

    return null;
  };

  const handleAdd = async () => {
    if (isAdding) return;
    setError("");

    const parsed = parseRepoUrl(repoUrl);
    if (!parsed) {
      setError(t("skills.repo.invalidUrl"));
      return;
    }

    setIsAdding(true);
    try {
      await onAdd({
        owner: parsed.owner,
        name: parsed.name,
        branch: branch.trim() || "main",
        enabled: true,
      });

      setRepoUrl("");
      setBranch("");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("skills.repo.addFailed"));
    } finally {
      setIsAdding(false);
    }
  };

  const handleToggle = async (repo: SkillRepo, enabled: boolean) => {
    if (!onToggle || busyRepoKey !== null) return;
    const key = `${repo.owner}/${repo.name}`;
    setBusyRepoKey(key);
    try {
      await onToggle(repo, enabled);
    } finally {
      setBusyRepoKey(null);
    }
  };

  const handleRemove = async (owner: string, name: string) => {
    if (busyRepoKey !== null) return;
    const key = `${owner}/${name}`;
    setBusyRepoKey(key);
    try {
      await onRemove(owner, name);
    } finally {
      setBusyRepoKey(null);
    }
  };

  const handleOpenRepo = async (owner: string, name: string) => {
    try {
      await settingsApi.openExternal(`https://github.com/${owner}/${name}`);
    } catch (error) {
      console.error("Failed to open URL:", error);
    }
  };

  return (
    <FullScreenPanel
      isOpen={true}
      title={t("skills.repo.title")}
      onClose={onClose}
    >
      {/* 添加仓库表单 */}
      <div className="space-y-4 glass-card rounded-xl p-6">
        <h3 className="text-base font-semibold text-foreground">
          {t("skills.addRepo")}
        </h3>
        <div className="space-y-4">
          <div>
            <Label htmlFor="repo-url" className="text-foreground">
              {t("skills.repo.url")}
            </Label>
            <Input
              id="repo-url"
              placeholder={t("skills.repo.urlPlaceholder")}
              value={repoUrl}
              disabled={isAdding}
              onChange={(e) => setRepoUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleAdd();
              }}
              className="mt-2"
            />
          </div>
          <div>
            <Label htmlFor="branch" className="text-foreground">
              {t("skills.repo.branch")}
            </Label>
            <Input
              id="branch"
              placeholder={t("skills.repo.branchPlaceholder")}
              value={branch}
              disabled={isAdding}
              onChange={(e) => setBranch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleAdd();
              }}
              className="mt-2"
            />
          </div>
          {error && (
            <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
          )}
          <Button
            onClick={() => void handleAdd()}
            disabled={isAdding || !repoUrl.trim()}
            className="bg-primary text-primary-foreground hover:bg-primary/90"
            type="button"
          >
            {isAdding ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <Plus className="h-4 w-4 mr-2" />
            )}
            {isAdding ? t("skills.repo.adding") : t("skills.repo.add")}
          </Button>
        </div>
      </div>

      {/* 仓库列表 */}
      <div className="space-y-4">
        <h3 className="text-base font-semibold text-foreground">
          {t("skills.repo.list")}
        </h3>
        {repos.length === 0 ? (
          <div className="text-center py-12 glass-card rounded-xl">
            <p className="text-sm text-muted-foreground">
              {t("skills.repo.empty")}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {repos.map((repo) => {
              const repoKey = `${repo.owner}/${repo.name}`;
              const isBusy = busyRepoKey === repoKey;
              return (
                <div
                  key={repoKey}
                  className={cn(
                    "flex items-center justify-between gap-3 glass-card rounded-xl px-4 py-3 transition-opacity",
                    !repo.enabled && "opacity-60",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-foreground truncate">
                      {repoKey}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {t("skills.repo.branch")}: {repo.branch || "main"}
                      {repo.enabled ? (
                        <span className="ml-3 inline-flex items-center rounded-full border border-border-default px-2 py-0.5 text-[11px]">
                          {t("skills.repo.skillCount", {
                            count: getSkillCount(repo),
                          })}
                        </span>
                      ) : (
                        <span className="ml-3 inline-flex items-center rounded-full border border-border-default bg-muted px-2 py-0.5 text-[11px]">
                          {t("skills.repo.disabled")}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {onToggle && (
                      <Switch
                        checked={repo.enabled}
                        disabled={busyRepoKey !== null}
                        aria-label={t("skills.repo.toggleEnabled", {
                          repo: repoKey,
                        })}
                        onCheckedChange={(checked) =>
                          void handleToggle(repo, checked)
                        }
                      />
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      type="button"
                      onClick={() => void handleOpenRepo(repo.owner, repo.name)}
                      title={t("common.view", { defaultValue: "查看" })}
                      className="hover:bg-black/5 dark:hover:bg-white/5"
                    >
                      <ExternalLink className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      type="button"
                      disabled={busyRepoKey !== null}
                      onClick={() => void handleRemove(repo.owner, repo.name)}
                      title={t("common.delete")}
                      className="hover:text-red-500 hover:bg-red-100 dark:hover:text-red-400 dark:hover:bg-red-500/10"
                    >
                      {isBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </FullScreenPanel>
  );
}
