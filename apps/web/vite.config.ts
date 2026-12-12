import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The web app is static files (plan §5.2). In development the API runs separately (bun run dev:api with a
// demo, see README) and Vite forwards /api to it, as production serves both from one origin.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": { target: "http://127.0.0.1:8080", rewrite: (path) => path.replace(/^\/api/, "") } },
  },
  // One bundle for now (~180 kB gzipped): an internal, desktop-first tool loads it once. Split it when
  // pages grow (plan §5.1).
  build: { outDir: "dist", emptyOutDir: true, sourcemap: false, target: "es2023", chunkSizeWarningLimit: 800 },
});
