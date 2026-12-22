# The app icon and the mark

`omnie-glass.jpg` is the owner's render of the Omnie octopus in frosted glass, 2000 × 2000 px, given on 2026-12-10. On
2026-12-22 the owner asked for "a sleek monochrome version of the logo/icon instead of glass". Everything below is that
octopus in one flat colour: the render's own outline, cut from its white ground, smoothed and traced into curves (potrace) on
a 64-unit square, with the eyes cut out a little larger than the glass ones, so they are still seen at 24 px.

- **The mark** (`MARK` in `src/components/shell/mark.tsx`): the text's own colour, black on light, white on dark, on no tile.
- **`public/omnie.svg`**: the same path, for the browser's tab and the portal's sign-in page; it follows the system's theme.
  A unit test holds the two to be the same.
- **The app's icons** (`../*.png`, `../icon.icns`, `../icon.ico`) and **`public/omnie-180.png`** (the home screen on an iPad or
  iPhone): white on a near-black tile, made by `node build.mjs` from this folder.
