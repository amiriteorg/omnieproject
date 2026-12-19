// Loads the WebAssembly core in the worker, when a file is first read (ADR-0009 decision 2), never before the first
// screen. Each call makes an instance: the first the first time, a new one after the reader (reader.ts) has dropped one
// that trapped.

import type { EconomicGlue } from "./economic.ts";
import type { ExportGlue, Glue, RecordsGlue, ViewGlue } from "./reader.ts";

/** What the module exports: the reader's functions, the person's own records', the export's workbook writer and the sheet view. */
export type Exports = Glue & RecordsGlue & ExportGlue & ViewGlue & EconomicGlue;

let started = false;

export async function loadWasm(): Promise<Exports> {
  const glue = await import("#omnie-wasm");
  // The glue keeps its first instance for ever; a trapped one is forgotten here so `init` makes another.
  if (started) glue.discard();
  await glue.default({ module_or_path: new URL("./pkg/omnie_wasm_bg.wasm", import.meta.url) });
  started = true;
  return glue;
}
