import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { APP_ICON_MAP } from "@/config/appConfig";
import type { AppId } from "@/lib/api/types";
import { DeepLinkImportRequest } from "../../lib/api/deeplink";
import { decodeBase64Utf8 } from "../../lib/utils/base64";
import { cn } from "@/lib/utils";

const PROMPT_APPS: AppId[] = [
  "claude",
  "codex",
  "gemini",
  "antigravity",
  "grokbuild",
  "opencode",
  "openclaw",
  "hermes",
  "pi",
  "mcode",
  "dsh",
];

export function PromptConfirmation({
  request,
  onChange,
}: {
  request: DeepLinkImportRequest;
  onChange?: (next: DeepLinkImportRequest) => void;
}) {
  const { t } = useTranslation();

  const [targetApp, setTargetApp] = useState<AppId>(
    () => (request.app as AppId) || "claude",
  );
  // Default to disabled so imported prompts never silently hijack active prompts
  const [enableOnImport, setEnableOnImport] = useState<boolean>(false);

  useEffect(() => {
    if (!onChange) return;
    if (
      request.app !== targetApp ||
      Boolean(request.enabled) !== enableOnImport
    ) {
      onChange({
        ...request,
        app: targetApp as DeepLinkImportRequest["app"],
        enabled: enableOnImport,
      });
    }
  }, [targetApp, enableOnImport, onChange, request]);

  const decodedContent = useMemo(() => {
    if (!request.content) return "";
    return decodeBase64Utf8(request.content);
  }, [request.content]);

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold">{t("deeplink.prompt.title")}</h3>

      {request.note && (
        <div className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary/10 p-3 text-xs text-primary">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold">{t("share.senderNotePrefix")}</span>
            <span>{request.note}</span>
          </div>
        </div>
      )}

      <div>
        <label className="block text-sm font-medium text-muted-foreground mb-1.5">
          {t("deeplink.prompt.app")}
        </label>
        <div className="flex flex-wrap gap-1.5">
          {PROMPT_APPS.map((app) => {
            const cfg = APP_ICON_MAP[app];
            const active = targetApp === app;
            return (
              <button
                key={app}
                type="button"
                onClick={() => setTargetApp(app)}
                aria-pressed={active}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors",
                  active
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border-default bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {cfg?.icon}
                <span>{cfg?.label ?? app}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-muted-foreground">
          {t("deeplink.prompt.name")}
        </label>
        <div className="mt-1 text-sm">{request.name}</div>
      </div>

      {request.description && (
        <div>
          <label className="block text-sm font-medium text-muted-foreground">
            {t("deeplink.prompt.description")}
          </label>
          <div className="mt-1 text-sm">{request.description}</div>
        </div>
      )}

      <div>
        <label className="block text-sm font-medium text-muted-foreground">
          {t("deeplink.prompt.contentPreview")}
        </label>
        <pre className="mt-1 max-h-48 overflow-auto bg-muted/50 p-2 rounded text-xs whitespace-pre-wrap border">
          {decodedContent.substring(0, 500)}
          {decodedContent.length > 500 && "..."}
        </pre>
      </div>

      <label className="flex items-center justify-between gap-2 rounded-lg border border-border-default bg-muted/30 p-3 cursor-pointer">
        <div>
          <div className="text-sm font-medium">
            {t("share.promptEnableNow")}
          </div>
          <div className="text-xs text-muted-foreground">
            {t("share.promptEnableSafeHint")}
          </div>
        </div>
        <Checkbox
          checked={enableOnImport}
          onCheckedChange={(v) => setEnableOnImport(Boolean(v))}
        />
      </label>

      {enableOnImport && (
        <div className="text-yellow-600 dark:text-yellow-500 text-sm flex items-center gap-2">
          <span>⚠️</span>
          <span>{t("deeplink.prompt.enabledWarning")}</span>
        </div>
      )}
    </div>
  );
}
