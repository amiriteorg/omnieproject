// Sets the theme the person chose before the app's first paint, so a dark choice never flashes light; with none, the
// page stays light, the default (index.html). The key is app.tsx's THEME_KEY. A classic script of the app's own origin,
// as its content-security policy allows (script-src 'self'); nothing is sent anywhere.
try {
  if (localStorage.getItem("omnie.theme.chosen") === "dark") {
    document.documentElement.dataset.theme = "dark";
    document.querySelector('meta[name="theme-color"]').content = "#0b0c0e";
  }
} catch {}

// The page's one stylesheet, should it fail on a poor connection: asked for again after one, two and four seconds, or the
// app would stand there without its look until the page is loaded again. Heard in capture: an error doesn't bubble.
addEventListener(
  "error",
  (e) => {
    const link = e.target;
    const tries = link instanceof HTMLLinkElement && link.rel === "stylesheet" ? Number(link.dataset.tries ?? 0) : 3;
    if (tries >= 3) return;
    setTimeout(
      () => {
        const again = link.cloneNode();
        again.dataset.tries = String(tries + 1);
        link.replaceWith(again);
      },
      1000 * 2 ** tries,
    );
  },
  true,
);
