/**
 * The text screen: a grid of character cells (CP437 glyph + display flags),
 * like the PC's text-mode video memory. The app writes into it; the renderer
 * paints it.
 */
import { glyphIndex } from "../core/cp437";

/** Display flags of a cell. Themes turn these into colours. */
export const F_REVERSE = 1; // status line, function-key labels
export const F_BRIGHT = 2; // highlighted: bold text, menu command letters
export const F_UNDER = 4; // underlined text
export const F_BLOCK = 8; // inside the marked block
export const F_CONTROL = 16; // a print control shown as ^X
export const F_ALT = 32; // other paired print controls (italic, sub/superscript, strikeout)
export const F_MARKER = 64; // block / place markers in text (<B>, <K>, digits)
export const F_DIM = 128; // soft-space dots, soft hyphens, ruler (theme dependent)
export const F_BORDER = 256; // menu boxes
export const F_TITLE = 512; // menu titles in borders
export const F_FLAG = 1024; // flag column

export class Framebuffer {
  glyphs: Uint8Array;
  flags: Uint16Array;
  dirty = true;
  cursor = { row: 0, col: 0, visible: true };

  constructor(public cols: number, public rows: number) {
    this.glyphs = new Uint8Array(cols * rows).fill(32);
    this.flags = new Uint16Array(cols * rows);
  }

  resize(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.glyphs = new Uint8Array(cols * rows).fill(32);
    this.flags = new Uint16Array(cols * rows);
    this.dirty = true;
  }

  clear(flags = 0) {
    this.glyphs.fill(32);
    this.flags.fill(flags);
    this.dirty = true;
  }

  clearRows(from: number, to: number, flags = 0) {
    for (let r = Math.max(0, from); r <= Math.min(this.rows - 1, to); r++) this.fill(r, 0, this.cols, 32, flags);
  }

  set(row: number, col: number, glyph: number, flags = 0) {
    if (row < 0 || row >= this.rows || col < 0 || col >= this.cols) return;
    const i = row * this.cols + col;
    this.glyphs[i] = glyph;
    this.flags[i] = flags;
    this.dirty = true;
  }

  fill(row: number, col: number, len: number, glyph = 32, flags = 0) {
    for (let k = 0; k < len; k++) this.set(row, col + k, glyph, flags);
  }

  /** Write a Unicode string (CP437-mapped). Returns the column after the text. */
  text(row: number, col: number, s: string, flags = 0): number {
    for (const ch of s) {
      this.set(row, col, glyphIndex(ch), flags);
      col++;
    }
    return col;
  }

  /**
   * Write text with inline highlighting: characters between "{" and "}" get
   * the `hi` flags. Use "{{" / "}}" for literal braces.
   */
  rich(row: number, col: number, s: string, flags = 0, hi = F_BRIGHT): number {
    let on = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if ((ch === "{" || ch === "}") && s[i + 1] === ch) {
        this.set(row, col++, glyphIndex(ch), on ? flags | hi : flags);
        i++;
        continue;
      }
      if (ch === "{") {
        on = true;
        continue;
      }
      if (ch === "}") {
        on = false;
        continue;
      }
      this.set(row, col++, glyphIndex(ch), on ? flags | hi : flags);
    }
    return col;
  }

  setFlags(row: number, col: number, len: number, flags: number) {
    for (let k = 0; k < len; k++) {
      if (row < 0 || row >= this.rows || col + k < 0 || col + k >= this.cols) continue;
      this.flags[row * this.cols + col + k] = flags;
    }
    this.dirty = true;
  }

  setCursor(row: number, col: number, visible = true) {
    if (this.cursor.row !== row || this.cursor.col !== col || this.cursor.visible !== visible) {
      this.cursor = { row, col, visible };
      this.dirty = true;
    }
  }

  /** Read back a row as a string (tests and debugging). */
  rowText(row: number): string {
    let s = "";
    for (let c = 0; c < this.cols; c++) s += String.fromCharCode(this.glyphs[row * this.cols + c]);
    return s;
  }
}
