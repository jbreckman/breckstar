/**
 * Paints a Framebuffer onto a <canvas> using a bitmap font and a colour
 * theme, at native text-mode resolution (e.g. 720x400 for 80x25 with the
 * 9x16 VGA font). The canvas is scaled up with nearest-neighbour sampling.
 */
import { F_MISSPELL, Framebuffer } from "./framebuffer";
import { BitmapFont } from "./fonts";
import { Theme } from "./themes";

export interface ScaleOptions {
  /**
   * Size of one font pixel in CSS pixels (1, 1.5, 2, ...), or "auto" for the
   * largest whole-number zoom that still fits the minimum screen.
   */
  zoom: number | "auto";
  /** Fill the window with as many columns and rows as fit (true), or keep a fixed classic screen. */
  fill: boolean;
  /** Rows of the classic screen when fill is off (25, 43 or 50). */
  classicRows: number;
  /** Fewest rows to fit when filling the window (what is open needs; MIN_ROWS by default). */
  minRows?: number;
  /** Stretch vertically to a 4:3 picture, like a CRT monitor. */
  crtAspect: boolean;
}

/** The smallest screen WordStar's layout needs. */
export const MIN_COLS = 80;
export const MIN_ROWS = 25;
/**
 * Rows enough for plain editing (status line, a few lines of text): with
 * nothing else open, the screen keeps its size and shows fewer rows (a phone's
 * or tablet's keyboard taking half the window), rather than shrinking to 25.
 */
export const MIN_EDIT_ROWS = 8;
/** A screen that needs more (a tall settings screen) shrinks to show at most this many. */
const MAX_MIN_ROWS = 50;

/** The wavy line under a misspelled word. */
const MISSPELL_RED = parseColor("#ff3b30");
/** WordStar lines are at most 255 columns; wider screens would show nothing more. */
export const MAX_COLS = 256;

function parseColor(hex: string): number {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  // ImageData is RGBA in memory; as a little-endian Uint32 that is ABGR.
  return (0xff << 24) | (b << 16) | (g << 8) | r;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private image: ImageData | null = null;
  private pixels: Uint32Array | null = null;
  private styleCache = new Map<number, { fg: number; bg: number; underline: boolean }>();
  private blinkOn = true;
  private blinkTimer: number | undefined;
  private raf = 0;
  cursorBlink = true;
  /** "block" shows the character under the cursor in reverse video; "underline" is the PC's thin cursor. */
  cursorShape: "block" | "underline" = "block";

  constructor(
    public canvas: HTMLCanvasElement,
    public fb: Framebuffer,
    public font: BitmapFont,
    public theme: Theme,
  ) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D is not available");
    this.ctx = ctx;
    this.resizeCanvas();
    this.startBlink();
  }

  setFont(font: BitmapFont) {
    this.font = font;
    this.resizeCanvas();
  }

  setTheme(theme: Theme) {
    this.theme = theme;
    this.styleCache.clear();
    this.fb.dirty = true;
  }

  resizeCanvas() {
    const w = this.fb.cols * this.font.w;
    const h = this.fb.rows * this.font.h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.image = this.ctx.createImageData(w, h);
    this.pixels = new Uint32Array(this.image.data.buffer);
    this.fb.dirty = true;
  }

  /** Native pixel size of the screen. */
  get nativeSize() {
    return { w: this.fb.cols * this.font.w, h: this.fb.rows * this.font.h };
  }

  /**
   * Work out the screen size (columns x rows) for a container of the given
   * CSS size, size the canvas, and return the grid size. The caller resizes
   * the framebuffer if it changed, then calls resizeCanvas().
   */
  layout(containerW: number, containerH: number, opts: ScaleOptions): { cols: number; rows: number; zoom: number } {
    const fw = this.font.w;
    const fh = this.font.h;
    const dpr = window.devicePixelRatio || 1;
    const availW = Math.max(1, containerW * dpr);
    const availH = Math.max(1, containerH * dpr);
    const minCols = MIN_COLS;
    const minRows = opts.fill ? Math.max(1, Math.min(MAX_MIN_ROWS, opts.minRows ?? MIN_ROWS)) : opts.classicRows;
    // CRT aspect: the classic 80x25 picture is shown at 4:3.
    const aspectY = opts.crtAspect ? (MIN_COLS * fw * 3) / 4 / (MIN_ROWS * fh) : 1;
    const fits = (s: number) => availW / (fw * s) >= minCols && availH / (fh * s * aspectY) >= minRows;
    const fitScale = Math.min(availW / (minCols * fw), availH / (minRows * fh * aspectY));
    // s = device pixels per font pixel
    let s: number;
    if (opts.zoom === "auto") {
      // Whole device pixels per font pixel keep the characters crisp; below 2x that would
      // shrink them a lot, so small windows scale fractionally to fit 80x25 exactly.
      s = fitScale >= 2 ? Math.floor(fitScale) : fitScale;
    } else {
      s = opts.zoom * dpr;
      if (!fits(s)) s = fitScale; // never smaller than the minimum screen: shrink instead
    }
    let cols = minCols;
    let rows = minRows;
    if (opts.fill) {
      cols = Math.min(MAX_COLS, Math.max(minCols, Math.floor(availW / (fw * s) + 1e-6)));
      rows = Math.max(minRows, Math.floor(availH / (fh * s * aspectY) + 1e-6));
    }
    this.canvas.style.width = `${(cols * fw * s) / dpr}px`;
    this.canvas.style.height = `${(rows * fh * s * aspectY) / dpr}px`;
    return { cols, rows, zoom: s / dpr };
  }

  private startBlink() {
    // The PC's text cursor blinks about twice a second.
    this.blinkTimer = window.setInterval(() => {
      this.blinkOn = !this.blinkOn;
      this.fb.dirty = true;
      this.schedule();
    }, 267);
  }

  /** Keep the cursor visible briefly after it moves (as the real blink timer would usually do). */
  resetBlink() {
    this.blinkOn = true;
  }

  destroy() {
    window.clearInterval(this.blinkTimer);
    cancelAnimationFrame(this.raf);
  }

  schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.fb.dirty) this.paint();
    });
  }

  private style(flags: number) {
    let s = this.styleCache.get(flags);
    if (!s) {
      const st = this.theme.style(flags);
      s = { fg: parseColor(st.fg), bg: parseColor(st.bg), underline: st.underline };
      this.styleCache.set(flags, s);
    }
    return s;
  }

  /** Paint one character cell (inverted: the block cursor). */
  private paintCell(r: number, c: number, inverted: boolean) {
    const fb = this.fb;
    const px = this.pixels!;
    const { w: fw, h: fh, glyphs } = this.font;
    const stride = fb.cols * fw;
    const i = r * fb.cols + c;
    const flags = fb.flags[i];
    const st = this.style(flags);
    const fg = inverted ? st.bg : st.fg;
    const bg = inverted ? st.fg : st.bg;
    const g = glyphs[fb.glyphs[i]];
    let base = r * fh * stride + c * fw;
    for (let y = 0; y < fh; y++, base += stride) {
      const bits = st.underline && y === fh - 1 ? (1 << fw) - 1 : g[y];
      for (let x = 0; x < fw; x++) px[base + x] = bits & (1 << (fw - 1 - x)) ? fg : bg;
    }
    if (flags & F_MISSPELL) {
      // A wave two pixels high along the bottom of the cell, continuous from cell to cell.
      const bottom = (r + 1) * fh - 1;
      for (let x = 0; x < fw; x++) {
        const phase = (c * fw + x) % 4;
        const y = bottom - (phase === 0 ? 0 : phase === 2 ? 2 : 1);
        px[y * stride + c * fw + x] = MISSPELL_RED;
      }
    }
  }

  paint() {
    const fb = this.fb;
    const px = this.pixels!;
    const { w: fw, h: fh } = this.font;
    const stride = fb.cols * fw;
    for (let r = 0; r < fb.rows; r++) {
      for (let c = 0; c < fb.cols; c++) this.paintCell(r, c, false);
    }
    const cur = fb.cursor;
    if (cur.visible && (this.blinkOn || !this.cursorBlink) && cur.row >= 0 && cur.row < fb.rows && cur.col >= 0 && cur.col < fb.cols) {
      if (this.cursorShape === "block") {
        // The whole character cell in reverse video.
        this.paintCell(cur.row, cur.col, true);
      } else {
        // Underline cursor (scan lines near the bottom of the cell), in the cell's foreground colour.
        const i = cur.row * fb.cols + cur.col;
        const st = this.style(fb.flags[i]);
        const top = Math.max(0, fh - Math.max(2, Math.round(fh / 8)) - 1);
        for (let y = top; y < fh - 1; y++) {
          const base = (cur.row * fh + y) * stride + cur.col * fw;
          for (let x = 0; x < fw; x++) px[base + x] = st.fg;
        }
      }
    }
    this.ctx.putImageData(this.image!, 0, 0);
    fb.dirty = false;
  }
}
