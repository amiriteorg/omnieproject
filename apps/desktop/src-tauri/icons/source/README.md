# The app icon and the in-app mark

`omnie-glass.jpg` is the owner's render of the Omnie octopus in frosted glass on white, 2000 × 2000 px, given on
2026-12-10 as the new app icon and logo. Everything below is made from it; nothing is generated.

- **The app icon** (`../32x32.png`, `../128x128.png`, `../128x128@2x.png`, `../icon.icns`, `../icon.ico`, `../icon.png`):
  `node build.mjs` from this folder puts the render on a white rounded tile and runs the app's `tauri icon`.
- **The in-app mark** (`apps/desktop/public/omnie.webp`, 384 px): the standalone octopus, no tile (the owner,
  2026-12-10: "The octopus should be standalone not on a app background"). The render is cut from its white ground
  with an alpha matte (a flood fill of the white from the four corners, closed, softened and levelled at its edge),
  cropped to the octopus and scaled down, with ImageMagick and cwebp; transparent everywhere outside the octopus. The
  app icon above keeps its white tile.

  ```sh
  magick omnie-glass.jpg -alpha set -fuzz 5% -fill none -draw "color 0,0 floodfill" -draw "color 1999,0 floodfill" -draw "color 0,1999 floodfill" -draw "color 1999,1999 floodfill" -alpha extract -threshold 50% mask.png
  magick omnie-glass.jpg \( mask.png -morphology Close Disk:3 -blur 0x1 -level 10%,90% \) -alpha off -compose CopyOpacity -composite -crop 1600x1600+175+210 +repage -filter Lanczos -resize 384x384 -strip mark.png
  cwebp -q 94 -alpha_q 100 -exact mark.png -o ../../../public/omnie.webp
  ```
