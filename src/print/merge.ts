/**
 * Merge-print helpers (manual pp.187-206, App. B): data files, variables
 * (&name&, &name/O&, &name/f&), text and number formats, .SV/.AV argument
 * parsing and .IF conditions.
 */

/** Placeholders for &#& and &_& in body text; replaced when the line is placed on a page. */
export const PH_PAGE = "\uE0F1";
export const PH_LINE = "\uE0F2";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** &@&: the shorthand date format, e.g. "September 28, 1987". */
export function formatDate(d: Date): string {
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** &!&: the shorthand time format, e.g. "9:30 AM". */
export function formatTime(d: Date): string {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

/** Variable names are case-insensitive and blanks inside the ampersands are ignored. */
export function varKey(name: string): string {
  return name.replace(/[\s\uE0A0]+/g, "").toUpperCase();
}

// ---------------------------------------------------------------------------
// Data files

/** Maximum length of one data item. */
const MAX_ITEM = 255;

/**
 * Splits a merge data file into a stream of fields. Fields are separated by
 * the separator character (default comma) or line ends; leading and trailing
 * blanks are ignored; a field may be enclosed in "…" (doubled "" inside) or
 * '…'. A short record simply continues on the next line.
 */
export class DataReader {
  private fields: string[] = [];
  private pos = 0;

  constructor(lines: string[], sep = ",") {
    const ls = lines.map((l) => l.replace(/[\r\x1A]/g, ""));
    while (ls.length && ls[ls.length - 1].trim() === "") ls.pop();
    for (const l of ls) this.fields.push(...splitDataLine(l, sep || ","));
  }

  get atEnd(): boolean {
    return this.pos >= this.fields.length;
  }

  /** Next field, or null at the end of the data. */
  next(): string | null {
    return this.pos < this.fields.length ? this.fields[this.pos++] : null;
  }
}

/** Fields of one data-file line. */
export function splitDataLine(s: string, sep: string): string[] {
  const out: string[] = [];
  let i = 0;
  const blank = (c: string) => c === " " || c === "\t";
  for (;;) {
    while (i < s.length && blank(s[i]) && s[i] !== sep) i++;
    let val = "";
    const q = s[i];
    if (q === '"' || q === "'") {
      i++;
      while (i < s.length) {
        if (s[i] === q) {
          if (s[i + 1] === q) {
            val += q;
            i += 2;
            continue;
          }
          i++;
          break;
        }
        val += s[i++];
      }
      while (i < s.length && s[i] !== sep) i++;
    } else {
      const st = i;
      while (i < s.length && s[i] !== sep) i++;
      val = s.slice(st, i).replace(/[ \t]+$/, "");
    }
    out.push(val.slice(0, MAX_ITEM));
    if (i < s.length && s[i] === sep) {
      i++;
      continue;
    }
    return out;
  }
}

/** Parse the .DF argument: `file[, sepchar][ c|change]`. */
export function parseDF(arg: string): { file: string; sep: string } {
  let a = arg.trim();
  a = a.replace(/\s+(c|change)\s*$/i, "");
  const comma = a.indexOf(",");
  if (comma < 0) return { file: a.trim(), sep: "," };
  const rest = a.slice(comma + 1).trim();
  return { file: a.slice(0, comma).trim(), sep: rest ? rest[0] : "," };
}

/** Strip the `c` / `change` disk-change option from a .FI argument. */
export function parseFI(arg: string): string {
  return arg.trim().replace(/\s+(c|change)\s*$/i, "").trim();
}

// ---------------------------------------------------------------------------
// Variables

export interface SubstContext {
  vars: Map<string, string>;
  /** Value of a predefined variable (# _ @ !), or null. */
  predefined(name: string): string | null;
}

export interface SubstResult {
  text: string;
  /** True if any variable was replaced by data. */
  inserted: boolean;
}

/** A parsed &…& reference. */
export interface VarRef {
  name: string;
  /** Format name, upper case ("O" = omit option), or "". */
  fmt: string;
}

const REF_RE = /^[\s\uE0A0]*([^\s\uE0A0&,/]{1,39})[\s\uE0A0]*(?:\/[\s\uE0A0]*([A-Za-z0-9])[\s\uE0A0]*)?$/;

/** Parse the text between two ampersands as a variable reference, or null. */
export function parseRef(inner: string): VarRef | null {
  const m = REF_RE.exec(inner);
  if (!m) return null;
  return { name: m[1], fmt: (m[2] ?? "").toUpperCase() };
}

function lookup(ref: VarRef, ctx: SubstContext, depth: number): string | null {
  const pre = ctx.predefined(ref.name);
  let v: string | null = pre;
  if (v === null) {
    const raw = ctx.vars.get(varKey(ref.name));
    if (raw === undefined) return null;
    // Data may itself contain variables (recursion, App. B p.302).
    v = depth < 8 ? substitute(raw, ctx, depth + 1).text : raw;
  }
  if (ref.fmt && ref.fmt !== "O") {
    const pat = ctx.vars.get(varKey(ref.fmt));
    if (pat !== undefined) v = applyFormat(v, pat);
  }
  return v;
}

/**
 * Replace &variables& in text. Undefined variables print as written
 * (with their ampersands); empty ones print nothing.
 */
export function substitute(text: string, ctx: SubstContext, depth = 0): SubstResult {
  let out = "";
  let inserted = false;
  let i = 0;
  while (i < text.length) {
    const amp = text.indexOf("&", i);
    if (amp < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, amp);
    const close = text.indexOf("&", amp + 1);
    if (close < 0) {
      out += text.slice(amp);
      break;
    }
    const ref = parseRef(text.slice(amp + 1, close));
    if (!ref) {
      out += "&";
      i = amp + 1;
      continue;
    }
    const v = lookup(ref, ctx, depth);
    if (v === null) out += text.slice(amp, close + 1);
    else {
      out += v;
      inserted = true;
    }
    i = close + 1;
  }
  return { text: out, inserted };
}

/**
 * If the line holds nothing but one &name/O& reference (blanks and print
 * controls aside), the reference; else null.
 */
export function omitRefOnLine(text: string): VarRef | null {
  const t = text.replace(/[\s\uE0A0\x00-\x1F]/g, "");
  const m = /^&([^&]+)&$/.exec(t);
  if (!m) return null;
  const ref = parseRef(m[1]);
  return ref && ref.fmt === "O" ? ref : null;
}

/** Remove one level of enclosing quotes ("…" or '…'), else trim. */
export function unquote(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && (t[0] === '"' || t[0] === "'") && t[t.length - 1] === t[0]) return t.slice(1, -1);
  return t;
}

/** Parse `.SV name, value` / `.SV name = value` (also .MA). */
export function parseAssign(arg: string): { name: string; value: string } | null {
  const m = /^([^,=]*)[,=]([\s\S]*)$/.exec(arg);
  if (!m) return null;
  const name = m[1].trim();
  if (!name) return null;
  return { name, value: unquote(m[2]) };
}

/** Parse `.AV name` / `.AV "prompt", name`. */
export function parseAV(arg: string): { prompt: string; name: string } | null {
  const a = arg.trim();
  if (a[0] === '"' || a[0] === "'") {
    const end = a.indexOf(a[0], 1);
    if (end > 0) {
      const prompt = a.slice(1, end);
      const name = a.slice(end + 1).replace(/^[\s,]+/, "").trim();
      if (!name) return null;
      return { prompt, name };
    }
  }
  const comma = a.lastIndexOf(",");
  const name = (comma >= 0 ? a.slice(comma + 1) : a).trim();
  if (!name) return null;
  if (comma >= 0) return { prompt: a.slice(0, comma), name };
  return { prompt: varKey(name) + "?", name };
}

// ---------------------------------------------------------------------------
// Formats

/** Apply a .SV format pattern (text formats L/R/C, otherwise a number format). */
export function applyFormat(value: string, pattern: string): string {
  const kind = pattern.trimStart()[0]?.toUpperCase();
  if (kind === "L" || kind === "R" || kind === "C") return formatText(value, pattern, kind);
  return formatNumber(value, pattern);
}

function formatText(value: string, pat: string, kind: string): string {
  const w = pat.length;
  const slot = (i: number) => pat[i].toUpperCase() === kind;
  if (kind === "C") {
    const n = [...pat].filter((_, i) => slot(i)).length;
    const d = value.slice(0, n);
    const laid = (" ".repeat(Math.floor((n - d.length) / 2)) + d).padEnd(n);
    let k = 0;
    let out = "";
    for (let i = 0; i < w; i++) out += slot(i) ? laid[k++] : pat[i];
    return out;
  }
  const laid = kind === "L" ? value.slice(0, w).padEnd(w) : (value.length > w ? value.slice(value.length - w) : value.padStart(w));
  let out = "";
  for (let i = 0; i < w; i++) out += slot(i) ? laid[i] : pat[i];
  return out;
}

const DIGIT_SLOTS = "9Z*$-";

/**
 * Number formats (manual pp.203-205): 9 Z * $ - . , ( ). Numbers are right
 * justified and truncated (not rounded); overflow prints ?s.
 */
export function formatNumber(value: string, pattern: string): string {
  const width = pattern.length;
  const fail = "?".repeat(width);
  const num = Number.parseFloat(value.replace(/[^0-9.\-]/g, "").replace(/(?!^)-/g, ""));
  const v = Number.isFinite(num) ? num : 0;
  let p = pattern;
  const paren = p.length >= 2 && p[0] === "(" && p[p.length - 1] === ")";
  if (paren) p = p.slice(1, -1);
  const neg = v < 0;
  const dot = p.indexOf(".");
  const ip = dot >= 0 ? p.slice(0, dot) : p;
  const fp = dot >= 0 ? p.slice(dot + 1) : "";
  const fracSlots = [...fp].filter((c) => DIGIT_SLOTS.includes(c.toUpperCase())).length;
  const fixed = Math.abs(v).toFixed(Math.min(20, fracSlots + 6));
  const [intStr, fracStr = ""] = fixed.split(".");
  const intDigits = intStr.replace(/^0+/, "");
  const frac = fracStr.padEnd(fracSlots, "0").slice(0, fracSlots);

  // Fraction: digits left to right.
  let fracOut = "";
  let k = 0;
  for (const c of fp) fracOut += DIGIT_SLOTS.includes(c.toUpperCase()) ? frac[k++] : c;

  // Integer part, right to left.
  const out: string[] = new Array(ip.length).fill("");
  const printed: boolean[] = new Array(ip.length).fill(false);
  let di = intDigits.length - 1;
  for (let i = ip.length - 1; i >= 0; i--) {
    const c = ip[i].toUpperCase();
    if (DIGIT_SLOTS.includes(c)) {
      if (di >= 0) {
        out[i] = intDigits[di--];
        printed[i] = true;
      } else if (c === "9") {
        out[i] = "0";
        printed[i] = true;
      }
    } else if (c !== ",") {
      out[i] = ip[i];
    }
  }
  if (di >= 0) return fail;
  const fillFor = (c: string) => (c === "*" && !(paren && neg) ? "*" : " ");
  let start = printed.indexOf(true);
  if (start < 0) start = ip.length;
  for (let i = 0; i < ip.length; i++) {
    if (out[i] !== "" && printed[i]) continue;
    const c = ip[i].toUpperCase();
    if (c === ",") {
      if (printed.slice(0, i).some(Boolean)) out[i] = ",";
      else {
        let j = i - 1;
        while (j >= 0 && !DIGIT_SLOTS.includes(ip[j].toUpperCase())) j--;
        out[i] = j >= 0 ? fillFor(ip[j].toUpperCase()) : " ";
      }
    } else if (DIGIT_SLOTS.includes(c) && !printed[i]) out[i] = fillFor(c);
  }
  // Floating characters just left of the first printed digit.
  const floats: string[] = [];
  if (/\$/.test(ip)) floats.push("$");
  if (neg) floats.push(paren ? "(" : "-");
  let pos = start - 1;
  let leftParen = paren ? " " : "";
  for (const f of floats) {
    if (pos >= 0) out[pos--] = f;
    else if (f === "(" && pos === -1) {
      leftParen = "(";
      pos--;
    } else return fail;
  }
  const right = paren ? (neg ? ")" : " ") : "";
  return leftParen + out.join("") + (dot >= 0 ? "." : "") + fracOut + right;
}

// ---------------------------------------------------------------------------
// Conditions

/** Read an .IF item: quoted, or up to the operator (skipping &…& references). */
function readItem(s: string, i: number, stopAtOp: boolean): { text: string; quoted: boolean; end: number } {
  while (i < s.length && /\s/.test(s[i])) i++;
  const q = s[i];
  if (q === '"' || q === "'") {
    const close = s.indexOf(q, i + 1);
    if (close > 0) return { text: s.slice(i + 1, close), quoted: true, end: close + 1 };
  }
  const st = i;
  while (i < s.length) {
    const c = s[i];
    if (c === "&") {
      const close = s.indexOf("&", i + 1);
      if (close > 0 && parseRef(s.slice(i + 1, close))) {
        i = close + 1;
        continue;
      }
    }
    if (stopAtOp && "#<>=".includes(c)) break;
    i++;
  }
  return { text: s.slice(st, i).trim(), quoted: false, end: i };
}

function numeric(s: string): number {
  const n = Number.parseFloat(s.replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Evaluate an .IF argument. `sub` substitutes variables in an item.
 * String comparisons ignore case; # operators compare numerically.
 */
export function evalCondition(arg: string, sub: (s: string) => string): boolean {
  const a = readItem(arg, 0, true);
  let i = a.end;
  while (i < arg.length && /\s/.test(arg[i])) i++;
  if (i >= arg.length) {
    const v = sub(a.text).trim();
    if (v === "") return false;
    if (/^[-+$]?[\d,]*\.?\d*$/.test(v) && /\d/.test(v) && numeric(v) === 0) return false;
    return true;
  }
  let isNum = false;
  if (arg[i] === "#") {
    isNum = true;
    i++;
  }
  let op = "";
  for (;;) {
    while (i < arg.length && /\s/.test(arg[i])) i++;
    if (op.length < 2 && i < arg.length && "<>=".includes(arg[i])) op += arg[i++];
    else break;
  }
  op = op.replace("=<", "<=").replace("=>", ">=").replace("><", "<>");
  const b = readItem(arg, i, false);
  const x = sub(a.text);
  const y = sub(b.text);
  let cmp: number;
  if (isNum) {
    const d = numeric(x) - numeric(y);
    cmp = d < 0 ? -1 : d > 0 ? 1 : 0;
  } else {
    const ux = x.toUpperCase();
    const uy = y.toUpperCase();
    cmp = ux < uy ? -1 : ux > uy ? 1 : 0;
  }
  switch (op) {
    case "=":
    case "==":
      return cmp === 0;
    case "<":
      return cmp < 0;
    case ">":
      return cmp > 0;
    case "<=":
      return cmp <= 0;
    case ">=":
      return cmp >= 0;
    case "<>":
      return cmp !== 0;
    default:
      return cmp === 0;
  }
}
