import React, { useMemo, useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  Activity,
  Save,
  Plus,
  AlertCircle,
  Check,
  ChevronRight,
  Loader2,
  Search,
  Wand2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import JsonEditor from "@/components/JsonEditor";
import type { AppId } from "@/lib/api/types";
import { McpServer, McpServerSpec, McpTestResult, VisibleApps } from "@/types";
import { mcpApi } from "@/lib/api/mcp";
import { mcpPresets, getMcpPresetWithDescription } from "@/config/mcpPresets";
import { APP_ICON_MAP, MCP_APP_IDS, type McpAppId } from "@/config/appConfig";
import McpWizardModal from "./McpWizardModal";
import {
  extractErrorMessage,
  translateMcpBackendError,
} from "@/utils/errorUtils";
import {
  tomlToMcpServer,
  extractIdFromToml,
  mcpServerToToml,
} from "@/utils/tomlUtils";
import { normalizeTomlText } from "@/utils/textNormalization";
import { formatJSON, parseSmartMcpJson } from "@/utils/formatters";
import { useMcpValidation } from "./useMcpValidation";
import {
  clearMcpHealthResult,
  setMcpHealthResult,
  useMcpHealth,
  useUpsertMcpServer,
} from "@/hooks/useMcp";
import { FullScreenPanel } from "@/components/common/FullScreenPanel";
import { SkillMarkdownPreview } from "@/components/skills/SkillMarkdownPreview";
import { getMcpTagBadgeClass } from "@/utils/mcpTags";
import { cn } from "@/lib/utils";

function isMcpAppVisible(app: McpAppId, visibleApps?: VisibleApps): boolean {
  if (!visibleApps) return true;
  return app === "claude"
    ? Boolean(visibleApps.claude || visibleApps["claude-desktop"])
    : Boolean(visibleApps[app]);
}

interface McpFormModalProps {
  editingId?: string;
  initialData?: McpServer;
  onSave: () => Promise<void>;
  onClose: () => void;
  existingIds?: string[];
  existingTags?: string[];
  defaultFormat?: "json" | "toml";
  defaultEnabledApps?: AppId[];
  visibleApps?: VisibleApps;
}

const McpFormModal: React.FC<McpFormModalProps> = ({
  editingId,
  initialData,
  onSave,
  onClose,
  existingIds = [],
  existingTags = [],
  defaultFormat = "json",
  defaultEnabledApps = ["claude", "codex", "gemini", "grokbuild"],
  visibleApps,
}) => {
  const { t } = useTranslation();
  const { formatTomlError, validateTomlConfig, validateJsonConfig } =
    useMcpValidation();

  const upsertMutation = useUpsertMcpServer();
  const { results: cachedHealthResults } = useMcpHealth();

  const existingAllTags = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const tag of existingTags) {
      const trimmed = tag.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(trimmed);
      }
    }
    return list.sort((a, b) => a.localeCompare(b));
  }, [existingTags]);

  const [formId, setFormId] = useState(
    () => editingId || initialData?.id || "",
  );
  const [formName, setFormName] = useState(initialData?.name || "");
  const [formDescription, setFormDescription] = useState(
    initialData?.description || "",
  );
  const [formHomepage, setFormHomepage] = useState(initialData?.homepage || "");
  const [formDocs, setFormDocs] = useState(initialData?.docs || "");
  const [formTags, setFormTags] = useState(initialData?.tags?.join(", ") || "");

  const [enabledApps, setEnabledApps] = useState<{
    claude: boolean;
    codex: boolean;
    gemini: boolean;
    antigravity: boolean;
    grokbuild: boolean;
    opencode: boolean;
    openclaw: boolean;
    hermes: boolean;
    mcode: boolean;
    dsh: boolean;
  }>(() => {
    if (initialData?.apps) {
      return {
        ...initialData.apps,
        antigravity: initialData.apps.antigravity ?? false,
        grokbuild: initialData.apps.grokbuild ?? false,
        mcode: initialData.apps.mcode ?? false,
        dsh: initialData.apps.dsh ?? false,
      };
    }
    const allowedVisibleApps = visibleApps
      ? MCP_APP_IDS.filter((app) => isMcpAppVisible(app, visibleApps))
      : null;
    const activeVisibleSet =
      allowedVisibleApps && allowedVisibleApps.length > 0
        ? new Set(allowedVisibleApps)
        : null;
    const isDefaultAppEnabled = (app: McpAppId) =>
      defaultEnabledApps.includes(app) &&
      (!activeVisibleSet || activeVisibleSet.has(app));

    return {
      claude: isDefaultAppEnabled("claude"),
      codex: isDefaultAppEnabled("codex"),
      gemini: isDefaultAppEnabled("gemini"),
      antigravity: isDefaultAppEnabled("antigravity"),
      grokbuild: isDefaultAppEnabled("grokbuild"),
      opencode: isDefaultAppEnabled("opencode"),
      openclaw: defaultEnabledApps.includes("openclaw") && !activeVisibleSet,
      hermes: isDefaultAppEnabled("hermes"),
      mcode: isDefaultAppEnabled("mcode"),
      dsh: isDefaultAppEnabled("dsh"),
    };
  });

  const isEditing = !!editingId;

  const hasAdditionalInfo = !!(
    initialData?.description ||
    initialData?.tags?.length ||
    initialData?.homepage ||
    initialData?.docs
  );

  const [showMetadata, setShowMetadata] = useState(
    isEditing ? hasAdditionalInfo : false,
  );

  const useToml = defaultFormat === "toml";

  const [formConfig, setFormConfig] = useState(() => {
    const spec = initialData?.server;
    if (!spec) return "";
    if (useToml) {
      return mcpServerToToml(spec);
    }
    return JSON.stringify(spec, null, 2);
  });

  const [configError, setConfigError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = React.useRef(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<McpTestResult | null>(() =>
    editingId ? (cachedHealthResults[editingId] ?? null) : null,
  );
  const [hasTestedInModal, setHasTestedInModal] = useState(false);
  const [isResultStale, setIsResultStale] = useState(false);
  const [toolFilter, setToolFilter] = useState("");
  const testRunIdRef = React.useRef<string | null>(null);
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [idError, setIdError] = useState("");
  const [isDarkMode, setIsDarkMode] = useState(false);

  useEffect(() => {
    return () => {
      if (testRunIdRef.current) {
        void mcpApi.cancelTest(testRunIdRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setIsDarkMode(document.documentElement.classList.contains("dark"));

    const observer = new MutationObserver(() => {
      setIsDarkMode(document.documentElement.classList.contains("dark"));
    });

    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    return () => observer.disconnect();
  }, []);

  const visibleAppIds = useMemo<McpAppId[]>(() => {
    if (!visibleApps) return MCP_APP_IDS;
    const filtered = MCP_APP_IDS.filter((app) => {
      if (isEditing && initialData?.apps?.[app]) return true;
      return isMcpAppVisible(app, visibleApps);
    });
    return filtered.length > 0 ? filtered : MCP_APP_IDS;
  }, [visibleApps, isEditing, initialData]);

  const wizardInitialSpec = useMemo(() => {
    const fallback = initialData?.server;
    if (!formConfig.trim()) {
      return fallback;
    }

    if (useToml) {
      try {
        return tomlToMcpServer(formConfig);
      } catch {
        return fallback;
      }
    }

    try {
      const { config } = parseSmartMcpJson(formConfig);
      if (config && typeof config === "object" && !Array.isArray(config)) {
        return config as McpServerSpec;
      }
      return fallback;
    } catch {
      return fallback;
    }
  }, [formConfig, initialData, useToml]);

  const detectedTransport = useMemo(() => {
    const specType = wizardInitialSpec?.type;
    if (specType === "http" || specType === "sse") {
      return specType.toUpperCase();
    }
    if (wizardInitialSpec?.url && !wizardInitialSpec?.command) {
      return "HTTP";
    }
    return "STDIO";
  }, [wizardInitialSpec]);

  const [selectedPreset, setSelectedPreset] = useState<number | null>(
    isEditing ? null : -1,
  );

  const handleIdChange = (value: string) => {
    setFormId(value);
    if (!isEditing) {
      const exists = existingIds.includes(value.trim());
      setIdError(exists ? t("mcp.error.idExists") : "");
    }
  };

  const ensureUniqueId = (base: string): string => {
    let candidate = base.trim();
    if (!candidate) candidate = "mcp-server";
    if (!existingIds.includes(candidate)) return candidate;
    let i = 1;
    while (existingIds.includes(`${candidate}-${i}`)) i++;
    return `${candidate}-${i}`;
  };

  const markConfigMutated = () => {
    if (testResult) {
      setIsResultStale(true);
    }
  };

  const applyPreset = (index: number) => {
    if (index < 0 || index >= mcpPresets.length) return;
    const preset = mcpPresets[index];
    const presetWithDesc = getMcpPresetWithDescription(preset, t);

    const id = ensureUniqueId(presetWithDesc.id);
    setFormId(id);
    setFormName(presetWithDesc.name || presetWithDesc.id);
    setFormDescription(presetWithDesc.description || "");
    setFormHomepage(presetWithDesc.homepage || "");
    setFormDocs(presetWithDesc.docs || "");
    setFormTags(presetWithDesc.tags?.join(", ") || "");

    if (useToml) {
      const toml = mcpServerToToml(presetWithDesc.server);
      setFormConfig(toml);
      setConfigError(validateTomlConfig(toml));
    } else {
      const json = JSON.stringify(presetWithDesc.server, null, 2);
      setFormConfig(json);
      setConfigError(validateJsonConfig(json));
    }
    setSelectedPreset(index);
    markConfigMutated();
  };

  const applyCustom = () => {
    setSelectedPreset(-1);
    setFormId("");
    setFormName("");
    setFormDescription("");
    setFormHomepage("");
    setFormDocs("");
    setFormTags("");
    setFormConfig("");
    setConfigError("");
    markConfigMutated();
  };

  const handleConfigChange = (value: string) => {
    const nextValue = useToml ? normalizeTomlText(value) : value;
    setFormConfig(nextValue);
    markConfigMutated();

    if (useToml) {
      const err = validateTomlConfig(nextValue);
      if (err) {
        setConfigError(err);
        return;
      }

      if (nextValue.trim() && !formId.trim()) {
        const extractedId = extractIdFromToml(nextValue);
        if (extractedId) {
          setFormId(extractedId);
        }
      }
    } else {
      try {
        const result = parseSmartMcpJson(value);
        const configJson = JSON.stringify(result.config);
        const validationErr = validateJsonConfig(configJson);

        if (validationErr) {
          setConfigError(validationErr);
          return;
        }

        if (result.id && !formId.trim() && !isEditing) {
          const uniqueId = ensureUniqueId(result.id);
          setFormId(uniqueId);

          if (!formName.trim()) {
            setFormName(result.id);
          }
        }

        setConfigError("");
      } catch (err: any) {
        const errorMessage = err?.message || String(err);
        setConfigError(t("mcp.error.jsonInvalid") + ": " + errorMessage);
      }
    }
  };

  const handleFormatConfig = () => {
    if (useToml || !formConfig.trim()) return;
    try {
      const formatted = formatJSON(formConfig);
      setFormConfig(formatted);
      setConfigError(validateJsonConfig(formatted));
      toast.success(t("common.formatSuccess", { defaultValue: "格式化成功" }), {
        closeButton: true,
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      toast.error(
        t("common.formatError", {
          defaultValue: "格式化失败：{{error}}",
          error: errorMessage,
        }),
      );
    }
  };

  const handleWizardApply = (title: string, json: string) => {
    if (!isEditing) {
      setFormId(title);
    }
    if (!formName.trim()) {
      setFormName(title);
    }
    if (useToml) {
      try {
        const server = JSON.parse(json) as McpServerSpec;
        const toml = mcpServerToToml(server);
        setFormConfig(toml);
        setConfigError(validateTomlConfig(toml));
      } catch {
        setConfigError(t("mcp.error.jsonInvalid"));
      }
    } else {
      setFormConfig(json);
      setConfigError(validateJsonConfig(json));
    }
    markConfigMutated();
  };

  const parseDraftSpec = (): McpServerSpec | null => {
    if (useToml) {
      const tomlError = validateTomlConfig(formConfig);
      setConfigError(tomlError);
      if (tomlError) {
        toast.error(t("mcp.error.tomlInvalid"), { duration: 3000 });
        return null;
      }

      if (!formConfig.trim()) {
        return {
          type: "stdio",
          command: "",
          args: [],
        };
      }
      try {
        return tomlToMcpServer(formConfig);
      } catch (e: any) {
        const msg = e?.message || String(e);
        setConfigError(formatTomlError(msg));
        toast.error(t("mcp.error.tomlInvalid"), { duration: 4000 });
        return null;
      }
    }

    if (!formConfig.trim()) {
      return {
        type: "stdio",
        command: "",
        args: [],
      };
    }
    try {
      const result = parseSmartMcpJson(formConfig);
      if (
        result.config &&
        typeof result.config === "object" &&
        Object.prototype.hasOwnProperty.call(result.config, "mcpServers")
      ) {
        const err = t("mcp.error.singleServerObjectRequired");
        setConfigError(err);
        toast.error(err, { duration: 4000 });
        return null;
      }
      return result.config as McpServerSpec;
    } catch (e: any) {
      const errorMessage = e?.message || String(e);
      setConfigError(t("mcp.error.jsonInvalid") + ": " + errorMessage);
      toast.error(t("mcp.error.jsonInvalid"), { duration: 4000 });
      return null;
    }
  };

  const validateSpecRequiredFields = (serverSpec: McpServerSpec): boolean => {
    if (serverSpec?.type === "stdio" && !serverSpec?.command?.trim()) {
      toast.error(t("mcp.error.commandRequired"), { duration: 3000 });
      return false;
    }
    if (
      (serverSpec?.type === "http" || serverSpec?.type === "sse") &&
      !serverSpec?.url?.trim()
    ) {
      toast.error(t("mcp.wizard.urlRequired"), { duration: 3000 });
      return false;
    }
    return true;
  };

  const handleCancelTest = async () => {
    const activeId = testRunIdRef.current;
    testRunIdRef.current = null;
    setTesting(false);
    if (activeId) {
      await mcpApi.cancelTest(activeId);
    }
  };

  const handleTestSpec = async () => {
    if (testing) return;
    const serverSpec = parseDraftSpec();
    if (!serverSpec || !validateSpecRequiredFields(serverSpec)) {
      return;
    }

    const testId = `form:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    testRunIdRef.current = testId;
    setTesting(true);
    setToolFilter("");
    try {
      const result = await mcpApi.testSpec(serverSpec, testId);
      if (testRunIdRef.current === testId) {
        setTestResult(result);
        setHasTestedInModal(true);
        setIsResultStale(false);
      }
    } catch (error: any) {
      if (testRunIdRef.current === testId) {
        setTestResult({
          status: "failed",
          transport: serverSpec.type ?? "stdio",
          latencyMs: 0,
          checkedAt: Date.now(),
          errorSummary: extractErrorMessage(error) || String(error),
        });
        setHasTestedInModal(true);
        setIsResultStale(false);
      }
    } finally {
      if (testRunIdRef.current === testId) {
        testRunIdRef.current = null;
        setTesting(false);
      }
    }
  };

  const handleSubmit = async () => {
    if (savingRef.current) return;

    const trimmedId = formId.trim();
    if (!trimmedId) {
      toast.error(t("mcp.error.idRequired"), { duration: 3000 });
      return;
    }

    if (!isEditing && existingIds.includes(trimmedId)) {
      setIdError(t("mcp.error.idExists"));
      return;
    }

    const serverSpec = parseDraftSpec();
    if (!serverSpec || !validateSpecRequiredFields(serverSpec)) {
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      const nameTrimmed = (formName || trimmedId).trim();
      const finalName = nameTrimmed || trimmedId;

      const entry: McpServer = {
        ...(initialData ? { ...initialData } : {}),
        id: trimmedId,
        name: finalName,
        server: serverSpec,
        apps: enabledApps,
      };

      const descriptionTrimmed = formDescription.trim();
      if (descriptionTrimmed) {
        entry.description = descriptionTrimmed;
      } else {
        delete entry.description;
      }

      const homepageTrimmed = formHomepage.trim();
      if (homepageTrimmed) {
        entry.homepage = homepageTrimmed;
      } else {
        delete entry.homepage;
      }

      const docsTrimmed = formDocs.trim();
      if (docsTrimmed) {
        entry.docs = docsTrimmed;
      } else {
        delete entry.docs;
      }

      const parsedTags = formTags
        .split(",")
        .map((tag) => tag.trim())
        .filter((tag) => tag.length > 0);
      if (parsedTags.length > 0) {
        entry.tags = parsedTags;
      } else {
        delete entry.tags;
      }

      await upsertMutation.mutateAsync(entry);
      if (testResult && !isResultStale && hasTestedInModal) {
        setMcpHealthResult(trimmedId, testResult);
      } else if (isResultStale) {
        clearMcpHealthResult(trimmedId);
      }
      toast.success(t("common.success"), { closeButton: true });
      await onSave();
    } catch (error: any) {
      const detail = extractErrorMessage(error);
      const mapped = translateMcpBackendError(detail, t);
      const msg = mapped || detail || t("mcp.error.saveFailed");
      toast.error(msg, { duration: mapped || detail ? 6000 : 4000 });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const getFormTitle = () => {
    return isEditing ? t("mcp.editServer") : t("mcp.addServer");
  };

  return (
    <>
      <FullScreenPanel
        isOpen={true}
        title={getFormTitle()}
        headerExtra={
          <span className="inline-flex items-center rounded border border-border-default bg-muted/70 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
            {detectedTransport}
          </span>
        }
        fullBleedContent={true}
        onClose={() => {
          if (!savingRef.current) onClose();
        }}
        footerLeft={
          testing ? (
            <Button
              type="button"
              variant="outline"
              onClick={handleCancelTest}
              className="gap-1.5"
            >
              <X size={14} />
              {t("mcp.health.cancelTest")}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={handleTestSpec}
              disabled={saving}
              className="gap-1.5"
            >
              <Activity size={14} />
              {testResult
                ? t("mcp.health.retest")
                : t("mcp.health.testConnection")}
            </Button>
          )
        }
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                if (!savingRef.current) onClose();
              }}
              disabled={saving}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              onClick={handleSubmit}
              disabled={saving || (!isEditing && !!idError)}
              className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed gap-1.5"
            >
              {isEditing ? <Save size={15} /> : <Plus size={15} />}
              {saving
                ? t("common.saving")
                : isEditing
                  ? t("common.save")
                  : t("common.add")}
            </Button>
          </>
        }
      >
        <div className="flex flex-1 min-h-0 flex-col overflow-y-auto md:grid md:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] md:grid-rows-[minmax(0,1fr)] md:overflow-hidden">
          {/* 左栏：紧凑基础信息 + 吃满剩余高度的编辑器 */}
          <div className="flex shrink-0 flex-col md:min-h-0 md:overflow-y-auto md:border-r md:border-border-default">
            <div className="border-b border-border-default px-6 py-4 space-y-3.5 flex-shrink-0">
              {/* 预设选择（仅新增时展示） */}
              {!isEditing && (
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-2">
                    {t("mcp.presets.title")}
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={applyCustom}
                      className={cn(
                        "inline-flex items-center px-3 py-1 rounded-md text-xs font-medium transition-colors border",
                        selectedPreset === -1
                          ? "border-primary/40 bg-primary/10 text-primary"
                          : "border-border-default bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {t("presetSelector.custom")}
                    </button>
                    {mcpPresets.map((preset, idx) => {
                      const descriptionKey = `mcp.presets.${preset.id}.description`;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyPreset(idx)}
                          className={cn(
                            "inline-flex items-center px-3 py-1 rounded-md text-xs font-medium transition-colors border",
                            selectedPreset === idx
                              ? "border-primary/40 bg-primary/10 text-primary"
                              : "border-border-default bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground",
                          )}
                          title={t(descriptionKey)}
                        >
                          {preset.id}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ID 与 显示名称 并排双列 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="mcp-form-id"
                      className="block text-xs font-medium text-muted-foreground"
                    >
                      {t("mcp.form.title")}{" "}
                      <span className="text-red-500">*</span>
                    </label>
                    {!isEditing && idError && (
                      <span className="text-[11px] text-red-500 dark:text-red-400">
                        {idError}
                      </span>
                    )}
                  </div>
                  <Input
                    id="mcp-form-id"
                    type="text"
                    placeholder={t("mcp.form.titlePlaceholder")}
                    value={formId}
                    onChange={(e) => handleIdChange(e.target.value)}
                    disabled={isEditing}
                    className={cn("h-8 text-sm", isEditing && "font-mono")}
                  />
                </div>

                <div>
                  <label
                    htmlFor="mcp-form-name"
                    className="block text-xs font-medium text-muted-foreground mb-1.5"
                  >
                    {t("mcp.form.name")}
                  </label>
                  <Input
                    id="mcp-form-name"
                    type="text"
                    placeholder={t("mcp.form.namePlaceholder")}
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="h-8 text-sm"
                  />
                </div>
              </div>

              {/* 启用到哪些应用（品牌图标芯片 + 跟随 visibleApps） */}
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-2">
                  {t("mcp.form.enabledApps")}
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {visibleAppIds.map((app) => {
                    const checked = Boolean(enabledApps[app]);
                    const appMeta = APP_ICON_MAP[app];
                    const checkboxId = `enable-${app}`;
                    return (
                      <div
                        key={app}
                        onClick={() =>
                          setEnabledApps((prev) => ({
                            ...prev,
                            [app]: !Boolean(prev[app]),
                          }))
                        }
                        className={cn(
                          "inline-flex h-7 cursor-pointer select-none items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors",
                          checked
                            ? "border-primary/45 bg-primary/10 text-foreground"
                            : "border-border-default bg-transparent text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                        )}
                      >
                        <Checkbox
                          id={checkboxId}
                          checked={checked}
                          onClick={(e) => e.stopPropagation()}
                          onCheckedChange={(next: boolean) =>
                            setEnabledApps((prev) => ({
                              ...prev,
                              [app]: Boolean(next),
                            }))
                          }
                          className="sr-only"
                        />
                        <span
                          aria-hidden="true"
                          className={cn(
                            "pointer-events-none inline-flex items-center justify-center transition-opacity",
                            checked ? "opacity-100" : "opacity-50 grayscale",
                          )}
                        >
                          {appMeta.icon}
                        </span>
                        <label
                          htmlFor={checkboxId}
                          onClick={(e) => e.stopPropagation()}
                          className="cursor-pointer select-none"
                        >
                          {t(`mcp.unifiedPanel.apps.${app}`)}
                        </label>
                        {checked && (
                          <Check
                            aria-hidden="true"
                            className="pointer-events-none h-3 w-3 text-primary"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 附加信息折叠区 */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowMetadata((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                >
                  <ChevronRight
                    size={13}
                    className={cn(
                      "transition-transform duration-150",
                      showMetadata && "rotate-90",
                    )}
                  />
                  {t("mcp.form.additionalInfo")}
                </button>

                {showMetadata && (
                  <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11.5px] font-medium text-muted-foreground mb-1">
                        {t("mcp.form.description")}
                      </label>
                      <Input
                        type="text"
                        placeholder={t("mcp.form.descriptionPlaceholder")}
                        value={formDescription}
                        onChange={(e) => setFormDescription(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-medium text-muted-foreground mb-1">
                        {t("mcp.form.tags")}
                      </label>
                      <Input
                        type="text"
                        placeholder={t("mcp.form.tagsPlaceholder")}
                        value={formTags}
                        onChange={(e) => setFormTags(e.target.value)}
                        className="h-8 text-xs"
                      />
                      {existingAllTags.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {existingAllTags.map((tag) => {
                            const currentTags = formTags
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean);
                            const isActive = currentTags.some(
                              (tItem) =>
                                tItem.toLowerCase() === tag.toLowerCase(),
                            );
                            return (
                              <button
                                key={tag}
                                type="button"
                                onClick={() => {
                                  const next = isActive
                                    ? currentTags.filter(
                                        (tItem) =>
                                          tItem.toLowerCase() !==
                                          tag.toLowerCase(),
                                      )
                                    : [...currentTags, tag];
                                  setFormTags(next.join(", "));
                                }}
                                className={cn(
                                  "inline-flex h-[19px] items-center rounded-[5px] border px-1.5 text-[10.5px] font-medium transition-all",
                                  getMcpTagBadgeClass(tag),
                                  isActive
                                    ? "ring-1 ring-current opacity-100"
                                    : "opacity-75 hover:opacity-100",
                                )}
                              >
                                {isActive ? "✓ " : "+ "}#{tag}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-medium text-muted-foreground mb-1">
                        {t("mcp.form.homepage")}
                      </label>
                      <Input
                        type="text"
                        placeholder={t("mcp.form.homepagePlaceholder")}
                        value={formHomepage}
                        onChange={(e) => setFormHomepage(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-medium text-muted-foreground mb-1">
                        {t("mcp.form.docs")}
                      </label>
                      <Input
                        type="text"
                        placeholder={t("mcp.form.docsPlaceholder")}
                        value={formDocs}
                        onChange={(e) => setFormDocs(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 编辑器区域：占满左栏全部剩余高度 */}
            <div className="flex flex-1 min-h-[220px] flex-col px-6 py-4 gap-2">
              <div className="flex items-center justify-between gap-2 flex-shrink-0">
                <label className="text-xs font-semibold text-foreground">
                  {useToml
                    ? t("mcp.form.tomlConfig")
                    : t("mcp.form.jsonConfig")}
                </label>
                <div className="flex items-center gap-1">
                  {!useToml && (
                    <button
                      type="button"
                      onClick={handleFormatConfig}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      {t("common.format", { defaultValue: "格式化" })}
                    </button>
                  )}
                  {(isEditing || selectedPreset === -1) && (
                    <button
                      type="button"
                      onClick={() => setIsWizardOpen(true)}
                      className="inline-flex items-center rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10 transition-colors"
                    >
                      {t("mcp.form.useWizard")}
                    </button>
                  )}
                </div>
              </div>
              <div className="flex-1 min-h-0 flex flex-col">
                <div className="flex-1 min-h-0">
                  <JsonEditor
                    value={formConfig}
                    onChange={handleConfigChange}
                    placeholder={
                      useToml
                        ? t("mcp.form.tomlPlaceholder")
                        : t("mcp.form.jsonPlaceholder")
                    }
                    darkMode={isDarkMode}
                    rows={12}
                    showValidation={!useToml}
                    language={useToml ? "javascript" : "json"}
                    height="100%"
                    hideFormatButton={true}
                  />
                </div>
                {configError && (
                  <div className="flex items-center gap-1.5 mt-2 text-red-500 dark:text-red-400 text-xs flex-shrink-0">
                    <AlertCircle size={14} className="shrink-0" />
                    <span>{configError}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 右栏：常驻实时诊断与工具检视器（第二层中性底面，与左栏清晰区分） */}
          <div className="flex shrink-0 flex-col bg-muted/55 dark:bg-zinc-900/50 border-t md:border-t-0 md:min-h-0 md:overflow-hidden border-border-default">
            <McpInspectorPane
              testing={testing}
              result={testResult}
              isStale={isResultStale}
              toolFilter={toolFilter}
              onToolFilterChange={setToolFilter}
              onTriggerTest={handleTestSpec}
            />
          </div>
        </div>
      </FullScreenPanel>

      {/* Wizard Modal */}
      <McpWizardModal
        isOpen={isWizardOpen}
        onClose={() => setIsWizardOpen(false)}
        onApply={handleWizardApply}
        initialTitle={formId}
        initialServer={wizardInitialSpec}
      />
    </>
  );
};

interface McpInspectorPaneProps {
  testing: boolean;
  result: McpTestResult | null;
  isStale: boolean;
  toolFilter: string;
  onToolFilterChange: (value: string) => void;
  onTriggerTest: () => void;
}

function getToolSummaryLine(description?: string): string {
  if (!description) return "";
  const firstLine =
    description
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "";
  return firstLine
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/[*_`]/g, "")
    .trim();
}

const McpInspectorPane: React.FC<McpInspectorPaneProps> = ({
  testing,
  result,
  isStale,
  toolFilter,
  onToolFilterChange,
  onTriggerTest,
}) => {
  const { t } = useTranslation();
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>(
    {},
  );

  // 结果刷新时初始化展开策略：<=3 个工具默认全展开，多工具默认紧凑收起
  useEffect(() => {
    if (!result || result.status !== "ok") {
      setExpandedTools({});
      return;
    }
    const tools = result.tools ?? [];
    if (tools.length <= 3) {
      const next: Record<string, boolean> = {};
      for (const tool of tools) {
        next[tool.name] = true;
      }
      setExpandedTools(next);
    } else {
      setExpandedTools({});
    }
  }, [result]);

  if (testing) {
    return (
      <>
        <div className="border-b border-border-default bg-blue-500/[0.08] px-5 py-3 flex flex-col gap-0.5 flex-shrink-0">
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-blue-700 dark:text-blue-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {t("mcp.health.testingConnection")}
          </span>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-2.5 text-muted-foreground">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border-default bg-card shadow-sm">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
          </div>
          <p className="text-xs font-medium text-foreground">
            {t("mcp.health.probing")}
          </p>
        </div>
      </>
    );
  }

  if (!result) {
    return (
      <>
        <div className="border-b border-border-default bg-card/70 px-5 py-3 flex-shrink-0">
          <span className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/45" />
            {t("mcp.health.inspectorTitle")}
          </span>
        </div>
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-2.5 text-muted-foreground">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border-default bg-card shadow-sm">
            <Activity className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="text-xs font-medium text-foreground">
            {t("mcp.health.inspectorEmptyTitle")}
          </div>
          <p className="max-w-[260px] text-xs leading-relaxed text-muted-foreground">
            {t("mcp.health.inspectorEmptyHint")}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onTriggerTest}
            className="mt-1 h-7 bg-card text-xs"
          >
            {t("mcp.health.testNow")}
          </Button>
        </div>
      </>
    );
  }

  if (result.status === "ok") {
    const tools = result.tools ?? [];
    const q = toolFilter.trim().toLowerCase();
    const filteredTools = tools.filter(
      (tool) =>
        !q ||
        tool.name.toLowerCase().includes(q) ||
        (tool.description?.toLowerCase().includes(q) ?? false) ||
        (tool.title?.toLowerCase().includes(q) ?? false),
    );
    const serverLabel = [result.serverInfo?.name, result.serverInfo?.version]
      .filter(Boolean)
      .join("@");

    const allFilteredExpanded =
      filteredTools.length > 0 &&
      filteredTools.every((tool) => Boolean(expandedTools[tool.name]));

    const toggleAllFiltered = () => {
      if (allFilteredExpanded) {
        setExpandedTools((prev) => {
          const next = { ...prev };
          for (const tool of filteredTools) {
            next[tool.name] = false;
          }
          return next;
        });
      } else {
        setExpandedTools((prev) => {
          const next = { ...prev };
          for (const tool of filteredTools) {
            next[tool.name] = true;
          }
          return next;
        });
      }
    };

    return (
      <>
        <div className="border-b border-border-default bg-card/85 px-4 py-3 flex flex-col gap-1 flex-shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              {t("mcp.health.statusOkShort", {
                count: result.toolCount ?? tools.length,
                ms: result.latencyMs,
              })}
            </span>
          </div>
          {(serverLabel || result.serverInfo?.protocolVersion) && (
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {[serverLabel, result.serverInfo?.protocolVersion]
                .filter(Boolean)
                .join(" · MCP ")}
            </span>
          )}
        </div>

        {isStale && (
          <div className="border-b border-amber-500/25 bg-amber-500/12 px-4 py-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300 flex-shrink-0">
            {t("mcp.health.staleResultHint")}
          </div>
        )}

        {tools.length > 0 ? (
          <>
            <div className="flex items-center gap-2 border-b border-border-default bg-card/55 px-4 py-2.5 flex-shrink-0">
              <div className="relative flex-1 min-w-0">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={toolFilter}
                  onChange={(e) => onToolFilterChange(e.target.value)}
                  placeholder={t("mcp.health.toolFilterPlaceholder")}
                  className="h-7 pl-7 text-xs bg-card"
                />
              </div>
              <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                {filteredTools.length}/{tools.length}
              </span>
              {filteredTools.length > 1 && (
                <button
                  type="button"
                  onClick={toggleAllFiltered}
                  className="inline-flex h-7 shrink-0 items-center rounded-md border border-border-default bg-card px-2 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                >
                  {allFilteredExpanded
                    ? t("mcp.health.collapseAllTools")
                    : t("mcp.health.expandAllTools")}
                </button>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
              {filteredTools.length === 0 ? (
                <div className="py-10 text-center text-xs text-muted-foreground">
                  {t("mcp.health.noMatchingTools")}
                </div>
              ) : (
                filteredTools.map((tool) => {
                  const isOpen = Boolean(expandedTools[tool.name]);
                  const params = tool.params ?? [];
                  const summary = getToolSummaryLine(tool.description);

                  return (
                    <div
                      key={tool.name}
                      className={cn(
                        "rounded-lg border bg-card transition-all overflow-hidden",
                        isOpen
                          ? "border-primary/40 shadow-sm"
                          : "border-border-default hover:border-foreground/20",
                      )}
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpandedTools((prev) => ({
                            ...prev,
                            [tool.name]: !prev[tool.name],
                          }))
                        }
                        className={cn(
                          "w-full text-left px-3.5 py-2.5 transition-colors",
                          isOpen ? "bg-muted/35" : "hover:bg-muted/30",
                        )}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-baseline gap-2 min-w-0">
                            <span className="font-mono text-[12.5px] font-semibold text-foreground truncate">
                              {tool.name}
                            </span>
                            {tool.title && (
                              <span className="text-[11px] text-muted-foreground truncate">
                                {tool.title}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="inline-flex h-5 items-center rounded-md border border-border-default bg-muted/60 px-1.5 text-[10.5px] font-medium text-muted-foreground tabular-nums">
                              {params.length > 0
                                ? t("mcp.health.paramsCount", {
                                    count: params.length,
                                  })
                                : t("mcp.health.noParams")}
                            </span>
                            <ChevronRight
                              aria-hidden="true"
                              className={cn(
                                "h-3.5 w-3.5 text-muted-foreground transition-transform duration-150",
                                isOpen && "rotate-90 text-foreground",
                              )}
                            />
                          </div>
                        </div>
                        {!isOpen && summary && (
                          <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">
                            {summary}
                          </p>
                        )}
                      </button>

                      {isOpen && (
                        <div className="border-t border-border-default/80 px-3.5 py-3 space-y-2.5">
                          {params.length > 0 && (
                            <div className="space-y-1.5">
                              <div className="text-[11px] font-medium text-muted-foreground">
                                {t("mcp.health.paramsSection")}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {params.map((param) => (
                                  <span
                                    key={param.name}
                                    className={cn(
                                      "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px]",
                                      param.required
                                        ? "border-primary/35 bg-primary/[0.06] text-foreground"
                                        : "border-border-default bg-muted/50 text-muted-foreground",
                                    )}
                                  >
                                    <span>
                                      {param.name}
                                      {param.required && (
                                        <span className="text-red-500 ml-0.5">
                                          *
                                        </span>
                                      )}
                                    </span>
                                    <span className="opacity-65">
                                      : {param.type}
                                    </span>
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}

                          {tool.description && (
                            <SkillMarkdownPreview
                              content={tool.description}
                              compact
                              className="text-xs leading-relaxed text-foreground/85"
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </>
        ) : (
          <div className="p-6 text-xs text-muted-foreground">
            {t("mcp.health.noToolsDiscovered")}
          </div>
        )}
      </>
    );
  }

  const isAuth = result.status === "auth_error";
  return (
    <>
      <div
        className={cn(
          "border-b px-5 py-3 flex flex-col gap-0.5 flex-shrink-0",
          isAuth
            ? "border-amber-500/25 bg-amber-500/[0.08]"
            : "border-red-500/25 bg-red-500/[0.08]",
        )}
      >
        <span
          className={cn(
            "inline-flex items-center gap-2 text-xs font-semibold tabular-nums",
            isAuth
              ? "text-amber-700 dark:text-amber-300"
              : "text-red-700 dark:text-red-300",
          )}
        >
          <span
            className={cn(
              "h-2 w-2 rounded-full",
              isAuth ? "bg-amber-500" : "bg-red-500",
            )}
          />
          {result.errorSummary || t("mcp.health.statusFailed")}
        </span>
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {t("mcp.health.unsavedHint")} · {result.latencyMs}ms
        </span>
      </div>

      {isStale && (
        <div className="border-b border-amber-500/25 bg-amber-500/10 px-5 py-1.5 text-[11px] text-amber-700 dark:text-amber-300 flex-shrink-0">
          {t("mcp.health.staleResultHint")}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-5 space-y-3">
        {result.hint && (
          <p className="text-xs leading-relaxed text-foreground/85">
            {result.hint}
          </p>
        )}
        {result.errorDetail && (
          <pre className="m-0 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border-default bg-card p-3 font-mono text-[11px] leading-relaxed text-muted-foreground">
            {result.errorDetail}
          </pre>
        )}
      </div>
    </>
  );
};

export default McpFormModal;
