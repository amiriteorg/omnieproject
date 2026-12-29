// A reload while the web build's worker is still reading the person's files in OPFS (issue #59), on purpose: web-checks.mjs's
// settle() waits for every open command before its own reloads, so nothing else there reloads mid-read. The old document's
// commands may be cut short (WebKit refuses the old worker's reads once its page is gone, and Firefox and WebKit answer some of
// them `unexpected`, to a page that is gone); what is checked here is the new document: it loads, shows the same list and the
// records, has no error and no `unexpected` answer of its own (recorded inside it, web-checks.mjs `__omnieFaults`), and every
// file is as it was, byte for byte. Then the same with a save of the commitments in flight: the file is the old version or
// the new one, never torn, and the new document shows what the file holds.
//
// What a reloaded document and its workers log as they are cut short is theirs: it is taken off the page's problems, each by
// the very line the page's listener added for that event, only for a document these checks did reload, and only from the
// moment its reload was asked for. A document that wasn't reloaded (an arm whose command was answered first) is excused
// nothing, nor is anything a document logged before it began to go.
//
// What is proven is from the page's side: the command was still open when the reload was made, so long into the read. That
// the worker was reading the fillers then is inferred from the timing (a round reloads past half of the shortest timed read,
// when the start-up commands are answered), not seen inside the worker.
//
// Run from web-checks.mjs (the plain web build, `local/local`), with the Budgetarks, the records and the helpers it made.
// OMNIE_E2E_MIDREAD_ROUNDS sets how many rounds of each (a whole number, at least 1; default 3).
//
// Invented data only: the filler files are bytes of a counter, named as Budgetarks, which read as damaged.

const ROUNDS_GIVEN = process.env.OMNIE_E2E_MIDREAD_ROUNDS ?? "3";
const ROUNDS = /^[1-9][0-9]*$/.test(ROUNDS_GIVEN) ? Number(ROUNDS_GIVEN) : null;
/** Enough bytes that reading them takes the worker a while in every engine: files of 12 MiB, under the 20 MiB limit. */
const FILLERS = 12;
const FILLER_MIB = 12;
/** A round reloads at least this far into the shortest timed read: past the start-up, into the copies' read. */
const DEEP = 0.5;
/** A temporary file of a write (atomic.ts TEMP): one that never finished is removed by a later start, once it is old enough. */
const TEMP = /\.tmp-[a-z0-9]+-[a-z0-9]+$/;
/** How Chromium, Firefox and WebKit (on a Mac, and on Linux as CI has it) say a request was cut short by its document going. */
const ABORTED = ["net::ERR_ABORTED", "NS_BINDING_ABORTED", "cancelled", "Load request cancelled"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A commitments document as the file holds it: an object with a whole-number revision and each project's list. Anything else (no
 * file, a pointer to a generation that isn't there, cut-off or other JSON) is no document. */
function commitmentsDocument(text) {
  if (typeof text !== "string") return null;
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  const projects = doc?.projects;
  if (typeof doc !== "object" || doc === null || !Number.isInteger(doc.revision)) return null;
  if (typeof projects !== "object" || projects === null || Array.isArray(projects)) return null;
  return Object.values(projects).every(Array.isArray) ? doc : null;
}

/**
 * Which version of the commitments a save cut by a reload left (issue #75): "old" when the file is the document it was, "new" when
 * it is that document with exactly the one commitment `description` (250) added and the revision one up, else "torn". Both texts
 * must be documents first: two reads that found no file, or the same broken text twice, are equal but are no old version.
 */
export function keptVersion(oldText, nowText, description) {
  const was = commitmentsDocument(oldText);
  const now = commitmentsDocument(nowText);
  if (!was || !now) return "torn";
  if (nowText === oldText) return "old";
  const key = Object.keys(now.projects).find((k) => now.projects[k].some((c) => c?.description === description));
  if (!key) return "torn";
  const added = now.projects[key].filter((c) => c?.description === description);
  const rest = now.projects[key].filter((c) => c?.description !== description);
  const others = (doc) => JSON.stringify({ ...doc.projects, [key]: undefined });
  return now.revision === was.revision + 1 &&
    added.length === 1 &&
    added[0].amount === "250" &&
    JSON.stringify(rest) === JSON.stringify(was.projects[key] ?? []) &&
    others(now) === others(was)
    ? "new"
    : "torn";
}

/**
 * In every document of the page: `__omnieArm({ command, delay })` waits for `command` to be sent to the worker (web-checks.mjs's
 * `__omnieTap`), then `delay` ms, and if it is still open then, notes what was open in sessionStorage (which the tab's next
 * document keeps) and reloads; `{ command, time: true }` notes how long it was open instead. An arm left in sessionStorage
 * (`omnie.midread.arm`) is taken by the next document as it starts, so its very first commands can be caught.
 */
function armScript() {
  const note = (value) => sessionStorage.setItem("omnie.midread", JSON.stringify(value));
  window.__omnieArm = ({ command, delay = 0, time = false }) => {
    window.__omnieArmedHere = true;
    let sent = null;
    const never = setTimeout(() => note({ reloaded: false, why: `${command} was never sent` }), 15_000);
    window.__omnieTap = (event, name) => {
      if (name !== command) return;
      if (event === "sent" && sent === null) {
        sent = performance.now();
        clearTimeout(never);
        if (time) return;
        setTimeout(async () => {
          window.__omnieTap = undefined;
          const answered = () => !window.__omnieOpen().includes(command);
          const missed = () => {
            const after = Math.round(performance.now() - sent);
            note({ reloaded: false, why: `${command} answered within ${after} ms`, within: after });
          };
          if (answered()) return missed();
          // The checks are told before the reload is asked for, so what this document logs from now on is known to be its going.
          await window.__omnieGoing();
          if (answered()) return missed();
          note({ reloaded: true, open: window.__omnieOpen(), after: Math.round(performance.now() - sent) });
          // Opened afresh from Omnie's own address, on its list: a reload with a place in it stays there (lib/address.ts).
          history.replaceState(null, "", location.pathname);
          location.reload();
        }, delay);
      } else if (event === "answered" && time && sent !== null) {
        window.__omnieTap = undefined;
        note({ reloaded: false, ms: Math.round(performance.now() - sent) });
      }
    };
  };
  const pending = sessionStorage.getItem("omnie.midread.arm");
  if (pending) {
    sessionStorage.removeItem("omnie.midread.arm");
    window.__omnieArm(JSON.parse(pending));
  }
}

/** Every file under the person's directory, recursively, with its size and SHA-256: what "the same bytes" is checked against. */
const fingerprints = (page) =>
  page.evaluate(async () => {
    const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local");
    const out = {};
    const walk = async (d, prefix) => {
      for await (const [name, handle] of d.entries()) {
        if (handle.kind === "directory") await walk(handle, `${prefix}${name}/`);
        else {
          const bytes = await (await handle.getFile()).arrayBuffer();
          const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
          out[`${prefix}${name}`] = `${bytes.byteLength}:${[...digest].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
        }
      }
    };
    await walk(dir, "");
    return out;
  });

/** What changed between two fingerprints: files gone, added or changed; and, apart, temporary files that were not there. */
function compare(before, after, ignore = () => false) {
  const changed = [];
  const temps = [];
  for (const [name, print] of Object.entries(before)) {
    if (ignore(name) || TEMP.test(name)) continue;
    if (!(name in after)) changed.push(`${name} gone`);
    else if (after[name] !== print) changed.push(`${name} changed (${print.split(":")[0]} -> ${after[name].split(":")[0]} bytes)`);
  }
  for (const name of Object.keys(after)) {
    if (TEMP.test(name)) {
      if (!(name in before)) temps.push(name);
    } else if (!(name in before) && !ignore(name)) changed.push(`${name} added`);
  }
  return { changed, temps };
}

export async function reloadMidReadChecks(h) {
  const { page, check, info, settle, problems, plainPage, listed, toProject, commitmentsPanel, addCommitment, invoke } = h;
  if (ROUNDS === null) {
    check("OMNIE_E2E_MIDREAD_ROUNDS is a whole number of at least 1", false, JSON.stringify(ROUNDS_GIVEN));
    return null;
  }
  const problemsFrom = problems.length;
  await page.addInitScript(armScript);

  // The page's documents, one per main-frame navigation; which asked for each request, and which made each worker (what a
  // worker logs is its document's, ConsoleMessage.worker()); and the documents these checks reloaded, for certain.
  let documentNo = 0;
  const askedBy = new WeakMap();
  const madeBy = new WeakMap();
  const reloaded = new Set();
  // Where in `problems` each document began to go: told by the arm before it reloads (`__omnieGoing`, awaited), or set before
  // page.reload. Only what it logs from then on is its going's; what it logged before, while it was the page, is its own,
  // reloaded later or not. (Firefox reports a load or a worker's error cut short by a reload before the reload's own request.)
  const goingFrom = new Map();
  // The lines the page's listener (web-checks.mjs `watch`, registered before these, so it has run for the same event) added
  // for a reloaded document's cut-short work: by their place in `problems`, with the document. Only a line it did add, for
  // this very event, is claimed: an event it excused itself adds nothing, and so claims nothing. A failed request's line
  // ends with where it happened (` [document …]`, web-checks.mjs), which is kept: the line is that text and that alone.
  const claimed = new Map();
  const claim = (text, doc) => {
    const at = problems.length - 1;
    const line = problems[at];
    const same = line === text || (text.startsWith("page request: ") && line?.startsWith(`${text} [`) && line.endsWith("]"));
    if (at >= problemsFrom && same && !claimed.has(at)) claimed.set(at, doc);
  };
  const origin = new URL(page.url()).origin;
  // A new document starts with the main frame's navigation request: Back and Forward (lib/view-history.ts) push and replace
  // history entries in the same document, which Playwright reports as the frame navigating too.
  // Until the new document commits, the old one is still the page, and what is asked for then is its own.
  let committing = false;
  const onRequest = (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) {
      documentNo += 1;
      committing = true;
      askedBy.set(r, documentNo);
      return;
    }
    askedBy.set(r, committing ? documentNo - 1 : documentNo);
  };
  const onCommit = (frame) => {
    if (frame === page.mainFrame()) committing = false;
  };
  await page.exposeBinding("__omnieGoing", () => {
    if (!goingFrom.has(documentNo)) goingFrom.set(documentNo, problems.length);
  });
  const onWorker = (w) => madeBy.set(w, documentNo);
  // A file of this origin's that the document or its worker was still loading (a view, the worker's script, the WebAssembly,
  // an image), cut short in the engine's own words. A copy being read is one too: WebKit on Linux reads a file as a request
  // for a blob of this origin's. Of the portal's own addresses only /api/session, which the page and its worker ask before a
  // command: web-checks.mjs excuses it in Chromium's word, and in WebKit's it failed main on 2026-12-29.
  const onFailed = (r) => {
    const url = r.url().replace(/^blob:/, "");
    const path = url.startsWith(`${origin}/`) ? url.slice(origin.length + 1) : "";
    const error = r.failure()?.errorText;
    if (path !== "" && (path === "api/session" || !/^(api|connect)\//.test(path)) && ABORTED.includes(error))
      claim(`page request: ${r.url()} ${error}`, askedBy.get(r));
  };
  // What a worker logs as its commands are cut short (WebKit's refused reads, the `unexpected` Firefox and WebKit answer).
  const onConsole = (m) => {
    const worker = m.worker();
    if (m.type() === "error" && worker !== null) claim(`page console: ${m.text()}`, madeBy.get(worker));
  };
  page.on("request", onRequest);
  page.on("framenavigated", onCommit);
  page.on("worker", onWorker);
  page.on("requestfailed", onFailed);
  page.on("console", onConsole);
  /** Reloads the page (web-checks.mjs marks it as one it leaves), and notes the document as reloaded. */
  const reload = async (options) => {
    reloaded.add(documentNo);
    if (!goingFrom.has(documentNo)) goingFrom.set(documentNo, problems.length);
    // On its list, as above.
    await page.evaluate(() => history.replaceState(null, "", location.pathname));
    await page.reload(options);
  };

  /** What the arm noted, once the document it reloaded to (or the one that didn't reload) is the page's. */
  const outcome = async () => {
    for (let waited = 0; waited < 30_000; waited += 50) {
      const seen = await page
        .evaluate(() => ({ note: sessionStorage.getItem("omnie.midread"), here: window.__omnieArmedHere === true }))
        .catch(() => null);
      if (seen?.note) {
        const note = JSON.parse(seen.note);
        // A reload: wait for the new document, which wasn't armed. No reload: this one is it.
        if (!note.reloaded || !seen.here) {
          await page.evaluate(() => sessionStorage.removeItem("omnie.midread")).catch(() => undefined);
          return note;
        }
      }
      await sleep(50);
    }
    return null;
  };
  /** Reloads the page with an arm for the new document's first `command`, and answers what it noted. The new document is
   * noted as reloaded only where it says it reloaded itself. */
  const reloadArmed = async (arm) => {
    await page.evaluate((a) => sessionStorage.setItem("omnie.midread.arm", JSON.stringify(a)), arm);
    const armed = documentNo + 1;
    await reload({ waitUntil: "commit" }).catch(() => undefined);
    const note = await outcome();
    // A document that told it was going but then found its command answered didn't go: it is excused nothing.
    if (note?.reloaded) reloaded.add(armed);
    else goingFrom.delete(armed);
    return note;
  };

  // The fillers, written by a worker of the check's own straight into the copies' directory, as if they had been added.
  const wrote = await plainPage(`
    const dir = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local")).getDirectoryHandle("budgetark");
    const chunk = new Uint8Array(1024 * 1024);
    for (let i = 0; i < chunk.length; i++) chunk[i] = (i * 31 + 7) & 255;
    out.written = 0;
    for (let f = 0; f < ${FILLERS}; f++) {
      const a = await (await dir.getFileHandle("Fyld " + String(f + 1).padStart(2, "0") + ".xlsx", { create: true })).createSyncAccessHandle();
      a.truncate(0);
      for (let m = 0; m < ${FILLER_MIB}; m++) { chunk[0] = f; chunk[1] = m; a.write(chunk, { at: m * chunk.length }); }
      a.flush(); a.close();
      out.written += 1;
    }
  `);
  check(
    `mid-read: ${FILLERS} invented filler files of ${FILLER_MIB} MiB are added, so the worker's read of the copies takes a while`,
    wrote.error === undefined && wrote.written === FILLERS,
    JSON.stringify(wrote),
  );

  // The list and the files as a settled page has them: what every new document must show and leave.
  const listText = async () => (await page.locator("main").innerText()).replace(/\s+/g, " ").trim();
  await settle();
  // How long a new document's worker takes to read the list (every file: a new worker has nothing cached): the shortest of
  // three, so that a moment past half of it is inside every read.
  const timings = [];
  for (let i = 0; i < 3; i++) {
    timings.push((await reloadArmed({ command: "portfolio", time: true }))?.ms ?? null);
    await listed(page);
    await settle();
  }
  const portfolioMs = timings.includes(null) ? null : Math.min(...timings);
  const expectedList = await listText();
  const before = await fingerprints(page);
  // The worker reads them: each is one of the files that couldn't be used, beside the corrupt one the checks added before.
  const read = await invoke("portfolio", {});
  check(
    "mid-read: the worker reads the fillers, each a file that couldn't be used, and the read was timed",
    read.ok && read.value.files.problems.length === FILLERS + 1 && read.value.files.read === 3 && portfolioMs !== null,
    `${JSON.stringify(timings)} ms; ${JSON.stringify(read.value?.files ?? read)}`,
  );
  info(`mid-read: a new document's portfolio read took ${JSON.stringify(timings)} ms with ${FILLERS} x ${FILLER_MIB} MiB of fillers`);

  // The document a reload led to (or an arm that didn't reload): it loads, shows the list, and says what went wrong in it.
  const newDocument = async () => {
    const loaded = await listed(page)
      .then(() => true)
      .catch(() => false);
    await settle();
    const faults = await page.evaluate(() => window.__omnieFaults).catch((e) => [`unreadable: ${e}`]);
    const body = await page.locator("body").innerText();
    return { loaded, faults, unexpected: body.includes("Noget uventet gik galt"), list: await listText() };
  };

  // 1. Reload while the list is being read: a fresh document's first portfolio, cut at moments spread over its read, the
  // last past half of it (DEEP), where the start-up is done and the copies are being read. A round whose read was answered
  // before its moment came is tried again, at most three tries a round.
  const reads = { reloaded: 0, deep: 0, missed: 0, open: {}, deepOpen: [], temps: new Set() };
  const shortest = portfolioMs ?? 200;
  // The span the early moments are spread over: the timed read, shortened by each read that was answered sooner.
  let readSpan = shortest * 0.9;
  for (let attempt = 0; reads.reloaded < ROUNDS && attempt < ROUNDS * 3; attempt++) {
    const round = reads.reloaded;
    // The last round, or any while none has gone deep, past half of the shortest read; the others spread from the start.
    const deep = round === ROUNDS - 1 && reads.deep === 0;
    const delay = deep
      ? Math.round(shortest * (DEEP + 0.05 + Math.random() * 0.25))
      : Math.round(((round + Math.random()) / ROUNDS) * readSpan);
    const note = await reloadArmed({ command: "portfolio", delay });
    if (!note?.reloaded) {
      reads.missed += 1;
      if (!deep) readSpan = Math.min(readSpan, (note?.within ?? readSpan) * 0.9);
      info(`mid-read: an attempt at round ${round + 1} missed (${note?.why ?? "no note"}), delay ${delay} ms`);
      // Not reloaded: a document like any other, which must be whole too; what it and its worker log stays a problem.
      const doc = await newDocument();
      check(
        `mid-read, a try at round ${round + 1} that wasn't reloaded: the document shows the same list, with no fault`,
        doc.loaded && doc.faults.length === 0 && !doc.unexpected && doc.list === expectedList,
        JSON.stringify({ loaded: doc.loaded, faults: doc.faults, unexpected: doc.unexpected }),
      );
      continue;
    }
    reads.reloaded += 1;
    if (note.after >= shortest * DEEP) {
      reads.deep += 1;
      reads.deepOpen.push({ after: note.after, open: [...new Set(note.open)] });
    }
    for (const command of note.open) reads.open[command] = (reads.open[command] ?? 0) + 1;
    const doc = await newDocument();
    const { changed, temps } = compare(before, await fingerprints(page));
    for (const name of temps) reads.temps.add(name);
    check(
      `mid-read, round ${round + 1}: reloaded ${note.after} ms into the read; the new document shows the same list, has no fault, and every file is as it was`,
      doc.loaded && doc.faults.length === 0 && !doc.unexpected && doc.list === expectedList && changed.length === 0,
      JSON.stringify({
        loaded: doc.loaded,
        open: note.open,
        faults: doc.faults,
        unexpected: doc.unexpected,
        list: doc.list === expectedList ? "same" : doc.list.slice(0, 300),
        changed,
      }),
    );
  }
  check(
    `mid-read: ${ROUNDS} rounds reloaded while the read was open (${reads.reloaded}; ${reads.missed} tries answered first)`,
    reads.reloaded === ROUNDS,
  );
  check(
    `mid-read: at least one round reloaded past half of the shortest read (${Math.round(shortest * DEEP)} ms), into the copies' read`,
    reads.deep >= 1,
    JSON.stringify(reads.deepOpen),
  );
  info(`mid-read: open at the reload, by command: ${JSON.stringify(reads.open)}`);
  info(`mid-read: the rounds past half the read, and what was open then: ${JSON.stringify(reads.deepOpen)}`);
  // A write the old worker had begun (its start-up probe, atomic.ts) and never finished leaves its temporary file, which a
  // later start removes once it is old enough (ORPHAN_AGE_MS); never a file of the person's.
  info(`mid-read: temporary files left by a cut write: ${reads.temps.size} ${JSON.stringify([...reads.temps].slice(0, 4))}`);

  // The records, read by the new document after such a reload: the project's page still has its commitments.
  await toProject(page);
  const records = (await commitmentsPanel(page).innerText()).replace(/\s+/g, " ");
  check(
    "mid-read: after the reloads the project's page still shows its commitments, with their total",
    records.includes("Åbne disponeringer i alt 18.145,50 kr."),
    records.slice(0, 200),
  );

  // The fillers go before the saves (whose rounds hash every file twice), so the checks after these see the copies they
  // made; the page reads the list again.
  const removed = await plainPage(`
    const dir = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local")).getDirectoryHandle("budgetark");
    for (let f = 0; f < ${FILLERS}; f++) await dir.removeEntry("Fyld " + String(f + 1).padStart(2, "0") + ".xlsx");
  `);
  check("mid-read: the fillers are removed again", removed.error === undefined, JSON.stringify(removed));

  // 2. Reload while a save of the commitments is in flight: the file is the old version or the new one, never torn, and the
  // new document shows what it holds, with no fault.
  // The rounds' judge first, on texts made here (issue #75): what is no document is never the old version, even read twice.
  {
    const doc = { revision: 4, projects: { "plan:A": [{ id: "a", description: "Eksisterende", amount: "10" }] } };
    const text = JSON.stringify(doc);
    const added = JSON.stringify({
      revision: 5,
      projects: { "plan:A": [...doc.projects["plan:A"], { id: "b", description: "Ny, Eksempel A/S", amount: "250" }] },
    });
    const twiceAdded = JSON.stringify({
      revision: 5,
      projects: {
        "plan:A": [
          ...doc.projects["plan:A"],
          { id: "b", description: "Ny, Eksempel A/S", amount: "250" },
          { id: "c", description: "Ny, Eksempel A/S", amount: "250" },
        ],
      },
    });
    const judged = {
      unchanged: keptVersion(text, text, "Ny, Eksempel A/S"),
      saved: keptVersion(text, added, "Ny, Eksempel A/S"),
      cutOff: keptVersion(text, added.slice(0, -9), "Ny, Eksempel A/S"),
      twice: keptVersion(text, twiceAdded, "Ny, Eksempel A/S"),
      bothMissing: keptVersion(undefined, undefined, "Ny, Eksempel A/S"),
      bothBroken: keptVersion("{", "{", "Ny, Eksempel A/S"),
      bothNotDocuments: keptVersion("[]", "[]", "Ny, Eksempel A/S"),
      wasMissing: keptVersion(undefined, added, "Ny, Eksempel A/S"),
    };
    check(
      "mid-save's judge: unchanged is old, one commitment added is new; cut-off, added twice, missing or broken (even twice) is torn",
      JSON.stringify(judged) ===
        JSON.stringify({
          unchanged: "old",
          saved: "new",
          cutOff: "torn",
          twice: "torn",
          bothMissing: "torn",
          bothBroken: "torn",
          bothNotDocuments: "torn",
          wasMissing: "torn",
        }),
      JSON.stringify(judged),
    );
  }
  const isCommitments = (name) => name.startsWith("commitments.json");
  const currentCommitments = async () => {
    const texts = await page.evaluate(async () => {
      const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("local")).getDirectoryHandle("local");
      const t = {};
      for await (const [name, handle] of dir.entries())
        if (name.startsWith("commitments.json")) t[name] = await (await handle.getFile()).text();
      return t;
    });
    const pointer = texts["commitments.json.ptr"];
    return pointer === undefined ? texts["commitments.json"] : texts[`commitments.json.g${pointer.trim()}`];
  };
  const formGone = () =>
    commitmentsPanel(page)
      .locator(".commitment-form")
      .waitFor({ state: "detached", timeout: 15_000 })
      .catch(() => undefined);
  // Many commitments of a project that isn't listed (the most the file may hold is 5,000), saved through the app's own rules,
  // so a save reads, checks and writes a file of about a megabyte, and is open long enough to be cut in its write.
  const bulkKey = "plan:Mid-read-fyld";
  const bulk = Array.from({ length: 4800 }, (_, i) => ({
    id: `fyld-${i}`,
    description: `Fyld ${i}, ${"Eksempel Leverandør ApS ".repeat(7).trim()}`,
    amount: "1",
    line: null,
    month: null,
  }));
  const commitmentsNow = await invoke("commitments", {});
  const loaded = await invoke("commitments_save", { project: bulkKey, commitments: bulk, base: commitmentsNow.value?.revision });
  check(
    "mid-save: 4,800 invented commitments of a project that isn't listed are saved, so a save takes a while",
    commitmentsNow.ok && loaded.ok,
    JSON.stringify(loaded).slice(0, 200),
  );
  // How long a save is open, from one that goes through.
  await settle();
  await reload();
  await toProject(page);
  await settle();
  await page.evaluate(() => window.__omnieArm({ command: "commitments_save", time: true }));
  await addCommitment(page, "Mid-read 0, Eksempel A/S", "100");
  const saveMs = (await outcome())?.ms ?? null;
  await formGone();
  await settle();
  info(`mid-save: a commitments save is open for ${saveMs} ms`);
  const saves = { old: 0, new: 0, torn: 0, missed: 0 };
  let saveSpan = (saveMs ?? 20) * 0.9;
  for (let attempt = 0; saves.old + saves.new + saves.torn < ROUNDS && attempt < ROUNDS * 3; attempt++) {
    const round = saves.old + saves.new + saves.torn;
    await toProject(page);
    await settle();
    const oldText = await currentCommitments();
    const oldFiles = await fingerprints(page);
    const description = `Mid-read ${attempt + 1}, Eksempel A/S`;
    const delay = Math.round(((round + Math.random()) / ROUNDS) * saveSpan);
    const armed = documentNo;
    await page.evaluate((d) => window.__omnieArm({ command: "commitments_save", delay: d }), delay);
    await addCommitment(page, description, "250").catch(() => undefined);
    const note = await outcome();
    if (!note?.reloaded) {
      goingFrom.delete(armed);
      saves.missed += 1;
      saveSpan = Math.min(saveSpan, (note?.within ?? saveSpan) * 0.9);
      info(`mid-save: an attempt at round ${round + 1} missed (${note?.why ?? "no note"}), delay ${delay} ms`);
      // Not reloaded, and it must be whole too.
      await formGone();
      await settle();
      const faults = await page.evaluate(() => window.__omnieFaults);
      check(
        `mid-save, a try at round ${round + 1} that wasn't reloaded: the save went through with no fault`,
        faults.length === 0,
        JSON.stringify(faults),
      );
      continue;
    }
    reloaded.add(armed);
    const doc = await newDocument();
    const nowText = await currentCommitments();
    const kept = keptVersion(oldText, nowText, description);
    saves[kept] += 1;
    const { changed } = compare(oldFiles, await fingerprints(page), isCommitments);
    await toProject(page);
    const panel = (await commitmentsPanel(page).innerText()).replace(/\s+/g, " ");
    check(
      `mid-save, round ${round + 1}: reloaded ${note.after} ms into the save; commitments.json is the ${kept} version, the new document shows what it holds, with no fault, and no other file changed`,
      doc.loaded &&
        kept !== "torn" &&
        panel.includes(description) === (kept === "new") &&
        doc.faults.length === 0 &&
        !doc.unexpected &&
        changed.length === 0,
      JSON.stringify({
        loaded: doc.loaded,
        open: note.open,
        faults: doc.faults,
        unexpected: doc.unexpected,
        changed,
        panel: panel.slice(0, 160),
      }),
    );
  }
  check(
    `mid-save: ${ROUNDS} rounds reloaded while the save was open (${saves.old + saves.new + saves.torn}; ${saves.missed} tries answered first)`,
    saves.old + saves.new + saves.torn === ROUNDS,
  );
  info(`mid-save: after the reload the file was the old version ${saves.old} times, the new ${saves.new}, torn ${saves.torn}`);

  // The invented commitments go (the project's own, from the rounds, stay: the checks after these don't count them).
  await settle();
  const commitmentsAfter = await invoke("commitments", {});
  const unloaded = await invoke("commitments_save", { project: bulkKey, commitments: [], base: commitmentsAfter.value?.revision });
  check(
    "mid-save: the invented commitments are taken out again",
    commitmentsAfter.ok && unloaded.ok,
    JSON.stringify(unloaded).slice(0, 200),
  );
  await settle();
  await reload();
  await listed(page);
  await settle();

  // What the reloaded documents and their workers logged as they were cut short is theirs, not the new documents' (each new
  // document's own faults are checked above, from inside it): those lines, by their place, are taken off the page's problems,
  // and counted. Everything else stays.
  page.off("request", onRequest);
  page.off("framenavigated", onCommit);
  page.off("worker", onWorker);
  page.off("requestfailed", onFailed);
  page.off("console", onConsole);
  const during = problems.splice(problemsFrom);
  const old = [];
  during.forEach((p, i) => {
    const doc = claimed.get(problemsFrom + i);
    if (reloaded.has(doc) && problemsFrom + i >= goingFrom.get(doc)) old.push(p);
    else {
      problems.push(p);
      // Why it stays, for whoever reads a failure: whose it was, whether that document was reloaded, and from where it went.
      if (doc !== undefined)
        info(
          `mid-read: kept a line of document ${doc} (reloaded: ${reloaded.has(doc)}, at ${problemsFrom + i}, going from ${goingFrom.get(doc)}): ${p.slice(0, 160)}`,
        );
    }
  });
  info(`mid-read: the reloaded documents logged ${old.length} line(s) as they were cut short: ${JSON.stringify(old.slice(0, 4))}`);
  return { reads, saves };
}
