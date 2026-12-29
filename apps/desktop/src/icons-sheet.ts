import { drawMore } from "./icons.tsx";

// The icons only Regneark draws, added to the rest (icons.tsx) by the files that use them, so the first screen doesn't carry
// them (ADR-0009 decision 6).
const SHEET = {
  // A cell's colour (a tilted pot, its drop), and words going on on the next line.
  fill: "m10.5 4 8 8-6.5 6.500a1.500 1.500 0 0 1-2 0l-5.500-5.500a1.500 1.500 0 0 1 0-2Zm-6.500 8h14M20.500 16.500c1 1.400 1 2.800 0 2.800s-1-1.400 0-2.800",
  wrap: "M4 6h16M4 12h13a3 3 0 0 1 0 6h-4m2-2-2 2 2 2M4 18h5",
  // A sheet's rows and columns: where the new one goes.
  rowAbove: "M4 12.5h16v7H4ZM12 3.500v5M9.500 6h5",
  rowBelow: "M4 4.500h16v7H4ZM12 15.500v5M9.500 18h5",
  columnLeft: "M12.500 4h7v16h-7ZM3.500 12h5M6 9.500v5",
  columnRight: "M4.500 4h7v16h-7ZM15.500 12h5M18 9.500v5",
  chartRing: "M12 4a8 8 0 1 0 8 8M12 8.500a3.500 3.500 0 1 0 3.500 3.500M15.500 3.500a8.500 8.500 0 0 1 5 5",
  chartStacked: "M4 20.500h16M6 17.500v-9h4v9Zm0-4.500h4M14 17.500v-12h4v12Zm0-6h4",
  // An open book: the sheet as it is read.
  read: "M12 6.500c-2-1.500-5-2-8.500-2v13.500c3.500 0 6.500.5 8.500 2 2-1.500 5-2 8.500-2V4.500c-3.500 0-6.500.5-8.500 2Zm0 0V20",
  cut: "M6.500 9a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Zm0 11a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5ZM8.500 8 20 18M8.500 16 20 6",
  paste: "M8 5.500H5.500v15h13v-15H16M8.500 3.500h7v4h-7Z",
} as const;

export type SheetIconName = keyof typeof SHEET;
drawMore(SHEET);
