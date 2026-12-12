/**
 * Turning a line of document text into printed character cells, and
 * header/footer text expansion.
 *
 * Representation choices:
 *  - ^H (overprint character): the character after ^H is appended to the
 *    previous cell, so PCell.ch holds the base character followed by the
 *    characters struck over it ("e^H'" → { ch: "e'" }).
 *  - ^F / ^G (phantom space / rubout), ^@, ^N, ^A, ^C, ^K and the custom
 *    controls ^Q ^W ^E ^R print nothing.
 *  - ^O (binding space) prints a space that counts as part of a word.
 */
import { ACTIVE_HYPHEN, SOFT_HYPHEN, SOFT_SPACE } from "../core/doc";
import { A_STRIKE, A_UNDER, isBlob, toggleAttr } from "../core/measure";
import type { PCell } from "./types";

export interface CellOptions {
  /** The line ends with a soft return (a trailing soft hyphen prints). */
  softEnd: boolean;
  /** .UL on: underline the spaces between words. */
  underlineSpaces: boolean;
  /** What a WordStar 5 sequence (note reference, paragraph number) prints. */
  embedded?: (ch: string, attr: number) => PCell[] | null;
}

/** Print-attribute state carried from line to line. */
export interface AttrState {
  attr: number;
}

/** Build the cells for one line; `state.attr` is updated by the toggles in the line. */
export function textToCells(text: string, state: AttrState, o: CellOptions): PCell[] {
  const cells: PCell[] = [];
  const binding = new Set<number>();
  let overstrike = false;
  const put = (ch: string) => {
    if (overstrike && cells.length) {
      const c = cells[cells.length - 1];
      c.ch += ch;
      c.attr |= state.attr;
    } else cells.push({ ch, attr: state.attr });
    overstrike = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const c = ch.charCodeAt(0);
    if (ch === " " || ch === SOFT_SPACE) put(" ");
    else if (ch === "\t") {
      overstrike = false;
      const target = (Math.floor(cells.length / 8) + 1) * 8;
      while (cells.length < target) cells.push({ ch: " ", attr: state.attr });
    } else if (ch === SOFT_HYPHEN) {
      if (o.softEnd && i === text.length - 1) put("-");
    } else if (ch === ACTIVE_HYPHEN) put("-");
    else if (c === 0x08) overstrike = true;
    else if (c === 0x0f) {
      if (!overstrike) binding.add(cells.length);
      put(" ");
    } else if (c < 0x20) {
      const t = toggleAttr(c);
      if (t) state.attr ^= t;
    } else if (isBlob(c)) {
      // WS5 sequence: a note's reference or a paragraph number; others print nothing.
      const add = o.embedded?.(ch, state.attr);
      if (add) for (const a of add) cells.push(a);
    } else put(ch);
  }
  // WordStar underlines words, not the gaps between them (unless .UL on);
  // strikeout never prints over spaces.
  cells.forEach((cell, idx) => {
    if (cell.ch !== " " || binding.has(idx)) return;
    cell.attr &= ~A_STRIKE;
    if (!o.underlineSpaces) cell.attr &= ~A_UNDER;
  });
  while (cells.length) {
    const last = cells[cells.length - 1];
    if (last.ch !== " " || last.attr & A_UNDER) break;
    cells.pop();
  }
  return cells;
}

/** n plain spaces (page offset). */
export function spaces(n: number): PCell[] {
  const out: PCell[] = [];
  for (let i = 0; i < n; i++) out.push({ ch: " ", attr: 0 });
  return out;
}

/** Characters ignored while recognising a dot command code (as parseDot does). */
function isCodeIgnorable(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return ch === SOFT_SPACE || (c < 0x20 && c !== 0x09 && c !== 0x0a);
}

/**
 * The raw text of a dot command after its code (`codeLen` code characters),
 * with print controls and spacing intact (parseDot strips controls).
 */
export function rawAfterCode(text: string, codeLen = 2): string {
  let i = 1;
  let n = 0;
  while (i < text.length && n < codeLen) {
    if (!isCodeIgnorable(text[i])) n++;
    i++;
  }
  return text.slice(i);
}

/** A header or footer line as defined by .HE/.H1-.H3/.FO/.F1-.F3. */
export interface HFLine {
  /** Text after the leading blanks. */
  body: string;
  /** Column (1-based) on odd pages / when not alternating. */
  col: number;
  /** ^PK: start in column 1 on even pages. */
  alternate: boolean;
}

/**
 * Parse a header/footer argument. Returns null if the command turns the line
 * off: no text, or fewer than two blanks (manual p.168, p.280).
 */
export function parseHF(raw: string): HFLine | null {
  const s = raw.replace(/\uE0A0/g, " ");
  const lead = /^[ \x0B]*/.exec(s)![0];
  const body = s.slice(lead.length);
  const nSpaces = lead.replace(/\x0B/g, "").length;
  const alternate = lead.includes("\x0B");
  if (!body.replace(/[\x0B ]/g, "").length) {
    if (nSpaces < 2) return null;
    return { body: "", col: 1, alternate };
  }
  return { body, col: Math.max(1, nSpaces), alternate };
}

/** Expand # (page number), \# and \\ in header, footer and .TC text. */
export function expandPageNumber(s: string, page: number): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && (s[i + 1] === "#" || s[i + 1] === "\\")) {
      out += s[++i];
    } else if (c === "#") out += String(page);
    else out += c;
  }
  return out;
}
