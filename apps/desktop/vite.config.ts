import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { WEB_CSP } from "./web-csp.ts";

// The app's version, as the bundle the release builds says it (tauri.conf.json), for Indstillinger → Om Omnie.
const tauri = JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8")) as { version: string };

// The webview's files, served by Tauri from the app itself (ADR-0008); nothing loads from the network.
// `bun run tauri dev` starts this dev server on a fixed local port. Tailwind CSS builds the styles of the shadcn/ui
// components (src/components/ui) at build time; nothing of it loads at run time.
// `vite build --mode web` builds the web version (ADR-0009): the same app, with `#transport` the web backend instead of
// Tauri, into dist-web. Any other mode is the desktop app's.
export default defineConfig(({ mode }) => {
  const web = mode === "web";
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
        "#transport": fileURLToPath(new URL(web ? "./src/lib/transport/web.ts" : "./src/lib/transport/tauri.ts", import.meta.url)),
        // Only the web build's worker imports it; the desktop build never reaches the worker, so it needs no ./pkg.
        "#omnie-wasm": fileURLToPath(new URL("./src/lib/web/pkg/omnie_wasm.js", import.meta.url)),
      },
    },
    define: { __OMNIE_VERSION__: JSON.stringify(tauri.version) },
    clearScreen: false,
    server: { host: "127.0.0.1", port: 4795, strictPort: true },
    worker: { format: "es" as const },
    // `vite preview` serves dist-web with the web CSP (the portal will, W3). The CSP says `upgrade-insecure-requests`, which
    // WebKit applies to http://127.0.0.1 too, so the browser checks (e2e/web-checks.mjs) serve over TLS with a throwaway
    // certificate they make (OMNIE_PREVIEW_TLS_KEY and _CERT name its files); otherwise it is plain http.
    preview: {
      host: "127.0.0.1",
      headers: web ? { "Content-Security-Policy": WEB_CSP } : {},
      ...(process.env.OMNIE_PREVIEW_TLS_KEY && process.env.OMNIE_PREVIEW_TLS_CERT
        ? { https: { key: readFileSync(process.env.OMNIE_PREVIEW_TLS_KEY), cert: readFileSync(process.env.OMNIE_PREVIEW_TLS_CERT) } }
        : {}),
    },
    build: {
      outDir: web ? "dist-web" : "dist",
      emptyOutDir: true,
      sourcemap: false,
      target: "es2023",
      // A script or a module is a file, never a data: URI, which the web CSP would refuse.
      ...(web ? { assetsInlineLimit: 0 } : {}),
    },
  };
});
