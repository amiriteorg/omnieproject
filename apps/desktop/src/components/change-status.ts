import type { IconName } from "@/icons.tsx";
import type { ChangeOrderStatus } from "@/lib/change-order.ts";
import type { ChipTone } from "./state-chip.tsx";

/** Where a change order stands, as its chip: the same on its tile and in the grid. */
export const CHANGE_STATUS: Readonly<Record<ChangeOrderStatus, readonly [ChipTone, IconName]>> = {
  signed: ["good", "check"],
  submitted: ["warn", "signature"],
  disputed: ["bad", "attention"],
  draft: ["plain", "rename"],
  rejected: ["plain", "close"],
  withdrawn: ["plain", "close"],
};
