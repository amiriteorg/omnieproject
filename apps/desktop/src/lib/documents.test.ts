import { type DocumentAbout, documentType, isDocumentLink, packed, unpacked } from "@omnie/finance";
import { describe, expect, it } from "vitest";
import { demoDocuments } from "./demo/documents.ts";
import { fileNameOf, kindOf, linkName, mayDocuments, nameOf, weightText } from "./documents.ts";
import { webDocuments } from "./web/documents.ts";
import { validName } from "./web/save.ts";

const ORG = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";
const PDF = new TextEncoder().encode("%PDF-1.4\n");
const ABOUT: DocumentAbout = { name: "Snit.pdf", project: "036", kind: "drawing", crew: false, link: null };
const HEAD = { ...ABOUT, id: ID, type: "pdf", size: 9, createdAt: "2026-12-26T10:00:00.000Z", createdByName: "Ada", mine: true };

describe("what a file is likely to be, and what it is called", () => {
  it("guesses the kind by the name, and says other where nothing tells", () => {
    expect(["Entreprisekontrakt.pdf", "Facade nord.pdf", "A-12.dwg", "IMG_0042.HEIC", "Referat.docx"].map(kindOf)).toEqual([
      "contract",
      "drawing",
      "drawing",
      "photo",
      "other",
    ]);
  });
  it("keeps a name without what can't be seen, and no longer than is kept", () => {
    expect(nameOf(" Snit\u202efdp.exe\u0007 ")).toBe("Snit fdp.exe");
    expect(nameOf("a".repeat(400))).toHaveLength(200);
  });
  it("calls a link by the end of its address, else by its host", () => {
    expect(linkName("https://files.example.com/sager/036/Snit%20A.pdf?v=2")).toBe("Snit A.pdf");
    expect(linkName("https://files.example.com/")).toBe("files.example.com");
    expect(linkName("https://files.example.com/%E0%A4%A")).toBe("%E0%A4%A");
  });
  it("saves under a plain name with the ending the bytes ask for", () => {
    expect(fileNameOf("Snit A.pdf", "pdf")).toBe("Snit A.pdf");
    expect(fileNameOf("Regning.pdf.exe", "pdf")).toBe("Regning.pdf.exe.pdf");
    expect(fileNameOf("../../etc/passwd", "pdf")).toBe("etc passwd.pdf");
    expect(fileNameOf("Gård.JPEG", "jpg")).toBe("Gård.JPEG");
    expect(fileNameOf("...", "png")).toBe("dokument.png");
    expect(fileNameOf("CON", "pdf")).toBe("CON_.pdf");
    for (const name of ["con.pdf", "lpt1.pdf", "aux.old.pdf", ".hidden", "a:b?.pdf"])
      expect(validName(fileNameOf(name, "pdf"), "pdf")).toBe(true);
    expect(fileNameOf("x".repeat(300), "pdf").length).toBeLessThan(120);
  });
  it("says a weight in the reader's numbers", () => {
    expect([weightText("da-DK", 2_400_000), weightText("en-GB", 2_400_000), weightText("da-DK", 12)]).toEqual(["2,4 MB", "2.4 MB", "1 kB"]);
  });
  it("offers by the portal's roles", () => {
    expect(mayDocuments("sales", "write")).toBe(true);
    expect(mayDocuments("auditor", "write")).toBe(false);
    expect(mayDocuments("auditor", "read")).toBe(true);
    expect(mayDocuments("organization-admin", "read")).toBe(false);
    expect(mayDocuments("fitter", "read")).toBe(false);
  });
});

describe("the portal's documents", () => {
  const portal = (answer: () => Response) => {
    const asked: { url: string; init: RequestInit }[] = [];
    const documents = webDocuments(ORG, async (url, init) => {
      asked.push({ url, init });
      return answer();
    });
    return { asked, documents };
  };
  it("reads the list as strictly as it is sent, and leaves out what isn't one", async () => {
    const link = { ...HEAD, link: "https://files.example.com/a", type: null, size: null };
    const { asked, documents } = portal(() =>
      Response.json({
        documents: [
          HEAD,
          link,
          { ...HEAD, id: "../x" },
          { ...HEAD, link: "javascript:alert(1)" },
          { ...HEAD, link: "https://files.example.com/a" },
          { ...HEAD, type: "html" },
          { ...HEAD, more: 1 },
        ],
      }),
    );
    expect(await documents.list("0 36&x=1")).toEqual({ ok: true, value: { documents: [HEAD, link], erased: [] } });
    expect(asked[0]?.url).toBe("/api/documents?project=0+36%26x%3D1");
    expect(asked[0]?.init.headers).toMatchObject({ "omnie-organization": ORG });
  });
  it("sends a file with what is said of it as one body, its name in no address", async () => {
    const { asked, documents } = portal(() => Response.json({ document: HEAD }, { status: 201 }));
    expect(await documents.add({ ...ABOUT }, PDF)).toEqual({ ok: true, value: HEAD });
    expect(asked[0]?.url).toBe("/api/documents");
    const sent = unpacked(asked[0]?.init.body as unknown as Uint8Array);
    expect(sent?.said).toEqual(ABOUT);
    expect(sent?.file).toEqual(PDF);
  });
  it("gives the file as it came", async () => {
    const { documents } = portal(() => new Response(packed({ type: "pdf" }, PDF)));
    expect(await documents.file(ID)).toEqual({ ok: true, value: PDF });
    expect(await portal(() => new Response("<html>")).documents.file(ID)).toEqual({ ok: false, why: "unexpected" });
  });
  it("says what a refusal means, and asks nothing for what is no id", async () => {
    const refused = async (status: number, error: string) => {
      const got = await portal(() => Response.json({ error }, { status })).documents.add(ABOUT, PDF);
      return got.ok ? null : got.why;
    };
    expect(await refused(413, "document_too_large")).toBe("too-large");
    expect(await refused(413, "document_store_full")).toBe("full");
    expect(await refused(413, "document_too_many")).toBe("too-many");
    expect(await refused(400, "document_type")).toBe("type");
    expect(await refused(409, "organization_changed")).toBe("organization-changed");
    expect(await refused(401, "")).toBe("signed-out");
    const { asked, documents } = portal(() => Response.json({}));
    expect(await documents.erase("../crew", "x")).toEqual({ ok: false, why: "gone" });
    expect(asked).toHaveLength(0);
  });
});

describe("the demo's documents", () => {
  const demo = () => demoDocuments(() => new Date("2026-12-26T10:00:00Z"));
  it("has invented ones that are what they say", async () => {
    const d = demo();
    const got = await d.list();
    if (!got.ok) throw new Error(got.why);
    for (const x of got.value.documents) {
      if (x.link !== null) expect(isDocumentLink(x.link)).toBe(true);
      if (x.type !== "pdf") continue;
      const file = await d.file(x.id);
      if (!file.ok) throw new Error(file.why);
      expect(documentType(file.value)).toBe("pdf");
      expect(file.value.length).toBe(x.size);
      // Its table of what is where is right, which a reader rests on.
      const text = new TextDecoder("latin1").decode(file.value);
      const table = Number(/startxref\n(\d+)/.exec(text)?.[1]);
      expect(text.slice(table, table + 4)).toBe("xref");
      const at = [...text.slice(table).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
      at.forEach((n, i) => {
        expect(text.slice(n).startsWith(`${i + 1} 0 obj`)).toBe(true);
      });
    }
  });
  it("keeps the portal's rules: what a file is, sharing, and erasing with who and why", async () => {
    const d = demo();
    expect(await d.add(ABOUT, new TextEncoder().encode("<svg onload=1>"))).toEqual({ ok: false, why: "type" });
    const added = await d.add(ABOUT, PDF);
    if (!added.ok) throw new Error(added.why);
    expect(added.value).toMatchObject({ type: "pdf", size: 9, crew: false });
    const shared = await d.share(added.value.id, true);
    expect(shared.ok && shared.value.crew).toBe(true);
    expect(await d.erase(added.value.id, "Forkert sag")).toEqual({ ok: true, value: null });
    expect(await d.file(added.value.id)).toEqual({ ok: false, why: "gone" });
    const after = await d.list("036");
    expect(after.ok && after.value.erased.map((e) => e.note)).toEqual(["Forkert sag"]);
  });
});
