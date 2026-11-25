import { useEffect, useMemo, useState } from "react";
import { FolderSearch, RefreshCw, Undo2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SegmentedControl } from "@/components/settings/SettingsSection";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { settingsApi, type AppId } from "@/lib/api";
import type { ResolvedDirectories } from "@/hooks/useSettings";

type DirectoryAppId = Exclude<AppId, "claude-desktop" | "mcode">;

interface DirectorySettingsProps {
  resolvedDirs: ResolvedDirectories;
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
  dshProfile?: string;
  onDshProfileChange?: (profile: string) => void | Promise<unknown>;
  onDirectoryChange: (app: DirectoryAppId, value?: string) => void;
  onBrowseDirectory: (app: DirectoryAppId) => Promise<void>;
  onResetDirectory: (app: DirectoryAppId) => Promise<void>;
}

export function DirectorySettings({
  resolvedDirs,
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
  dshProfile = "web",
  onDshProfileChange,
  onDirectoryChange,
  onBrowseDirectory,
  onResetDirectory,
}: DirectorySettingsProps) {
  const { t } = useTranslation();
  const [isSyncingT3, setIsSyncingT3] = useState(false);
  const savedProfile = dshProfile || "web";
  const [profile, setProfile] = useState(savedProfile);
  useEffect(() => setProfile(savedProfile), [savedProfile]);
  const profileValid = /^[A-Za-z0-9_-]*$/.test(profile.trim());
  const commitProfile = (nextOverride?: string) => {
    const raw = nextOverride ?? profile;
    if (!/^[A-Za-z0-9_-]*$/.test(raw.trim())) return;
    const next = raw.trim() || "web";
    setProfile(next);
    if (next !== savedProfile) {
      void onDshProfileChange?.(next);
    }
  };

  const effectiveDshRoot = (dshDir ?? resolvedDirs.dsh ?? "").trim();
  const effectiveProfile = (profileValid && profile.trim()) || savedProfile;
  const pathSep = effectiveDshRoot.includes("\\") ? "\\" : "/";
  const normalizedDshRoot = effectiveDshRoot.replace(/[\\/]+$/, "");
  const dshPatchPath = normalizedDshRoot
    ? `${normalizedDshRoot}${pathSep}profiles${pathSep}${effectiveProfile}${pathSep}cordis.patch.yml`
    : `profiles${pathSep}${effectiveProfile}${pathSep}cordis.patch.yml`;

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
      {/* 工具配置目录 - 独立区块 */}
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

        <div className="rounded-xl border border-border/75 bg-muted/20 p-4 space-y-4">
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
            <div className="border-t border-border/50 pt-3.5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Label
                      htmlFor="sync-antigravity-mcp-t3"
                      className="text-xs font-medium text-foreground cursor-pointer"
                    >
                      {t("settings.syncAntigravityMcpToT3", {
                        defaultValue: "同步 Antigravity MCP 到 T3 Code",
                      })}
                    </Label>
                    <span className="rounded-full border border-border/80 bg-background/80 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                      {t("dsh.autoSavedBadge", { defaultValue: "即时保存" })}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {t("settings.syncAntigravityMcpToT3Description", {
                      defaultValue:
                        "开启后，Antigravity 的 mcp_config.json 变更会同步写入 ~/.t3/userdata/providers/antigravity/*/config/mcp_config.json（新开会话生效）。",
                    })}
                  </p>
                </div>

                <div className="flex shrink-0 items-center justify-end gap-2.5">
                  {syncAntigravityMcpToT3 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleSyncAntigravityToT3Now}
                      disabled={isSyncingT3}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${isSyncingT3 ? "animate-spin" : ""}`}
                      />
                      {t("settings.syncNow", { defaultValue: "立即同步" })}
                    </Button>
                  ) : null}
                  <Switch
                    id="sync-antigravity-mcp-t3"
                    checked={syncAntigravityMcpToT3}
                    onCheckedChange={(checked) =>
                      void onSyncAntigravityMcpToT3Change(checked)
                    }
                    aria-label={t("settings.syncAntigravityMcpToT3", {
                      defaultValue: "同步 Antigravity MCP 到 T3 Code",
                    })}
                  />
                </div>
              </div>
            </div>
          ) : null}
        </div>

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

        <div className="rounded-xl border border-border/75 bg-muted/20 p-4 space-y-4">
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

          {onDshProfileChange ? (
            <div className="space-y-2 border-t border-border/50 pt-3.5">
              <div className="space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="dsh-profile" className="text-xs font-medium">
                    {t("dsh.profile")}
                  </Label>
                  <span className="rounded-full border border-border/80 bg-background/80 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                    {t("dsh.autoSavedBadge", { defaultValue: "即时保存" })}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("dsh.profileShortHint", {
                    defaultValue:
                      "供应商与 MCP 使用此档案；Skills 和 Prompts 共用上方根目录。",
                  })}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl<string>
                  value={effectiveProfile}
                  onChange={(preset) => commitProfile(preset)}
                  ariaLabel={`${t("dsh.profile")} (web / desktop)`}
                  className="shrink-0"
                  options={[
                    { value: "web", label: "web", className: "font-mono" },
                    {
                      value: "desktop",
                      label: "desktop",
                      className: "font-mono",
                    },
                  ]}
                />
                <Input
                  id="dsh-profile"
                  value={profile}
                  onChange={(e) => setProfile(e.target.value)}
                  onBlur={() => commitProfile()}
                  onKeyDown={(e) => e.key === "Enter" && commitProfile()}
                  aria-invalid={!profileValid}
                  placeholder="web"
                  className="font-mono text-xs flex-1 min-w-[140px]"
                />
              </div>

              {!profileValid ? (
                <p className="text-xs text-destructive">
                  {t("dsh.profileInvalid")}
                </p>
              ) : (
                <p className="truncate font-mono text-[11px] text-muted-foreground">
                  {t("dsh.profileFileHint", {
                    path: dshPatchPath,
                    defaultValue: "生效位置：{{path}}",
                  })}
                </p>
              )}
            </div>
          ) : null}
        </div>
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
          className="font-mono text-xs"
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
