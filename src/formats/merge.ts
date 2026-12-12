/**
 * Matching WordStar's paragraphs against the paragraphs of a file as it was
 * opened, so that saving back into that file changes only what was edited
 * (used by fdx-source.ts, docx-source.ts and rtf-source.ts).
 *
 * Each paragraph gets a key (its text, print styles and page break) and its
 * geometry (alignment, margins, line spacing) as WordStar shows it. A diff of
 * the keys tells unchanged paragraphs from edited, new and deleted ones.
 */
import type { Line } from "../core/doc";
import { normalizeRuns, type RichDoc, type RichParagraph, type Run } from "../core/rich";
import { wsToRich } from "./wsrich";

/** Bold (or double strike) 1, italic 2, underline 4, strikeout 8, superscript 16, subscript 32. */
export const flagBits = (r: Run): number =>
  (r.bold || r.doubleStrike ? 1 : 0) |
  (r.italic ? 2 : 0) |
  (r.underline ? 4 : 0) |
  (r.strike ? 8 : 0) |
  (r.superscript ? 16 : 0) |
  (r.subscript ? 32 : 0);

/** A paragraph's text, print styles and page break. `mask` limits the styles compared. */
export function keyOf(p: RichParagraph, mask = 63): string {
  return (p.pageBreakBefore ? "\f" : "") + p.runs.map((r) => `${flagBits(r) & mask}\u0001${r.text}`).join("\u0002");
}

/** Alignment and margins (and, with `spacing`, line spacing). */
export function geomOf(p: RichParagraph, spacing = false): string {
  return `${p.align}|${p.leftIndent}|${p.firstIndent}|${p.rightEdge}` + (spacing ? `|${p.lineSpacing || 1}` : "");
}

export interface Geom {
  align: RichParagraph["align"];
  left: number;
  first: number;
  right: number;
  spacing: number;
}

export function parseGeom(g: string): Geom {
  const [align, left, first, right, spacing] = g.split("|");
  return { align: align as Geom["align"], left: +left, first: +first, right: +right, spacing: spacing === undefined ? 1 : +spacing };
}

/** WordStar's lines as paragraphs, without the print controls WordStar keeps in the text. */
export function wsParagraphs(lines: Line[]): RichDoc {
  const d = wsToRich(lines);
  d.paragraphs = d.paragraphs.map((p) => ({
    ...p,
    runs: normalizeRuns(p.runs.map((r) => ({ ...r, text: r.text.replace(/[\x00-\x08\x0a-\x1f\x7f]/g, "") }))),
  }));
  return d;
}

/**
 * Keys for the paragraphs of a file as opened: how they come back from
 * WordStar's lines when unedited (falling back to the paragraphs themselves).
 */
export function keysAsShown(paras: RichParagraph[], lines: Line[], mask = 63): { key: string; geom: string }[] {
  const shown = wsParagraphs(lines).paragraphs;
  const use = shown.length === paras.length ? shown : paras;
  return use.map((p) => ({ key: keyOf(p, mask), geom: geomOf(p, true) }));
}

export type Op = ["=", number, number] | ["-", number] | ["+", number];

/** Longest-common-subsequence diff (common ends trimmed first). */
export function diff(n: number, m: number, eq: (i: number, j: number) => boolean): Op[] {
  let pre = 0;
  while (pre < n && pre < m && eq(pre, pre)) pre++;
  let suf = 0;
  while (suf < n - pre && suf < m - pre && eq(n - 1 - suf, m - 1 - suf)) suf++;
  const a = n - pre - suf;
  const b = m - pre - suf;
  const ops: Op[] = [];
  for (let k = 0; k < pre; k++) ops.push(["=", k, k]);
  if (a * b > 16_000_000) {
    for (let i = 0; i < a; i++) ops.push(["-", pre + i]);
    for (let j = 0; j < b; j++) ops.push(["+", pre + j]);
  } else if (a || b) {
    const w = b + 1;
    const L = new Uint32Array((a + 1) * w);
    for (let i = a - 1; i >= 0; i--)
      for (let j = b - 1; j >= 0; j--)
        L[i * w + j] = eq(pre + i, pre + j) ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < a || j < b) {
      if (i < a && j < b && eq(pre + i, pre + j)) {
        ops.push(["=", pre + i, pre + j]);
        i++;
        j++;
      } else if (j < b && (i >= a || L[i * w + j + 1] >= L[(i + 1) * w + j])) {
        ops.push(["+", pre + j]);
        j++;
      } else {
        ops.push(["-", pre + i]);
        i++;
      }
    }
  }
  for (let k = suf; k > 0; k--) ops.push(["=", n - k, m - k]);
  return ops;
}

/** One paragraph of the result: an original kept as it was, an original edited, or a new one. */
export type Entry =
  | { kind: "same"; orig: number; p: RichParagraph }
  | { kind: "edit"; orig: number; p: RichParagraph }
  | { kind: "new"; p: RichParagraph };

export interface MatchOptions {
  /** Print styles compared (flagBits mask). */
  mask?: number;
  /** Compare line spacing too. */
  spacing?: boolean;
  /** The "geometry" compared, in place of geomOf. */
  geom?: (p: RichParagraph) => string;
}

/** A key's plain text. */
export function keyText(key: string): string {
  return key
    .replace(/^\f/, "")
    .split("\u0002")
    .map((r) => r.slice(r.indexOf("\u0001") + 1))
    .join("");
}

/**
 * Match the original paragraphs (by key and geometry) with the new ones.
 *
 * 1. A diff of keys and margins finds the paragraphs left as they were.
 * 2. Paragraphs moved elsewhere (a block cut and pasted): a new paragraph
 *    identical to an original that is no longer where it was is that
 *    original, moved; with only the margins different (a moved block takes
 *    its margin commands along), it is that original moved and reformatted.
 * 3. In each changed stretch, the originals and new paragraphs left at the
 *    same margins pair in order: an edited paragraph.
 * Anything else is a new paragraph, or a deleted one. There is no guessing
 * by likeness: an edited paragraph moved elsewhere is a new paragraph there.
 */
export function matchParagraphs(orig: { key: string; geom: string }[], paras: RichParagraph[], opts: MatchOptions = {}): { entries: Entry[]; deleted: number[] } {
  const mask = opts.mask ?? 63;
  const nkeys = paras.map((p) => keyOf(p, mask));
  const ngeoms = paras.map((p) => (opts.geom ? opts.geom(p) : geomOf(p, !!opts.spacing)));
  const okeys = orig.map((o) => o.key + "\u0003" + o.geom);
  const keys = nkeys.map((k, j) => k + "\u0003" + ngeoms[j]);
  const ops = diff(orig.length, paras.length, (i, j) => okeys[i] === keys[j]);

  const match = new Map<number, { orig: number; kind: "same" | "edit" }>(); // new index ->
  const taken = new Set<number>(); // original indexes
  const stretchOf = new Map<string, number>(); // "o<i>" / "n<j>" -> stretch number
  let stretch = 0;
  for (const op of ops) {
    if (op[0] === "=") {
      match.set(op[2], { orig: op[1], kind: "same" });
      taken.add(op[1]);
      stretch++;
    } else if (op[0] === "-") stretchOf.set(`o${op[1]}`, stretch);
    else stretchOf.set(`n${op[1]}`, stretch);
  }
  const blank = (key: string) => !keyText(key).trim();
  let dels = ops.filter((o): o is ["-", number] => o[0] === "-").map((o) => o[1]).filter((i) => !blank(orig[i].key));
  let ins = ops.filter((o): o is ["+", number] => o[0] === "+").map((o) => o[1]).filter((j) => !blank(nkeys[j]));
  const pair = (j: number, i: number, kind: "same" | "edit") => {
    match.set(j, { orig: i, kind });
    taken.add(i);
  };
  const settle = () => {
    dels = dels.filter((i) => !taken.has(i));
    ins = ins.filter((j) => !match.has(j));
  };

  // 2. Moved: same text (and margins, or not).
  for (const sameGeom of [true, false]) {
    const q = new Map<string, number[]>();
    for (const i of dels) {
      const k = sameGeom ? okeys[i] : orig[i].key;
      q.set(k, [...(q.get(k) ?? []), i]);
    }
    for (const j of ins) {
      const c = q.get(sameGeom ? keys[j] : nkeys[j]);
      const i = c?.find((x) => !taken.has(x));
      if (i !== undefined) pair(j, i, sameGeom ? "same" : "edit");
    }
    settle();
  }

  // 3. Rewritten in place.
  const left = new Map<number, number[]>();
  for (const i of dels) {
    const st = stretchOf.get(`o${i}`)!;
    left.set(st, [...(left.get(st) ?? []), i]);
  }
  for (const j of ins) {
    const q = left.get(stretchOf.get(`n${j}`)!);
    const k = q?.findIndex((i) => orig[i].geom === ngeoms[j]) ?? -1;
    if (q && k >= 0) pair(j, q.splice(k, 1)[0], "edit");
  }

  const entries: Entry[] = [];
  for (let j = 0; j < paras.length; j++) {
    const m = match.get(j);
    entries.push(m ? { kind: m.kind, orig: m.orig, p: paras[j] } : { kind: "new", p: paras[j] });
  }
  const deleted: number[] = [];
  for (let i = 0; i < orig.length; i++) if (!taken.has(i)) deleted.push(i);
  return { entries, deleted };
}

/** A displayed character of an original paragraph, and which source piece it came from. */
export interface DispChar {
  ch: string;
  /** Index of the source character it belongs to. */
  src: number;
  /** Print styles as shown (flagBits). */
  bits: number;
  /** Shown in capitals whatever its case (AllCaps / caps): case changes alone are not edits. */
  caps: boolean;
}

export type CharOp =
  /** An original character kept whole (all of its display characters survived), with the styles wanted. */
  | { op: "keep"; src: number; bits: number }
  /** A character typed in (or an original one only partly kept), after source character `after` (-1: at the start). */
  | { op: "new"; ch: string; bits: number; after: number }
  /** An original character removed. */
  | { op: "drop"; src: number };

/**
 * Merge an edited paragraph's text into the original's characters. `disp` are
 * the original's characters as WordStar showed them (one source character may
 * show as several, e.g. an em dash as "--"); `srcCount` is the number of
 * source characters. Leading and trailing blanks WordStar trimmed are kept.
 */
export function mergeChars(disp: DispChar[], srcCount: number, p: RichParagraph, mask = 63): CharOp[] {
  let lo = 0;
  while (lo < disp.length && /\s/.test(disp[lo].ch)) lo++;
  let hi = disp.length;
  while (hi > lo && /\s/.test(disp[hi - 1].ch)) hi--;
  const D = disp.slice(lo, hi);
  const N: { ch: string; bits: number }[] = [];
  for (const r of p.runs) for (const ch of r.text) N.push({ ch, bits: flagBits(r) & mask });
  const eq = (i: number, j: number) => D[i].ch === N[j].ch || (D[i].caps && D[i].ch.toUpperCase() === N[j].ch.toUpperCase());
  const ops = diff(D.length, N.length, eq);
  const keptDisp = new Set<number>();
  for (const op of ops) if (op[0] === "=") keptDisp.add(op[1] + lo);
  // Source character -> its display positions.
  const first = new Array<number>(srcCount).fill(-1);
  const count = new Array<number>(srcCount).fill(0);
  disp.forEach((d, k) => {
    if (first[d.src] < 0) first[d.src] = k;
    count[d.src]++;
  });
  const whole = (s: number) => {
    if (count[s] === 0) return false;
    for (let k = first[s]; k < first[s] + count[s]; k++) if (k >= lo && k < hi && !keptDisp.has(k)) return false;
    return true;
  };
  const out: CharOp[] = [];
  const done = new Set<number>();
  let last = -1;
  const settle = (upto: number) => {
    // Sources with no display characters, and blanks outside the trimmed span, up to display position `upto`.
    for (let s = last + 1; s < srcCount; s++) {
      if (count[s] > 0 && first[s] >= upto) break;
      if (done.has(s)) continue;
      done.add(s);
      last = s;
      if (count[s] === 0) out.push({ op: "keep", src: s, bits: -1 });
      else if (first[s] < lo || first[s] >= hi) out.push({ op: "keep", src: s, bits: disp[first[s]].bits });
    }
  };
  for (const op of ops) {
    if (op[0] === "+") {
      out.push({ op: "new", ch: N[op[1]].ch, bits: N[op[1]].bits, after: last });
      continue;
    }
    const di = op[1] + lo;
    const s = disp[di].src;
    settle(first[s]);
    if (done.has(s)) {
      if (op[0] === "=" && !whole(s)) out.push({ op: "new", ch: N[op[2]].ch, bits: N[op[2]].bits, after: last });
      continue;
    }
    done.add(s);
    last = s;
    if (whole(s)) out.push({ op: "keep", src: s, bits: op[0] === "=" ? N[op[2]].bits : disp[di].bits });
    else {
      out.push({ op: "drop", src: s });
      if (op[0] === "=") out.push({ op: "new", ch: N[op[2]].ch, bits: N[op[2]].bits, after: last });
    }
  }
  settle(Infinity);
  return out;
}
