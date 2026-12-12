/**
 * Word wrap, justification, centering and paragraph alignment (^B, ^QU).
 *
 * Alignment works on "content keys": every significant character of the
 * paragraph (everything except soft spaces and soft returns) gets a number,
 * its offset in the joined paragraph. Positions (cursor, block and place
 * markers) are carried from the old layout to the new one through these keys.
 */
import { ACTIVE_HYPHEN, Doc, Line, LineEnd, Pos, SOFT_HYPHEN, SOFT_SPACE } from "./doc";
import { FormatState, parseDot } from "./format";
import { printColumns } from "./measure";

export interface AlignOptions {
  /** Temporary left margin set with ^OG (1-based column) or 0. */
  tempIndent: number;
}

export interface HyphenRequest {
  /** The word being considered (may include print controls). */
  word: string;
  /** Largest number of visible characters that can stay on the line before a hyphen. */
  maxSplit: number;
  /** Where the word starts in the provisional layout now shown in the document. */
  wordPos: Pos;
}

/**
 * Asked during hyphen help. Returns the number of visible characters to keep
 * before the hyphen, null to not hyphenate, or "cancel" (^U) to stop aligning.
 */
export type HyphenDecider = (req: HyphenRequest) => Promise<number | null | "cancel">;

/** Words shorter than this are never offered for hyphenation (WSCHANGE default 5). */
export const HYPHEN_MIN_WORD = 5;

function isBlank(ch: string) {
  return ch === " " || ch === SOFT_SPACE || ch === "\t";
}

function isHardBlank(ch: string) {
  return ch === " " || ch === "\t";
}

function widthOf(s: string): number {
  return printColumns(s)[s.length];
}

function softSpaces(n: number): string {
  return n > 0 ? SOFT_SPACE.repeat(n) : "";
}

function stripSoftHyphens(s: string): string {
  return s.split(SOFT_HYPHEN).join("");
}

/** Extent of the paragraph starting at `line`: to the first line that is not soft-ended. */
export function paragraphRange(doc: Doc, line: number): { s: number; e: number } {
  let e = line;
  while (e < doc.lineCount - 1 && doc.line(e).end === "soft" && !doc.text(e + 1).startsWith(".")) e++;
  return { s: line, e };
}

/** First line of the paragraph containing `line`. */
export function paragraphStart(doc: Doc, line: number): number {
  let s = line;
  while (s > 0 && doc.line(s - 1).end === "soft" && !doc.text(s - 1).startsWith(".") && !doc.text(s).startsWith(".")) s--;
  return s;
}

/** A laid-out line: its text and the content key at every index 0..len. */
interface KLine {
  text: string;
  keys: number[];
}

interface Token {
  kind: "word" | "space";
  text: string;
  /** Content key of each character. */
  keys: number[];
}

interface Joined {
  /** Leading blanks of the first line (kept as the first-line indentation). */
  prefix: string;
  tokens: Token[];
  total: number;
  /** The current layout of the paragraph lines with keys. */
  layout: KLine[];
}

/** Turn lines s..e into a stream of words and spaces with content keys. */
function joinParagraph(doc: Doc, s: number, e: number): Joined {
  const chars: string[] = [];
  const layout: KLine[] = [];
  let prefix = "";
  for (let i = s; i <= e; i++) {
    const t = doc.text(i);
    const keys: number[] = new Array(t.length + 1);
    let j = 0;
    if (i === s) {
      while (j < t.length && isBlank(t[j])) j++;
      prefix = t.slice(0, j);
      for (let q = 0; q < j; q++) keys[q] = 0;
    }
    for (; j < t.length; j++) {
      keys[j] = chars.length;
      const ch = t[j];
      if (ch === SOFT_SPACE) continue;
      // Joining lines: an active hyphen becomes a soft (inactive) hyphen again.
      chars.push(ch === ACTIVE_HYPHEN ? SOFT_HYPHEN : ch);
    }
    keys[t.length] = chars.length;
    layout.push({ text: t, keys });
  }
  const tokens: Token[] = [];
  let i = 0;
  while (i < chars.length) {
    const start = i;
    const blank = isHardBlank(chars[i]);
    while (i < chars.length && isHardBlank(chars[i]) === blank) i++;
    const keys: number[] = [];
    for (let k = start; k < i; k++) keys.push(k);
    tokens.push({ kind: blank ? "space" : "word", text: chars.slice(start, i).join(""), keys });
  }
  return { prefix, tokens, total: chars.length, layout };
}

/** Key of a position in a keyed layout whose first line is document line `s`. */
function keyAt(layout: KLine[], s: number, p: Pos): number {
  if (p.line < s) return 0;
  const li = p.line - s;
  if (li >= layout.length) return Number.MAX_SAFE_INTEGER;
  const ks = layout[li].keys;
  return ks[Math.max(0, Math.min(ks.length - 1, p.col))];
}

function leadingSoft(t: string): number {
  let lead = 0;
  while (lead < t.length && t[lead] === SOFT_SPACE) lead++;
  return lead;
}

function firstContentKey(l: KLine): number {
  return l.keys[leadingSoft(l.text)];
}

/** Position of a content key in a keyed layout. */
function posOfKey(layout: KLine[], s: number, key: number): Pos {
  for (let li = 0; li < layout.length; li++) {
    const l = layout[li];
    const isLast = li === layout.length - 1;
    if (!isLast) {
      const nextFirst = firstContentKey(layout[li + 1]);
      const lastKey = l.keys[l.keys.length - 1];
      if (key >= nextFirst && key >= lastKey) continue;
      if (key > lastKey) continue;
    }
    const lead = leadingSoft(l.text);
    for (let q = lead; q < l.keys.length; q++) if (l.keys[q] >= key) return { line: s + li, col: q };
    return { line: s + li, col: l.text.length };
  }
  const l = layout[layout.length - 1];
  return { line: s + layout.length - 1, col: l.text.length };
}

/**
 * Justify a line to end at `right` (1-based column) by adding soft spaces
 * after the hard spaces between words. Extra spaces go to the outermost gaps
 * first, alternating between the ends and working inward; `fromRight` picks
 * the end that gets the first one.
 */
export function justifyText(text: string, right: number, fromRight: boolean): { text: string; added: number[] } {
  let end = text.length;
  while (end > 0 && isBlank(text[end - 1])) end--;
  const width = widthOf(text.slice(0, end));
  const extra = right - width;
  if (extra <= 0) return { text, added: [] };
  let bodyStart = 0;
  while (bodyStart < end && isBlank(text[bodyStart])) bodyStart++;
  const gaps: number[] = [];
  for (let i = bodyStart; i < end - 1; i++) {
    if (isHardBlank(text[i]) && !isBlank(text[i + 1])) gaps.push(i + 1);
  }
  if (gaps.length === 0) return { text, added: [] };
  const n = gaps.length;
  const add = gaps.map(() => Math.floor(extra / n));
  let rem = extra - add[0] * n;
  let lo = 0;
  let hi = n - 1;
  let takeRight = fromRight;
  while (rem > 0 && lo <= hi) {
    if (takeRight) add[hi--]++;
    else add[lo++]++;
    takeRight = !takeRight;
    rem--;
  }
  let out = "";
  let prev = 0;
  for (let g = 0; g < n; g++) {
    out += text.slice(prev, gaps[g]) + softSpaces(add[g]);
    prev = gaps[g];
  }
  out += text.slice(prev);
  return { text: out, added: add };
}

/** Insert justification soft spaces into a keyed line (soft spaces take the key of the next character). */
function justifyKLine(l: KLine, right: number, fromRight: boolean): void {
  const j = justifyText(l.text, right, fromRight);
  if (!j.added.length) return;
  const keys: number[] = [];
  let src = 0;
  for (let q = 0; q < j.text.length; q++) {
    if (j.text[q] === SOFT_SPACE && l.text[src] !== SOFT_SPACE) keys.push(l.keys[src]);
    else keys.push(l.keys[src++]);
  }
  keys.push(l.keys[l.keys.length - 1]);
  l.text = j.text;
  l.keys = keys;
}

export interface AlignResult {
  /** First line after the aligned paragraph. */
  nextLine: number;
  /** True if the user cancelled with ^U during hyphen help. */
  cancelled: boolean;
}

/** Visible characters of a word (print controls excluded). */
function visibleCount(word: string): number {
  let n = 0;
  for (let i = 0; i < word.length; i++) if (word.charCodeAt(i) >= 0x20) n++;
  return n;
}

/** String index after `count` visible characters. */
function indexAfterVisible(word: string, count: number): number {
  let n = 0;
  for (let i = 0; i < word.length; i++) {
    if (word.charCodeAt(i) >= 0x20) {
      if (n === count) return i;
      n++;
    }
  }
  return word.length;
}

/**
 * Align (reform) the paragraph from `startLine` (the cursor line) to the next
 * hard return. Returns the line after the paragraph.
 */
export async function alignParagraph(
  doc: Doc,
  startLine: number,
  fmt: FormatState,
  opts: AlignOptions,
  hyphen: HyphenDecider | null,
  parity = { flip: false },
): Promise<AlignResult> {
  // Starting on a blank spacer line of a double-spaced paragraph: begin at the next text line.
  while (
    startLine > 0 &&
    startLine < doc.lineCount - 1 &&
    doc.line(startLine).end === "soft" &&
    doc.line(startLine - 1).end === "soft" &&
    !doc.text(startLine).split(SOFT_SPACE).join("").trim()
  )
    startLine++;
  const { s, e } = paragraphRange(doc, startLine);
  if (parseDot(doc.text(s)) !== null) return { nextLine: s + 1, cancelled: false };

  // Continuation-line indentation before alignment (to keep relative first-line indents).
  let oldLeft = -1;
  for (let i = s + 1; i <= e; i++) {
    const t = doc.text(i);
    if (!t.split(SOFT_SPACE).join("").length) continue;
    const j = leadingSoft(t);
    oldLeft = oldLeft < 0 ? j : Math.min(oldLeft, j);
  }

  const joined = joinParagraph(doc, s, e);
  let current = joined.layout; // what the document holds now for this paragraph
  const origEnd = doc.line(e).end;
  const contLeft = (opts.tempIndent > 0 ? opts.tempIndent : fmt.left) - 1;
  const right = fmt.right;

  // First-line indentation.
  const prefix = joined.prefix;
  const prefixW = widthOf(prefix);
  const prefixHasHard = /[ \t]/.test(prefix);
  const isFirstLineOfPara = s === 0 || doc.line(s - 1).end !== "soft" || doc.text(s - 1).startsWith(".");
  let firstIndent: string;
  if (opts.tempIndent > 0) {
    firstIndent = prefixHasHard ? prefix : softSpaces(Math.max(prefixW, contLeft));
  } else if (!isFirstLineOfPara) {
    firstIndent = softSpaces(contLeft);
  } else if (prefixHasHard) {
    // Spaces typed by the user stay; the line never starts left of the margin.
    const margin = fmt.para > 0 ? fmt.para - 1 : contLeft;
    firstIndent = prefixW >= margin ? prefix : softSpaces(margin - prefixW) + prefix;
  } else if (fmt.para > 0) {
    firstIndent = softSpaces(fmt.para - 1);
  } else if (oldLeft >= 0 && prefixW !== oldLeft) {
    firstIndent = softSpaces(Math.max(0, contLeft + prefixW - oldLeft));
  } else {
    firstIndent = softSpaces(contLeft);
  }

  const out: KLine[] = [];
  const newLine = (indent: string, key: number): KLine => ({ text: indent, keys: new Array(indent.length + 1).fill(key) });
  const firstKey = joined.tokens.length ? joined.tokens[0].keys[0] : 0;
  let cur = newLine(firstIndent, firstKey);
  let hasWord = false;
  let pending: Token | null = null;

  const append = (l: KLine, tok: { text: string; keys: number[] }, endKey: number) => {
    l.keys.pop();
    l.text += tok.text;
    l.keys.push(...tok.keys, endKey);
  };
  const keyAfter = (tok: Token) => (tok.keys.length ? tok.keys[tok.keys.length - 1] + 1 : joined.total);

  const write = (lines: KLine[], ends: LineEnd[]) => {
    const newLines: Line[] = lines.map((l, i) => ({ text: l.text, end: ends[i] }));
    const old = current;
    doc.replaceLines(s, s + old.length - 1, newLines, (p) => posOfKey(lines, s, keyAt(old, s, p)));
    current = lines;
  };

  const tokens = [...joined.tokens];
  let cancelled = false;
  for (let ti = 0; ti < tokens.length; ti++) {
    const tok = tokens[ti];
    if (tok.kind === "space") {
      pending = pending ? { kind: "space", text: pending.text + tok.text, keys: [...pending.keys, ...tok.keys] } : tok;
      continue;
    }
    const lineW = widthOf(cur.text);
    const spaceW = pending && hasWord ? widthOf(pending.text) : 0;
    const wordW = widthOf(stripSoftHyphens(tok.text));
    if (!hasWord || lineW + spaceW + wordW <= right) {
      if (pending) append(cur, pending, tok.keys[0]);
      pending = null;
      append(cur, tok, keyAfter(tok));
      hasWord = true;
      continue;
    }
    // The word does not fit: try an existing soft hyphen, then hyphen help.
    const avail = right - (lineW + spaceW); // columns for the head of the word plus the hyphen
    let hyphenIdx = -1; // index in tok.text of the soft hyphen where the word breaks
    if (avail >= 2) {
      for (let q = tok.text.length - 1; q > 0; q--) {
        if (tok.text[q] === SOFT_HYPHEN && widthOf(stripSoftHyphens(tok.text.slice(0, q))) + 1 <= avail) {
          hyphenIdx = q;
          break;
        }
      }
      if (hyphenIdx < 0 && hyphen) {
        const clean = stripSoftHyphens(tok.text);
        const vis = visibleCount(clean);
        const maxSplit = Math.min(avail - 1, vis - 2);
        if (vis >= HYPHEN_MIN_WORD && maxSplit >= 2) {
          // Show the provisional layout so the user can see the word at the margin.
          const prov: KLine[] = out.map((l) => ({ text: l.text, keys: [...l.keys] }));
          const pl: KLine = { text: cur.text, keys: [...cur.keys] };
          if (pending) append(pl, pending, tok.keys[0]);
          const wordPos = { line: s + prov.length, col: pl.text.length };
          for (let r = ti; r < tokens.length; r++) append(pl, tokens[r], keyAfter(tokens[r]));
          prov.push(pl);
          write(
            prov,
            prov.map((_, i) => (i === prov.length - 1 ? origEnd : "soft")),
          );
          const ans = await hyphen({ word: tok.text, maxSplit, wordPos });
          if (ans === "cancel") {
            cancelled = true;
            break;
          }
          if (ans !== null && ans >= 1 && ans <= maxSplit) {
            const cleanKeys = tok.keys.filter((_, i) => tok.text[i] !== SOFT_HYPHEN);
            const at = indexAfterVisible(clean, ans);
            tok.text = clean.slice(0, at) + SOFT_HYPHEN + clean.slice(at);
            tok.keys = [...cleanKeys.slice(0, at), cleanKeys[at], ...cleanKeys.slice(at)];
            hyphenIdx = at;
          }
        }
      }
    }
    if (hyphenIdx > 0) {
      if (pending) append(cur, pending, tok.keys[0]);
      pending = null;
      const head = { text: tok.text.slice(0, hyphenIdx) + ACTIVE_HYPHEN, keys: tok.keys.slice(0, hyphenIdx + 1) };
      const tail: Token = { kind: "word", text: tok.text.slice(hyphenIdx + 1), keys: tok.keys.slice(hyphenIdx + 1) };
      append(cur, head, tail.keys[0] ?? keyAfter(tok));
      out.push(cur);
      cur = newLine(softSpaces(contLeft), tail.keys[0] ?? keyAfter(tok));
      hasWord = false;
      if (tail.text.length) tokens.splice(ti + 1, 0, tail);
      continue;
    }
    // Move the word to the next line; the blank stays at the end of this line.
    if (pending) append(cur, pending, tok.keys[0]);
    pending = null;
    out.push(cur);
    cur = newLine(softSpaces(contLeft), tok.keys[0]);
    append(cur, tok, keyAfter(tok));
    hasWord = true;
  }
  if (cancelled) return { nextLine: s + current.length, cancelled: true };
  if (pending) append(cur, pending, joined.total);
  out.push(cur);

  if (fmt.justify) {
    for (let li = 0; li < out.length - 1; li++) {
      justifyKLine(out[li], right, parity.flip);
      parity.flip = !parity.flip;
    }
  }

  // Line spacing: blank soft lines between lines.
  const final: KLine[] = [];
  const ends: LineEnd[] = [];
  for (let li = 0; li < out.length; li++) {
    final.push(out[li]);
    const last = li === out.length - 1;
    ends.push(last ? origEnd : "soft");
    if (!last) {
      for (let k = 1; k < fmt.spacing; k++) {
        final.push({ text: "", keys: [firstContentKey(out[li + 1])] });
        ends.push("soft");
      }
    }
  }
  write(final, ends);
  return { nextLine: s + final.length, cancelled: false };
}

/**
 * Word wrap while typing. If the cursor has moved past the right margin and
 * a non-blank character lies beyond it, the word that crosses the margin (and
 * everything after it on the line) moves to a new line with a soft return.
 * Returns the new cursor position, or null if no wrap happened.
 */
export function wrapAtCursor(doc: Doc, cursor: Pos, fmt: FormatState, tempIndent: number, justifyFlip: boolean): Pos | null {
  const text = doc.text(cursor.line);
  if (text.startsWith(".")) return null;
  const pc = printColumns(text);
  const right = fmt.right;
  if (pc[cursor.col] <= right) return null;
  let firstOver = -1;
  for (let i = 0; i < cursor.col; i++) {
    if (pc[i] + 1 > right && !isBlank(text[i]) && text.charCodeAt(i) >= 0x20) {
      firstOver = i;
      break;
    }
  }
  if (firstOver < 0) return null;
  let ws = firstOver;
  while (ws > 0 && !isBlank(text[ws - 1])) ws--;
  let lead = 0;
  while (lead < text.length && isBlank(text[lead])) lead++;
  // An existing soft hyphen in the word that fits before the margin?
  let hyphenAt = -1;
  for (let q = firstOver; q > ws; q--) {
    if (text[q] === SOFT_HYPHEN && pc[q] + 1 <= right) {
      hyphenAt = q;
      break;
    }
  }
  if (ws <= lead && hyphenAt < 0) return null; // one word wider than the line: it cannot wrap
  let head: string;
  let tailStart: number;
  if (hyphenAt > 0) {
    head = text.slice(0, hyphenAt) + ACTIVE_HYPHEN;
    tailStart = hyphenAt + 1;
  } else {
    head = text.slice(0, ws);
    tailStart = ws;
  }
  if (fmt.justify) head = justifyText(head, right, justifyFlip).text;
  const contLeft = (tempIndent > 0 ? tempIndent : fmt.left) - 1;
  const indent = softSpaces(contLeft);
  const tail = text.slice(tailStart);
  const oldEnd = doc.line(cursor.line).end;
  const newLines: Line[] = [{ text: head, end: "soft" }];
  for (let k = 1; k < fmt.spacing; k++) newLines.push({ text: "", end: "soft" });
  newLines.push({ text: indent + tail, end: oldEnd });
  const tailLine = cursor.line + newLines.length - 1;
  doc.replaceLines(cursor.line, cursor.line, newLines, (p) => {
    if (p.col >= tailStart) return { line: tailLine, col: indent.length + (p.col - tailStart) };
    return { line: cursor.line, col: Math.min(p.col, tailStart) };
  });
  return { line: tailLine, col: indent.length + Math.max(0, cursor.col - tailStart) };
}

/** Center a line between the margins (^OC). Leading/trailing blanks are ignored. */
/** Centre a line between the margins. Returns a function mapping an old column on the line to its new column. */
export function centerLine(doc: Doc, line: number, fmt: FormatState): (col: number) => number {
  const t = doc.text(line);
  if (t.startsWith(".")) return (c) => c;
  let a = 0;
  while (a < t.length && isBlank(t[a])) a++;
  let b = t.length;
  while (b > a && isBlank(t[b - 1])) b--;
  const body = t.slice(a, b);
  const w = widthOf(body);
  const span = fmt.right - fmt.left + 1;
  const pad = Math.max(0, Math.floor((span - w) / 2)) + fmt.left - 1;
  const nt = softSpaces(pad) + body;
  const map = (col: number) => Math.max(pad, Math.min(nt.length, col - a + pad));
  doc.replaceLines(line, line, [{ text: nt, end: doc.line(line).end }], (p) => ({ line, col: map(p.col) }));
  return map;
}
