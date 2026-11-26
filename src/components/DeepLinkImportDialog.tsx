import { useState, useEffect, useCallback } from "react";
import { listen } from "@tauri-apps/api/event";
import { DeepLinkImportRequest, deeplinkApi } from "@/lib/api/deeplink";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { PromptConfirmation } from "./deeplink/PromptConfirmation";
import { McpConfirmation } from "./deeplink/McpConfirmation";
import { SkillConfirmation } from "./deeplink/SkillConfirmation";
import { BundleConfirmation } from "./deeplink/BundleConfirmation";

interface DeeplinkError {
  url: string;
  error: string;
}

export const OPEN_DEEPLINK_IMPORT_EVENT = "mskills-open-deeplink-import";

export function dispatchOpenDeeplinkImport(request: DeepLinkImportRequest) {
  window.dispatchEvent(
    new CustomEvent<DeepLinkImportRequest>(OPEN_DEEPLINK_IMPORT_EVENT, {
      detail: request,
    }),
  );
}

export function DeepLinkImportDialog() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [request, setRequest] = useState<DeepLinkImportRequest | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  // 容错判断：MCP 导入结果可能缺少 type 字段
  const isMcpImportResult = (
    value: unknown,
  ): value is {
    importedCount: number;
    importedIds: string[];
    failed: Array<{ id: string; error: string }>;
    type?: "mcp";
  } => {
    if (!value || typeof value !== "object") return false;
    const v = value as Record<string, unknown>;
    return (
      typeof v.importedCount === "number" &&
      Array.isArray(v.importedIds) &&
      Array.isArray(v.failed)
    );
  };

  const acceptIncomingRequest = useCallback(
    (payload: DeepLinkImportRequest) => {
      if (
        payload.resource !== "prompt" &&
        payload.resource !== "mcp" &&
        payload.resource !== "skill" &&
        payload.resource !== "bundle"
      ) {
        return;
      }
      setRequest(payload);
      setIsOpen(true);
    },
    [],
  );

  useEffect(() => {
    // Listen for Tauri deep link import events
    const unlistenImport = listen<DeepLinkImportRequest>(
      "deeplink-import",
      async (event) => {
        acceptIncomingRequest(event.payload);
      },
    );

    // Listen for in-app paste import events
    const handleInAppImport = (event: Event) => {
      const customEvent = event as CustomEvent<DeepLinkImportRequest>;
      if (customEvent.detail) {
        acceptIncomingRequest(customEvent.detail);
      }
    };
    window.addEventListener(OPEN_DEEPLINK_IMPORT_EVENT, handleInAppImport);

    // Listen for deep link error events
    const unlistenError = listen<DeeplinkError>("deeplink-error", (event) => {
      console.error("Deep link error:", event.payload);
      toast.error(t("deeplink.parseError"), {
        description: event.payload.error,
      });
    });

    return () => {
      unlistenImport.then((fn) => fn());
      unlistenError.then((fn) => fn());
      window.removeEventListener(OPEN_DEEPLINK_IMPORT_EVENT, handleInAppImport);
    };
  }, [t, acceptIncomingRequest]);

  const isSubmitDisabled = (() => {
    if (isImporting || !request) return true;
    if (request.resource === "mcp") {
      return !(request.apps ?? "").trim();
    }
    if (request.resource === "skill" && request.install) {
      return !(request.apps ?? "").trim();
    }
    if (request.resource === "bundle") {
      const b = request.bundle;
      if (!b) return true;
      const totalKept =
        (b.skills?.length ?? 0) +
        Object.keys(b.mcps ?? {}).length +
        (b.prompts?.length ?? 0);
      if (totalKept === 0) return true;
      const needsClients =
        (b.skills?.length ?? 0) > 0 || Object.keys(b.mcps ?? {}).length > 0;
      if (needsClients && !(request.apps ?? b.apps ?? "").trim()) {
        return true;
      }
    }
    return false;
  })();

  const handleImport = async () => {
    if (!request) return;

    setIsImporting(true);

    try {
      const result = await deeplinkApi.importFromDeeplink(request);
      const refreshMcp = async (summary: {
        importedCount: number;
        importedIds: string[];
        failed: Array<{ id: string; error: string }>;
      }) => {
        await queryClient.invalidateQueries({
          queryKey: ["mcp", "all"],
          refetchType: "all",
        });
        await queryClient.refetchQueries({
          queryKey: ["mcp", "all"],
          type: "all",
        });

        if (summary.failed.length > 0) {
          toast.warning(t("deeplink.mcpPartialSuccess"), {
            description: t("deeplink.mcpPartialSuccessDescription", {
              success: summary.importedCount,
              failed: summary.failed.length,
            }),
          });
        } else {
          toast.success(t("deeplink.mcpImportSuccess"), {
            description: t("deeplink.mcpImportSuccessDescription", {
              count: summary.importedCount,
            }),
            closeButton: true,
          });
        }
      };

      if (result && typeof result === "object" && "type" in result) {
        if (result.type === "prompt") {
          window.dispatchEvent(
            new CustomEvent("prompt-imported", {
              detail: { app: request.app },
            }),
          );
          toast.success(t("deeplink.promptImportSuccess"), {
            description: t("deeplink.promptImportSuccessDescription", {
              name: request.name,
            }),
            closeButton: true,
          });
        } else if (result.type === "mcp") {
          await refreshMcp(result);
        } else if (result.type === "skill") {
          queryClient.invalidateQueries({
            queryKey: ["skills"],
            refetchType: "all",
          });
          await queryClient.refetchQueries({
            queryKey: ["skills"],
            type: "all",
          });
          toast.success(
            result.installed
              ? t("share.skillInstallSuccess")
              : t("deeplink.skillImportSuccess"),
            {
              description: t("deeplink.skillImportSuccessDescription", {
                repo: request.repo,
              }),
              closeButton: true,
            },
          );
        } else if (result.type === "bundle") {
          await Promise.all([
            queryClient.invalidateQueries({
              queryKey: ["skills"],
              refetchType: "all",
            }),
            queryClient.invalidateQueries({
              queryKey: ["mcp", "all"],
              refetchType: "all",
            }),
          ]);
          await Promise.all([
            queryClient.refetchQueries({ queryKey: ["skills"], type: "all" }),
            queryClient.refetchQueries({
              queryKey: ["mcp", "all"],
              type: "all",
            }),
          ]);
          for (const p of request.bundle?.prompts ?? []) {
            window.dispatchEvent(
              new CustomEvent("prompt-imported", { detail: { app: p.app } }),
            );
          }

          const totalFailed =
            result.skillsFailed.length +
            result.mcpFailed.length +
            result.promptsFailed.length;
          const totalOk =
            result.skillsInstalled.length +
            (result.skillsInstalled.length === 0
              ? result.skillsReposAdded.length
              : 0) +
            result.mcpImported.length +
            result.promptsImported.length;

          if (totalFailed > 0) {
            toast.warning(t("share.bundlePartialSuccess"), {
              description: t("share.bundleImportSummary", {
                skills:
                  result.skillsInstalled.length ||
                  result.skillsReposAdded.length,
                mcps: result.mcpImported.length,
                prompts: result.promptsImported.length,
                failed: totalFailed,
              }),
            });
          } else {
            toast.success(t("share.bundleImportSuccess"), {
              description: t("share.bundleImportSuccessSummary", {
                total: totalOk,
                skills:
                  result.skillsInstalled.length ||
                  result.skillsReposAdded.length,
                mcps: result.mcpImported.length,
                prompts: result.promptsImported.length,
              }),
              closeButton: true,
            });
          }
        }
      } else if (isMcpImportResult(result)) {
        await refreshMcp(result);
      }

      setIsOpen(false);
    } catch (error) {
      console.error("Failed to import from deep link:", error);
      toast.error(t("deeplink.importError"), {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setIsImporting(false);
    }
  };

  const handleCancel = () => {
    setIsOpen(false);
  };

  const getTitle = () => {
    if (!request) return t("deeplink.confirmImport");
    switch (request.resource) {
      case "prompt":
        return t("deeplink.importPrompt");
      case "mcp":
        return t("deeplink.importMcp");
      case "skill":
        return t("deeplink.importSkill");
      case "bundle":
        return t("share.importBundleTitle");
      default:
        return t("deeplink.confirmImport");
    }
  };

  const getDescription = () => {
    if (!request) return t("deeplink.confirmImportDescription");
    switch (request.resource) {
      case "prompt":
        return t("deeplink.importPromptDescription");
      case "mcp":
        return t("deeplink.importMcpDescription");
      case "skill":
        return t("deeplink.importSkillDescription");
      case "bundle":
        return t("share.importBundleDescription");
      default:
        return t("deeplink.confirmImportDescription");
    }
  };

  return (
    <Dialog open={isOpen && !!request} onOpenChange={setIsOpen}>
      <DialogContent
        className={
          request?.resource === "bundle"
            ? "sm:max-w-[680px]"
            : "sm:max-w-[540px]"
        }
        zIndex="top"
      >
        {request && (
          <>
            <DialogHeader className="text-left sm:text-left">
              <DialogTitle>{getTitle()}</DialogTitle>
              <DialogDescription>{getDescription()}</DialogDescription>
            </DialogHeader>

            <div className="space-y-4 px-6 py-4 max-h-[65vh] overflow-y-auto [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar]:block [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-gray-200 dark:[&::-webkit-scrollbar-thumb]:bg-gray-700">
              {request.resource === "prompt" && (
                <PromptConfirmation request={request} onChange={setRequest} />
              )}
              {request.resource === "mcp" && (
                <McpConfirmation request={request} onChange={setRequest} />
              )}
              {request.resource === "skill" && (
                <SkillConfirmation request={request} onChange={setRequest} />
              )}
              {request.resource === "bundle" && (
                <BundleConfirmation request={request} onChange={setRequest} />
              )}
            </div>

            <DialogFooter>
              <Button
                variant="outline"
                onClick={handleCancel}
                disabled={isImporting}
              >
                {t("common.cancel")}
              </Button>
              <Button onClick={handleImport} disabled={isSubmitDisabled}>
                {isImporting ? t("deeplink.importing") : t("deeplink.import")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
