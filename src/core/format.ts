/**
 * Ruler lines, dot commands and the format state in effect at each line.
 * All columns are 1-based, as WordStar displays them.
 */
import { Anchor, Doc } from "./doc";
import { evaluate } from "./mathexpr";

export interface Ruler {
  left: number;
  right: number;
  /** Paragraph margin (.PM): left margin for the first line of paragraphs; 0 = none. */
  para: number;
  tabs: number[];
  decimalTabs: number[];
}

export interface FormatState extends Ruler {
  spacing: number;
  justify: boolean;
  /** .AW on/off: aligning and word wrap allowed. */
  alignWrap: boolean;
  /** Page layout (affects onscreen page breaks). */
  pageLength: number;
  marginTop: number;
  marginBottom: number;
  /** Line height in 1/48 inch (default 8 = 6 lines per inch). */
  lineHeight: number;
}

export const DEFAULT_TABS = [6, 11, 16, 21, 26, 31, 36, 41, 46, 51, 56];

export function defaultFormat(): FormatState {
  return {
    left: 1,
    right: 65,
    para: 0,
    tabs: [...DEFAULT_TABS],
    decimalTabs: [],
    spacing: 1,
    justify: true,
    alignWrap: true,
    pageLength: 66,
    marginTop: 3,
    marginBottom: 8,
    lineHeight: 8,
  };
}

export function cloneFormat(f: FormatState): FormatState {
  return { ...f, tabs: [...f.tabs], decimalTabs: [...f.decimalTabs] };
}

/** Flag-column classification of dot commands. */
export type DotKind = "format" | "print" | "page" | "unknown";

/** Dot commands that change the onscreen format and the printout ("." flag). */
const FORMAT_DOTS = new Set(["..", "IG", "LM", "RM", "LS", "OJ", "RR", "AW", "PM", "PA", "CP",
  // Release 5
  "CB", "CC", "CO", "CW", "E#", "F#", "P#", "OC", "LQ", "TB"]);
/** Dot commands that change the onscreen format; best at the start of a page ("1" flag). */
const PAGE_DOTS = new Set(["PL", "MT", "MB", "LH", "PN"]);
/** Dot commands that change only the printout (":" flag). */
const PRINT_DOTS = new Set([
  // Release 5
  "CV",
  "L#",
  "PE",
  "PR",
  "XX",
  "AV",
  "BN",
  "BP",
  "CS",
  "CW",
  "DF",
  "DM",
  "EI",
  "EL",
  "FI",
  "FM",
  "FO",
  "F1",
  "F2",
  "F3",
  "GO",
  "HE",
  "H1",
  "H2",
  "H3",
  "HM",
  "IF",
  "IX",
  "LQ",
  "MA",
  "OP",
  "PC",
  "PF",
  "PG",
  "PO",
  "PS",
  "RP",
  "RV",
  "SR",
  "SV",
  "TC",
  "UJ",
  "UL",
  "XE",
  "XL",
  "XQ",
  "XR",
  "XW",
]);

export interface DotCommand {
  /** Upper-case two-letter code ("LM"), ".." for comments. */
  code: string;
  /** Raw argument text (after the code, leading blanks removed for most commands). */
  arg: string;
  /** Argument text with exactly the text after the code (headers/footers keep spacing). */
  rawArg: string;
}

/** Print-control characters ignored while recognizing a dot command. */
function stripControls(s: string): string {
  return s.replace(/[\x00-\x08\x0B-\x1F\uE0A0]/g, "");
}

export function parseDot(text: string): DotCommand | null {
  if (!text.startsWith(".")) return null;
  if (text.startsWith("..")) return { code: "..", arg: text.slice(2), rawArg: text.slice(2) };
  const t = stripControls(text);
  // Release 5 adds .F# .E# .L# .P#.
  const m = /^\.([A-Za-z][A-Za-z0-9#])/.exec(t);
  if (!m) return { code: "?", arg: "", rawArg: "" };
  let code = m[1].toUpperCase();
  let rawArg = t.slice(3);
  // .TC1 - .TC9 (multiple tables of contents)
  if (code === "TC" && /^[1-9]/.test(rawArg)) {
    code = "TC";
  }
  // Header/footer text: a single space separates the command from the text.
  const arg = rawArg.replace(/^[ \uE0A0]+/, "");
  return { code, arg, rawArg };
}

export function dotKind(text: string): DotKind | null {
  const d = parseDot(text);
  if (!d) return null;
  if (FORMAT_DOTS.has(d.code)) return "format";
  if (PAGE_DOTS.has(d.code)) return "page";
  if (PRINT_DOTS.has(d.code)) return "print";
  return "unknown";
}

/** The character WordStar shows in the flag column for a dot command line. */
export function dotFlag(text: string): string {
  switch (dotKind(text)) {
    case "format":
      return ".";
    case "page":
      return "1";
    case "print":
      return ":";
    case "unknown":
      return "?";
    default:
      return " ";
  }
}

/** Evaluate a numeric dot-command argument (WordStar 4 allows math). */
export function dotNumber(arg: string): number | null {
  const a = arg.trim().replace(/["]/g, "");
  if (!a) return null;
  try {
    const v = evaluate(a);
    return Math.round(v);
  } catch {
    const m = /^-?\d+/.exec(a);
    return m ? Number(m[0]) : null;
  }
}

/**
 * A Release 5 horizontal setting (.LM .RM .PM): a column (each 1/10 inch),
 * inches with " (column = inches x 10 + 1), or + / - a number of columns or
 * inches from the current setting (.lm +.5", .rm-5).
 */
export function dotColumn(arg: string, current: number): number | null {
  const m = /^([+-])?\s*(\d*\.?\d+)\s*(")?\s*$/.exec(arg.trim());
  if (!m) return dotNumber(arg);
  const v = Number(m[2]);
  const cols = Math.round(m[3] ? v * 10 : v);
  if (m[1] === "+") return current + cols;
  if (m[1] === "-") return current - cols;
  return m[3] ? cols + 1 : cols;
}

/** A width in columns (.PO): a number, or inches with ". */
export function dotWidth(arg: string): number | null {
  const m = /^(\d*\.?\d+)\s*"\s*$/.exec(arg.trim());
  return m ? Math.round(Number(m[1]) * 10) : dotNumber(arg);
}

/** A vertical setting (.PL .MT .MB .HM .FM): lines (1/6 inch), or inches with ". */
export function dotLines(arg: string): number | null {
  const m = /^(\d*\.?\d+)\s*"\s*$/.exec(arg.trim());
  return m ? Math.round(Number(m[1]) * 6) : dotNumber(arg);
}

/**
 * .TB: tab stops separated by spaces or commas, in columns or inches ("),
 * # before one makes it a decimal tab; 0 clears them all.
 */
export function parseTabList(arg: string): { tabs: number[]; decimalTabs: number[] } | null {
  const items = arg.trim().split(/[\s,]+/).filter(Boolean);
  if (!items.length) return null;
  const tabs: number[] = [];
  const decimalTabs: number[] = [];
  for (const it of items) {
    const m = /^(#)?(\d*\.?\d+)(")?$/.exec(it);
    if (!m) return null;
    const v = Number(m[2]);
    if (!m[1] && !m[3] && v === 0 && items.length === 1) return { tabs: [], decimalTabs: [] };
    const col = m[3] ? Math.round(v * 10) + 1 : Math.round(v);
    if (col < 1 || col > 255) continue;
    (m[1] ? decimalTabs : tabs).push(col);
  }
  const uniq = (a: number[]) => [...new Set(a)].sort((x, y) => x - y);
  return { tabs: uniq(tabs), decimalTabs: uniq(decimalTabs) };
}

/** .RR0 - .RR2: the predefined rulers (0 standard, 1 indented .5" both sides, 2 hanging indent). */
export function predefinedRuler(n: number): Ruler | null {
  const d = defaultFormat();
  const base: Ruler = { left: d.left, right: d.right, para: 0, tabs: [...DEFAULT_TABS], decimalTabs: [] };
  if (n === 0) return base;
  if (n === 1) return { ...base, left: base.left + 5, right: base.right - 5, tabs: base.tabs.filter((t) => t > base.left + 5 && t < base.right - 5) };
  if (n === 2) return { ...base, left: base.left + 5, para: base.left, tabs: base.tabs.filter((t) => t > base.left + 5) };
  return null;
}

export function onOff(arg: string): boolean | null {
  const a = arg.trim().toUpperCase();
  if (a.startsWith("ON")) return true;
  if (a.startsWith("OF")) return false;
  if (a.startsWith("N")) return false;
  if (a.startsWith("Y")) return true;
  if (a === "") return null;
  return null;
}

/** Parse the ruler text of a .RR line. */
export function parseRulerLine(text: string, base: Ruler): Ruler {
  const t = stripControls(text);
  const body = t.slice(3); // after ".RR"
  const r: Ruler = { left: 1, right: base.right, para: 0, tabs: [], decimalTabs: [] };
  let sawR = false;
  for (let i = 0; i < body.length; i++) {
    const col = i + 4;
    const c = body[i].toUpperCase();
    if (c === "L") r.left = col;
    else if (c === "R") {
      r.right = col;
      sawR = true;
    } else if (c === "P") r.para = col;
    else if (c === "!") r.tabs.push(col);
    else if (c === "#") r.decimalTabs.push(col);
  }
  if (!sawR) {
    const trimmed = body.replace(/\s+$/, "");
    if (trimmed.length) r.right = trimmed.length + 3;
  }
  return r;
}

/** Text of a .RR line that embeds the given ruler (^OO). */
export function rulerLineText(r: Ruler): string {
  const last = Math.max(r.right, ...r.tabs, ...r.decimalTabs, 4);
  let s = ".RR";
  for (let col = 4; col <= last; col++) {
    if (col === r.left) s += "L";
    else if (col === r.right) s += "R";
    else if (r.para && col === r.para) s += "P";
    else if (r.decimalTabs.includes(col)) s += "#";
    else if (r.tabs.includes(col)) s += "!";
    else s += "-";
  }
  return s;
}

export type Param = "left" | "right" | "para" | "tabs" | "spacing" | "justify";
export const ALL_PARAMS: Param[] = ["left", "right", "para", "tabs", "spacing", "justify"];

/** Which params a dot command sets. */
function paramsSetBy(code: string): Param[] {
  switch (code) {
    case "LM":
      return ["left"];
    case "RM":
      return ["right"];
    case "PM":
      return ["para"];
    case "LS":
      return ["spacing"];
    case "OJ":
      return ["justify"];
    case "RR":
      return ["left", "right", "para", "tabs"];
    default:
      return [];
  }
}

/** Apply a dot command to a format state (in place). */
export function applyDot(f: FormatState, d: DotCommand, fullText: string) {
  switch (d.code) {
    case "LM": {
      const v = dotColumn(d.arg, f.left);
      if (v !== null && v >= 1 && v < 255) f.left = v;
      break;
    }
    case "RM": {
      const v = dotColumn(d.arg, f.right);
      if (v !== null && v >= 1 && v <= 255) f.right = v;
      break;
    }
    case "PM": {
      // .PM alone turns the paragraph margin off.
      if (!d.arg.trim()) {
        f.para = 0;
        break;
      }
      const v = dotColumn(d.arg, f.para || f.left);
      if (v !== null && v >= 0 && v < 255) f.para = v;
      break;
    }
    case "TB": {
      const t = parseTabList(d.arg);
      if (t) {
        f.tabs = t.tabs;
        f.decimalTabs = t.decimalTabs;
      }
      break;
    }
    case "LS": {
      const v = dotNumber(d.arg);
      if (v !== null && v >= 1 && v <= 9) f.spacing = v;
      break;
    }
    case "OJ": {
      const v = onOff(d.arg);
      if (v !== null) f.justify = v;
      break;
    }
    case "AW": {
      const v = onOff(d.arg);
      if (v !== null) f.alignWrap = v;
      break;
    }
    case "RR": {
      const pre = /^\s*(\d)\s*$/.exec(d.arg);
      const r = pre ? predefinedRuler(Number(pre[1])) : parseRulerLine(fullText, f);
      if (!r) break;
      f.left = r.left;
      f.right = r.right;
      f.para = r.para;
      f.tabs = r.tabs;
      f.decimalTabs = r.decimalTabs;
      break;
    }
    case "PL": {
      const v = dotLines(d.arg);
      if (v !== null && v > 0) f.pageLength = v;
      break;
    }
    case "MT": {
      const v = dotLines(d.arg);
      if (v !== null && v >= 0) f.marginTop = v;
      break;
    }
    case "MB": {
      const v = dotLines(d.arg);
      if (v !== null && v >= 0) f.marginBottom = v;
      break;
    }
    case "LH": {
      const v = dotNumber(d.arg);
      if (v !== null && v > 0) f.lineHeight = v;
      break;
    }
  }
}

interface Override {
  param: Param;
  value: Partial<FormatState>;
  anchor: Anchor;
}

/**
 * Computes the format in effect at any line: the defaults, modified by dot
 * commands above the line, and by onscreen (^O) changes. An onscreen change
 * stays in effect over the region governed by the same dot commands as the
 * line where it was made — i.e. until the cursor crosses a dot command that
 * sets the same parameter, as in WordStar.
 */
export class FormatTracker {
  private cacheVersion = -1;
  /** For each line index: the format state before that line's own dot command. */
  private states: FormatState[] = [];
  /** For each param and each line: the line index of the governing dot command (-1 = none). */
  private governing = new Map<Param, Int32Array>();
  private overrides = new Map<Param, Override>();

  constructor(private doc: Doc, public base: FormatState = defaultFormat()) {}

  private rebuild() {
    if (this.cacheVersion === this.doc.version && this.states.length === this.doc.lineCount) return;
    const n = this.doc.lineCount;
    this.states = new Array(n);
    for (const p of ALL_PARAMS) this.governing.set(p, new Int32Array(n));
    const cur = cloneFormat(this.base);
    const gov: Record<Param, number> = { left: -1, right: -1, para: -1, tabs: -1, spacing: -1, justify: -1 };
    for (let i = 0; i < n; i++) {
      this.states[i] = cloneFormat(cur);
      for (const p of ALL_PARAMS) this.governing.get(p)![i] = gov[p];
      const text = this.doc.text(i);
      const d = parseDot(text);
      if (d) {
        applyDot(cur, d, text);
        for (const p of paramsSetBy(d.code)) gov[p] = i;
      }
    }
    this.cacheVersion = this.doc.version;
  }

  /** Format in effect for the text on line i. */
  at(i: number): FormatState {
    this.rebuild();
    const idx = Math.max(0, Math.min(this.states.length - 1, i));
    const f = cloneFormat(this.states[idx]);
    for (const o of this.overrides.values()) {
      if (!o.anchor.set) continue;
      const g = this.governing.get(o.param)!;
      const ol = Math.max(0, Math.min(g.length - 1, o.anchor.line));
      if (g[idx] === g[ol]) Object.assign(f, cloneValue(o.value));
    }
    return f;
  }

  /** Make an onscreen (^O) format change at line `line`. */
  setOverride(param: Param, value: Partial<FormatState>, line: number) {
    const old = this.overrides.get(param);
    if (old) this.doc.unregisterAnchor(old.anchor);
    const anchor = new Anchor("fmt-" + param);
    anchor.setTo({ line, col: 0 });
    this.doc.registerAnchor(anchor);
    this.overrides.set(param, { param, value: cloneValue(value), anchor });
  }

  clearOverrides() {
    for (const o of this.overrides.values()) this.doc.unregisterAnchor(o.anchor);
    this.overrides.clear();
  }
}

function cloneValue(v: Partial<FormatState>): Partial<FormatState> {
  const c: Partial<FormatState> = { ...v };
  if (v.tabs) c.tabs = [...v.tabs];
  if (v.decimalTabs) c.decimalTabs = [...v.decimalTabs];
  return c;
}

/** Next tab stop strictly after `col` (regular or decimal), or null. */
export function nextTab(f: Ruler, col: number): { col: number; decimal: boolean } | null {
  let best: { col: number; decimal: boolean } | null = null;
  for (const t of f.tabs) if (t > col && (!best || t < best.col)) best = { col: t, decimal: false };
  for (const t of f.decimalTabs) if (t > col && (!best || t < best.col)) best = { col: t, decimal: true };
  return best;
}
