/**
 * WordStar's calculator (^QM), block math (^KM) and merge-print .MA math.
 *
 * Supported: + - * / ^ (power), % (percent: "x%" = x/100), parentheses,
 * unary +/-, numbers with optional commas and leading $, scientific notation
 * (1.5E3), and the functions INT, SQR/SQRT, LOG (base 10), LN, EXP,
 * SIN, COS, TAN, ATN (degrees, as in WordStar), ABS, RND/ROUND.
 */

export class MathError extends Error {}

type Tok = { t: "num"; v: number } | { t: "op"; v: string } | { t: "id"; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const s = src.replace(/\s+/g, "");
  while (i < s.length) {
    const c = s[i];
    if (/[0-9.$]/.test(c)) {
      let j = i;
      if (s[j] === "$") j++;
      let num = "";
      while (j < s.length && /[0-9.,]/.test(s[j])) {
        if (s[j] !== ",") num += s[j];
        j++;
      }
      if (j < s.length && /[eE]/.test(s[j]) && /[-+0-9]/.test(s[j + 1] ?? "")) {
        num += "e";
        j++;
        if (s[j] === "+" || s[j] === "-") num += s[j++];
        while (j < s.length && /[0-9]/.test(s[j])) num += s[j++];
      }
      if (num === "" || num === ".") throw new MathError("Bad number");
      const v = Number(num);
      if (!Number.isFinite(v)) throw new MathError("Bad number");
      out.push({ t: "num", v });
      i = j;
      continue;
    }
    if (/[A-Za-z]/.test(c)) {
      let j = i;
      while (j < s.length && /[A-Za-z]/.test(s[j])) j++;
      out.push({ t: "id", v: s.slice(i, j).toUpperCase() });
      i = j;
      continue;
    }
    if ("+-*/^()%".includes(c)) {
      out.push({ t: "op", v: c });
      i++;
      continue;
    }
    throw new MathError(`Unexpected "${c}"`);
  }
  return out;
}

const FUNCS: Record<string, (x: number) => number> = {
  INT: (x) => Math.trunc(x),
  SQR: Math.sqrt,
  SQRT: Math.sqrt,
  LOG: Math.log10,
  LN: Math.log,
  EXP: Math.exp,
  // WordStar's trigonometric functions work in degrees.
  SIN: (x) => Math.sin((x * Math.PI) / 180),
  COS: (x) => Math.cos((x * Math.PI) / 180),
  TAN: (x) => Math.tan((x * Math.PI) / 180),
  ATN: (x) => (Math.atan(x) * 180) / Math.PI,
  ABS: Math.abs,
  RND: Math.round,
  ROUND: Math.round,
};

export function evaluate(src: string): number {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => {
    const t = toks[p];
    return !!t && t.t === "op" && t.v === v;
  };

  function primary(): number {
    const t = peek();
    if (!t) throw new MathError("Incomplete equation");
    if (t.t === "num") {
      p++;
      return postfix(t.v);
    }
    if (t.t === "id") {
      const f = FUNCS[t.v];
      if (!f) throw new MathError(`Unknown function ${t.v}`);
      p++;
      if (!isOp("(")) throw new MathError("Missing (");
      p++;
      const v = expr();
      if (!isOp(")")) throw new MathError("Missing )");
      p++;
      return postfix(f(v));
    }
    if (t.v === "(") {
      p++;
      const v = expr();
      if (!isOp(")")) throw new MathError("Missing )");
      p++;
      return postfix(v);
    }
    if (t.v === "-") {
      p++;
      return -unaryPow();
    }
    if (t.v === "+") {
      p++;
      return unaryPow();
    }
    throw new MathError(`Unexpected "${t.v}"`);
  }
  function postfix(v: number): number {
    while (isOp("%")) {
      p++;
      v = v / 100;
    }
    return v;
  }
  function unaryPow(): number {
    return power();
  }
  function power(): number {
    const base = primary();
    if (isOp("^")) {
      p++;
      const e = unaryOrPower();
      return Math.pow(base, e);
    }
    return base;
  }
  function unaryOrPower(): number {
    if (isOp("-")) {
      p++;
      return -unaryOrPower();
    }
    if (isOp("+")) {
      p++;
      return unaryOrPower();
    }
    return power();
  }
  function term(): number {
    let v = unaryOrPower();
    for (;;) {
      if (isOp("*")) {
        p++;
        v *= unaryOrPower();
      } else if (isOp("/")) {
        p++;
        const d = unaryOrPower();
        if (d === 0) throw new MathError("Division by zero");
        v /= d;
      } else return v;
    }
  }
  function expr(): number {
    let v = term();
    for (;;) {
      if (isOp("+")) {
        p++;
        v += term();
      } else if (isOp("-")) {
        p++;
        v -= term();
      } else return v;
    }
  }
  if (toks.length === 0) throw new MathError("No equation");
  const v = expr();
  if (p !== toks.length) throw new MathError("Bad equation");
  if (!Number.isFinite(v)) throw new MathError("Result too large");
  return v;
}

/** Format a result the way WordStar displays it (up to 12 significant digits, no trailing zeros). */
export function formatResult(v: number): string {
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v);
  const abs = Math.abs(v);
  if (abs !== 0 && (abs >= 1e15 || abs < 1e-6)) return v.toExponential(10).replace(/\.?0+e/, "E").replace("e", "E");
  let s = v.toPrecision(12);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s;
}

/** Dollar format: two decimals with commas, e.g. 1,234.50 (negative in parentheses-free "-" form). */
export function formatDollars(v: number): string {
  const neg = v < 0;
  const fixed = Math.abs(v).toFixed(2);
  const [ip, fp] = fixed.split(".");
  const withCommas = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + withCommas + "." + fp;
}

/**
 * Block math (^KM): totals every number in the text. A number enclosed in
 * parentheses or preceded by a hyphen is subtracted.
 */
export function blockTotal(text: string): { total: number; count: number } {
  // Dot command lines are ignored.
  text = text
    .split(/[\n\uE001\uE002\uE003]/)
    .filter((l) => !l.startsWith("."))
    .join("\n");
  let total = 0;
  let count = 0;
  const re = /(\(\s*\$?\s*)?(-\s*\$?|\$\s*-?)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(\s*\))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const prev = m.index > 0 ? text[m.index - 1] : "";
    if (/[A-Za-z0-9.]/.test(prev) && !m[1] && !m[2]) continue; // part of a word like A12
    let v = Number(m[3].replace(/,/g, ""));
    if (!Number.isFinite(v)) continue;
    const negParen = !!m[1] && !!m[4];
    const negDash = !!m[2] && m[2].includes("-");
    if (negParen || negDash) v = -v;
    total += v;
    count++;
  }
  return { total, count };
}
