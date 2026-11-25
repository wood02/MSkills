import { useMemo, useState } from "react";
import { FolderSearch, RefreshCw, Undo2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ToggleRow } from "@/components/ui/toggle-row";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { settingsApi, type AppId } from "@/lib/api";
import type { ResolvedDirectories } from "@/hooks/useSettings";

type DirectoryAppId = Exclude<AppId, "claude-desktop" | "mcode">;

interface DirectorySettingsProps {
  appConfigDir?: string;
  resolvedDirs: ResolvedDirectories;
  onAppConfigChange: (value?: string) => void;
  onBrowseAppConfig: () => Promise<void>;
  onResetAppConfig: () => Promise<void>;
  claudeDir?: string;
  codexDir?: string;
  geminiDir?: string;
  antigravityDir?: string;
  syncAntigravityMcpToT3?: boolean;
  onSyncAntigravityMcpToT3Change?: (
    checked: boolean,
  ) => void | Promise<unknown>;
  grokDir?: string;
  opencodeDir?: string;
  openclawDir?: string;
  hermesDir?: string;
  piDir?: string;
  dshDir?: string;
  onDirectoryChange: (app: DirectoryAppId, value?: string) => void;
  onBrowseDirectory: (app: DirectoryAppId) => Promise<void>;
  onResetDirectory: (app: DirectoryAppId) => Promise<void>;
}

export function DirectorySettings({
  appConfigDir,
  resolvedDirs,
  onAppConfigChange,
  onBrowseAppConfig,
  onResetAppConfig,
  claudeDir,
  codexDir,
  geminiDir,
  antigravityDir,
  syncAntigravityMcpToT3 = true,
  onSyncAntigravityMcpToT3Change,
  grokDir,
  opencodeDir,
  openclawDir,
  hermesDir,
  piDir,
  dshDir,
  onDirectoryChange,
  onBrowseDirectory,
  onResetDirectory,
}: DirectorySettingsProps) {
  const { t } = useTranslation();
  const [isSyncingT3, setIsSyncingT3] = useState(false);

  const handleSyncAntigravityToT3Now = async () => {
    setIsSyncingT3(true);
    try {
      const count = await settingsApi.syncAntigravityMcpToT3();
      if (count > 0) {
        toast.success(
          t("settings.syncAntigravityMcpToT3Success", {
            count,
            defaultValue: `已同步到 ${count} 个 T3 Code Antigravity 实例`,
          }),
        );
      } else {
        toast.info(
          t("settings.syncAntigravityMcpToT3NoTargets", {
            defaultValue: "未检测到 T3 Code Antigravity 实例目录",
          }),
        );
      }
    } catch (error) {
      toast.error(
        t("settings.syncAntigravityMcpToT3Failed", {
          error: String(error),
          defaultValue: `同步失败：${String(error)}`,
        }),
      );
    } finally {
      setIsSyncingT3(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* MSkills 配置目录 - 独立区块 */}
      <section className="space-y-4">
        <header className="space-y-1">
          <h3 className="text-sm font-medium">{t("settings.appConfigDir")}</h3>
          <p className="text-xs text-muted-foreground">
            {t("settings.appConfigDirDescription")}
          </p>
        </header>

        <div className="flex items-center gap-2">
          <Input
            value={appConfigDir ?? resolvedDirs.appConfig ?? ""}
            placeholder={t("settings.browsePlaceholderApp")}
            className="text-xs"
            onChange={(event) => onAppConfigChange(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={onBrowseAppConfig}
            title={t("settings.browseDirectory")}
          >
            <FolderSearch className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={onResetAppConfig}
            title={t("settings.resetDefault")}
          >
            <Undo2 className="h-4 w-4" />
          </Button>
        </div>
      </section>

      {/* Claude/Codex 配置目录 - 独立区块 */}
      <section className="space-y-4">
        <header className="space-y-1">
          <h3 className="text-sm font-medium">
            {t("settings.configDirectoryOverride")}
          </h3>
          <p className="text-xs text-muted-foreground">
            {t("settings.configDirectoryDescription")}
          </p>
        </header>

        <DirectoryInput
          label={t("settings.claudeConfigDir")}
          description={undefined}
          value={claudeDir}
          resolvedValue={resolvedDirs.claude}
          placeholder={t("settings.browsePlaceholderClaude")}
          onChange={(val) => onDirectoryChange("claude", val)}
          onBrowse={() => onBrowseDirectory("claude")}
          onReset={() => onResetDirectory("claude")}
        />

        <DirectoryInput
          label={t("settings.codexConfigDir")}
          description={undefined}
          value={codexDir}
          resolvedValue={resolvedDirs.codex}
          placeholder={t("settings.browsePlaceholderCodex")}
          onChange={(val) => onDirectoryChange("codex", val)}
          onBrowse={() => onBrowseDirectory("codex")}
          onReset={() => onResetDirectory("codex")}
        />

        <DirectoryInput
          label={t("settings.geminiConfigDir")}
          description={undefined}
          value={geminiDir}
          resolvedValue={resolvedDirs.gemini}
          placeholder={t("settings.browsePlaceholderGemini")}
          onChange={(val) => onDirectoryChange("gemini", val)}
          onBrowse={() => onBrowseDirectory("gemini")}
          onReset={() => onResetDirectory("gemini")}
        />

        <DirectoryInput
          label={t("settings.antigravityConfigDir", {
            defaultValue: "Antigravity 配置目录",
          })}
          description={undefined}
          value={antigravityDir}
          resolvedValue={resolvedDirs.antigravity}
          placeholder={t("settings.browsePlaceholderAntigravity", {
            defaultValue: "默认为 ~/.gemini/config",
          })}
          onChange={(val) => onDirectoryChange("antigravity", val)}
          onBrowse={() => onBrowseDirectory("antigravity")}
          onReset={() => onResetDirectory("antigravity")}
        />

        {onSyncAntigravityMcpToT3Change ? (
          <div className="space-y-2">
            <ToggleRow
              icon={<RefreshCw className="h-4 w-4 text-primary" />}
              title={t("settings.syncAntigravityMcpToT3", {
                defaultValue: "同步 Antigravity MCP 到 T3 Code",
              })}
              description={t("settings.syncAntigravityMcpToT3Description", {
                defaultValue:
                  "开启后，Antigravity 的 mcp_config.json 变更会同步写入 ~/.t3/userdata/providers/antigravity/*/config/mcp_config.json（新开会话生效）。",
              })}
              checked={syncAntigravityMcpToT3}
              onCheckedChange={(checked) =>
                void onSyncAntigravityMcpToT3Change(checked)
              }
            />
            {syncAntigravityMcpToT3 ? (
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleSyncAntigravityToT3Now}
                  disabled={isSyncingT3}
                >
                  <RefreshCw
                    className={`mr-1.5 h-3.5 w-3.5 ${isSyncingT3 ? "animate-spin" : ""}`}
                  />
                  {t("settings.syncNow", { defaultValue: "立即同步" })}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        <DirectoryInput
          label={t("settings.grokConfigDir")}
          description={undefined}
          value={grokDir}
          resolvedValue={resolvedDirs.grokbuild}
          placeholder={t("settings.browsePlaceholderGrok")}
          onChange={(val) => onDirectoryChange("grokbuild", val)}
          onBrowse={() => onBrowseDirectory("grokbuild")}
          onReset={() => onResetDirectory("grokbuild")}
        />

        <DirectoryInput
          label={t("settings.opencodeConfigDir")}
          description={undefined}
          value={opencodeDir}
          resolvedValue={resolvedDirs.opencode}
          placeholder={t("settings.browsePlaceholderOpencode")}
          onChange={(val) => onDirectoryChange("opencode", val)}
          onBrowse={() => onBrowseDirectory("opencode")}
          onReset={() => onResetDirectory("opencode")}
        />

        <DirectoryInput
          label={t("settings.openclawConfigDir")}
          description={undefined}
          value={openclawDir}
          resolvedValue={resolvedDirs.openclaw}
          placeholder={t("settings.browsePlaceholderOpenclaw")}
          onChange={(val) => onDirectoryChange("openclaw", val)}
          onBrowse={() => onBrowseDirectory("openclaw")}
          onReset={() => onResetDirectory("openclaw")}
        />

        <DirectoryInput
          label={t("settings.hermesConfigDir")}
          description={undefined}
          value={hermesDir}
          resolvedValue={resolvedDirs.hermes}
          placeholder={t("settings.browsePlaceholderHermes")}
          onChange={(val) => onDirectoryChange("hermes", val)}
          onBrowse={() => onBrowseDirectory("hermes")}
          onReset={() => onResetDirectory("hermes")}
        />

        <DirectoryInput
          label={t("settings.piConfigDir")}
          description={undefined}
          value={piDir}
          resolvedValue={resolvedDirs.pi}
          placeholder={t("settings.browsePlaceholderPi")}
          onChange={(val) => onDirectoryChange("pi", val)}
          onBrowse={() => onBrowseDirectory("pi")}
          onReset={() => onResetDirectory("pi")}
        />

        <DirectoryInput
          label={t("settings.dshConfigDir")}
          description={t("settings.dshConfigDirDescription")}
          value={dshDir}
          resolvedValue={resolvedDirs.dsh}
          placeholder={t("settings.browsePlaceholderDsh")}
          onChange={(val) => onDirectoryChange("dsh", val)}
          onBrowse={() => onBrowseDirectory("dsh")}
          onReset={() => onResetDirectory("dsh")}
        />
      </section>
    </div>
  );
}

interface DirectoryInputProps {
  label: string;
  description?: string;
  value?: string;
  resolvedValue: string;
  placeholder?: string;
  onChange: (value?: string) => void;
  onBrowse: () => Promise<void>;
  onReset: () => Promise<void>;
}

function DirectoryInput({
  label,
  description,
  value,
  resolvedValue,
  placeholder,
  onChange,
  onBrowse,
  onReset,
}: DirectoryInputProps) {
  const { t } = useTranslation();
  const displayValue = useMemo(
    () => value ?? resolvedValue ?? "",
    [value, resolvedValue],
  );

  return (
    <div className="space-y-1.5">
      <div className="space-y-1">
        <p className="text-xs font-medium text-foreground">{label}</p>
        {description ? (
          <p className="text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        <Input
          aria-label={label}
          value={displayValue}
          placeholder={placeholder}
          className="text-xs"
          onChange={(event) => onChange(event.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={onBrowse}
          title={t("settings.browseDirectory")}
        >
          <FolderSearch className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={onReset}
          title={t("settings.resetDefault")}
        >
          <Undo2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
