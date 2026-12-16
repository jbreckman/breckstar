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
export const F_MISSPELL = 2048; // a misspelled word: a red wavy line under it

export class Framebuffer {
  glyphs: Uint8Array;
  flags: Uint16Array;
  /**
   * What a tap on each cell means: the key shown highlighted in a menu item
   * ("^K", "S", "Esc") for the item's key and label, "file:NAME" for a
   * directory entry, or null.
   */
  hot: (string | null)[];
  dirty = true;
  cursor = { row: 0, col: 0, visible: true };

  constructor(public cols: number, public rows: number) {
    this.glyphs = new Uint8Array(cols * rows).fill(32);
    this.flags = new Uint16Array(cols * rows);
    this.hot = new Array(cols * rows).fill(null);
  }

  resize(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.glyphs = new Uint8Array(cols * rows).fill(32);
    this.flags = new Uint16Array(cols * rows);
    this.hot = new Array(cols * rows).fill(null);
    this.dirty = true;
  }

  clear(flags = 0) {
    this.glyphs.fill(32);
    this.flags.fill(flags);
    this.hot.fill(null);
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
    this.hot[i] = null;
    this.dirty = true;
  }

  /** Mark cells as a tap target. */
  setHot(row: number, col: number, len: number, key: string | null) {
    if (row < 0 || row >= this.rows) return;
    for (let k = Math.max(0, col); k < Math.min(this.cols, col + len); k++) this.hot[row * this.cols + k] = key;
  }

  hotAt(row: number, col: number): string | null {
    if (row < 0 || row >= this.rows || col < 0 || col >= this.cols) return null;
    return this.hot[row * this.cols + col];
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
    // Parse into cells first so each highlighted key can label its menu item.
    const cells: { ch: string; on: boolean }[] = [];
    let on = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if ((ch === "{" || ch === "}") && s[i + 1] === ch) {
        cells.push({ ch, on });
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
      cells.push({ ch, on });
    }
    const start = col;
    for (const c of cells) this.set(row, col++, glyphIndex(c.ch), c.on ? flags | hi : flags);
    // A highlighted run is a key; it and the label after it (up to a wide gap or "|") are its tap target.
    for (let i = 0; i < cells.length; ) {
      if (!cells[i].on) {
        i++;
        continue;
      }
      let j = i;
      while (j < cells.length && cells[j].on) j++;
      const key = cells
        .slice(i, j)
        .map((c) => c.ch)
        .join("")
        .trim();
      let e = j;
      while (e < cells.length && !cells[e].on && cells[e].ch !== "|" && !(cells[e].ch === " " && (cells[e + 1]?.ch ?? " ") === " ")) e++;
      if (key) this.setHot(row, start + i, e - i, key);
      i = e;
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
