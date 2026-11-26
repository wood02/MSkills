import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronRight,
  Copy,
  FolderArchive,
  Link2,
  MessageSquareText,
  Plug2,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  WandSparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { RepoAvatar } from "@/components/skills/RepoAvatar";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { useShareBasket } from "@/contexts/ShareBasketContext";
import { skillsApi } from "@/lib/api/skills";
import { copyText as copyToClipboard } from "@/lib/clipboard";
import { cn } from "@/lib/utils";
import {
  buildShareUrl,
  formatShareGroupMessage,
  previewRedactions,
  type RedactionItem,
} from "@/utils/shareLink";

export const ShareBasketDrawer: React.FC = () => {
  const { t } = useTranslation();
  const {
    isOpen,
    isLocalShare,
    localSkills,
    skills,
    mcps,
    prompts,
    note,
    totalCount,
    closeBasket,
    setNote,
    clearAll,
    removeSkill,
    removeMcp,
    removePrompt,
  } = useShareBasket();

  const shareInput = useMemo(
    () => ({ skills, mcps, prompts, note }),
    [skills, mcps, prompts, note],
  );
  const [preview, setPreview] = useState<{
    input: typeof shareInput;
    url: string;
    byteLength: number;
  } | null>(null);
  const [copiedMode, setCopiedMode] = useState<"url" | "message" | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const { redactions } = useMemo(() => previewRedactions(mcps), [mcps]);

  useEffect(() => {
    if (!isOpen || isLocalShare || totalCount === 0) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    void buildShareUrl(shareInput).then(({ url, byteLength }) => {
      if (!cancelled) {
        setPreview({ input: shareInput, url, byteLength });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isLocalShare, totalCount, shareInput]);

  if (!isOpen) return null;

  const estKb = ((preview?.byteLength ?? 0) / 1024).toFixed(1);
  const fieldsByServer = new Map<string, RedactionItem[]>();
  for (const field of redactions) {
    const fields = fieldsByServer.get(field.serverId);
    if (fields) fields.push(field);
    else fieldsByServer.set(field.serverId, [field]);
  }
  const redactedServices = mcps.flatMap(({ id, name }) => {
    const fields = fieldsByServer.get(id);
    return fields ? [{ id, name, fields }] : [];
  });
  const isLocalPath = ({ placeholder }: RedactionItem) =>
    placeholder.startsWith("<LOCAL_PATH>");
  const fieldName = ({ fieldPath }: RedactionItem) =>
    fieldPath.replace(/^(?:env|headers)\./, "");
  const fieldLabel = (field: RedactionItem) => {
    if (isLocalPath(field)) return t("share.redactionLocalPath");
    const name = fieldName(field);
    if (/password/i.test(name)) return t("share.redactionPassword");
    if (/token/i.test(name)) return t("share.redactionToken");
    return name;
  };
  const existingNoteLines = new Set(
    note.split(/\r?\n/).map((line) => line.trim()),
  );
  const missingNoteLines = redactedServices
    .map(({ name, fields }) => {
      const paths = fields.filter(isLocalPath).map(fieldName);
      const credentials = fields
        .filter((field) => !isLocalPath(field))
        .map(fieldName);
      const instructions = [
        credentials.length > 0 &&
          t("share.generatedCredentials", { fields: credentials.join(", ") }),
        paths.length > 0 &&
          t("share.generatedPaths", { fields: paths.join(", ") }),
      ].filter(Boolean);
      return t("share.generatedNoteLine", {
        name,
        instructions: instructions.join(" "),
      });
    })
    .filter((line) => !existingNoteLines.has(line));

  const appendGeneratedNote = () => {
    const separator =
      !note || note.endsWith("\n\n") ? "" : note.endsWith("\n") ? "\n" : "\n\n";
    setNote(note + separator + missingNoteLines.join("\n"));
    noteRef.current?.focus();
  };
  const selectedGroups = [
    {
      label: "Skills",
      Icon: Sparkles,
      items: isLocalShare ? localSkills : skills,
      remove: removeSkill,
      tone: "text-violet-700 dark:text-violet-300",
      tag: "border-violet-200 bg-violet-50 dark:border-violet-400/25 dark:bg-violet-400/10",
    },
    {
      label: "MCP",
      Icon: Plug2,
      items: isLocalShare ? [] : mcps,
      remove: removeMcp,
      tone: "text-sky-700 dark:text-sky-300",
      tag: "border-sky-200 bg-sky-50 dark:border-sky-400/25 dark:bg-sky-400/10",
    },
    {
      label: "Prompts",
      Icon: MessageSquareText,
      items: isLocalShare ? [] : prompts,
      remove: removePrompt,
      tone: "text-teal-700 dark:text-teal-300",
      tag: "border-teal-200 bg-teal-50 dark:border-teal-400/25 dark:bg-teal-400/10",
    },
  ].filter(({ items }) => items.length > 0);

  const copyText = async (mode: "url" | "message") => {
    if (totalCount === 0) return;
    try {
      const { url } =
        preview?.input === shareInput
          ? preview
          : await buildShareUrl(shareInput);
      const text =
        mode === "url" ? url : formatShareGroupMessage(shareInput, url);
      await copyToClipboard(text);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode(null), 1800);
      toast.success(
        mode === "url"
          ? t("share.copyUrlSuccess")
          : t("share.copyMessageSuccess"),
      );
    } catch (error) {
      toast.error(t("share.copyFailed"), {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const exportZip = async () => {
    setIsExporting(true);
    try {
      if (
        await skillsApi.exportLocalSkillsZip(localSkills.map(({ id }) => id))
      ) {
        toast.success(t("share.localZipExportSuccess"));
      }
    } catch (error) {
      toast.error(t("share.localZipExportFailed"), {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setIsExporting(false);
    }
  };

  const title = t(
    isLocalShare ? "share.localBasketTitle" : "share.basketTitle",
    {
      count: totalCount,
    },
  );

  return (
    <aside
      aria-label={title}
      className="w-[330px] xl:w-[360px] max-w-[40vw] shrink-0 border-l border-border-default bg-muted/20 flex flex-col min-h-0"
    >
      <div className="px-4 py-3 border-b border-border-default bg-background/80 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Share2 className="w-4 h-4 text-primary shrink-0" />
            <h2 className="text-sm font-semibold truncate">{title}</h2>
          </div>
          <div className="flex items-center gap-1 shrink-0 -mr-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={closeBasket}
              title={t("common.close")}
              aria-label={t("common.close")}
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>
        <p className="text-[11.5px] text-muted-foreground mt-0.5">
          {isLocalShare
            ? t("share.localBasketHint")
            : totalCount === 0
              ? t("share.basketSubtitleEmpty")
              : t("share.basketSubtitleSize", { kb: estKb })}
        </p>
      </div>

      <ScrollArea className="flex-1 min-h-0" type="auto">
        <div className="p-4 space-y-4">
          {totalCount === 0 ? (
            <div className="rounded-lg border border-dashed border-border-default bg-background/60 p-4 text-xs text-muted-foreground space-y-2 leading-relaxed">
              {isLocalShare ? (
                <p>{t("share.localZipImportHint")}</p>
              ) : (
                <>
                  <p className="font-medium text-foreground">
                    {t("share.emptyGuideTitle")}
                  </p>
                  <p>{t("share.emptyGuideBody")}</p>
                  <p className="text-[11px] text-muted-foreground/80">
                    {t("share.localSkillNotSupportedHint")}
                  </p>
                </>
              )}
            </div>
          ) : (
            <>
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-foreground">
                    {t("share.selectedItems")}
                  </h3>
                  <button
                    type="button"
                    onClick={clearAll}
                    title={t("share.clearBasket")}
                    aria-label={t("share.clearBasket")}
                    className="inline-flex min-h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                    <span>{t("share.clearShort")}</span>
                  </button>
                </div>
                <div className="divide-y divide-border">
                  {selectedGroups.map(
                    ({ label, Icon, items, remove, tone, tag }) => (
                      <div
                        key={label}
                        className="space-y-1.5 py-2 first:pt-0 last:pb-0"
                      >
                        <h4
                          className={cn(
                            "flex items-center gap-1.5 text-xs font-semibold",
                            tone,
                          )}
                        >
                          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                          {label}
                          <span
                            className={cn(
                              "rounded-full border px-1.5 text-[10px] tabular-nums",
                              tag,
                            )}
                          >
                            {items.length}
                          </span>
                        </h4>
                        <ul className="flex flex-wrap gap-1.5">
                          {items.map((item) => {
                            const id =
                              "key" in item && typeof item.key === "string"
                                ? item.key
                                : item.id;
                            const repoOwner =
                              "repoOwner" in item &&
                              typeof item.repoOwner === "string"
                                ? item.repoOwner
                                : undefined;
                            return (
                              <li
                                key={id}
                                className={cn(
                                  "inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border pl-1.5 pr-0.5 text-xs text-foreground",
                                  tag,
                                )}
                              >
                                {repoOwner && (
                                  <RepoAvatar
                                    owner={repoOwner}
                                    name={item.name}
                                    size="xs"
                                  />
                                )}
                                <span
                                  className="min-w-0 truncate"
                                  title={item.name}
                                >
                                  {item.name}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => remove(id)}
                                  className={cn(
                                    "grid h-6 w-6 shrink-0 place-items-center rounded-sm transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-2 focus-visible:outline-ring",
                                    tone,
                                  )}
                                  aria-label={`Remove ${item.name}`}
                                >
                                  <X className="h-3 w-3" aria-hidden="true" />
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ),
                  )}
                </div>
              </section>

              {!isLocalShare && mcps.length > 0 && (
                <section
                  aria-labelledby="share-redaction-title"
                  className="space-y-1.5"
                >
                  <h3
                    id="share-redaction-title"
                    className="text-xs font-semibold text-foreground"
                  >
                    {t("share.redactedFields", { count: redactions.length })}
                  </h3>
                  {redactions.length === 0 ? (
                    <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-700 dark:text-emerald-400">
                      <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{t("share.noRedactionsNeeded")}</span>
                    </div>
                  ) : (
                    <>
                      <ul className="divide-y divide-border rounded-md border border-border bg-background">
                        {redactedServices.map(({ id, name, fields }) => (
                          <li
                            key={id}
                            className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 px-2.5 py-1.5 text-xs"
                          >
                            <span className="min-w-0 break-all font-medium">
                              {name}
                            </span>
                            <span className="min-w-0 break-words text-[11px] text-muted-foreground">
                              {fields.map(fieldLabel).join(" · ")}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <details className="group text-[11px] text-muted-foreground">
                        <summary className="flex min-h-6 cursor-pointer list-none items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                          <ChevronRight
                            aria-hidden="true"
                            className="h-3 w-3 group-open:rotate-90"
                          />
                          {t("share.showRedactionDetails")}
                        </summary>
                        <ul className="divide-y divide-border rounded-md border border-border bg-background px-2.5">
                          {redactedServices.flatMap(({ id, name, fields }) =>
                            fields.map(({ fieldPath, placeholder }) => (
                              <li
                                key={`${id}:${fieldPath}`}
                                className="space-y-1 py-1.5"
                              >
                                <div className="break-all">
                                  {name} · {fieldPath}
                                </div>
                                <code className="inline-block max-w-full break-all rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-amber-800 dark:text-amber-300">
                                  {placeholder}
                                </code>
                              </li>
                            )),
                          )}
                        </ul>
                      </details>
                    </>
                  )}
                </section>
              )}

              {!isLocalShare && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <label
                      htmlFor="share-basket-note"
                      className="text-xs font-medium text-foreground"
                    >
                      {t("share.noteLabel")}
                    </label>
                    {redactedServices.length > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 border-primary/25 bg-primary/10 px-2 text-[11px] text-primary hover:bg-primary/15 hover:text-primary"
                        onClick={appendGeneratedNote}
                        disabled={!missingNoteLines.length}
                      >
                        {missingNoteLines.length > 0 ? (
                          <WandSparkles
                            aria-hidden="true"
                            className="h-3 w-3"
                          />
                        ) : (
                          <Check aria-hidden="true" className="h-3 w-3" />
                        )}
                        {t(
                          missingNoteLines.length === 0
                            ? "share.noteFilled"
                            : note.trim()
                              ? "share.appendNote"
                              : "share.generateNote",
                        )}
                      </Button>
                    )}
                  </div>
                  <Textarea
                    ref={noteRef}
                    id="share-basket-note"
                    rows={4}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t("share.notePlaceholder")}
                    className="text-xs bg-background resize-y"
                  />
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>

      <div className="p-3.5 border-t border-border-default bg-background/80 space-y-2 shrink-0">
        {isLocalShare ? (
          <>
            {totalCount > 0 && (
              <div className="rounded-lg border border-dashed border-border-default bg-background/60 px-3.5 py-2.5 text-xs text-muted-foreground leading-relaxed">
                <p>{t("share.localZipImportHint")}</p>
              </div>
            )}
            <Button
              type="button"
              className="w-full gap-1.5"
              disabled={totalCount === 0 || isExporting}
              onClick={() => void exportZip()}
            >
              <FolderArchive className="w-4 h-4" aria-hidden="true" />
              {t(isExporting ? "share.exportingZip" : "share.exportZip")}
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              className="w-full gap-1.5"
              disabled={totalCount === 0}
              onClick={() => void copyText("message")}
            >
              {copiedMode === "message" ? (
                <Check className="w-4 h-4" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              {t("share.copyGroupMessage")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full gap-1.5"
              disabled={totalCount === 0}
              onClick={() => void copyText("url")}
            >
              {copiedMode === "url" ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
              {t("share.copyUrlOnly")}
            </Button>
          </>
        )}
      </div>
    </aside>
  );
};
