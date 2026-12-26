// The app's icons, drawn on one 24-unit grid with one stroke, so they read as a set at any size. An icon is aria-hidden:
// the word beside it is the label, or, where it stands alone (the ⓘ beside a panel's title), its button's name.

const PATHS = {
  // Status
  over: "M12 3.5 2.8 19.5h18.4L12 3.5Zm0 6v4.5m0 3v.01",
  attention: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v5m0 3.2v.01",
  notRead: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-2.6-11.4a2.7 2.7 0 0 1 5.2 1c0 1.8-2.6 2.2-2.6 3.9m0 2.7v.01",
  noBudgetark: "M7 3.5h7l4 4V20.5H7Zm7 0v4h4M10 12h5m-5 4h3",
  unpaired: "M9.5 14.5 6 18a2.8 2.8 0 0 1-4-4l3.5-3.5m9 3 3.5-3.5a2.8 2.8 0 0 0-4-4L10.5 9.5M8 8 3 3m18 18-5-5",
  closed: "M6 10.5h12v10H6Zm2.5 0V7.5a3.5 3.5 0 0 1 7 0v3",
  onTrack: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-4-9 2.8 2.8L16.5 9",
  // An i in a ring: what something is, one press away (a panel's explanation).
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-10.5v5.5m0-8.2v.01",
  // A clock: still to come (a payment plan's row not yet invoiced).
  pending: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13.5V12l3 2",
  hours: "M12 21.5a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm0-12v4.5l2.5 1.5M9.5 2.5h5M19 6l1.5-1.5",
  // A pen over a signature's line: one still to be given (not the "edit" pencil).
  signature: "M10 16.5 18.6 7.9a2 2 0 0 0-2.8-2.8L7.2 13.7 6.5 17Zm4.4-10 2.8 2.8M3 20.5c1.3-1.6 2.4-1.6 3 0s1.8 1.6 3 0 2.4-1.6 3 0h8.5",
  // Places and actions
  // Four tiles: the projects as pictures, and bars: the money.
  tiles:
    "M6 3.5h3a2.5 2.5 0 0 1 2.5 2.5v3A2.5 2.5 0 0 1 9 11.5H6A2.5 2.5 0 0 1 3.5 9V6A2.5 2.5 0 0 1 6 3.5Zm9 0h3A2.5 2.5 0 0 1 20.5 6v3a2.5 2.5 0 0 1-2.5 2.5h-3A2.5 2.5 0 0 1 12.5 9V6A2.5 2.5 0 0 1 15 3.5Zm-9 9h3a2.5 2.5 0 0 1 2.5 2.5v3A2.5 2.5 0 0 1 9 20.5H6A2.5 2.5 0 0 1 3.5 18v-3A2.5 2.5 0 0 1 6 12.5Zm9 0h3a2.5 2.5 0 0 1 2.5 2.5v3a2.5 2.5 0 0 1-2.5 2.5h-3a2.5 2.5 0 0 1-2.5-2.5v-3a2.5 2.5 0 0 1 2.5-2.5Z",
  bars: "M5.5 19.5v-7M12 19.5v-15m6.5 15v-9",
  projects: "M3.5 6.5h17M3.5 12h17M3.5 17.5h11",
  timeline: "M3.5 6.5h8m-3 5.5h11m-14 5.5h7M16 3.5v17",
  sources: "M8 3.5v5m8-5v5M6 8.5h12v3a6 6 0 0 1-12 0Zm6 9v3",
  ask: "M4.5 5.5h15v10h-8l-4.5 3.5v-3.5H4.5Z",
  refresh: "M20 12a8 8 0 1 1-2.3-5.7M20 4v4.5h-4.5",
  back: "m14.5 6-6 6 6 6",
  forward: "m9.5 6 6 6-6 6",
  // Two people, one behind the other: the crew.
  // A person and a plus: the organization's people, and inviting more.
  people: "M10 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 8.5a6 6 0 0 1 12 0M19 8v6m-3-3h6",
  crew: "M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 8.5a6 6 0 0 1 12 0m1-15.2a3.5 3.5 0 0 1 0 6.4M18.5 14.6A6 6 0 0 1 21 20",
  search: "M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 5 5",
  sun: "M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM12 2.5v2m0 15v2M2.5 12h2m15 0h2M5.3 5.3l1.4 1.4m10.6 10.6 1.4 1.4m0-13.4-1.4 1.4M6.7 17.3l-1.4 1.4",
  moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z",
  internet: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-9-9h18M12 3c2.4 2.5 3.7 5.5 3.7 9s-1.3 6.5-3.7 9c-2.4-2.5-3.7-5.5-3.7-9S9.6 5.5 12 3Z",
  // A page with a grid on it: a workbook's sheet, where figures were read from.
  sheet: "M6 3.5h8l4 4v13H6Zm8 0v4h4M8.5 11h7v6.5h-7Zm0 3.25h7M12 11v6.5",
  folder: "M3.5 6.5a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1Z",
  close: "m6 6 12 12M18 6 6 18",
  // Three dots: everything else that can be done here.
  more: "M5 12a.9.9 0 1 0 1.8 0 .9.9 0 1 0-1.8 0Zm6.1 0a.9.9 0 1 0 1.8 0 .9.9 0 1 0-1.8 0Zm6.1 0a.9.9 0 1 0 1.8 0 .9.9 0 1 0-1.8 0Z",
  // Three lines: the places, behind the menu button on a narrow screen.
  menu: "M4 7h16M4 12h16M4 17h16",
  // The menu folded away or back: a page with its side.
  panel: "M4 5.5h16v13H4Zm5.5 0v13",
  // A cell's colour (a tilted pot, its drop), and words going on on the next line.
  fill: "m10.5 4 8 8-6.5 6.500a1.500 1.500 0 0 1-2 0l-5.500-5.500a1.500 1.500 0 0 1 0-2Zm-6.500 8h14M20.500 16.500c1 1.400 1 2.800 0 2.800s-1-1.400 0-2.800",
  wrap: "M4 6h16M4 12h13a3 3 0 0 1 0 6h-4m2-2-2 2 2 2M4 18h5",
  export: "M12 3.5v11m-4.5-4.5 4.5 4.5 4.5-4.5M4.5 15.5v4h15v-4",
  import: "M12 14.5v-11m-4.5 4.5 4.5-4.5 4.5 4.5M4.5 15.5v4h15v-4",
  sortUp: "m7 14 5-5 5 5",
  sortDown: "m7 10 5 5 5-5",
  sortBoth: "m8 10 4-4 4 4M8 14l4 4 4-4",
  check: "m5 12.5 4.5 4.5L19 7.5",
  // The sales calculation (module 1): a calculator for the place, and the editor's own actions.
  // A page on its way out: a quote sent.
  quote: "M5 3.5h9l4 4v5M5 3.500v17h7M14 3.500v4h4M8.500 11.500h5m-5 4h3M14.500 18h6.500m-2.500-2.500L21 18l-2.500 2.500",
  calculation:
    "M6.5 3.5h11a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1Zm2 3.5h7v3h-7Zm0 6.5h.01m3.5 0h.01m3.5 0h.01M8.5 17h.01m3.5 0h.01m3.5 0h.01",
  // Stacked bars on a base line: a budget, a part for each line of the job.
  budget: "M3.5 20.5h17M5.5 20.5v-6h3v6m2 0V9h3v11.5m2 0V4.5h3v16",
  // A banknote: what is to be paid (module 5). It was a calendar, too like I dag's.
  paymentPlan: "M3 6.5h18v11H3Zm9 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM6.5 12h.01m11 0h.01",
  plus: "M12 5v14M5 12h14",
  // One stroke: a quarter of an hour less (Mine timer, module 7).
  minus: "M5 12h14",
  // Three quarters of the way round: how far the work is. It was bars, too like Budgetter's.
  stade: "M12 3.500a8.500 8.500 0 1 0 8.500 8.500H12ZM15.500 4.200a8.500 8.500 0 0 1 4.300 4.300",
  // A day's page, with what is to be done ticked off.
  today: "M5 5.5h14v14H5Zm0 4h14M8.5 3.5v3m7-3v3M9 14.2l2 2 4-4",
  keyFigures: "M4 17a8 8 0 0 1 16 0M12 17l4.5-5M3.5 20.5h17",
  // A hard hat: another firm's crew on the job, a subcontractor (module 8).
  subcontract: "M3.5 18h17M5.5 18v-2.5a6.5 6.5 0 0 1 13 0V18M10 9.2V6.5h4v2.7",
  remove: "M4.5 7h15M9.5 7V4.5h5V7m-8 0 1 13h9l1-13",
  // A sheet's rows and columns: where the new one goes, and a row with one more under it for them all.
  rowAbove: "M4 12.5h16v7H4ZM12 3.500v5M9.500 6h5",
  rowBelow: "M4 4.500h16v7H4ZM12 15.500v5M9.500 18h5",
  columnLeft: "M12.500 4h7v16h-7ZM3.500 12h5M6 9.500v5",
  columnRight: "M4.500 4h7v16h-7ZM15.500 12h5M18 9.500v5",
  rows: "M4 4.500h16v6H4Zm0 6v6h7M17 14.500v6M14 17.500h6",
  // Rows put in order: the arrow the way they are read, the lines growing or shrinking along it.
  sortRising: "M7 5v14m-3-3 3 3 3-3M13.500 6h2.500M13.500 12H18M13.500 18h7",
  sortFalling: "M7 5v14m-3-3 3 3 3-3M13.500 6h7M13.500 12H18M13.500 18h2.500",
  // A funnel: only some of a list's rows let through.
  /** A place as a spreadsheet: rows, columns and a head. */
  grid: "M4 4.500h16v15H4Zm0 5h16m-16 5h16M10 4.500v15",
  columns: "M4 4.500h16v15H4Zm5.300 0v15m5.400-15v15",
  group: "M4 5h16M8.500 9.700h11.500M8.500 14.300h11.500M4 19h16",
  hide: "M4 4l16 16M9.900 5.800A9.700 9.700 0 0 1 12 5.500c5 0 8.200 4 9.300 6.500a13 13 0 0 1-2.700 3.700M6.400 7.700A12.600 12.600 0 0 0 2.700 12c1.100 2.500 4.300 6.500 9.300 6.500a9.600 9.600 0 0 0 4.200-1",
  views: "M7 4h10v16l-5-4-5 4Z",
  filter: "M4 5.500h16l-6 7v6l-4-2v-4Z",
  // A sheet's charts: what each kind looks like at a glance.
  chartColumn: "M4 20h16M7 17v-6m5 6V5m5 12V9",
  chartBar: "M4 4v16M7 7h6m-6 5h12M7 17h8",
  chartLine: "M4 4v16h16M7.500 15l4-5 3 3 5-6.500",
  chartRing: "M12 4a8 8 0 1 0 8 8M12 8.500a3.500 3.500 0 1 0 3.500 3.500M15.500 3.500a8.500 8.500 0 0 1 5 5",
  chartStacked: "M4 20.500h16M6 17.500v-9h4v9Zm0-4.500h4M14 17.500v-12h4v12Zm0-6h4",
  rename: "m5 19 1-4L16 5l3 3L9 18ZM13.500 7.500l3 3",
  cut: "M6.500 9a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Zm0 11a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5ZM8.500 8 20 18M8.500 16 20 6",
  paste: "M8 5.500H5.500v15h13v-15H16M8.500 3.500h7v4h-7Z",
  up: "m6 14.5 6-6 6 6",
  down: "m6 9.5 6 6 6-6",
  copy: "M8.5 8.5h11v11h-11Zm-4 7v-11h11",
  undo: "M9 14.5 4.5 10 9 5.5M4.5 10H15a5 5 0 0 1 0 10h-3",
  // A path that turns twice and runs on: the organization's way of working (Indstillinger › Arbejdsgang).
  workflow: "M4 5h9.5a3.5 3.5 0 0 1 0 7h-5a3.5 3.5 0 0 0 0 7H20m-3-3 3 3-3 3",
  settings:
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.5 7.5 0 0 0-.1-1.2l2-1.6-2-3.4-2.4.9a7.4 7.4 0 0 0-2-1.2L14.5 3h-5l-.4 2.5a7.4 7.4 0 0 0-2 1.2l-2.4-.9-2 3.4 2 1.6a7.6 7.6 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-.9a7.4 7.4 0 0 0 2 1.2l.4 2.5h5l.4-2.5a7.4 7.4 0 0 0 2-1.2l2.4.9 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className ? `icon shrink-0 ${className}` : "icon shrink-0"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
