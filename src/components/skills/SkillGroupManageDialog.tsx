import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ListChecks,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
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
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { AppToggleGroup } from "@/components/common/AppToggleGroup";
import { SKILLS_APP_IDS } from "@/config/appConfig";
import { useInstalledSkills } from "@/hooks/useSkills";
import type { AppId } from "@/lib/api/types";
import type { SkillGroup } from "@/lib/api/skillGroups";
import {
  useDeleteSkillGroupMutation,
  useRenameSkillGroupMutation,
  useSkillGroupsQuery,
  useUpdateSkillGroupSkillsMutation,
} from "@/lib/query/skillGroups";

interface SkillGroupManageDialogProps {
  isOpen: boolean;
  appIds?: AppId[];
  onClose: () => void;
}

type PendingConfirm = {
  id: string;
  name: string;
};

/** 构造可编辑的按 Agent 映射草稿（兼容旧版扁平 skills 字段） */
function buildDraftAppSkills(
  group: SkillGroup,
  installedIds: Set<string>,
): Record<string, Set<string>> {
  const draft: Record<string, Set<string>> = {};
  if (group.appSkills && Object.keys(group.appSkills).length > 0) {
    for (const app of SKILLS_APP_IDS) {
      const list = group.appSkills[app] ?? [];
      draft[app] = new Set(list.filter((id) => installedIds.has(id)));
    }
  } else {
    // 兼容旧数据：扁平列表先映射到全部 Agent
    const valid = group.skills.filter((id) => installedIds.has(id));
    for (const app of SKILLS_APP_IDS) {
      draft[app] = new Set(valid);
    }
  }
  return draft;
}

/** 技能组管理：重命名 / 按 Agent 配置技能开关 / 删除 */
export function SkillGroupManageDialog({
  isOpen,
  appIds = SKILLS_APP_IDS,
  onClose,
}: SkillGroupManageDialogProps) {
  const { t } = useTranslation();
  const { data: groups = [] } = useSkillGroupsQuery();
  const { data: installedSkills = [] } = useInstalledSkills();
  const updateMutation = useRenameSkillGroupMutation();
  const updateSkillsMutation = useUpdateSkillGroupSkillsMutation();
  const deleteMutation = useDeleteSkillGroupMutation();

  const visibleAppIds = useMemo(
    () => (appIds.length > 0 ? appIds : SKILLS_APP_IDS),
    [appIds],
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [membersEditingId, setMembersEditingId] = useState<string | null>(null);
  const [draftAppSkills, setDraftAppSkills] = useState<
    Record<string, Set<string>>
  >({});
  const [skillFilter, setSkillFilter] = useState("");
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);

  const installedIds = useMemo(
    () => new Set(installedSkills.map((s) => s.id)),
    [installedSkills],
  );
  const sortedInstalledSkills = useMemo(
    () =>
      [...installedSkills].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
      ),
    [installedSkills],
  );
  const filteredInstalledSkills = useMemo(() => {
    const q = skillFilter.trim().toLowerCase();
    if (!q) return sortedInstalledSkills;
    return sortedInstalledSkills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.directory.toLowerCase().includes(q),
    );
  }, [sortedInstalledSkills, skillFilter]);

  const draftConfiguredSkillCount = useMemo(() => {
    const union = new Set<string>();
    for (const set of Object.values(draftAppSkills)) {
      for (const id of set) union.add(id);
    }
    return union.size;
  }, [draftAppSkills]);

  const startRename = (id: string, name: string) => {
    setMembersEditingId(null);
    setEditingId(id);
    setEditingName(name);
  };

  const cancelRename = () => {
    setEditingId(null);
    setEditingName("");
  };

  const saveRename = () => {
    const name = editingName.trim();
    if (!name || !editingId) return;
    updateMutation.mutate({ id: editingId, name }, { onSuccess: cancelRename });
  };

  const startEditMembers = (group: SkillGroup) => {
    cancelRename();
    if (membersEditingId === group.id) {
      setMembersEditingId(null);
      return;
    }
    setSkillFilter("");
    setMembersEditingId(group.id);
    setDraftAppSkills(buildDraftAppSkills(group, installedIds));
  };

  const toggleSkillAppInDraft = (
    skillId: string,
    app: AppId,
    enabled: boolean,
  ) => {
    setDraftAppSkills((prev) => {
      const next = { ...prev };
      const set = new Set(next[app] ?? []);
      if (enabled) set.add(skillId);
      else set.delete(skillId);
      next[app] = set;
      return next;
    });
  };

  const syncFromCurrentMatrix = () => {
    const next: Record<string, Set<string>> = {};
    for (const app of SKILLS_APP_IDS) {
      next[app] = new Set(
        installedSkills
          .filter((skill) => Boolean(skill.apps[app]))
          .map((skill) => skill.id),
      );
    }
    setDraftAppSkills(next);
  };

  const saveMembers = (id: string) => {
    const payload: Record<string, string[]> = {};
    for (const app of SKILLS_APP_IDS) {
      payload[app] = Array.from(draftAppSkills[app] ?? []);
    }
    updateSkillsMutation.mutate(
      { id, appSkills: payload },
      {
        onSuccess: () => setMembersEditingId(null),
      },
    );
  };

  const handleConfirm = () => {
    if (!confirm) return;
    if (membersEditingId === confirm.id) {
      setMembersEditingId(null);
    }
    deleteMutation.mutate(confirm.id);
    setConfirm(null);
  };

  const handleClose = () => {
    cancelRename();
    setMembersEditingId(null);
    setSkillFilter("");
    onClose();
  };

  return (
    <>
      <Dialog
        open={isOpen}
        onOpenChange={(open) => {
          if (!open) handleClose();
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader className="space-y-3 border-b-0 bg-transparent pb-0">
            <DialogTitle>{t("skills.group.manageTitle")}</DialogTitle>
            <DialogDescription>
              {t("skills.group.manageDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] space-y-1.5 overflow-y-auto px-6 pb-4 pt-3">
            {groups.length === 0 && (
              <div className="py-4 text-center text-sm text-muted-foreground">
                {t("skills.group.empty")}
              </div>
            )}
            {groups.map((group) => {
              const validCount = group.skills.filter((id) =>
                installedIds.has(id),
              ).length;
              const isEditingMembers = membersEditingId === group.id;
              return (
                <div
                  key={group.id}
                  className="rounded-lg border border-transparent hover:border-border/60"
                >
                  <div className="flex items-center gap-1.5 rounded-md px-2 py-1.5 hover:bg-muted/50">
                    {editingId === group.id ? (
                      <>
                        <Input
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          className="h-7 flex-1"
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === "Enter") saveRename();
                            if (e.key === "Escape") cancelRename();
                          }}
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title={t("common.confirm")}
                          onClick={saveRename}
                          disabled={
                            !editingName.trim() || updateMutation.isPending
                          }
                        >
                          <Check className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title={t("common.cancel")}
                          onClick={cancelRename}
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    ) : (
                      <>
                        <span className="flex-1 truncate text-sm font-medium">
                          {group.name}
                        </span>
                        <Badge
                          variant="secondary"
                          className="h-5 px-1.5 text-[11px] font-normal tabular-nums"
                        >
                          {t("skills.group.count", { count: validCount })}
                        </Badge>
                        <Button
                          variant={isEditingMembers ? "secondary" : "ghost"}
                          size="icon"
                          className="h-7 w-7"
                          title={t("skills.group.editMembers")}
                          aria-label={t("skills.group.editMembers")}
                          onClick={() => startEditMembers(group)}
                        >
                          <ListChecks className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title={t("skills.group.rename")}
                          onClick={() => startRename(group.id, group.name)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          title={t("skills.group.delete")}
                          onClick={() =>
                            setConfirm({
                              id: group.id,
                              name: group.name,
                            })
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      </>
                    )}
                  </div>

                  {isEditingMembers && (
                    <TooltipProvider delayDuration={300}>
                      <div className="mx-2 mb-2 mt-1 space-y-2.5 rounded-lg border border-border/70 bg-muted/35 p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="tabular-nums">
                            {t("skills.group.selectedCount", {
                              count: draftConfiguredSkillCount,
                            })}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 gap-1 px-2 text-[11px]"
                            onClick={syncFromCurrentMatrix}
                          >
                            <RefreshCw className="h-3 w-3" />
                            {t("skills.group.syncFromCurrent")}
                          </Button>
                        </div>

                        {sortedInstalledSkills.length > 6 && (
                          <div className="relative">
                            <Search
                              aria-hidden="true"
                              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                            />
                            <Input
                              value={skillFilter}
                              onChange={(e) => setSkillFilter(e.target.value)}
                              placeholder={t(
                                "skills.installedSearchPlaceholder",
                              )}
                              className="h-8 pl-8 text-xs"
                            />
                          </div>
                        )}

                        {sortedInstalledSkills.length === 0 ? (
                          <p className="py-3 text-center text-xs text-muted-foreground">
                            {t("skills.noInstalled")}
                          </p>
                        ) : filteredInstalledSkills.length === 0 ? (
                          <p className="py-3 text-center text-xs text-muted-foreground">
                            {t("skills.noInstalledSearchResults")}
                          </p>
                        ) : (
                          <div className="max-h-60 divide-y divide-border/50 overflow-y-auto rounded-md border border-border/60 bg-background/80">
                            {filteredInstalledSkills.map((skill) => {
                              const skillApps = Object.fromEntries(
                                visibleAppIds.map((app) => [
                                  app,
                                  draftAppSkills[app]?.has(skill.id) ?? false,
                                ]),
                              ) as Partial<Record<AppId, boolean>>;
                              return (
                                <div
                                  key={skill.id}
                                  className="flex items-center justify-between gap-3 px-3 py-1.5 hover:bg-muted/40"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-xs font-medium text-foreground">
                                      {skill.name}
                                    </div>
                                    {skill.directory !== skill.name && (
                                      <div className="truncate font-mono text-[10.5px] text-muted-foreground/75">
                                        {skill.directory}
                                      </div>
                                    )}
                                  </div>
                                  <AppToggleGroup
                                    apps={skillApps}
                                    appIds={visibleAppIds}
                                    onToggle={(app, enabled) =>
                                      toggleSkillAppInDraft(
                                        skill.id,
                                        app,
                                        enabled,
                                      )
                                    }
                                    disabled={updateSkillsMutation.isPending}
                                  />
                                </div>
                              );
                            })}
                          </div>
                        )}

                        <div className="flex justify-end gap-1.5 border-t border-border/50 pt-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            disabled={updateSkillsMutation.isPending}
                            onClick={() => setMembersEditingId(null)}
                          >
                            {t("common.cancel")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            disabled={updateSkillsMutation.isPending}
                            onClick={() => saveMembers(group.id)}
                          >
                            {t("common.save")}
                          </Button>
                        </div>
                      </div>
                    </TooltipProvider>
                  )}
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={handleClose}>
              {t("common.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {confirm && (
        <ConfirmDialog
          isOpen
          title={t("skills.group.deleteConfirmTitle")}
          message={t("skills.group.deleteConfirmMessage", {
            name: confirm.name,
          })}
          variant="destructive"
          onConfirm={handleConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
    </>
  );
}
