import { tokens } from "./formula.ts";

// A formula as Danish Excel shows it, and back to how a file writes it: =HVIS(A1>0;1,5;"nej") is IF(A1>0,1.5,"nej").

/** The functions Danish Excel has another name for, as "file's=Danish". */
const NAMES =
  "AVERAGE=MIDDEL COUNT=TÆL COUNTA=TÆLV COUNTBLANK=ANTAL.BLANKE MAX=MAKS PRODUCT=PRODUKT ROUND=AFRUND ROUNDUP=RUND.OP ROUNDDOWN=RUND.NED MROUND=MAFRUND INT=HELTAL TRUNC=AFKORT MOD=REST SIGN=FORTEGN SQRT=KVROD POWER=POTENS EXP=EKSP CEILING=AFRUND.LOFT FLOOR=AFRUND.GULV IF=HVIS IFERROR=HVIS.FEJL IFNA=HVISIT AND=OG OR=ELLER NOT=IKKE XOR=XELLER SWITCH=SKIFT CHOOSE=VÆLG TRUE=SAND FALSE=FALSK SUMIF=SUM.HVIS SUMIFS=SUM.HVISER COUNTIF=TÆL.HVIS COUNTIFS=TÆL.HVISER AVERAGEIF=MIDDEL.HVIS AVERAGEIFS=MIDDEL.HVISER SUMPRODUCT=SUMPRODUKT VLOOKUP=LOPSLAG HLOOKUP=VOPSLAG XLOOKUP=XOPSLAG LOOKUP=SLÅ.OP INDEX=INDEKS MATCH=SAMMENLIGN OFFSET=FORSKYDNING INDIRECT=INDIREKTE ROW=RÆKKE COLUMN=KOLONNE ROWS=RÆKKER COLUMNS=KOLONNER LARGE=STØRSTE SMALL=MINDSTE RANK=PLADS STDEV=STDAFV VAR=VARIANS CONCATENATE=SAMMENKÆDNING LEFT=VENSTRE RIGHT=HØJRE MID=MIDT LEN=LÆNGDE TRIM=FJERN.OVERFLØDIGE.BLANKE UPPER=STORE.BOGSTAVER LOWER=SMÅ.BOGSTAVER SUBSTITUTE=UDSKIFT REPLACE=ERSTAT SEARCH=SØG TEXT=TEKST VALUE=VÆRDI REPT=GENTAG EXACT=EKSAKT CHAR=TEGN CODE=KODE TODAY=IDAG NOW=NU DATE=DATO YEAR=ÅR MONTH=MÅNED DAY=DAG WEEKDAY=UGEDAG WEEKNUM=UGE.NR EDATE=EDATO EOMONTH=SLUT.PÅ.MÅNED DAYS=DAGE NETWORKDAYS=ANTAL.ARBEJDSDAGE WORKDAY=ARBEJDSDAG HOUR=TIME MINUTE=MINUT SECOND=SEKUND TIME=TID DATEVALUE=DATOVÆRDI ISNUMBER=ER.TAL ISTEXT=ER.TEKST ISBLANK=ER.TOM ISERROR=ER.FEJL PMT=YDELSE PV=NV NPV=NUTIDSVÆRDI IRR=IA RATE=RENTE TRANSPOSE=TRANSPONER";
const TO_DANISH = new Map(NAMES.split(" ").map((pair) => pair.split("=") as [string, string]));
const TO_FILE = new Map([...TO_DANISH].map(([file, danish]) => [danish, file]));
/** Newer than the file format: a file writes them with a prefix, or Excel shows #NAVN?. */
const NEWER = new Set(
  "IFS SWITCH XLOOKUP XMATCH CONCAT TEXTJOIN MAXIFS MINIFS IFNA DAYS ISOWEEKNUM FILTER SORT UNIQUE SEQUENCE XOR NUMBERVALUE UNICHAR".split(
    " ",
  ),
);

/** As Danish Excel shows it, without "=". One that can't be read is shown as the file has it. */
export function toDanish(formula: string): string {
  try {
    return tokens(formula)
      .map((t) => {
        if (t.kind === "function") return TO_DANISH.get(t.name.toUpperCase()) ?? t.name;
        if (t.kind === "value" && typeof t.value === "number") return t.text.replace(".", ",");
        if (t.kind === "value" && typeof t.value === "boolean") return t.value ? "SAND" : "FALSK";
        return t.kind === "sign" && t.text === "," ? ";" : t.text;
      })
      .join("");
  } catch {
    return formula;
  }
}

/** What stands in quotes ("nej", 'Type A'), which is no one's to change, and what stands between. */
const quoted = (text: string) => text.match(/"(?:[^"]|"")*"?|'(?:[^']|'')*'?|[^"']+/g) ?? [];
const isQuoted = (piece: string) => piece.startsWith('"') || piece.startsWith("'");

/** As a file writes it, from what a person typed, without "=". English names and commas typed by habit are taken too: a
 * formula with an English name and no semicolon is read as English, and any is where the person writes English. */
export function fromDanish(typed: string, inEnglish = false): string {
  const pieces = quoted(typed);
  const open = pieces.filter((p) => !isQuoted(p));
  const english =
    inEnglish ||
    (!open.some((p) => p.includes(";")) &&
      open.some((p) => [...p.matchAll(/[A-Za-z.]+(?=\()/g)].some(([name]) => TO_DANISH.has(name.toUpperCase()))));
  return pieces
    .map((piece) => {
      if (isQuoted(piece)) return piece;
      const signs = english ? piece : piece.replace(/(\d),(\d)/g, "$1.$2").replaceAll(";", ",");
      return signs
        .replaceAll("−", "-")
        .replaceAll("×", "*")
        .replace(/[\p{L}_][\p{L}\p{N}_.]*(?=\()/gu, (name) => {
          const file = TO_FILE.get(name.toUpperCase()) ?? name.toUpperCase();
          return NEWER.has(file) ? `_xlfn.${file}` : file;
        })
        .replace(
          /(^|[^\p{L}\p{N}_!.])(sand|falsk)(?![\p{L}\p{N}_(!])/giu,
          (_, before: string, word: string) => before + (word.toLowerCase() === "sand" ? "TRUE" : "FALSE"),
        )
        .replace(/(?<![\p{L}\p{N}_])(\$?[a-z]{1,3}\$?\d+)(?![\p{L}\p{N}_(])/giu, (cell) => cell.toUpperCase());
    })
    .join("");
}
