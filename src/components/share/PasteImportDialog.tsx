import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ClipboardPaste, Link2, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { deeplinkApi, type DeepLinkImportRequest } from "@/lib/api/deeplink";
import { readClipboardText } from "@/lib/clipboard";
import { extractDeeplinkFromText } from "@/utils/shareLink";

interface PasteImportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onParsed: (request: DeepLinkImportRequest) => void;
}

export const PasteImportDialog: React.FC<PasteImportDialogProps> = ({
  open,
  onOpenChange,
  onParsed,
}) => {
  const { t } = useTranslation();
  const [rawText, setRawText] = useState("");
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const extractedUrl = useMemo(
    () => extractDeeplinkFromText(rawText),
    [rawText],
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void readClipboardText().then((clipText) => {
      if (cancelled || !clipText) return;
      if (!extractDeeplinkFromText(clipText)) return;
      setRawText((prev) => (prev.trim() ? prev : clipText));
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleClose = (nextOpen: boolean) => {
    if (parsing) return;
    if (!nextOpen) {
      setRawText("");
      setParseError(null);
    }
    onOpenChange(nextOpen);
  };

  const handleParse = async () => {
    if (!extractedUrl) return;
    setParsing(true);
    setParseError(null);
    try {
      const request = await deeplinkApi.parseDeeplink(extractedUrl);
      setRawText("");
      onOpenChange(false);
      onParsed(request);
    } catch (error) {
      setParseError(error instanceof Error ? error.message : String(error));
    } finally {
      setParsing(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[540px]" zIndex="top">
        <DialogHeader className="text-left sm:text-left">
          <DialogTitle className="flex items-center gap-2">
            <ClipboardPaste className="w-4 h-4 text-primary" />
            {t("share.pasteImportTitle")}
          </DialogTitle>
          <DialogDescription>
            {t("share.pasteImportDescription")}
          </DialogDescription>
        </DialogHeader>

        <div className="px-6 py-4 space-y-3">
          <Textarea
            rows={5}
            value={rawText}
            onChange={(e) => {
              setRawText(e.target.value);
              if (parseError) setParseError(null);
            }}
            placeholder={t("share.pasteImportPlaceholder")}
            className="text-xs font-mono"
            autoFocus
          />

          {rawText.trim().length > 0 &&
            (extractedUrl ? (
              <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-700 dark:text-emerald-400">
                <Link2 className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    {t("share.pasteLinkDetected")}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] opacity-85 truncate">
                    {extractedUrl}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{t("share.pasteLinkMissing")}</span>
              </div>
            ))}

          {parseError && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-all">{parseError}</span>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => handleClose(false)}
            disabled={parsing}
          >
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            onClick={() => void handleParse()}
            disabled={!extractedUrl || parsing}
          >
            {parsing && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
            {t("share.parseAndReview")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
