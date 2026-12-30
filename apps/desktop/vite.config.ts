import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { WEB_CSP } from "./web-csp.ts";

// The demo's response headers, for Cloudflare's static assets (wrangler.demo.jsonc reads dist-demo/_headers): the web build's
// CSP and headers (ADR-0009 decision 7), and no search engine indexing an invented company. A hashed asset is kept but asked
// about each time, not cached for good as the portal's are: these headers go on a 404 too, and in the first seconds after the
// deploy of 2026-12-22 the new files were 404s, which a browser would have kept for a year.
function demoHeaders(): Plugin {
  const headers = [
    "/*",
    `  Content-Security-Policy: ${WEB_CSP}`,
    "  Referrer-Policy: no-referrer",
    "  X-Content-Type-Options: nosniff",
    "  Strict-Transport-Security: max-age=31536000; includeSubDomains",
    "  X-Robots-Tag: noindex",
    "  Cache-Control: no-store",
    "/assets/*",
    "  ! Cache-Control",
    "  Cache-Control: public, max-age=0, must-revalidate",
    "",
  ].join("\n");
  return {
    name: "omnie-demo-headers",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "_headers", source: headers });
    },
  };
}

/** What installs the web build as an app of its own (a window on a computer, a home screen's icon): its manifest, named in
 * index.html. No service worker: nothing opens without a session (ADR-0009 decision 3). The portal serves both the manifest and
 * its icons with the sign-in page, as a browser may ask for them without the session (apps/portal/scripts/build.ts). */
function installable(demo: boolean): Plugin {
  const name = demo ? "Omnie demo" : "Omnie";
  const icon = (file: string, size: number, purpose: string) => ({ src: file, sizes: `${size}x${size}`, type: "image/png", purpose });
  const manifest = {
    id: "/",
    name,
    short_name: name,
    lang: "da",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f0f1f4",
    theme_color: "#f0f1f4",
    icons: [icon("app-192.png", 192, "any"), icon("app-512.png", 512, "any"), icon("app-mask-512.png", 512, "maskable")],
  };
  return {
    name: "omnie-installable",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "app.webmanifest", source: JSON.stringify(manifest) });
    },
    transformIndexHtml: () => [{ tag: "link", attrs: { rel: "manifest", href: "/app.webmanifest" }, injectTo: "head" }],
  };
}

// The app's version, as the bundle the release builds says it (tauri.conf.json), for Indstillinger → Om Omnie.
const tauri = JSON.parse(readFileSync(new URL("./src-tauri/tauri.conf.json", import.meta.url), "utf8")) as { version: string };

/** What the first screen is made of goes in one file, which packs smaller and is asked for once: it was near fifty, most of
 * them a few hundred bytes. It is the entry and what it imports, however deep; a view loaded with import() stays its own. Of
 * what isn't the app's own, only the words, React and the class names: the other packages' indexes name every module they
 * have, of which the first screen uses a few. */
function oneFirstFile() {
  const src = fileURLToPath(new URL("./src/", import.meta.url));
  const first = new Set<string>();
  const plugin: Plugin = {
    name: "omnie-one-first-file",
    buildEnd() {
      const visit = (id: string) => {
        if (first.has(id)) return;
        first.add(id);
        for (const next of this.getModuleInfo(id)?.importedIds ?? []) visit(next);
      };
      first.clear();
      for (const id of this.getModuleIds()) if (this.getModuleInfo(id)?.isEntry) visit(id);
    },
  };
  // The words but the whole catalogues, which the index beside them names too.
  const words = /\/packages\/localization\/src\/(?!desktop(-da|-en)?\.ts)/;
  const shared =
    /\/node_modules\/(react|react-dom|scheduler|tailwind-merge|clsx|class-variance-authority|@radix-ui\/react-(slot|compose-refs))\//;
  const group = { name: "first", test: (id: string) => first.has(id) && (id.startsWith(src) || words.test(id) || shared.test(id)) };
  return { plugin, output: { codeSplitting: { includeDependenciesRecursively: false, groups: [group] } } };
}

// The webview's files, served by Tauri from the app itself (ADR-0008); nothing loads from the network.
// `bun run tauri dev` starts this dev server on a fixed local port. Tailwind CSS builds the styles of the shadcn/ui
// components (src/components/ui) at build time; nothing of it loads at run time.
// `vite build --mode web` builds the web version (ADR-0009): the same app, with `#transport` the web backend instead of
// Tauri, into dist-web. `vite build --mode demo` builds the demo: the web version answered from an invented company
// (transport/demo.ts), into dist-demo. Any other mode is the desktop app's.
export default defineConfig(({ mode }) => {
  const demo = mode === "demo";
  const web = mode === "web" || demo;
  const transport = demo ? "./src/lib/transport/demo.ts" : web ? "./src/lib/transport/web.ts" : "./src/lib/transport/tauri.ts";
  const first = oneFirstFile();
  return {
    plugins: [react(), tailwindcss(), first.plugin, ...(web ? [installable(demo)] : []), ...(demo ? [demoHeaders()] : [])],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
        "#transport": fileURLToPath(new URL(transport, import.meta.url)),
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
      outDir: demo ? "dist-demo" : web ? "dist-web" : "dist",
      emptyOutDir: true,
      sourcemap: false,
      target: "es2023",
      // The engine's modules do nothing by being imported, so a chunk carries only those it uses: the first screen was
      // given calculations, hours and budgets it never asks for (16 kB gzipped).
      rollupOptions: {
        treeshake: { moduleSideEffects: [{ test: /packages\/finance\/src\//, sideEffects: false }] },
        output: first.output,
      },
      // A script or a module is a file, never a data: URI, which the web CSP would refuse.
      ...(web ? { assetsInlineLimit: 0 } : {}),
    },
  };
});
