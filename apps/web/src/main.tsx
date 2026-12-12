import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "./lib/i18n.tsx";
import { applyTheme, readPref, type Theme } from "./lib/prefs.ts";
import { router } from "./router.tsx";
import "./styles.css";

const saved = readPref("theme");
applyTheme(saved === "light" || saved === "dark" ? (saved as Theme) : "system");

// Figures are read live; a page refetches when it is opened again, and source errors are not retried
// in a loop (the source says when to try again).
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: false } },
});

const root = document.getElementById("root");
if (!root) throw new Error("no #root");
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <RouterProvider router={router} />
      </I18nProvider>
    </QueryClientProvider>
  </StrictMode>,
);
