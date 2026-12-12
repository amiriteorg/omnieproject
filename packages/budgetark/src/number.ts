// Excel stores numbers as binary floating point and writes them as text such as "258144.09999999998" or
// "-1.0000000009313226E-2". Amounts are converted to exact decimal strings and rounded half away from zero
// to a stated number of places, in text, so no float arithmetic touches them (plan §2.2).

const EXCEL_NUMBER = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

export function isExcelNumber(text: string): boolean {
  return EXCEL_NUMBER.test(text);
}

// "1.5E-2" → "0.015", "-12.30" → "-12.3"; null if it isn't a number.
export function plainDecimal(text: string): string | null {
  const m = EXCEL_NUMBER.exec(text.trim());
  if (!m) return null;
  const [, sign = "", int = "", frac = "", exp = "0"] = m;
  let digits = int + frac;
  let point = int.length + Number(exp);
  if (Math.abs(Number(exp)) > 400) return null;
  if (point < 0) {
    digits = "0".repeat(-point) + digits;
    point = 0;
  }
  if (point > digits.length) digits += "0".repeat(point - digits.length);
  const whole = digits.slice(0, point).replace(/^0+(?=\d)/, "") || "0";
  const fraction = digits.slice(point).replace(/0+$/, "");
  const body = fraction ? `${whole}.${fraction}` : whole;
  return sign && /[1-9]/.test(body) ? `-${body}` : body;
}

// Rounds a plain decimal string half away from zero to `places` fraction digits.
export function roundDecimal(plain: string, places: number): string {
  const negative = plain.startsWith("-");
  const [int = "0", frac = ""] = (negative ? plain.slice(1) : plain).split(".");
  if (frac.length <= places) return plain;
  const keep = int + frac.slice(0, places);
  const up = (frac[places] ?? "0") >= "5";
  let digits = keep;
  if (up) {
    const arr = keep.split("").map(Number);
    let i = arr.length - 1;
    while (i >= 0) {
      const d = (arr[i] ?? 0) + 1;
      if (d < 10) {
        arr[i] = d;
        break;
      }
      arr[i] = 0;
      i--;
    }
    digits = (i < 0 ? "1" : "") + arr.join("");
  }
  const cut = digits.length - places;
  const whole = digits.slice(0, cut).replace(/^0+(?=\d)/, "") || "0";
  const fraction = digits.slice(cut).replace(/0+$/, "");
  const body = fraction ? `${whole}.${fraction}` : whole;
  return negative && /[1-9]/.test(body) ? `-${body}` : body;
}

export function excelAmount(text: string, places = 2): string | null {
  const plain = plainDecimal(text);
  return plain === null ? null : roundDecimal(plain, places);
}
