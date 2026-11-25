import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppToggleGroup } from "@/components/common/AppToggleGroup";
import type { ImportSkillSelection, SkillApps } from "@/lib/api/skills";
import type { AppId } from "@/lib/api/types";

function createDefaultSkillApps(foundIn: string[] = []): SkillApps {
  return {
    claude: foundIn.includes("claude"),
    codex: foundIn.includes("codex"),
    gemini: foundIn.includes("gemini"),
    antigravity: foundIn.includes("antigravity"),
    grokbuild: foundIn.includes("grokbuild"),
    opencode: foundIn.includes("opencode"),
    openclaw: false,
    hermes: foundIn.includes("hermes"),
    pi: false,
    mcode: foundIn.includes("mcode"),
    dsh: foundIn.includes("dsh"),
  };
}

export interface ImportSkillsDialogProps {
  appIds: AppId[];
  skills: Array<{
    directory: string;
    name: string;
    description?: string;
    foundIn: string[];
    path: string;
  }>;
  isImporting: boolean;
  onImport: (imports: ImportSkillSelection[]) => void;
  onClose: () => void;
}

export const ImportSkillsDialog: React.FC<ImportSkillsDialogProps> = ({
  appIds,
  skills,
  isImporting,
  onImport,
  onClose,
}) => {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(skills.map((s) => s.directory)),
  );
  const [selectedApps, setSelectedApps] = useState<Record<string, SkillApps>>(
    () =>
      Object.fromEntries(
        skills.map((skill) => [
          skill.directory,
          createDefaultSkillApps(skill.foundIn),
        ]),
      ),
  );

  const allSelected = skills.length > 0 && selected.size === skills.length;

  const toggleSelect = (directory: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(directory)) {
        next.delete(directory);
      } else {
        next.add(directory);
      }
      return next;
    });
  };

  const handleToggleSelectAll = () => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(skills.map((s) => s.directory)));
    }
  };

  const handleImport = () => {
    onImport(
      Array.from(selected).map((directory) => ({
        directory,
        apps: selectedApps[directory] ?? createDefaultSkillApps(),
      })),
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !isImporting && onClose()}>
      <DialogContent
        className="max-w-lg max-h-[82vh] flex flex-col"
        zIndex="alert"
      >
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-6">
            <DialogTitle>{t("skills.import")}</DialogTitle>
            {skills.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                disabled={isImporting}
                onClick={handleToggleSelectAll}
              >
                {allSelected ? t("skills.deselectAll") : t("skills.selectAll")}
              </Button>
            )}
          </div>
          <DialogDescription>{t("skills.importDescription")}</DialogDescription>
        </DialogHeader>

        <TooltipProvider delayDuration={300}>
          <div className="flex-1 overflow-y-auto space-y-2 px-6 py-4">
            {skills.map((skill) => (
              <div
                key={skill.directory}
                className="flex items-start gap-3 p-3 rounded-lg border hover:bg-muted/50"
              >
                <input
                  type="checkbox"
                  checked={selected.has(skill.directory)}
                  onChange={() => toggleSelect(skill.directory)}
                  aria-label={skill.name}
                  className="mt-1"
                />
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-sm">{skill.name}</div>
                  {skill.description && (
                    <div className="text-xs text-muted-foreground line-clamp-1">
                      {skill.description}
                    </div>
                  )}
                  <div className="mt-2">
                    <AppToggleGroup
                      apps={
                        selectedApps[skill.directory] ??
                        createDefaultSkillApps()
                      }
                      onToggle={(app, enabled) => {
                        setSelectedApps((prev) => ({
                          ...prev,
                          [skill.directory]: {
                            ...(prev[skill.directory] ??
                              createDefaultSkillApps()),
                            [app]: enabled,
                          },
                        }));
                      }}
                      appIds={appIds}
                    />
                  </div>
                  <div
                    className="text-xs text-muted-foreground/50 mt-1 truncate"
                    title={skill.path}
                  >
                    {skill.path}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </TooltipProvider>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isImporting}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={handleImport}
            disabled={selected.size === 0 || isImporting}
          >
            {t("skills.importSelected", { count: selected.size })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
