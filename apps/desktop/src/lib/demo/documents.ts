import { DOCUMENT_LIMITS, type DocumentAbout, type DocumentType, documentType } from "@omnie/finance";
import type { DocumentResult, Documents, ErasedDocument, ProjectDocument } from "../documents.ts";
import { demoPerson } from "../records.ts";
import { holdsUnsaved } from "../unsaved.ts";

// The demo's documents (ADR-0013): a few invented ones, drawn when they are opened, and what the person adds, kept in the
// page's memory with the portal's rules. Nothing is sent, and all of it is gone when the page is.

/** Text in a PDF's own letters: Latin-1, which has æ, ø and å, with what it reads as its own set apart. */
const inPdf = (s: string) => s.replace(/[\\()]/g, "\\$&").replace(/[^\u0020-\u007e\u00a0-\u00ff]/g, "-");

/** A PDF of one A4 page: a heading, lines of text, and a drawing in PDF's own strokes. */
function pdf(heading: string, lines: readonly string[], drawing = ""): Uint8Array {
  const text = [
    `BT /F2 20 Tf 60 770 Td (${inPdf(heading)}) Tj ET`,
    ...lines.map((line, i) => `BT /F1 11 Tf 60 ${738 - i * 18} Td (${inPdf(line)}) Tj ET`),
  ].join("\n");
  const page = `${text}\n${drawing}`;
  const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>",
    `<< /Length ${page.length} >>\nstream\n${page}\nendstream`,
    font("Helvetica"),
    font("Helvetica-Bold"),
  ];
  let out = "%PDF-1.4\n";
  const at: number[] = [];
  objects.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const table = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  // One letter, one byte: every one is within Latin-1.
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}

/** A balcony in section: the wall, the slab, the railing and its measures. */
const SECTION = [
  "1.2 w 150 260 60 380 re S",
  "0.4 w 150 300 m 210 360 l S 150 380 m 210 440 l S 150 460 m 210 520 l S 150 540 m 210 600 l S",
  "2 w 210 400 230 16 re S 210 384 230 16 re S",
  "1.4 w 432 416 m 432 516 l S 424 516 m 440 516 l S 210 416 m 300 416 l S",
  "0.6 w 210 350 m 440 350 l S 210 344 m 210 356 l S 440 344 m 440 356 l S 460 416 m 460 516 l S 454 416 m 466 416 l S 454 516 m 466 516 l S",
  "BT /F1 10 Tf 308 336 Td (1.400) Tj ET BT /F1 10 Tf 470 462 Td (1.100) Tj ET",
].join("\n");

/** A picture of a façade with its balconies, drawn: there is no photo of a building that doesn't exist. */
async function facade(): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 900;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("no canvas");
  const block = (colour: string, x: number, y: number, w: number, h: number) => {
    c.fillStyle = colour;
    c.fillRect(x, y, w, h);
  };
  block("#bcd3e2", 0, 0, 1200, 900);
  block("#7d8f6b", 0, 790, 1200, 110);
  block("#a9634b", 130, 90, 940, 700);
  block("#6d3f31", 110, 70, 980, 26);
  for (let row = 0; row < 4; row += 1)
    for (let col = 0; col < 4; col += 1) {
      const [x, y] = [190 + col * 222, 130 + row * 165];
      block("#f2eee6", x - 6, y - 6, 112, 122);
      block("#2f4654", x, y, 47, 110);
      block("#3c5767", x + 53, y, 47, 110);
      // The top row still waits for its balconies.
      if (row === 0) continue;
      block("#d9dcdd", x - 26, y + 106, 152, 12);
      for (let bar = 0; bar <= 12; bar += 1) block("#23282b", x - 24 + bar * 12.2, y + 62, 3, 46);
      block("#23282b", x - 26, y + 58, 152, 6);
    }
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("no picture");
  return new Uint8Array(await blob.arrayBuffer());
}

interface Seed {
  readonly project: string;
  readonly name: string;
  readonly kind: DocumentAbout["kind"];
  readonly crew: boolean;
  readonly daysAgo: number;
  readonly by: string;
  readonly link?: string;
  readonly type?: DocumentType;
  readonly file?: () => Uint8Array | Promise<Uint8Array>;
}
const contract = (job: string) => () =>
  pdf("Entreprisekontrakt", [job, "Opdigtet dokument i Omnies demo.", "Hovedentreprise: altaner mod gård og gade."]);
const drawing = (job: string, what: string) => () => pdf(what, [job, "Opdigtet tegning i Omnies demo. Mål i mm."], SECTION);
const SEEDS: readonly Seed[] = [
  {
    project: "036",
    name: "Altan type A, snit.pdf",
    kind: "drawing",
    crew: true,
    daysAgo: 34,
    by: "Line Brandt",
    type: "pdf",
    file: drawing("Strandvejen 12", "Altan type A, snit"),
  },
  { project: "036", name: "Facade mod gården.png", kind: "photo", crew: true, daysAgo: 6, by: "Line Brandt", type: "png", file: facade },
  {
    project: "036",
    name: "Entreprisekontrakt.pdf",
    kind: "contract",
    crew: false,
    daysAgo: 81,
    by: "Line Brandt",
    type: "pdf",
    file: contract("Strandvejen 12"),
  },
  {
    project: "036",
    name: "Arkitektens mappe",
    kind: "other",
    crew: false,
    daysAgo: 80,
    by: "Line Brandt",
    link: "https://arkitekt.example.com/strandvejen-12",
  },
  {
    project: "038",
    name: "Altan type B, snit.pdf",
    kind: "drawing",
    crew: true,
    daysAgo: 21,
    by: "Line Brandt",
    type: "pdf",
    file: drawing("Østerbrogade 88", "Altan type B, snit"),
  },
  {
    project: "038",
    name: "Entreprisekontrakt.pdf",
    kind: "contract",
    crew: false,
    daysAgo: 60,
    by: "Line Brandt",
    type: "pdf",
    file: contract("Østerbrogade 88"),
  },
  {
    project: "046",
    name: "Værn og beslag.pdf",
    kind: "drawing",
    crew: true,
    daysAgo: 12,
    by: "Line Brandt",
    type: "pdf",
    file: drawing("Valby Langgade 60", "Værn og beslag"),
  },
];
const DAY = 86_400_000;

interface Kept {
  head: ProjectDocument;
  readonly file: (() => Uint8Array | Promise<Uint8Array>) | null;
}

export function demoDocuments(now: () => Date): Documents {
  const kept = new Map<string, Kept>();
  const erased: ErasedDocument[] = [];
  let added = false;
  holdsUnsaved(() => added);
  for (const s of SEEDS) {
    const id = crypto.randomUUID();
    // A PDF is only text and weighed as it is; the picture is drawn once it is opened, and weighs about this.
    const drawn = s.type === "pdf" ? s.file?.() : undefined;
    const head: ProjectDocument = {
      id,
      name: s.name,
      project: s.project,
      kind: s.kind,
      crew: s.crew,
      link: s.link ?? null,
      type: s.type ?? null,
      size: s.link ? null : drawn instanceof Uint8Array ? drawn.length : 42_000,
      createdAt: new Date(now().getTime() - s.daysAgo * DAY).toISOString(),
      createdByName: s.by,
      mine: true,
    };
    kept.set(id, { head, file: s.file ?? null });
  }
  const gone = <T>(): DocumentResult<T> => ({ ok: false, why: "gone" });
  return {
    list: async (project) => ({
      ok: true,
      value: {
        documents: [...kept.values()]
          .map((k) => k.head)
          .filter((d) => project === undefined || d.project === project)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        erased: erased.filter((e) => project === undefined || e.project === project),
      },
    }),
    file: async (id) => {
      const it = kept.get(id);
      return it?.file ? { ok: true, value: await it.file() } : gone();
    },
    add: async (about, file) => {
      const type = file ? documentType(file) : null;
      if (file && file.length > DOCUMENT_LIMITS.file) return { ok: false, why: "too-large" };
      if (file && type === null) return { ok: false, why: "type" };
      const id = crypto.randomUUID();
      const copy = file?.slice() ?? null;
      const head: ProjectDocument = {
        ...about,
        id,
        type,
        size: copy?.length ?? null,
        createdAt: now().toISOString(),
        createdByName: demoPerson().name,
        mine: true,
      };
      kept.set(id, { head, file: copy ? () => copy : null });
      added = true;
      return { ok: true, value: head };
    },
    share: async (id, crew) => {
      const it = kept.get(id);
      if (!it) return gone();
      it.head = { ...it.head, crew };
      return { ok: true, value: it.head };
    },
    erase: async (id, note) => {
      const it = kept.get(id);
      if (!it) return gone();
      kept.delete(id);
      erased.unshift({ id, project: it.head.project, at: now().toISOString(), byName: demoPerson().name, note });
      return { ok: true, value: null };
    },
  };
}
