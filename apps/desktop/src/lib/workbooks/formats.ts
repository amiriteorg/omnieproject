import { isDateFormat } from "@omnie/workbook";

/** Excel's own formats for what a person means by them. */
export const FORMATS = {
  general: "General",
  whole: "#,##0",
  exact: "#,##0.00",
  kroner: '#,##0.00" kr."',
  percent: "0.0%",
  date: "dd-mm-yyyy",
  text: "@",
} as const;
export type FormatName = keyof typeof FORMATS;

/** What a format is, in the menu's words; "custom" for one of the file's own. */
export function formatNameOf(format: string): FormatName | "custom" {
  for (const [name, f] of Object.entries(FORMATS)) if (f === format) return name as FormatName;
  if (isDateFormat(format)) return "date";
  if (format.includes("%")) return "percent";
  const plain = format.split(";")[0]?.replace(/\[[^\]]*\]/g, "") ?? "";
  if (/^#,##0\.0+$/.test(plain)) return "exact";
  if (/^#,##0$|^0$/.test(plain)) return "whole";
  if (/kr/i.test(plain)) return "kroner";
  return "custom";
}

/** A format with one figure more after the comma, or one fewer; the same where it shows no number. */
export function decimals(format: string, more: boolean): string {
  if (format === "General") return more ? "0.0" : "0";
  if (isDateFormat(format) || format === "@") return format;
  return format
    .split(";")
    .map((part) => {
      let done = false;
      // What stands in quotes (" kr.") or brackets ([Red]) is no figure.
      return part.replace(/"[^"]*"|\[[^\]]*\]|([#0,]*[#0])(\.0+)?/g, (said, whole?: string, after?: string) => {
        if (whole === undefined || done) return said;
        done = true;
        const places = Math.max(0, Math.min(10, (after ?? ".").length - 1 + (more ? 1 : -1)));
        return whole + (places > 0 ? `.${"0".repeat(places)}` : "");
      });
    })
    .join(";");
}
