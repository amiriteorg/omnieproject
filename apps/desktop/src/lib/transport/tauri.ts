// The desktop app's transport (ADR-0009 decision 1): the Rust core through Tauri's commands. The only module that
// imports Tauri; the web build resolves `#transport` to ./web.ts instead (vite.config.ts), so it carries none of it.
import type { Capabilities } from "./capabilities.ts";

export { Channel, invoke } from "@tauri-apps/api/core";

/** The desktop picks a folder with the system's dialog and reads it in place; there is nothing to add or keep. */
export const capabilities: Capabilities = {
  folderPicker: true,
  addFiles: false,
  browserStorage: false,
  editing: true,
  export: true,
  update: true,
  ai: true,
  connect: true,
  backendFingerprints: true,
  demo: false,
};

/** Hears that the files changed somewhere else (another tab of the web build). The desktop has one window of its own. */
export function onExternalChange(_listener: (file: string) => void): () => void {
  return () => {};
}
