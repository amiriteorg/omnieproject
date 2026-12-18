// What a transport can offer the page, told by the transport itself (ADR-0009 decision 1): the page decides what to
// show from these, never from a browser's name.

export interface Capabilities {
  /** Choosing a folder of Budgetarks to read in place (`choose_budget_folder`). */
  readonly folderPicker: boolean;
  /** Adding Budgetark files, which are copied in and read there (`add_budget_files`): the web build's way where a browser
   * can't pick a folder, and an alternative where it can. */
  readonly addFiles: boolean;
  /** Making changes the desktop keeps in files of its own: budget edits, phases, the crew plan and commitments (the web build keeps them
   * in OPFS). */
  readonly editing: boolean;
  /** Saving an export (csv or workbook) with a dialog. */
  readonly export: boolean;
  /** Checking for and installing a newer version of the app. */
  readonly update: boolean;
  /** Setting Connect up by code and connecting e-conomic from the page (W5 brings them to the web). */
  readonly connect: boolean;
  /** Asking an AI provider about the figures, and the settings for it. */
  readonly ai: boolean;
  /** What the browser keeps, and whether it will keep it (`web_storage`, `web_source`): the web build's own. */
  readonly browserStorage: boolean;
  /** The monthly closes' fingerprints are made by the backend, under a key the page never holds (`closes_key_id`,
   * `closes_fingerprint`: the desktop's Rust, #62). Otherwise the page makes them with Web Crypto under the key it reads. */
  readonly backendFingerprints: boolean;
  /** The demo build (`vite build --mode demo`, transport/demo.ts): an invented company, kept in the page's memory only. The
   * page says so on every place. */
  readonly demo: boolean;
}
