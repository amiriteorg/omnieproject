import { changeOrderFigures, type ProjectChangeOrder } from "@omnie/finance";
import { type DesktopUi, fill, formatDate, formatMoney, type Lang } from "@omnie/localization";
import { type DocumentBlock, exportName, type PdfDocument } from "./export.ts";

// The change order the customer signs (module 4), as a PDF Rust lays out (omnie_files::pdf_write): what is agreed, what
// the customer pays for it, and the two places to sign. Never what it costs, its DB or its DG, which stay in the company,
// as an offer's do (offer-document.ts). The price is excl. VAT and says so: whether the customer or the firm settles the
// VAT is the contract's, not the change order's. One not saved as it stands says so across the page.

type PaperUi = DesktopUi["changeOrderRecords"]["editor"]["paper"];

export interface ChangeOrderPaper {
  readonly order: ProjectChangeOrder;
  /** The project's number, and as the page names it ("036 Strandvejen 12"). */
  readonly project: { readonly number: string; readonly label: string };
  /** Who it is from: the organization's name. */
  readonly sender: string;
  /** Its CVR, address and how to reach it, a line each, under its name. */
  readonly senderLines?: readonly string[];
  /** It is saved as it is shown. */
  readonly saved: boolean;
  /** The day it was signed, YYYY-MM-DD, or null: then there are places to sign. */
  readonly signedOn: string | null;
  /** Its date, YYYY-MM-DD. */
  readonly today: string;
}

/** Whether there is anything to hand a customer: what is agreed, for which project, under which number. */
export const canPrint = (order: ProjectChangeOrder, project: string | null): boolean =>
  project !== null && order.number.trim() !== "" && order.description.trim() !== "";

export function changeOrderDocument(
  p: PaperUi,
  lang: Lang,
  { order, project, sender, senderLines = [], saved, signedOn, today }: ChangeOrderPaper,
): { readonly document: PdfDocument; readonly name: string } {
  const number = order.number.trim();
  const figures = changeOrderFigures(order);
  const price = figures.cost.plus(figures.margin).toDecimalPlaces(2).toFixed();
  const title = fill(p.title, { number });
  const blocks: DocumentBlock[] = [
    {
      kind: "addressed",
      to: [],
      facts: [
        { label: p.project, value: project.label },
        { label: p.date, value: formatDate(lang, today) },
        ...(signedOn === null ? [] : [{ label: p.signed, value: formatDate(lang, signedOn) }]),
      ],
    },
    { kind: "title", text: title },
    { kind: "heading", text: p.agreed },
    { kind: "text", text: order.description.trim() },
    {
      kind: "totals",
      rows: [{ label: p.price, amount: formatMoney(lang, price, order.currency).replace(/^-/, "−"), strong: true }],
    },
    ...(signedOn === null ? [{ kind: "sign" as const, lines: [p.signCustomer, fill(p.signSender, { sender })] }] : []),
  ];
  return {
    document: {
      title,
      lang,
      sender: { name: sender, lines: senderLines },
      ...(saved ? {} : { mark: p.draft }),
      blocks,
      footer: { text: fill(p.footer, { number, project: project.number }), page: p.page },
    },
    // The numbers and the date, never the project's name, which may be an address (as an offer's file).
    name: exportName([p.fileWord, project.number, number], new Date(`${today}T12:00:00Z`), "pdf"),
  };
}
