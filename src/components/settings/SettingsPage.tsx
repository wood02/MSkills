import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Loader2,
  Save,
  FolderSearch,
  Cloud,
  ScrollText,
  HardDriveDownload,
} from "lucide-react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { settingsApi } from "@/lib/api";
import { SettingsGroup } from "@/components/settings/SettingsSection";
import { LanguageSettings } from "@/components/settings/LanguageSettings";
import { ThemeSettings } from "@/components/settings/ThemeSettings";
import { WindowSettings } from "@/components/settings/WindowSettings";
import { AppVisibilitySettings } from "@/components/settings/AppVisibilitySettings";
import { SkillStorageLocationSettings } from "@/components/settings/SkillStorageLocationSettings";
import { SkillSyncMethodSettings } from "@/components/settings/SkillSyncMethodSettings";
import { SkillUsageWeekModeSettings } from "@/components/settings/SkillUsageWeekModeSettings";
import { SkillUpdateCheckSettings } from "@/components/settings/SkillUpdateCheckSettings";
import { SkillBidirectionalSyncSettings } from "@/components/settings/SkillBidirectionalSyncSettings";
import { SkillFlatModeTreeSettings } from "@/components/settings/SkillFlatModeTreeSettings";
import { McpSettings } from "@/components/settings/McpSettings";
import { TerminalSettings } from "@/components/settings/TerminalSettings";
import { AppConfigDirSettings } from "@/components/settings/AppConfigDirSettings";
import { DirectorySettings } from "@/components/settings/DirectorySettings";
import { ImportExportSection } from "@/components/settings/ImportExportSection";
import { BackupListSection } from "@/components/settings/BackupListSection";
import { WebdavSyncSection } from "@/components/settings/WebdavSyncSection";
import { AboutSection } from "@/components/settings/AboutSection";
import { LogConfigPanel } from "@/components/settings/LogConfigPanel";
import { useInstalledSkills } from "@/hooks/useSkills";
import { useSettings } from "@/hooks/useSettings";
import { useImportExport } from "@/hooks/useImportExport";
import { useTranslation } from "react-i18next";
import type { SettingsFormState } from "@/hooks/useSettings";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImportSuccess?: () => void | Promise<void>;
  defaultTab?: string;
}

export function SettingsPage({
  open,
  onOpenChange,
  onImportSuccess,
  defaultTab = "general",
}: SettingsDialogProps) {
  const { t } = useTranslation();
  const {
    settings,
    isLoading,
    isSaving,
    isPortable,
    appConfigDir,
    appConfigDirChanged,
    currentActiveAppConfigDir,
    resolvedDirs,
    updateSettings,
    updateDirectory,
    updateAppConfigDir,
    browseDirectory,
    browseAppConfigDir,
    resetDirectory,
    resetAppConfigDir,
    saveSettings,
    autoSaveSettings,
    requiresRestart,
    acknowledgeRestart,
  } = useSettings();

  const {
    selectedFile,
    status: importStatus,
    errorMessage,
    backupId,
    isImporting,
    selectImportFile,
    importConfig,
    exportConfig,
    clearSelection,
    resetStatus,
  } = useImportExport({ onImportSuccess });

  const { data: installedSkills } = useInstalledSkills();

  const [activeTab, setActiveTab] = useState<string>("general");
  const [showRestartPrompt, setShowRestartPrompt] = useState(false);
  const [showAppDirConfirm, setShowAppDirConfirm] = useState(false);
  const [migrateAppDirData, setMigrateAppDirData] = useState(true);
  const [isApplyingAppDir, setIsApplyingAppDir] = useState(false);
  const tabScrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(defaultTab);
      resetStatus();
    }
  }, [open, resetStatus, defaultTab]);

  useEffect(() => {
    if (requiresRestart) {
      setShowRestartPrompt(true);
    }
  }, [requiresRestart]);

  useLayoutEffect(() => {
    if (tabScrollContainerRef.current) {
      tabScrollContainerRef.current.scrollTop = 0;
    }
  }, [activeTab]);

  const closeAfterSave = useCallback(() => {
    // 保存成功后关闭：不再重置语言，避免需要“保存两次”才生效
    acknowledgeRestart();
    clearSelection();
    resetStatus();
    onOpenChange(false);
  }, [acknowledgeRestart, clearSelection, onOpenChange, resetStatus]);

  const performSave = useCallback(
    async (options?: { migrateAppConfigDir?: boolean }) => {
      try {
        const saveOptions =
          options?.migrateAppConfigDir === undefined
            ? { silent: false }
            : {
                silent: false,
                migrateAppConfigDir: options.migrateAppConfigDir,
              };
        const result = await saveSettings(undefined, saveOptions);
        if (!result) return false;
        if (result.requiresRestart) {
          setShowRestartPrompt(true);
          return true;
        }
        closeAfterSave();
        return true;
      } catch (error) {
        console.error("[SettingsPage] Failed to save settings", error);
        return false;
      }
    },
    [closeAfterSave, saveSettings],
  );

  const handleSave = useCallback(async () => {
    if (appConfigDirChanged) {
      setMigrateAppDirData(true);
      setShowAppDirConfirm(true);
      return;
    }
    await performSave();
  }, [appConfigDirChanged, performSave]);

  const handleConfirmAppDirSave = useCallback(async () => {
    setIsApplyingAppDir(true);
    try {
      const ok = await performSave({
        migrateAppConfigDir: migrateAppDirData,
      });
      if (ok) {
        setShowAppDirConfirm(false);
      }
    } finally {
      setIsApplyingAppDir(false);
    }
  }, [migrateAppDirData, performSave]);

  const handleRestartLater = useCallback(() => {
    setShowRestartPrompt(false);
    closeAfterSave();
  }, [closeAfterSave]);

  const handleRestartNow = useCallback(async () => {
    setShowRestartPrompt(false);
    if (import.meta.env.DEV) {
      toast.success(t("settings.devModeRestartHint"), { closeButton: true });
      closeAfterSave();
      return;
    }

    try {
      await settingsApi.restart();
    } catch (error) {
      console.error("[SettingsPage] Failed to restart app", error);
      toast.error(t("settings.restartFailed"));
    } finally {
      closeAfterSave();
    }
  }, [closeAfterSave, t]);

  // 通用设置即时保存（无需手动点击）
  // 使用 autoSaveSettings 避免误触发系统 API（开机自启、Claude 插件等）
  const handleAutoSave = useCallback(
    async (updates: Partial<SettingsFormState>): Promise<boolean> => {
      if (!settings) return false;
      const previousValues = Object.fromEntries(
        Object.keys(updates).map((key) => [
          key,
          settings[key as keyof SettingsFormState],
        ]),
      ) as Partial<SettingsFormState>;
      updateSettings(updates);
      try {
        await autoSaveSettings(updates);
        return true;
      } catch (error) {
        console.error("[SettingsPage] Failed to autosave settings", error);
        updateSettings(previousValues);
        toast.error(
          t("settings.saveFailedGeneric", {
            defaultValue: "保存失败，请重试",
          }),
        );
        return false;
      }
    },
    [autoSaveSettings, settings, t, updateSettings],
  );

  const isBusy = useMemo(() => isLoading && !settings, [isLoading, settings]);

  const skillsSummary = useMemo(() => {
    const locationLabel =
      (settings?.skillStorageLocation ?? "mskills") === "unified"
        ? t("settings.skillStorage.unified")
        : t("settings.skillStorage.mskills");
    const syncLabel =
      (settings?.skillSyncMethod ?? "auto") === "copy"
        ? t("settings.skillSync.copy")
        : t("settings.skillSync.symlink");
    return `${locationLabel} · ${syncLabel}`;
  }, [settings?.skillStorageLocation, settings?.skillSyncMethod, t]);

  return (
    <div className="flex flex-col h-full overflow-hidden px-6">
      {isBusy ? (
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <Tabs
          value={activeTab}
          onValueChange={setActiveTab}
          className="flex flex-col h-full"
        >
          <div className="mx-auto w-full max-w-5xl px-2 sm:px-6">
            <TabsList className="grid w-full grid-cols-3 mb-5 glass rounded-lg">
              <TabsTrigger value="general">
                {t("settings.tabGeneral")}
              </TabsTrigger>
              <TabsTrigger value="advanced">
                {t("settings.tabAdvanced")}
              </TabsTrigger>
              <TabsTrigger value="about">{t("common.about")}</TabsTrigger>
            </TabsList>
          </div>

          <div className="flex-1 min-h-0 flex flex-col">
            <div
              ref={tabScrollContainerRef}
              className="flex-1 overflow-y-auto overflow-x-hidden"
            >
              <div className="mx-auto w-full max-w-5xl px-2 sm:px-6 pb-6">
                <TabsContent value="general" className="mt-0">
                  {settings ? (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25 }}
                      className="space-y-5"
                    >
                      <SettingsGroup
                        title={t("settings.groups.appearanceAndLanguage", {
                          defaultValue: "外观与语言",
                        })}
                      >
                        <LanguageSettings
                          value={settings.language}
                          onChange={(lang) =>
                            handleAutoSave({ language: lang })
                          }
                        />
                        <ThemeSettings />
                      </SettingsGroup>

                      <SettingsGroup
                        title={t("settings.groups.appsAndVisibility", {
                          defaultValue: "主页面与应用",
                        })}
                      >
                        <AppVisibilitySettings
                          settings={settings}
                          onChange={handleAutoSave}
                        />
                      </SettingsGroup>

                      <SettingsGroup
                        title={t("settings.groups.skillsAndStorage", {
                          defaultValue: "Skills 与目录",
                        })}
                        meta={skillsSummary}
                      >
                        <AppConfigDirSettings
                          value={appConfigDir}
                          resolvedValue={resolvedDirs.appConfig}
                          isSaving={isSaving}
                          onChange={updateAppConfigDir}
                          onBrowse={browseAppConfigDir}
                          onReset={resetAppConfigDir}
                          onSave={handleSave}
                        />
                        <SkillStorageLocationSettings
                          value={settings.skillStorageLocation ?? "mskills"}
                          installedCount={installedSkills?.length ?? 0}
                          appConfigDir={appConfigDir || resolvedDirs.appConfig}
                          onMigrated={(location) =>
                            updateSettings({ skillStorageLocation: location })
                          }
                        />
                        <SkillSyncMethodSettings
                          value={settings.skillSyncMethod ?? "auto"}
                          onChange={(method) =>
                            handleAutoSave({ skillSyncMethod: method })
                          }
                        />
                        <SkillUsageWeekModeSettings
                          value={settings.skillUsageWeekMode ?? "rolling_7d"}
                          onChange={(mode) =>
                            handleAutoSave({ skillUsageWeekMode: mode })
                          }
                        />
                        <SkillUpdateCheckSettings
                          value={settings.skillUpdateCheckInterval ?? "6h"}
                          onChange={(interval) =>
                            handleAutoSave({
                              skillUpdateCheckInterval: interval,
                            })
                          }
                        />
                        <SkillBidirectionalSyncSettings
                          value={Boolean(settings.skillRouterBidirectionalSync)}
                          onUpdated={(enabled) =>
                            updateSettings({
                              skillRouterBidirectionalSync: enabled,
                            })
                          }
                        />
                        <SkillFlatModeTreeSettings
                          value={Boolean(settings.skillFlatModeTreeView)}
                          onChange={(enabled) =>
                            handleAutoSave({
                              skillFlatModeTreeView: enabled,
                            })
                          }
                        />
                      </SettingsGroup>

                      <SettingsGroup title={t("settings.groups.mcp")}>
                        <McpSettings
                          settings={settings}
                          onChange={handleAutoSave}
                        />
                      </SettingsGroup>

                      <SettingsGroup
                        title={t("settings.groups.systemAndWindow", {
                          defaultValue: "系统与窗口",
                        })}
                      >
                        <TerminalSettings
                          value={settings.preferredTerminal}
                          onChange={(terminal) =>
                            handleAutoSave({ preferredTerminal: terminal })
                          }
                        />
                        <WindowSettings
                          settings={settings}
                          onChange={handleAutoSave}
                        />
                      </SettingsGroup>
                    </motion.div>
                  ) : null}
                </TabsContent>

                <TabsContent value="advanced" className="space-y-4 mt-0">
                  {settings ? (
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.25 }}
                      className="space-y-4"
                    >
                      <Accordion
                        type="multiple"
                        defaultValue={[]}
                        className="w-full space-y-3"
                      >
                        <AccordionItem
                          value="directory"
                          className="rounded-xl glass-card overflow-hidden"
                        >
                          <AccordionTrigger className="px-5 py-3.5 hover:no-underline hover:bg-muted/50 data-[state=open]:bg-muted/50">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/75 bg-secondary/70 text-primary">
                                <FolderSearch className="h-4 w-4" />
                              </span>
                              <div className="text-left min-w-0">
                                <h3 className="text-sm font-semibold">
                                  {t("settings.advanced.configDir.title")}
                                </h3>
                                <p className="text-xs text-muted-foreground font-normal">
                                  {t("settings.advanced.configDir.description")}
                                </p>
                              </div>
                            </div>
                          </AccordionTrigger>
                          <AccordionContent className="px-5 pb-5 pt-4 border-t border-border/50 space-y-5">
                            <DirectorySettings
                              resolvedDirs={resolvedDirs}
                              claudeDir={settings.claudeConfigDir}
                              codexDir={settings.codexConfigDir}
                              geminiDir={settings.geminiConfigDir}
                              antigravityDir={settings.antigravityConfigDir}
                              syncAntigravityMcpToT3={
                                settings.syncAntigravityMcpToT3 ?? true
                              }
                              onSyncAntigravityMcpToT3Change={(checked) =>
                                handleAutoSave({
                                  syncAntigravityMcpToT3: checked,
                                })
                              }
                              grokDir={settings.grokConfigDir}
                              opencodeDir={settings.opencodeConfigDir}
                              openclawDir={settings.openclawConfigDir}
                              hermesDir={settings.hermesConfigDir}
                              piDir={settings.piConfigDir}
                              dshDir={settings.dshConfigDir}
                              dshProfile={settings.dshProfile}
                              onDshProfileChange={(profile) =>
                                handleAutoSave({ dshProfile: profile })
                              }
                              onDirectoryChange={updateDirectory}
                              onBrowseDirectory={browseDirectory}
                              onResetDirectory={resetDirectory}
                            />

                            <div className="flex items-center justify-between gap-3 pt-4 border-t border-border/50">
                              <p className="text-xs text-muted-foreground">
                                {t("settings.configDirFooterHint", {
                                  defaultValue: "路径修改后需点击保存生效",
                                })}
                              </p>
                              <Button
                                onClick={handleSave}
                                disabled={isSaving}
                                size="sm"
                              >
                                {isSaving ? (
                                  <span className="inline-flex items-center gap-2">
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    {t("settings.saving")}
                                  </span>
                                ) : (
                                  <>
                                    <Save className="h-3.5 w-3.5" />
                                    {t("common.save")}
                                  </>
                                )}
                              </Button>
                            </div>
                          </AccordionContent>
                        </AccordionItem>

                        <AccordionItem
                          value="backup"
                          className="rounded-xl glass-card overflow-hidden"
                        >
                          <AccordionTrigger className="px-5 py-3.5 hover:no-underline hover:bg-muted/50 data-[state=open]:bg-muted/50">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/75 bg-secondary/70 text-amber-500">
                                <HardDriveDownload className="h-4 w-4" />
                              </span>
                              <div className="text-left min-w-0">
                                <h3 className="text-sm font-semibold">
                                  {t("settings.advanced.backup.title")}
                                </h3>
                                <p className="text-xs text-muted-foreground font-normal">
                                  {t("settings.advanced.backup.description")}
                                </p>
                              </div>
                            </div>
                          </AccordionTrigger>
                          <AccordionContent className="px-5 pb-5 pt-4 border-t border-border/50 space-y-5">
                            <BackupListSection
                              backupIntervalHours={settings.backupIntervalHours}
                              backupRetainCount={settings.backupRetainCount}
                              onSettingsChange={(updates) =>
                                handleAutoSave(updates)
                              }
                            />
                            <ImportExportSection
                              status={importStatus}
                              selectedFile={selectedFile}
                              errorMessage={errorMessage}
                              backupId={backupId}
                              isImporting={isImporting}
                              onSelectFile={selectImportFile}
                              onImport={importConfig}
                              onExport={exportConfig}
                              onClear={clearSelection}
                            />
                          </AccordionContent>
                        </AccordionItem>

                        <AccordionItem
                          value="cloudSync"
                          className="rounded-xl glass-card overflow-hidden"
                        >
                          <AccordionTrigger className="px-5 py-3.5 hover:no-underline hover:bg-muted/50 data-[state=open]:bg-muted/50">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/75 bg-secondary/70 text-blue-500">
                                <Cloud className="h-4 w-4" />
                              </span>
                              <div className="text-left min-w-0">
                                <h3 className="text-sm font-semibold">
                                  {t("settings.advanced.cloudSync.title")}
                                </h3>
                                <p className="text-xs text-muted-foreground font-normal">
                                  {t("settings.advanced.cloudSync.description")}
                                </p>
                              </div>
                            </div>
                          </AccordionTrigger>
                          <AccordionContent className="px-5 pb-5 pt-4 border-t border-border/50">
                            <WebdavSyncSection
                              config={settings?.webdavSync}
                              s3Config={settings?.s3Sync}
                              settings={settings}
                              onAutoSave={handleAutoSave}
                            />
                          </AccordionContent>
                        </AccordionItem>

                        <AccordionItem
                          value="logConfig"
                          className="rounded-xl glass-card overflow-hidden"
                        >
                          <AccordionTrigger className="px-5 py-3.5 hover:no-underline hover:bg-muted/50 data-[state=open]:bg-muted/50">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/75 bg-secondary/70 text-cyan-500">
                                <ScrollText className="h-4 w-4" />
                              </span>
                              <div className="text-left min-w-0">
                                <h3 className="text-sm font-semibold">
                                  {t("settings.advanced.logConfig.title")}
                                </h3>
                                <p className="text-xs text-muted-foreground font-normal">
                                  {t("settings.advanced.logConfig.description")}
                                </p>
                              </div>
                            </div>
                          </AccordionTrigger>
                          <AccordionContent className="px-5 pb-5 pt-4 border-t border-border/50">
                            <LogConfigPanel />
                          </AccordionContent>
                        </AccordionItem>
                      </Accordion>
                    </motion.div>
                  ) : null}
                </TabsContent>

                <TabsContent value="about" className="mt-0">
                  <AboutSection isPortable={isPortable} />
                </TabsContent>
              </div>
            </div>
          </div>
        </Tabs>
      )}

      <Dialog
        open={showAppDirConfirm}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !isApplyingAppDir) {
            setShowAppDirConfirm(false);
          }
        }}
      >
        <DialogContent zIndex="alert" className="max-w-lg glass border-border">
          <DialogHeader>
            <DialogTitle>{t("settings.appConfigDirConfirm.title")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 px-6">
            <div className="rounded-lg border border-border/80 bg-muted/35 p-3 space-y-2 text-xs">
              <div className="space-y-0.5">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {t("settings.appConfigDirConfirm.fromLabel")}
                </p>
                <p className="break-all font-mono text-foreground">
                  {currentActiveAppConfigDir || "~/.mskills"}
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                <span className="text-[11px] font-medium">
                  {t("settings.appConfigDirConfirm.toLabel")}
                </span>
              </div>
              <p className="break-all font-mono text-primary">
                {resolvedDirs.appConfig || appConfigDir || "~/.mskills"}
              </p>
            </div>

            <label
              htmlFor="migrate-app-config-dir"
              className="flex items-start gap-2.5 rounded-lg border border-border/75 bg-background/60 p-3 cursor-pointer"
            >
              <Checkbox
                id="migrate-app-config-dir"
                checked={migrateAppDirData}
                onCheckedChange={(checked) => setMigrateAppDirData(checked)}
                disabled={isApplyingAppDir}
                className="mt-0.5"
              />
              <div className="space-y-1 text-xs">
                <p className="font-medium text-foreground">
                  {t("settings.appConfigDirConfirm.migrateCheckbox")}
                </p>
                <p className="leading-relaxed text-muted-foreground">
                  {migrateAppDirData
                    ? t("settings.appConfigDirConfirm.migrateHint")
                    : t("settings.appConfigDirConfirm.switchOnlyHint")}
                </p>
              </div>
            </label>

            <p className="text-xs text-muted-foreground">
              {t("settings.appConfigDirConfirm.restartNote")}
            </p>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setShowAppDirConfirm(false)}
              disabled={isApplyingAppDir}
              className="hover:bg-muted/50"
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              onClick={() => void handleConfirmAppDirSave()}
              disabled={isApplyingAppDir}
              className="bg-primary hover:bg-primary/90"
            >
              {isApplyingAppDir ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : null}
              {migrateAppDirData
                ? t("settings.appConfigDirConfirm.confirmMigrate")
                : t("settings.appConfigDirConfirm.confirmSwitchOnly")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={showRestartPrompt}
        onOpenChange={(open) => !open && handleRestartLater()}
      >
        <DialogContent zIndex="alert" className="max-w-md glass border-border">
          <DialogHeader>
            <DialogTitle>{t("settings.restartRequired")}</DialogTitle>
          </DialogHeader>
          <div className="px-6">
            <p className="text-sm text-muted-foreground">
              {t("settings.restartRequiredMessage")}
            </p>
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={handleRestartLater}
              className="hover:bg-muted/50"
            >
              {t("settings.restartLater")}
            </Button>
            <Button
              onClick={handleRestartNow}
              className="bg-primary hover:bg-primary/90"
            >
              {t("settings.restartNow")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
