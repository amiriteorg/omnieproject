import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { watchInstall } from "./lib/install.ts";
import { loadStoredLang } from "./lib/lang.ts";
import "./index.css";

watchInstall();
const root = document.getElementById("root");
if (root) {
  // While a list, a menu or a dialog of shadcn/ui's is open, Radix hides the page behind it with aria-hidden; inert as
  // well takes the page's controls out of reach, so nothing hidden can still be tabbed to (axe's aria-hidden-focus).
  // Its focus goes back once it closes, after this has run.
  new MutationObserver(() => {
    root.inert = root.getAttribute("aria-hidden") === "true";
  }).observe(root, { attributes: true, attributeFilter: ["aria-hidden"] });
  // The language the person chose is known now, so its catalogue is here before the first render. Danish, the default,
  // is in the first screen already; English is one small request for the person who chose it, waited for at most 3 s. If
  // it fails or stalls the app opens in Danish with a message, and the choice stays stored (lib/lang.ts).
  await loadStoredLang();
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
