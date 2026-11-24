import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Check, Copy, Globe, Radio, Save, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { McpServerSpec } from "@/types";
import { isWindows } from "@/lib/platform";
import { cn } from "@/lib/utils";

interface McpWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApply: (title: string, json: string) => void;
  initialTitle?: string;
  initialServer?: McpServerSpec;
}

const parseEnvText = (text: string): Record<string, string> => {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const env: Record<string, string> = {};
  for (const l of lines) {
    const idx = l.indexOf("=");
    if (idx > 0) {
      const k = l.slice(0, idx).trim();
      const v = l.slice(idx + 1).trim();
      if (k) env[k] = v;
    }
  }
  return env;
};

const parseHeadersText = (text: string): Record<string, string> => {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const headers: Record<string, string> = {};
  for (const l of lines) {
    const colonIdx = l.indexOf(":");
    const equalIdx = l.indexOf("=");
    let idx = -1;
    if (colonIdx > 0 && (equalIdx === -1 || colonIdx < equalIdx)) {
      idx = colonIdx;
    } else if (equalIdx > 0) {
      idx = equalIdx;
    }
    if (idx > 0) {
      const k = l.slice(0, idx).trim();
      const v = l.slice(idx + 1).trim();
      if (k) headers[k] = v;
    }
  }
  return headers;
};

const TRANSPORT_OPTIONS: Array<{
  value: "stdio" | "http" | "sse";
  labelKey: string;
  descKey: string;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    value: "stdio",
    labelKey: "mcp.wizard.typeStdio",
    descKey: "mcp.wizard.typeStdioDesc",
    icon: Terminal,
  },
  {
    value: "http",
    labelKey: "mcp.wizard.typeHttp",
    descKey: "mcp.wizard.typeHttpDesc",
    icon: Globe,
  },
  {
    value: "sse",
    labelKey: "mcp.wizard.typeSse",
    descKey: "mcp.wizard.typeSseDesc",
    icon: Radio,
  },
];

/**
 * MCP 配置向导模态框（双栏即时预览）
 */
const McpWizardModal: React.FC<McpWizardModalProps> = ({
  isOpen,
  onClose,
  onApply,
  initialTitle,
  initialServer,
}) => {
  const { t } = useTranslation();
  const [wizardType, setWizardType] = useState<"stdio" | "http" | "sse">(
    "stdio",
  );
  const [wizardTitle, setWizardTitle] = useState("");
  const [wizardCommand, setWizardCommand] = useState("");
  const [wizardCwd, setWizardCwd] = useState("");
  const [wizardArgs, setWizardArgs] = useState("");
  const [wizardEnv, setWizardEnv] = useState("");
  const [wizardUrl, setWizardUrl] = useState("");
  const [wizardHeaders, setWizardHeaders] = useState("");
  const [copied, setCopied] = useState(false);

  const generatePreview = (): string => {
    const config: McpServerSpec = {
      type: wizardType,
    };

    if (wizardType === "stdio") {
      config.command = wizardCommand.trim();

      if (wizardArgs.trim()) {
        config.args = wizardArgs
          .split("\n")
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
      }

      if (wizardCwd.trim()) {
        config.cwd = wizardCwd.trim();
      }

      if (wizardEnv.trim()) {
        const env = parseEnvText(wizardEnv);
        if (Object.keys(env).length > 0) {
          config.env = env;
        }
      }
    } else {
      config.url = wizardUrl.trim();

      if (wizardHeaders.trim()) {
        const headers = parseHeadersText(wizardHeaders);
        if (Object.keys(headers).length > 0) {
          config.headers = headers;
        }
      }
    }

    return JSON.stringify(config, null, 2);
  };

  const isConfigReady =
    Boolean(wizardTitle.trim()) &&
    (wizardType === "stdio"
      ? Boolean(wizardCommand.trim())
      : Boolean(wizardUrl.trim()));

  const handleApply = () => {
    if (!wizardTitle.trim()) {
      toast.error(t("mcp.error.idRequired"), { duration: 3000 });
      return;
    }
    if (wizardType === "stdio" && !wizardCommand.trim()) {
      toast.error(t("mcp.error.commandRequired"), { duration: 3000 });
      return;
    }
    if ((wizardType === "http" || wizardType === "sse") && !wizardUrl.trim()) {
      toast.error(t("mcp.wizard.urlRequired"), { duration: 3000 });
      return;
    }

    const json = generatePreview();
    onApply(wizardTitle.trim(), json);
    handleClose();
  };

  const handleClose = () => {
    setWizardType("stdio");
    setWizardTitle("");
    setWizardCommand("");
    setWizardCwd("");
    setWizardArgs("");
    setWizardEnv("");
    setWizardUrl("");
    setWizardHeaders("");
    setCopied(false);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      handleApply();
    }
  };

  const handleCopyPreview = async () => {
    try {
      await navigator.clipboard.writeText(preview);
      setCopied(true);
      toast.success(t("mcp.wizard.copiedJson"), { closeButton: true });
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!isOpen) return;

    const title = initialTitle ?? "";
    setWizardTitle(title);

    const resolvedType =
      initialServer?.type ?? (initialServer?.url ? "http" : "stdio");

    setWizardType(resolvedType);

    if (resolvedType === "http" || resolvedType === "sse") {
      setWizardUrl(initialServer?.url ?? "");
      const headersCandidate = initialServer?.headers;
      const headers =
        headersCandidate && typeof headersCandidate === "object"
          ? headersCandidate
          : undefined;
      setWizardHeaders(
        headers
          ? Object.entries(headers)
              .map(([k, v]) => `${k}: ${v ?? ""}`)
              .join("\n")
          : "",
      );
      setWizardCommand("");
      setWizardCwd("");
      setWizardArgs("");
      setWizardEnv("");
      return;
    }

    setWizardCommand(initialServer?.command ?? "");
    setWizardCwd(
      typeof initialServer?.cwd === "string" ? initialServer.cwd : "",
    );
    const argsValue = initialServer?.args;
    setWizardArgs(Array.isArray(argsValue) ? argsValue.join("\n") : "");
    const envCandidate = initialServer?.env;
    const env =
      envCandidate && typeof envCandidate === "object"
        ? envCandidate
        : undefined;
    setWizardEnv(
      env
        ? Object.entries(env)
            .map(([k, v]) => `${k}=${v ?? ""}`)
            .join("\n")
        : "",
    );
    setWizardUrl("");
    setWizardHeaders("");
  }, [isOpen, initialTitle, initialServer]);

  const preview = generatePreview();

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <DialogContent
        className="max-w-3xl max-h-[88vh] flex flex-col p-0 gap-0 overflow-hidden"
        zIndex="alert"
      >
        <DialogHeader className="px-6 py-4 border-b border-border-default space-y-1 flex-shrink-0">
          <DialogTitle className="text-base font-semibold">
            {t("mcp.wizard.title")}
          </DialogTitle>
          <p className="text-xs text-muted-foreground">
            {t("mcp.wizard.hint")}
          </p>
        </DialogHeader>

        {/* 双栏内容区：左侧表单 / 右侧实时 JSON 预览 */}
        <div className="flex flex-1 min-h-0 flex-col overflow-y-auto md:grid md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] md:grid-rows-[minmax(0,1fr)] md:overflow-hidden">
          <div
            className="shrink-0 px-6 py-5 space-y-4 md:min-h-0 md:overflow-y-auto md:border-r md:border-border-default"
            onKeyDown={handleKeyDown}
          >
            {/* 传输类型分段切换 */}
            <div>
              <label className="mb-2 block text-xs font-medium text-muted-foreground">
                {t("mcp.wizard.type")} <span className="text-red-500">*</span>
              </label>
              <div role="radiogroup" className="grid grid-cols-3 gap-2">
                {TRANSPORT_OPTIONS.map(
                  ({ value, labelKey, descKey, icon: Icon }) => {
                    const selected = wizardType === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setWizardType(value)}
                        className={cn(
                          "flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors",
                          selected
                            ? "border-primary/50 bg-primary/10 text-foreground"
                            : "border-border-default bg-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                        )}
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide">
                          <Icon
                            className={cn(
                              "h-3.5 w-3.5",
                              selected
                                ? "text-primary"
                                : "text-muted-foreground",
                            )}
                          />
                          {t(labelKey)}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {t(descKey)}
                        </span>
                      </button>
                    );
                  },
                )}
              </div>
            </div>

            {/* ID */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                {t("mcp.form.title")} <span className="text-red-500">*</span>
              </label>
              <Input
                type="text"
                value={wizardTitle}
                onChange={(e) => setWizardTitle(e.target.value)}
                placeholder={t("mcp.form.titlePlaceholder")}
                className="h-8 font-mono text-xs"
              />
            </div>

            {/* Stdio 字段 */}
            {wizardType === "stdio" && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                      {t("mcp.wizard.command")}{" "}
                      <span className="text-red-500">*</span>
                    </label>
                    <Input
                      type="text"
                      value={wizardCommand}
                      onChange={(e) => setWizardCommand(e.target.value)}
                      placeholder={t("mcp.wizard.commandPlaceholder")}
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                      {t("mcp.wizard.cwd")}
                    </label>
                    <Input
                      type="text"
                      value={wizardCwd}
                      onChange={(e) => setWizardCwd(e.target.value)}
                      placeholder={t("mcp.wizard.cwdPlaceholder")}
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                    {t("mcp.wizard.args")}
                  </label>
                  <textarea
                    value={wizardArgs}
                    onChange={(e) => setWizardArgs(e.target.value)}
                    placeholder={t("mcp.wizard.argsPlaceholder")}
                    rows={3}
                    className="w-full rounded-lg border border-border-default bg-background px-3 py-2 text-xs font-mono text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none resize-y"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                    {t("mcp.wizard.env")}
                  </label>
                  <textarea
                    value={wizardEnv}
                    onChange={(e) => setWizardEnv(e.target.value)}
                    placeholder={t("mcp.wizard.envPlaceholder")}
                    rows={3}
                    className="w-full rounded-lg border border-border-default bg-background px-3 py-2 text-xs font-mono text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none resize-y"
                  />
                </div>
              </>
            )}

            {/* HTTP / SSE 字段 */}
            {(wizardType === "http" || wizardType === "sse") && (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                    {t("mcp.wizard.url")}{" "}
                    <span className="text-red-500">*</span>
                  </label>
                  <Input
                    type="text"
                    value={wizardUrl}
                    onChange={(e) => setWizardUrl(e.target.value)}
                    placeholder={t("mcp.wizard.urlPlaceholder")}
                    className="h-8 font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
                    {t("mcp.wizard.headers")}
                  </label>
                  <textarea
                    value={wizardHeaders}
                    onChange={(e) => setWizardHeaders(e.target.value)}
                    placeholder={t("mcp.wizard.headersPlaceholder")}
                    rows={4}
                    className="w-full rounded-lg border border-border-default bg-background px-3 py-2 text-xs font-mono text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none resize-y"
                  />
                </div>
              </>
            )}
          </div>

          {/* 右侧常驻实时 JSON 预览 */}
          <div className="flex shrink-0 flex-col bg-muted/25 border-t md:border-t-0 md:min-h-0 md:overflow-hidden border-border-default">
            <div className="flex items-center justify-between gap-2 border-b border-border-default px-4 py-2.5 flex-shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-foreground">
                  {t("mcp.wizard.preview")}
                </span>
                <span
                  className={cn(
                    "inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-medium",
                    isConfigReady
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-border-default bg-muted text-muted-foreground",
                  )}
                >
                  {isConfigReady
                    ? t("mcp.wizard.readyBadge")
                    : t("mcp.wizard.incompleteBadge")}
                </span>
              </div>
              <button
                type="button"
                onClick={handleCopyPreview}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                title={t("mcp.wizard.copyJson")}
              >
                {copied ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {t("mcp.wizard.copyJson")}
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4">
              <pre className="m-0 whitespace-pre-wrap break-all font-mono text-xs leading-relaxed text-foreground/85">
                {preview}
              </pre>
            </div>
          </div>
        </div>

        <DialogFooter className="flex items-center justify-between border-t border-border-default px-6 py-3.5 sm:justify-between flex-shrink-0">
          <span className="hidden sm:inline text-[11px] text-muted-foreground font-mono">
            {isWindows() ? "Ctrl + Enter" : "⌘ + Enter"}
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="ghost" onClick={handleClose}>
              {t("common.cancel")}
            </Button>
            <Button variant="mcp" onClick={handleApply} className="gap-1.5">
              <Save className="h-3.5 w-3.5" />
              {t("mcp.wizard.apply")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default McpWizardModal;
