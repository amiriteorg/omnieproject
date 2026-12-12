// Sets the theme the person chose before the app's first paint, so a dark choice never flashes light; with none, the
// page stays light, the default (index.html). The key is app.tsx's THEME_KEY. A classic script of the app's own origin,
// as its content-security policy allows (script-src 'self'); nothing is sent anywhere.
try {
  if (localStorage.getItem("omnie.theme.chosen") === "dark") document.documentElement.dataset.theme = "dark";
} catch {}
