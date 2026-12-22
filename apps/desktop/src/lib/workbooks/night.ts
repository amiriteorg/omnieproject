// A file's own colours on a dark page. A file is made for white paper, so its greys change places: near-black writing becomes
// near-white, a pale band a dark one. A colour that is a colour stays itself, toned to the page.

const parts = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const isGrey = (hex: string): boolean => {
  const p = parts(hex);
  return Math.max(...p) - Math.min(...p) < 0.09;
};
const lightness = (hex: string): number => {
  const p = parts(hex);
  return (Math.max(...p) + Math.min(...p)) / 2;
};
/** The same tint of grey, this light. */
const grey = (light: number): string => {
  const v = Math.round(Math.max(0, Math.min(1, light)) * 255)
    .toString(16)
    .padStart(2, "0");
  return `#${v}${v}${v}`;
};

/** A colour behind a cell, or a line round it. */
export const nightFill = (hex: string): string =>
  isGrey(hex) ? grey(0.97 - 0.86 * lightness(hex)) : `color-mix(in srgb, ${hex} 26%, var(--surface))`;
export const nightLine = (hex: string): string => (isGrey(hex) ? nightFill(hex) : hex);
/** Writing, on what is behind it: a coloured cell is dark at night, so what stands on it is light. */
export const nightInk = (hex: string, fill: string | null): string => {
  if (!isGrey(hex)) return `color-mix(in srgb, ${hex} 55%, white)`;
  const light = lightness(hex);
  if (fill !== null && !isGrey(fill)) return light > 0.5 ? hex : grey(0.95 - 0.5 * light);
  return grey(0.95 - 0.75 * light);
};
