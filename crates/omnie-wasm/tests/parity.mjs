// Parity between the native reader and the wasm build (ADR-0009 W1): the same bytes go through
// `omnie_files::plan::plan_from_bytes` natively and through `read_budgetark` in the wasm module, and the two
// answers must be the same JSON value. (Keys are compared sorted: the native side builds its answer through
// serde_json's `Value`, which orders keys, while the wasm side writes the struct's field order.)
//
// A case where wasm traps (a Rust panic is an abort on wasm, so `catch_unwind` doesn't catch it as it does
// natively) FAILS, with the case named, and the run goes on with a fresh instance, as the web worker must.
//
// Money must be exact: no number in an answer may be a float or past 2^53 (ADR-0008 decision 3), so every
// JSON number is checked, and the amounts are strings.
//
// Run through scripts/wasm-parity.sh (bun run wasm:parity), which builds both halves.
// Usage: node parity.mjs <wasm-bindgen --target nodejs output directory> <parity_fixtures output directory>

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const [wasmDir, fixturesDir] = process.argv.slice(2);
if (!wasmDir || !fixturesDir) {
  console.error("usage: node parity.mjs <wasm output directory> <fixtures directory>");
  process.exit(2);
}

const require = createRequire(import.meta.url);
const glue = resolve(wasmDir, "omnie_wasm.js");
// The nodejs target instantiates the module when it is required, so a new instance is a new require.
const instantiate = () => {
  delete require.cache[glue];
  return require(glue);
};
let {
  read_budgetark: readBudgetark,
  portfolio,
  write_workbook: writeWorkbook,
  write_document: writeDocument,
  live,
  connections_to_read: connectionsToRead,
  apply_by_number: applyByNumber,
  economic_project: economicProject,
} = instantiate();

const canonical = (json) =>
  JSON.stringify(JSON.parse(json), (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value,
  );

// The numbers in a JSON text, by their raw text, so one past 2^53 is seen as written.
const numbersIn = (json) => {
  const found = [];
  let at = 0;
  while (at < json.length) {
    if (json[at] === '"') {
      at += 1;
      while (json[at] !== '"') at += json[at] === "\\" ? 2 : 1;
      at += 1;
    } else {
      const number = /^-?\d+(\.\d+)?([eE][-+]?\d+)?/.exec(json.slice(at, at + 40));
      if (number && !/[A-Za-z_]/.test(json[at - 1] ?? "")) {
        found.push(number[0]);
        at += number[0].length;
      } else {
        at += 1;
      }
    }
  }
  return found;
};
const notExact = (raw) => !/^-?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw));

const manifest = JSON.parse(readFileSync(join(fixturesDir, "manifest.json"), "utf8"));
const counts = {};
const failures = [];
let numberCount = 0;
let okAnswers = 0;
// Workbooks that read, by format: each format must read at least once, or a broken reader passes as "unreadable" on both sides.
const okByFormat = {};
let traps = 0;
let portfolioChecked = false;
for (const { id, kind, file } of manifest) {
  counts[kind] = (counts[kind] ?? 0) + 1;
  const bytes = new Uint8Array(readFileSync(join(fixturesDir, `${id}.bin`)));
  const expected = readFileSync(join(fixturesDir, `${id}.expected.json`), "utf8");
  let actual;
  try {
    actual = readBudgetark(bytes, file);
  } catch (e) {
    traps += 1;
    failures.push(
      `${kind} case ${id} "${file}": wasm trapped (${e?.constructor?.name}: ${e?.message}); native answered ${expected.slice(0, 80)}`,
    );
    ({
      read_budgetark: readBudgetark,
      portfolio,
      write_workbook: writeWorkbook,
      write_document: writeDocument,
      live,
      connections_to_read: connectionsToRead,
      apply_by_number: applyByNumber,
      economic_project: economicProject,
    } = instantiate()); // the instance that trapped is unusable
    continue;
  }
  if (actual.startsWith('{"ok"')) {
    okAnswers += 1;
    if (kind === "workbook") {
      const format = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
      okByFormat[format] = (okByFormat[format] ?? 0) + 1;
    }
  }
  for (const [side, json] of [
    ["native", expected],
    ["wasm", actual],
  ]) {
    for (const raw of numbersIn(json)) {
      numberCount += 1;
      if (notExact(raw)) failures.push(`${kind} case ${id} "${file}": ${side} answer has a number that is not an exact integer: ${raw}`);
    }
  }
  if (canonical(actual) !== canonical(expected)) {
    failures.push(
      `${kind} case ${id} "${file}": native and wasm differ\n    native: ${expected.slice(0, 160)}\n    wasm:   ${actual.slice(0, 160)}`,
    );
  } else if (kind === "bad" && !actual.startsWith('{"error":"')) {
    failures.push(`${kind} case ${id} "${file}": bad input did not answer an error code: ${actual.slice(0, 120)}`);
  }
}
// The portfolio: the plans of the workbooks that read (one per project number) through the wasm build's `portfolio`
// must give what `omnie_core::overview::portfolio` and `totals` give natively. The same guards: a trap fails the case,
// and every number is exact.
{
  const plansJson = readFileSync(join(fixturesDir, "portfolio.plans.json"), "utf8");
  const expected = readFileSync(join(fixturesDir, "portfolio.expected.json"), "utf8");
  let actual = "";
  try {
    actual = portfolio(plansJson);
  } catch (e) {
    traps += 1;
    failures.push(`portfolio: wasm trapped (${e?.constructor?.name}: ${e?.message})`);
    ({
      read_budgetark: readBudgetark,
      portfolio,
      write_workbook: writeWorkbook,
      write_document: writeDocument,
      live,
      connections_to_read: connectionsToRead,
      apply_by_number: applyByNumber,
      economic_project: economicProject,
    } = instantiate());
  }
  if (actual !== "") {
    const rows = JSON.parse(expected).projects.length;
    if (rows < 3) failures.push(`portfolio: the fixtures give ${rows} projects, fewer than the 3 the check needs`);
    if (canonical(actual) !== canonical(expected)) {
      failures.push(`portfolio: native and wasm differ\n    native: ${expected.slice(0, 160)}\n    wasm:   ${actual.slice(0, 160)}`);
    }
    for (const [side, json] of [
      ["native", expected],
      ["wasm", actual],
    ]) {
      for (const raw of numbersIn(json)) {
        numberCount += 1;
        if (notExact(raw)) failures.push(`portfolio: ${side} answer has a number that is not an exact integer: ${raw}`);
      }
    }
    portfolioChecked = true;
  }
}
if (!portfolioChecked) failures.push("the portfolio case did not run");
// The person's own records (ADR-0009 W2b): budget edits, phases, the crew plan, the commitments and the monthly closes. Each case is a call, the file's text
// before, the change and the time; the wasm build's answer must be the JSON the shared rules (omnie-local) give called
// natively, with the same codes, and the file it says to write must be the same text, byte for byte. The time is passed
// in (a BigInt of seconds): the module reads no clock. A trap fails the case; every number must be exact.
let localChecked = 0;
{
  const cases = JSON.parse(readFileSync(join(fixturesDir, "local.cases.json"), "utf8"));
  let local = instantiate();
  const callsSeen = new Set();
  let answeredOk = 0;
  let answeredError = 0;
  for (const c of cases) {
    const file = c.file ?? undefined;
    const args = {
      budget_edits: () => [file],
      phases: () => [file],
      crew: () => [file],
      budget_edit_remove: () => [file, c.change],
      phase_remove: () => [file, c.change],
      crew_save: () => [file, c.change],
      commitments: () => [file],
      commitments_save: () => [file, c.change],
      closes: () => [file, c.change],
      closes_save: () => [file, c.change, BigInt(c.now)],
      closes_key: () => [file],
      closes_key_create: () => [file, c.change],
      budget_edit_set: () => [file, c.change, BigInt(c.now)],
      phase_set: () => [file, c.change, BigInt(c.now)],
    }[c.call]?.();
    if (!args) {
      failures.push(`local case "${c.name}": no such call ${c.call}`);
      continue;
    }
    let actual;
    try {
      actual = local[c.call](...args);
    } catch (e) {
      traps += 1;
      failures.push(`local case "${c.name}": wasm trapped (${e?.constructor?.name}: ${e?.message})`);
      local = instantiate();
      continue;
    }
    callsSeen.add(c.call);
    localChecked += 1;
    const wanted = JSON.stringify(c.expected);
    if (canonical(actual) !== canonical(wanted)) {
      failures.push(
        `local case "${c.name}": native and wasm differ\n    native: ${wanted.slice(0, 200)}\n    wasm:   ${actual.slice(0, 200)}`,
      );
      continue;
    }
    // The file to write is text, not a value: it must be the same bytes, not only the same JSON.
    const got = JSON.parse(actual);
    if (got.ok?.file !== undefined && got.ok.file !== c.expected.ok.file)
      failures.push(`local case "${c.name}": the file to write differs`);
    if ("ok" in got) answeredOk += 1;
    else answeredError += 1;
    for (const raw of numbersIn(actual)) {
      numberCount += 1;
      if (notExact(raw)) failures.push(`local case "${c.name}": wasm answer has a number that is not an exact integer: ${raw}`);
    }
  }
  for (const call of [
    "budget_edits",
    "budget_edit_set",
    "budget_edit_remove",
    "phases",
    "phase_set",
    "phase_remove",
    "crew",
    "crew_save",
    "commitments",
    "commitments_save",
    "closes",
    "closes_save",
    "closes_key",
    "closes_key_create",
  ]) {
    if (!callsSeen.has(call)) failures.push(`local: no case ran ${call}`);
  }
  if (cases.length < 40 || answeredOk < 15 || answeredError < 15) {
    failures.push(`local: too few cases (${cases.length}; ${answeredOk} ok, ${answeredError} errors)`);
  }
}
// The workbook export: each book through the wasm build's `write_workbook` must give the bytes the native writer gave, or
// throw the same code as a string (an answer, not a trap: the instance goes on). A trap fails the case.
let bookBytes = 0;
let bookCodes = 0;
{
  const books = JSON.parse(readFileSync(join(fixturesDir, "books.json"), "utf8"));
  for (const { id, name, expected } of books) {
    const json = readFileSync(join(fixturesDir, `book${id}.json`), "utf8");
    let got;
    try {
      got = { bytes: writeWorkbook(json) };
    } catch (e) {
      if (typeof e === "string") {
        got = { code: e };
      } else {
        traps += 1;
        failures.push(`book case ${id} "${name}": wasm trapped (${e?.constructor?.name}: ${e?.message})`);
        ({
          read_budgetark: readBudgetark,
          portfolio,
          write_workbook: writeWorkbook,
          write_document: writeDocument,
          live,
          connections_to_read: connectionsToRead,
          apply_by_number: applyByNumber,
          economic_project: economicProject,
        } = instantiate());
        continue;
      }
    }
    if (expected.bytes) {
      const want = readFileSync(join(fixturesDir, `book${id}.xlsx`));
      if (!got.bytes) failures.push(`book case ${id} "${name}": wasm threw ${got.code}; native wrote ${want.length} bytes`);
      else if (Buffer.compare(Buffer.from(got.bytes), want) !== 0)
        failures.push(`book case ${id} "${name}": native and wasm bytes differ (${want.length} vs ${got.bytes.length})`);
      else bookBytes += 1;
    } else if (got.code !== expected.error) {
      failures.push(`book case ${id} "${name}": native code ${expected.error}; wasm ${got.code ?? `${got.bytes.length} bytes`}`);
    } else {
      bookCodes += 1;
    }
  }
  if (bookBytes < 3 || bookCodes < 5) failures.push(`books: too few cases (${bookBytes} byte-identical, ${bookCodes} codes)`);
}
// The PDF export (module 2): each document through the wasm build's `write_document` must give the bytes the native
// writer gave, or throw the same code as a string.
let documentBytes = 0;
let documentCodes = 0;
{
  const documents = JSON.parse(readFileSync(join(fixturesDir, "documents.json"), "utf8"));
  for (const { id, name, expected } of documents) {
    const json = readFileSync(join(fixturesDir, `document${id}.json`), "utf8");
    let got;
    try {
      got = { bytes: writeDocument(json) };
    } catch (e) {
      if (typeof e !== "string") {
        traps += 1;
        failures.push(`document case ${id} "${name}": wasm trapped (${e?.constructor?.name}: ${e?.message})`);
        ({
          read_budgetark: readBudgetark,
          portfolio,
          write_workbook: writeWorkbook,
          write_document: writeDocument,
          live,
          connections_to_read: connectionsToRead,
          apply_by_number: applyByNumber,
          economic_project: economicProject,
        } = instantiate());
        continue;
      }
      got = { code: e };
    }
    if (expected.bytes) {
      const want = readFileSync(join(fixturesDir, `document${id}.pdf`));
      if (!got.bytes) failures.push(`document case ${id} "${name}": wasm threw ${got.code}; native wrote ${want.length} bytes`);
      else if (Buffer.compare(Buffer.from(got.bytes), want) !== 0)
        failures.push(`document case ${id} "${name}": native and wasm bytes differ (${want.length} vs ${got.bytes.length})`);
      else documentBytes += 1;
    } else if (got.code !== expected.error) {
      failures.push(`document case ${id} "${name}": native code ${expected.error}; wasm ${got.code ?? `${got.bytes.length} bytes`}`);
    } else {
      documentCodes += 1;
    }
  }
  if (documentBytes < 3 || documentCodes < 5)
    failures.push(`documents: too few cases (${documentBytes} byte-identical, ${documentCodes} codes)`);
}
// e-conomic in the web build (W5b): each live input and connections answer through the wasm build must answer what the
// native code answered, the same JSON.
let liveChecked = 0;
{
  const cases = JSON.parse(readFileSync(join(fixturesDir, "live.json"), "utf8"));
  for (const { id, name, kind } of cases) {
    const input = readFileSync(join(fixturesDir, `${kind}${id}.input.json`), "utf8");
    const expected = readFileSync(join(fixturesDir, `${kind}${id}.expected.json`), "utf8");
    let actual;
    try {
      actual =
        kind === "live"
          ? live(input)
          : kind === "apply"
            ? applyByNumber(input)
            : kind === "project"
              ? economicProject(input)
              : connectionsToRead(input);
    } catch (e) {
      traps += 1;
      failures.push(`${kind} case ${id} "${name}": wasm trapped (${e?.constructor?.name}: ${e?.message})`);
      ({
        read_budgetark: readBudgetark,
        portfolio,
        write_workbook: writeWorkbook,
        write_document: writeDocument,
        live,
        connections_to_read: connectionsToRead,
        apply_by_number: applyByNumber,
        economic_project: economicProject,
      } = instantiate());
      continue;
    }
    if (canonical(actual) !== canonical(expected)) failures.push(`${kind} case ${id} "${name}": native and wasm answers differ`);
    else liveChecked += 1;
  }
  if (liveChecked < 15) failures.push(`live: too few cases (${liveChecked})`);
}
const ok = (kind) => counts[kind] ?? 0;
if (ok("workbook") < 3 || ok("bad") < 2 || okAnswers < 3 || ok("mangled") < 30 || ok("too-large") < 1) {
  failures.push(`too few cases: ${JSON.stringify(counts)}, ${okAnswers} ok answers`);
}
const unread = ["xlsx", "ods", "xls", "xlsb"].filter((format) => !okByFormat[format]);
if (unread.length > 0) failures.push(`no workbook read in: ${unread.join(", ")} (read: ${JSON.stringify(okByFormat)})`);
// The number check ran: answers that read have counts in them, so finding none means the scan is broken.
if (numberCount === 0) failures.push("no JSON numbers were found to check: the number scan is broken");
for (const f of failures) console.error(`FAIL ${f}`);
console.log(
  `${manifest.length} cases ${JSON.stringify(counts)}; ${okAnswers} answered ok; ${localChecked} local-record cases; ${bookBytes} workbooks byte-identical, ${bookCodes} workbook codes equal; ${documentBytes} PDFs byte-identical, ${documentCodes} PDF codes equal; ${liveChecked} live answers equal; ${traps} wasm traps; ` +
    `${numberCount} JSON numbers checked (all exact integers unless failed above); ${failures.length} failures`,
);
process.exit(failures.length === 0 ? 0 : 1);
