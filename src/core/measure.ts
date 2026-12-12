/**
 * Measuring lines: print columns (what the status line's C counter and the
 * margins refer to) and display cells (what appears on screen, where print
 * controls such as ^B take two cells when their display is on).
 */
import { ACTIVE_HYPHEN, Doc, SOFT_HYPHEN, SOFT_SPACE } from "./doc";
import { glyphIndex } from "./cp437";
import { BLOB_BASE, BLOB_LAST } from "./wsfile";

export const A_BOLD = 1;
export const A_UNDER = 2;
export const A_ITALIC = 4;
export const A_STRIKE = 8;
export const A_SUPER = 16;
export const A_SUB = 32;
export const A_DOUBLE = 64;
/** A print control shown as ^X. */
export const A_CONTROL = 128;
/** Inside the marked block. */
export const A_BLOCK = 256;
/** Block marker <B>/<K> shown in text. */
export const A_MARKER = 512;
/** Soft space dot / soft hyphen "=" etc. */
export const A_SOFTMARK = 1024;

/** Toggle attribute for a print-control code, or 0. */
export function toggleAttr(code: number): number {
  switch (code) {
    case 0x02:
      return A_BOLD;
    case 0x04:
      return A_DOUBLE;
    case 0x13:
      return A_UNDER;
    case 0x14:
      return A_SUPER;
    case 0x16:
      return A_SUB;
    case 0x18:
      return A_STRIKE;
    case 0x19:
      return A_ITALIC;
    default:
      return 0;
  }
}

export interface DisplayOptions {
  showControls: boolean;
  softSpaceDots: boolean;
  /** Nondocument mode: control chars are always shown, tabs expand to 8, no soft characters. */
  nondoc?: boolean;
  tabWidth?: number;
  /** How a WordStar 5 embedded sequence (note, paragraph number) shows: its text, or null for nothing. */
  embedded?: (ch: string) => string | null;
}

export interface Cell {
  glyph: number;
  attr: number;
  /** Index into the line text of the character drawn in this cell. */
  src: number;
}

export interface LineView {
  cells: Cell[];
  /** For each string index (0..len), the index of the first display cell. */
  srcToCell: number[];
  /** Attribute state at the end of the line (carried into the next line). */
  endAttr: number;
}

export function isBlob(c: number): boolean {
  return c >= BLOB_BASE && c <= BLOB_LAST;
}

/** True for characters stored in the text that are print controls. */
export function isControlChar(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c < 0x20 && ch !== "\t" && ch !== SOFT_HYPHEN && ch !== ACTIVE_HYPHEN;
}

/**
 * Print columns: printCols[i] = 0-based print column where character i
 * starts (i in 0..len). The status line shows printCols[cursor] + 1.
 */
export function printColumns(text: string, nondoc = false, tabWidth = 8): number[] {
  const out: number[] = new Array(text.length + 1);
  let col = 0;
  for (let i = 0; i < text.length; i++) {
    out[i] = col;
    const ch = text[i];
    const c = ch.charCodeAt(0);
    if (nondoc) {
      if (ch === "\t") col = (Math.floor(col / tabWidth) + 1) * tabWidth;
      else col += 1;
      continue;
    }
    if (ch === "\t") col = (Math.floor(col / 8) + 1) * 8;
    else if (ch === SOFT_HYPHEN) {
      /* zero width */
    } else if (ch === ACTIVE_HYPHEN) col += 1;
    else if (c === 0x08) col = Math.max(0, col - 1);
    else if (c === 0x0f) col += 1; // binding space
    else if (c < 0x20) {
      /* print control: zero width */
    } else if (isBlob(c)) {
      /* zero width */
    } else col += 1;
  }
  out[text.length] = col;
  return out;
}

export function printWidth(text: string): number {
  const p = printColumns(text);
  return p[text.length];
}

/** Build the display cells for a line. */
export function viewLine(text: string, startAttr: number, opts: DisplayOptions, isSoftLineEnd: boolean): LineView {
  const cells: Cell[] = [];
  const srcToCell: number[] = new Array(text.length + 1);
  let attr = startAttr;
  const tw = opts.tabWidth ?? 8;
  for (let i = 0; i < text.length; i++) {
    srcToCell[i] = cells.length;
    const ch = text[i];
    const c = ch.charCodeAt(0);
    if (ch === "\t") {
      const target = (Math.floor(cells.length / tw) + 1) * tw;
      while (cells.length < target) cells.push({ glyph: 32, attr, src: i });
      continue;
    }
    if (opts.nondoc) {
      if (c < 0x20) {
        cells.push({ glyph: 0x5e, attr: A_CONTROL, src: i });
        cells.push({ glyph: c + 64, attr: A_CONTROL, src: i });
      } else cells.push({ glyph: glyphIndex(ch), attr: 0, src: i });
      continue;
    }
    if (ch === SOFT_SPACE) {
      cells.push(opts.softSpaceDots ? { glyph: 0xfa, attr: attr | A_SOFTMARK, src: i } : { glyph: 32, attr, src: i });
      continue;
    }
    if (ch === SOFT_HYPHEN) {
      const atEnd = isSoftLineEnd && i === text.length - 1;
      if (atEnd) cells.push({ glyph: 0x2d, attr, src: i });
      else if (opts.showControls) cells.push({ glyph: 0x3d, attr: attr | A_SOFTMARK, src: i });
      continue;
    }
    if (ch === ACTIVE_HYPHEN) {
      cells.push({ glyph: 0x2d, attr, src: i });
      continue;
    }
    if (isBlob(c)) {
      const shown = opts.embedded?.(ch);
      if (shown) for (const g of shown) cells.push({ glyph: glyphIndex(g), attr: A_CONTROL, src: i });
      continue;
    }
    if (c < 0x20) {
      const t = toggleAttr(c);
      if (opts.showControls) {
        cells.push({ glyph: 0x5e, attr: A_CONTROL, src: i });
        cells.push({ glyph: c + 64, attr: A_CONTROL, src: i });
      } else if (c === 0x0f) {
        cells.push({ glyph: 32, attr, src: i });
      }
      if (t) attr ^= t;
      continue;
    }
    cells.push({ glyph: glyphIndex(ch), attr, src: i });
  }
  srcToCell[text.length] = cells.length;
  return { cells, srcToCell, endAttr: attr };
}

/**
 * Attribute state at the start of each line (print toggles carry across
 * lines until turned off). Cached per document version.
 */
export class AttrTracker {
  private version = -1;
  private starts: Uint16Array = new Uint16Array(0);
  constructor(private doc: Doc) {}
  startAttr(line: number): number {
    if (this.version !== this.doc.version || this.starts.length !== this.doc.lineCount) {
      const n = this.doc.lineCount;
      this.starts = new Uint16Array(n);
      let a = 0;
      for (let i = 0; i < n; i++) {
        this.starts[i] = a;
        const t = this.doc.text(i);
        if (t.startsWith(".")) continue; // dot command lines do not affect text
        for (let k = 0; k < t.length; k++) {
          const c = t.charCodeAt(k);
          if (c < 0x20) a ^= toggleAttr(c);
        }
        // A form feed or end of file resets nothing; WordStar carries toggles.
      }
      this.version = this.doc.version;
    }
    return this.starts[Math.max(0, Math.min(this.starts.length - 1, line))];
  }
}

/** String index whose print column is the largest <= col (0-based print col). */
export function indexAtPrintCol(text: string, col: number): number {
  const p = printColumns(text);
  let best = 0;
  for (let i = 0; i <= text.length; i++) {
    if (p[i] <= col) best = i;
    else break;
  }
  // Skip forward over zero-width characters at that column so the cursor lands on visible text.
  return best;
}

/** True if the character is a word character for ^A/^F/^T purposes. */
export function isWordChar(ch: string): boolean {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  if (ch === " " || ch === SOFT_SPACE || ch === "\t") return false;
  if (c < 0x20) return false;
  return true;
}
