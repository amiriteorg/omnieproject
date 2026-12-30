# The app icon and the mark

`omnie-mark.png` is the owner's drawing, 1254 × 1254 px, given on 2026-12-22 as the "new app logo more fitting for the more
sleek fast and beautiful linear/raycast inspired design". It took the place of the octopus (`omnie-glass.jpg`, 2026-12-10, kept
as it was given). `src/lib/mark.ts` is that drawing as curves: each edge fitted to the picture (half a pixel off on average, 3
at most), its six lines made one width and one space apart, and one quarter mirrored to all four.

- **The mark** (`src/lib/mark.ts`, `public/omnie.svg`): the text's own colour, black on light, white on dark, on no tile, and with
  no word beside it. The svg is the sign-in page's; it follows the system's theme.
- **`public/omnie-tab.svg`**: the same six lines on a square of 16, a whole pixel each, for a browser's tab, where the mark itself
  would blur. A unit test holds both files to `mark.ts`.
- **The app's icons** (`../*.png`, `../icon.icns`, `../icon.ico`) and **`public/omnie-180.png`** (the home screen on an iPad or
  iPhone): white on a near-black tile, made by `node build.mjs` from this folder.
- **`public/app-192.png`, `app-512.png`** and **`app-mask-512.png`**: the web app's, installed from Chrome or Edge; the last is
  for Android, which cuts it to a shape of its own. `node build.mjs --web` makes the ones in `public/` alone.
