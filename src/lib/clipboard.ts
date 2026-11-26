import { invoke } from "@tauri-apps/api/core";

export async function copyText(text: string): Promise<void> {
  try {
    await invoke("copy_text_to_clipboard", { text });
    return;
  } catch (nativeError) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch (webError) {
      throw webError instanceof Error
        ? webError
        : nativeError instanceof Error
          ? nativeError
          : new Error(String(webError || nativeError));
    }
  }
}

export async function readClipboardText(): Promise<string | null> {
  try {
    const text = await invoke<string | null>("read_text_from_clipboard");
    return typeof text === "string" ? text : null;
  } catch {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        return typeof text === "string" ? text : null;
      }
      return null;
    } catch {
      return null;
    }
  }
}
