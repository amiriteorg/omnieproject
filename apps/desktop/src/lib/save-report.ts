import { type DesktopUi, fill } from "@omnie/localization";
import { exportName, type Report, reportBook } from "./export.ts";
import { api } from "./ipc.ts";

/** Saves a report as an Excel file, as Eksportér does, and says where it went; null where the person left it. */
export async function saveReport(t: DesktopUi, words: readonly string[], report: Report): Promise<string | null> {
  const saved = await api.saveWorkbook(exportName(words, new Date(), "xlsx"), reportBook(report));
  if (typeof saved === "string") return fill(t.export.saved, { name: saved });
  return saved ? fill(t.export.downloaded, { name: saved.downloaded }) : null;
}
