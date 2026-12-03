import { Toaster as SonnerToaster } from "sonner";
import { useTheme } from "@/components/theme-provider";

export function Toaster() {
  const { theme } = useTheme();

  // 将应用主题映射到 Sonner 的主题
  // 如果是 "system"，Sonner 会自己处理
  const sonnerTheme = theme === "system" ? "system" : theme;

  return (
    <SonnerToaster
      position="top-center"
      richColors
      theme={sonnerTheme}
      toastOptions={{
        duration: 2000,
        classNames: {
          toast:
            "group rounded-xl border bg-background text-foreground shadow-lg pr-8",
          title: "text-sm font-semibold",
          description: "text-xs text-muted-foreground leading-relaxed",
          closeButton:
            "!left-auto !right-1 !top-1 !h-5 !w-5 !p-0 !transform-none !border-0 !bg-transparent !shadow-none rounded-full text-muted-foreground transition-colors hover:!bg-foreground/10 hover:text-foreground",
          actionButton:
            "rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90",
        },
      }}
    />
  );
}
