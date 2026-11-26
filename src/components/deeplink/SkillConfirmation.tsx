import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Folder, GitBranch, Github, Info } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { APP_ICON_MAP, SKILLS_APP_IDS } from "@/config/appConfig";
import type { AppId } from "@/lib/api/types";
import { DeepLinkImportRequest } from "../../lib/api/deeplink";
import { cn } from "@/lib/utils";

function parseSkillApps(raw?: string): AppId[] {
  if (!raw) return ["claude"];
  const valid = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is AppId => (SKILLS_APP_IDS as string[]).includes(s));
  return valid.length > 0 ? valid : ["claude"];
}

export function SkillConfirmation({
  request,
  onChange,
}: {
  request: DeepLinkImportRequest;
  onChange?: (next: DeepLinkImportRequest) => void;
}) {
  const { t } = useTranslation();
  const hasDirectory = Boolean(request.directory?.trim());

  const [installNow, setInstallNow] = useState<boolean>(() =>
    hasDirectory ? (request.install ?? true) : false,
  );
  const [selectedApps, setSelectedApps] = useState<AppId[]>(() =>
    parseSkillApps(request.apps),
  );

  useEffect(() => {
    if (!onChange) return;
    const nextApps = selectedApps.join(",");
    const nextInstall = hasDirectory ? installNow : false;
    if (request.install !== nextInstall || (request.apps ?? "") !== nextApps) {
      onChange({
        ...request,
        install: nextInstall,
        apps: nextApps,
      });
    }
  }, [installNow, selectedApps, hasDirectory, onChange, request]);

  const toggleApp = (app: AppId) => {
    setSelectedApps((prev) =>
      prev.includes(app) ? prev.filter((a) => a !== app) : [...prev, app],
    );
  };

  return (
    <div className="space-y-3">
      {request.note && (
        <div className="flex items-start gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-2.5 text-xs text-primary">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">{t("share.senderNotePrefix")}</span>
            <span>{request.note}</span>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-border-default bg-muted/25 divide-y divide-border-default/70 overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
            <Github className="w-3.5 h-3.5" />
            <span>{t("deeplink.skill.repo")}</span>
          </span>
          <span className="font-mono text-xs font-medium text-foreground truncate">
            {request.repo}
          </span>
        </div>

        {hasDirectory && (
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
              <Folder className="w-3.5 h-3.5" />
              <span>{t("deeplink.skill.directory")}</span>
            </span>
            <span className="font-mono text-xs font-medium text-foreground truncate">
              {request.directory}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground shrink-0">
            <GitBranch className="w-3.5 h-3.5" />
            <span>{t("deeplink.skill.branch")}</span>
          </span>
          <span className="inline-flex items-center rounded-md border border-border-default bg-background px-2 py-0.5 font-mono text-[11.5px] font-medium text-foreground">
            {request.branch || "main"}
          </span>
        </div>
      </div>

      {hasDirectory ? (
        <div className="rounded-xl border border-border-default bg-background overflow-hidden">
          <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer transition-colors hover:bg-muted/30">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-foreground">
                {t("share.skillDirectInstallToggle")}
              </div>
              <div className="text-[11.5px] text-muted-foreground mt-0.5">
                {t("share.skillDirectInstallHint")}
              </div>
            </div>
            <Checkbox
              checked={installNow}
              onCheckedChange={(v) => setInstallNow(Boolean(v))}
            />
          </label>

          {installNow && (
            <div className="border-t border-border-default/70 bg-muted/15 px-3.5 py-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <span>{t("share.targetClientsLabel")}</span>
                <span className="tabular-nums">
                  {t("share.targetClientsSelected", {
                    count: selectedApps.length,
                  })}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SKILLS_APP_IDS.map((app) => {
                  const cfg = APP_ICON_MAP[app];
                  const active = selectedApps.includes(app);
                  return (
                    <button
                      key={app}
                      type="button"
                      onClick={() => toggleApp(app)}
                      aria-pressed={active}
                      className={cn(
                        "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer",
                        active
                          ? "border-primary/40 bg-primary/10 text-primary"
                          : "border-border-default bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      {cfg?.icon}
                      <span>{cfg?.label ?? app}</span>
                    </button>
                  );
                })}
              </div>
              {selectedApps.length === 0 && (
                <p className="text-xs text-destructive">
                  {t("share.selectAtLeastOneClient")}
                </p>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-3.5 py-2.5 text-xs text-blue-700 dark:text-blue-400 space-y-1">
          <p className="font-medium">{t("deeplink.skill.hint")}</p>
          <p className="opacity-90">{t("deeplink.skill.hintDetail")}</p>
        </div>
      )}
    </div>
  );
}
