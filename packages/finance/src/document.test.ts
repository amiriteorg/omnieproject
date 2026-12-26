import { describe, expect, it } from "vitest";
import { DOCUMENT_LIMITS, documentType, isDocumentLink, readDocumentAbout } from "./document.ts";

const text = (s: string, size = 64) => {
  const out = new Uint8Array(Math.max(size, s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};
const ABOUT = { name: "Facade øst.pdf", project: "036", kind: "drawing", crew: false, link: null };

describe("documentType", () => {
  it("knows each kind that is taken by what is in it", () => {
    expect(documentType(text("%PDF-1.7"))).toBe("pdf");
    expect(documentType(text("\u0089PNG\r\n\u001a\n"))).toBe("png");
    expect(documentType(text("\u00ff\u00d8\u00ff\u00e0"))).toBe("jpg");
    expect(documentType(text("RIFF\0\0\0\0WEBPVP8 "))).toBe("webp");
    expect(documentType(text("\0\0\0\u0018ftypheic"))).toBe("heic");
    expect(documentType(text("AC1032"))).toBe("dwg");
    expect(documentType(text("PK\u0003\u0004....word/document.xml"))).toBe("docx");
    expect(documentType(text("PK\u0003\u0004....xl/workbook.xml"))).toBe("xlsx");
  });
  it("takes nothing a browser could run, no program, no other zip, and no Office file with macros", () => {
    for (const s of ["<html><script>", "<svg onload=x>", "MZ\u0090", "#!/bin/sh", "", "PK\u0003\u0004....a.js", " %PDF-1.7"])
      expect(documentType(text(s)), s).toBeNull();
    expect(documentType(text("PK\u0003\u0004..word/document.xml..word/vbaProject.bin"))).toBeNull();
    expect(documentType(new Uint8Array(0))).toBeNull();
  });
});

describe("isDocumentLink", () => {
  it("is https to a named host", () => {
    for (const s of ["https://firma.sharepoint.com/sites/036/Tegninger?id=1#a", "https://drev.example.dk", "https://a.example.dk:8443/x"])
      expect(isDocumentLink(s), s).toBe(true);
    for (const s of [
      "http://a.example.dk",
      "javascript:alert(1)",
      "https://navn:kode@a.example.dk/x",
      "https://localhost/x",
      "https://10.0.0.1/x",
      "https://a.example.dk/x y",
      "https://a.example.dk\\@b.dk",
      " https://a.example.dk",
      `https://a.example.dk/${"x".repeat(DOCUMENT_LIMITS.link)}`,
      "",
    ])
      expect(isDocumentLink(s), s).toBe(false);
  });
});

describe("readDocumentAbout", () => {
  it("reads one whole, its name without the spaces around it", () => {
    expect(readDocumentAbout({ ...ABOUT, name: " Facade øst.pdf " })).toEqual({ ok: true, about: ABOUT });
  });
  it("refuses what isn't said, what is too long, and what it doesn't know", () => {
    for (const [over, path] of [
      [{ name: " " }, "name"],
      [{ name: "x".repeat(201) }, "name"],
      [{ project: "" }, "project"],
      [{ project: null }, "project"],
      [{ kind: "invoice" }, "kind"],
      [{ crew: "yes" }, "crew"],
      [{ link: "http://a.example.dk" }, "link"],
      [{ link: undefined }, "link"],
      [{ more: 1 }, "more"],
    ] as const) {
      const got = readDocumentAbout({ ...ABOUT, ...over });
      expect(got.ok ? [] : got.problems.map((p) => p.path), path).toEqual([path]);
    }
    expect(readDocumentAbout(null).ok).toBe(false);
  });
});
