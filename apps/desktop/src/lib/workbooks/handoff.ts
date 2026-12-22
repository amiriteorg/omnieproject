// Between a view and Regneark: any view opened as the spreadsheet it is exported as, for who works best in one; and what was
// changed there given back, where the view can take it. In the page's memory only, for the moment it takes to go there.

/** A view on its way to Regneark. */
export interface Handed {
  readonly name: string;
  readonly bytes: Uint8Array;
  /** The view it is of, by its heading, and the way back to it. */
  readonly from: { readonly title: string; readonly address: string };
  /** What takes it back, where something does: a calculation, by the key it is opened under. Else it is a copy. */
  readonly returns: string | null;
}
let going: Handed | null = null;
let coming: { readonly key: string; readonly file: File } | null = null;

const REGNEARK = "#/regneark";
/** Whether this build has Regneark to open in. */
export const hasSheets = (c: { readonly demo: boolean; readonly browserStorage: boolean }): boolean => c.demo || c.browserStorage;

/** Opens a view's workbook in Regneark, from where the person is now. */
export function openAsSheet(name: string, bytes: Uint8Array, returns: string | null = null): void {
  going = { name, bytes, returns, from: { title: document.querySelector("main h1")?.textContent?.trim() ?? "", address: location.hash } };
  location.hash = REGNEARK;
}
/** The view that was handed over, once. */
export function handed(): Handed | null {
  const it = going;
  going = null;
  return it;
}

/** Gives a changed workbook back to where it came from, and goes there. */
export function giveBack(from: Handed, bytes: Uint8Array): void {
  if (from.returns !== null) coming = { key: from.returns, file: new File([bytes as BlobPart], from.name) };
  location.hash = from.from.address;
}
/** What has come back for `key`, once. */
export function cameBack(key: string): File | null {
  if (coming?.key !== key) return null;
  const { file } = coming;
  coming = null;
  return file;
}
