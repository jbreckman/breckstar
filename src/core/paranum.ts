/**
 * WordStar 5 paragraph numbers (^OZ, .P#). Each ^OZ tag stores its level;
 * the numbers themselves follow from the tags before it, so inserting,
 * deleting or moving one renumbers the rest.
 *
 * .P# sets the starting value and the style: "3.3", "Z.9.z", or both
 * ".P# 3.3, Z.9.z". In a style 9 is a number, Z/z a letter, I/i a Roman
 * numeral, and anything else prints as typed. A style with one number
 * ("9.") repeats for every level: 1. 1.1. 2.1.1. (as on the manual's
 * outline figure).
 */
import type { Line } from "./doc";
import type { Embedded } from "./notes";
import { isBlobChar } from "./wsfile";

export const MAX_LEVELS = 8;
export const DEFAULT_PARA_STYLE = "9.";

export interface ParaDot {
  start?: number[];
  style?: string;
}

/** The argument of .P#: a start value, a style, or "start, style". */
export function parseParaDot(arg: string): ParaDot {
  const out: ParaDot = {};
  for (const part of arg.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (/^\d+(\.\d+)*\.?$/.test(part)) out.start = part.replace(/\.$/, "").split(".").map(Number);
    else out.style = part;
  }
  return out;
}

function roman(n: number): string {
  const t: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let s = "";
  for (const [v, r] of t) while (n >= v) {
    s += r;
    n -= v;
  }
  return s || "0";
}

function letters(n: number): string {
  const k = Math.max(1, n);
  return String.fromCharCode(65 + ((k - 1) % 26)).repeat(Math.floor((k - 1) / 26) + 1);
}

function numeral(code: string, n: number): string {
  switch (code) {
    case "Z":
      return letters(n);
    case "z":
      return letters(n).toLowerCase();
    case "I":
      return roman(n);
    case "i":
      return roman(n).toLowerCase();
    default:
      return String(n);
  }
}

const NUMERAL = /[9ZzIi]/;

/** "2.1.1." for levels [2, 1, 1] in the default style. */
export function formatParaNumber(levels: number[], style = DEFAULT_PARA_STYLE): string {
  const tokens: string[] = [];
  const seps: string[] = [];
  let prefix = "";
  let cur = "";
  for (const ch of style) {
    if (NUMERAL.test(ch)) {
      if (tokens.length) seps.push(cur);
      else prefix = cur;
      cur = "";
      tokens.push(ch);
    } else cur += ch;
  }
  const suffix = cur;
  if (!tokens.length) return levels.join(".") + ".";
  let out = tokens.length === 1 ? "" : prefix;
  levels.forEach((n, i) => {
    if (tokens.length === 1) {
      out += (i === 0 ? prefix : "") + numeral(tokens[0], n) + suffix;
      return;
    }
    if (i > 0) out += seps[Math.min(i, seps.length) - 1] ?? ".";
    out += numeral(tokens[Math.min(i, tokens.length - 1)], n);
  });
  return tokens.length === 1 ? out : out + suffix;
}

/** The number after `prev` at `level` (1-based): deeper levels start again at 1. */
export function nextAtLevel(prev: number[], level: number): number[] {
  const out = prev.slice(0, level);
  while (out.length < level) out.push(0);
  out[level - 1]++;
  for (let i = 0; i < level - 1; i++) if (!out[i]) out[i] = 1;
  return out;
}

interface Walk {
  ch: string;
  levels: number[];
  style: string;
}

function walk(lines: readonly Line[], notes: ReadonlyMap<string, Embedded>): Walk[] {
  const out: Walk[] = [];
  let style = DEFAULT_PARA_STYLE;
  let prev: number[] = [];
  for (const l of lines) {
    const t = l.text;
    if (t.startsWith(".")) {
      const m = /^\.p#\s*(.*)$/i.exec(t.replace(//g, " "));
      if (m) {
        const d = parseParaDot(m[1]);
        if (d.style) style = d.style;
        if (d.start) {
          // The next number at that level is the start value.
          prev = d.start.slice();
          prev[prev.length - 1]--;
        }
      }
      continue;
    }
    for (const ch of t) {
      if (!isBlobChar(ch)) continue;
      const e = notes.get(ch);
      if (!e || e.kind !== "paranum") continue;
      const lv = Math.max(1, Math.min(MAX_LEVELS, e.level));
      prev = nextAtLevel(prev, lv);
      out.push({ ch, levels: prev.slice(), style });
    }
  }
  return out;
}

/** The paragraph number each ^OZ tag shows and prints. */
export function paraNumbers(lines: readonly Line[], notes: ReadonlyMap<string, Embedded>): Map<string, string> {
  return new Map(walk(lines, notes).map((w) => [w.ch, formatParaNumber(w.levels, w.style)]));
}

/** The level numbers (1-based) of each ^OZ tag. */
export function paraNumberLevels(lines: readonly Line[], notes: ReadonlyMap<string, Embedded>): Map<string, number[]> {
  return new Map(walk(lines, notes).map((w) => [w.ch, w.levels]));
}

/** The numbers before a position: the last tag's levels, for the ^OZ prompt. */
export function paraNumberBefore(lines: readonly Line[], notes: ReadonlyMap<string, Embedded>, line: number, col: number): { levels: number[]; style: string } {
  const upto = lines.slice(0, line + 1).map((l, i) => (i === line ? { ...l, text: l.text.slice(0, col) } : l));
  const w = walk(upto, notes);
  const last = w[w.length - 1];
  // The style in force at the cursor (a .P# after the last tag still counts).
  let style = DEFAULT_PARA_STYLE;
  for (const l of upto) {
    const m = /^\.p#\s*(.*)$/i.exec(l.text);
    if (m) style = parseParaDot(m[1]).style ?? style;
  }
  return { levels: last ? last.levels : [], style };
}
