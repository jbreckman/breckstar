/**
 * The editing screen: a document, the cursor, and every editing command.
 * Command groups live in separate modules (block.ts, quick.ts, onscreen.ts);
 * this file has the state, screen drawing, cursor movement and typing.
 */
import {
  ACTIVE_HYPHEN,
  Anchor,
  comparePos,
  Doc,
  Line,
  Pos,
  SEP_CR,
  SEP_HARD,
  SEP_LF,
  SEP_SOFT,
  SOFT_HYPHEN,
  SOFT_SPACE,
} from "../core/doc";
import { alignParagraph, HyphenRequest, paragraphRange, paragraphStart, wrapAtCursor } from "../core/align";
import { decodeEmbedded, encodeNote, encodeParaNumber, noteText, numberNotes, type Embedded } from "../core/notes";
import { paraNumberLevels, paraNumbers } from "../core/paranum";
import { BLOB_BASE, BLOB_LAST, isBlobChar } from "../core/wsfile";
import { misspelled, WORD } from "./spell";
import { MIN_EDIT_ROWS } from "../screen/renderer";
import { defaultFormat, dotFlag, FormatState, FormatTracker, nextTab, parseDot } from "../core/format";
import {
  A_BOLD,
  A_CONTROL,
  A_DOUBLE,
  A_ITALIC,
  A_SOFTMARK,
  A_STRIKE,
  A_SUB,
  A_SUPER,
  A_UNDER,
  AttrTracker,
  isBlob,
  printColumns,
  viewLine,
} from "../core/measure";
import {
  Framebuffer,
  F_ALT,
  F_BLOCK,
  F_MISSPELL,
  F_BRIGHT,
  F_CONTROL,
  F_DIM,
  F_FLAG,
  F_MARKER,
  F_REVERSE,
  F_UNDER,
} from "../screen/framebuffer";
import type { FdxSource } from "../formats/fdx-source";
import type { FileKind } from "../formats/io";
import type { App, View } from "./app";
import { Interrupt } from "./input";
import { parseKeys, type Key } from "./keys";
import { BLOCK_MENU, EDIT_MENU, ONSCREEN_MENU, PRINT_MENU, QUICK_MENU } from "./menus";
import { BoxPanel, centerPad, type Panel } from "./ui";
import { command, pasteColumn } from "./commands";
import { NOTES_MENU } from "./notes";

/** How an editing session ends: back to the Opening Menu, out of WordStar, or (^OK) to the other window. */
/** The window a note is edited in. */
export interface NoteHost {
  parent: Editor;
  ch: string;
  /** Created by this command: abandoning it removes it. */
  isNew: boolean;
  saved: boolean;
  title(): string;
}

export type SessionEnd = "opening" | "exit" | "switch";

/** One row of the text window: a document line or a page-break line. */
const BREAK = -1;
/**
 * Past this many characters WordStar 5 no longer holds the whole document in
 * memory and shows Large-File on the status line. (A reconstruction: the real
 * point depended on the PC's free memory.)
 */
const LARGE_FILE = 64 * 1024;
/** How long typing must pause before auto-align, in ms (WSCHANGE could change it; a reconstruction). */
export const timing = { autoAlignPause: 600 };

interface Pagination {
  version: number;
  fmtVersion: number;
  page: Int32Array;
  lineInPage: Int32Array;
  /** Display rows: line index, or BREAK - lineIndex for the page break before a line. */
  rows: Int32Array;
  rowOfLine: Int32Array;
}

interface RowCell {
  glyph: number;
  flags: number;
  /** Source index in the line text, or -1 for marker cells. */
  src: number;
}

export interface DecimalState {
  line: number;
  /** String index where the number being typed starts. */
  start: number;
}

export class Editor implements View {
  doc: Doc;
  cursor: Pos = { line: 0, col: 0 };
  topRow = 0;
  leftCol = 0;
  insert = true;
  fmt: FormatTracker;
  attrs: AttrTracker;
  fmtVersion = 0;
  private pag: Pagination | null = null;

  // Session toggles (^O).
  wordWrap = true;
  showControls = true;
  softDots = false;
  ruler = true;
  hyphenHelp = false;
  preview = false;
  marginRelease = false;
  tempIndent = 0;
  autoIndent = false;
  tabWidth = 8;

  // Blocks and markers.
  blockB = new Anchor("block-b");
  blockK = new Anchor("block-k");
  blockHidden = false;
  columnMode = false;
  columnReplace = false;
  markers: Anchor[] = [];
  lastFind = new Anchor("last-find");
  /** Where the last block moved (^KV) or erased (^KY) was: ^QV goes back there. */
  blockWas = new Anchor("block-was");
  /** Which ^QV goes to: the last find, or where the last block was, whichever came last. */
  lastJump: "find" | "block" | null = null;
  /** Position before the last command, for ^QP. */
  prevPos: Pos | null = null;
  unerase: string | null = null;
  /** Rows of the last deleted column block (^U restores them as a column). */
  columnUnerase: string[] | null = null;

  decimal: DecimalState | null = null;
  justifyParity = { flip: false };
  /** Text shown in the right-hand status slot ("Replace Y/N"). */
  statusRight = "";
  /** Panel for a pending prefix menu (^K ^O ^P ^Q). */
  prefixPanel: Panel | null = null;
  /** True while the status line should show "Wait". */
  waiting = false;
  /** Screen geometry of the last draw. */
  textTop = 0;
  textRows = 1;
  textCols = 79;
  ended: SessionEnd | null = null;
  /** WordStar 5 auto-align: edited paragraphs realign when typing pauses or the cursor leaves the line (^OA). */
  autoAlign = true;
  /** The line last edited, waiting to be aligned. */
  private alignAt: Anchor | null = null;
  /** WordStar 5 notes and paragraph numbers, by their placeholder character. */
  notes = new Map<string, Embedded>();
  private noteRefCache: { version: number; refs: Map<string, string> } | null = null;
  /** For the window a note is edited in: the document and the note's character. */
  noteHost: NoteHost | null = null;
  /** Called by the session when this editor's window closes. */
  onClose: ((end: SessionEnd) => void) | null = null;

  constructor(
    public app: App,
    public path: string,
    lines: Line[],
    public nondoc: boolean,
    public kind: FileKind,
    public header: Uint8Array | null,
    public blobs: Map<string, Uint8Array>,
    public protectedFile: boolean,
    /** For a Final Draft file: the file as opened, so saving changes only what was edited. */
    public fdx: FdxSource | null = null,
  ) {
    this.doc = Doc.fromLines(lines);
    this.doc.modified = false;
    // Justification starts as the settings say (WordStar's own default was on).
    this.fmt = new FormatTracker(this.doc, { ...defaultFormat(), justify: app.settings.justify });
    // A Final Draft script is typed ragged right, with no dot commands: justification off, as ^OJ would.
    if (kind === "fdx" && !nondoc) this.fmt.setOverride("justify", { justify: false }, 0);
    this.attrs = new AttrTracker(this.doc);
    for (const a of [this.blockB, this.blockK, this.lastFind, this.blockWas]) this.doc.registerAnchor(a);
    for (let i = 0; i < 10; i++) {
      const a = new Anchor("marker-" + i);
      this.doc.registerAnchor(a);
      this.markers.push(a);
    }
    this.hyphenHelp = app.settings.hyphenHelp;
    this.ruler = app.settings.ruler;
    for (const [ch, bytes] of blobs) {
      const e = decodeEmbedded(bytes);
      if (e) this.notes.set(ch, e);
    }
    if (nondoc) {
      this.showControls = true;
      this.ruler = false;
    }
  }

  get displayName() {
    if (this.noteHost) return this.noteHost.title();
    // A Speed Write document has no name until it is saved.
    return this.path ? this.app.displayName(this.path) : "";
  }

  // ---------------------------------------------------------------- notes

  /** Footnote and endnote numbers (and annotation marks), by note character. */
  noteRefs(): Map<string, string> {
    const c = this.noteRefCache;
    if (c && c.version === this.doc.version) return c.refs;
    const refs = numberNotes(this.doc.lines, this.notes);
    this.noteRefCache = { version: this.doc.version, refs };
    return refs;
  }

  /**
   * How a note shows in the text: with print controls hidden, only its
   * reference (comments and index entries show nothing); with them shown
   * (^OD), the reference and the first words of the note in brackets.
   */
  embeddedView(ch: string): string | null {
    const e = this.notes.get(ch);
    if (!e) return null;
    if (e.kind === "paranum") return this.paraNumberText(ch);
    const ref = this.noteRefs().get(ch) ?? "";
    if (!(this.showControls && !this.preview)) return e.kind === "comment" || e.kind === "index" ? null : ref;
    let words = noteText(e);
    if (words.length > 20) words = words.slice(0, 19).trimEnd() + "\u2026";
    return "[" + (ref ? ref + " " : "") + words + "]";
  }

  /** Paragraph number shown for a ^OZ tag (numbered in order through the document). */
  paraNumberText(ch: string): string {
    return paraNumbers(this.doc.lines, this.notes).get(ch) ?? "";
  }

  /** A placeholder character not used by any sequence in this document. */
  newEmbedChar(): string {
    for (let c = BLOB_BASE; c <= BLOB_LAST; c++) {
      const ch = String.fromCharCode(c);
      if (!this.blobs.has(ch) && !this.notes.has(ch)) return ch;
    }
    throw new Error("Too many notes in this document.");
  }

  /**
   * Text copied from `from` (another window, or this document for ^KC):
   * each note or other sequence in it gets a character of its own here,
   * holding a copy of the note.
   */
  adoptText(text: string, from: Editor): string {
    let out = "";
    for (const ch of text) {
      if (!isBlobChar(ch)) {
        out += ch;
        continue;
      }
      const e = from.notes.get(ch);
      const bytes = from.blobs.get(ch);
      if (!e && !bytes) continue;
      const mine = this.newEmbedChar();
      if (e) this.notes.set(mine, structuredClone(e));
      if (bytes) this.blobs.set(mine, bytes);
      out += mine;
    }
    return out;
  }

  /** Write the notes back into the sequences saved with the file. */
  syncEmbedded() {
    const refs = this.noteRefs();
    const levels = paraNumberLevels(this.doc.lines, this.notes);
    for (const [ch, e] of this.notes) {
      if (e.kind === "paranum") {
        const lv = levels.get(ch);
        this.blobs.set(ch, encodeParaNumber(lv ? { ...e, stored: lv.map((n) => n - 1) } : e));
      } else {
        const n = Number(refs.get(ch));
        this.blobs.set(ch, encodeNote(e, Number.isFinite(n) ? n : 0));
      }
    }
  }

  get readOnly() {
    return this.protectedFile || this.preview;
  }

  format(line = this.cursor.line): FormatState {
    return this.fmt.at(line);
  }

  // ---------------------------------------------------------------- pagination

  pagination(): Pagination {
    const p = this.pag;
    if (p && p.version === this.doc.version && p.fmtVersion === this.fmtVersion && p.page.length === this.doc.lineCount) return p;
    const n = this.doc.lineCount;
    const page = new Int32Array(n);
    const lineInPage = new Int32Array(n);
    const rowsArr: number[] = [];
    const rowOfLine = new Int32Array(n);
    if (this.nondoc) {
      for (let i = 0; i < n; i++) {
        page[i] = 1;
        lineInPage[i] = i + 1;
        rowOfLine[i] = i;
        rowsArr.push(i);
      }
    } else {
      let pg = 1;
      let used = 0; // printed lines used on this page
      let breakNext = false;
      let cpNeed = 0;
      for (let i = 0; i < n; i++) {
        const f = this.fmt.at(i);
        const perPage = Math.max(1, Math.ceil(((f.pageLength - f.marginTop - f.marginBottom) * 8) / Math.max(1, f.lineHeight)));
        const text = this.doc.text(i);
        const dot = text.startsWith(".") ? parseDot(text) : null;
        if (dot) {
          if (this.preview) {
            page[i] = pg;
            lineInPage[i] = used + 1;
            rowOfLine[i] = rowsArr.length; // hidden: maps to the next visible row
            if (dot.code === "PA") breakNext = true;
            continue;
          }
          if (dot.code === "PA") breakNext = true;
          else if (dot.code === "CP") {
            const want = Number(dot.arg.trim()) || 0;
            if (perPage - used < want) cpNeed = 1;
          } else if (dot.code === "PN") {
            const v = Number(dot.arg.trim());
            if (v > 0) pg = used === 0 ? v : pg; // applies to the current page if at its top
          }
          page[i] = pg;
          lineInPage[i] = used + 1;
          rowOfLine[i] = rowsArr.length;
          rowsArr.push(i);
          continue;
        }
        if ((breakNext || cpNeed || used >= perPage) && used > 0) {
          rowsArr.push(BREAK - i);
          pg++;
          used = 0;
        }
        breakNext = false;
        cpNeed = 0;
        page[i] = pg;
        lineInPage[i] = used + 1;
        rowOfLine[i] = rowsArr.length;
        rowsArr.push(i);
        // A line ending in CR alone is overprinted by the next one (no new line on paper).
        if (this.doc.line(i).end !== "cr") used++;
        if (text.includes("\x0C")) breakNext = true;
      }
    }
    this.pag = {
      version: this.doc.version,
      fmtVersion: this.fmtVersion,
      page,
      lineInPage,
      rows: Int32Array.from(rowsArr),
      rowOfLine,
    };
    return this.pag;
  }

  /** Number of printed pages (for ^QI / print defaults). */
  pageOfLine(line: number) {
    return this.pagination().page[line];
  }

  // ---------------------------------------------------------------- drawing

  /** Rows used at the top of the screen by the status line. */
  get statusRows() {
    return this.app.helpLevel > 0 ? 1 : 0;
  }

  topPanel(): Panel | null {
    if (this.app.panel) return this.app.panel;
    if (this.prefixPanel) return this.prefixPanel;
    if (this.app.helpLevel === 3) return new BoxPanel("EDIT MENU", () => this.editMenuRows());
    return null;
  }

  editMenuRows(): string[] {
    const rows = [...EDIT_MENU];
    if (!this.insert) rows[3] = rows[3].replace("turn insert off", "turn insert on ");
    if (this.nondoc) {
      // Nondocuments: ^B is not available; ^O sets the tab width; ^6 is auto-indent.
      rows[4] = rows[4].replace("{^B} align paragraph", "                    ");
      rows[1] = rows[1].replace("onscreen format", "tab width      ");
    }
    if (this.readOnly) {
      for (const k of ["{^G} char", "{^T} word", "{^Y} line", "{Del} char", "{^U} unerase", "{^N} split the line", "{^V} turn insert off", "{^V} turn insert on ", "{^B} align paragraph"]) {
        rows.forEach((r, i) => (rows[i] = r.replace(k, " ".repeat(k.length - 2))));
      }
    }
    return rows;
  }

  /**
   * Plain editing needs only a few rows: the status line, the ruler, a few
   * lines of text (more with two windows) and the function-key labels. On a
   * short window (a tablet's keyboard up) the text stays its size.
   */
  minRows(cols: number): number {
    const app = this.app;
    const fkeys = app.settings.showFkeyLabels && app.helpLevel >= 1 ? 2 : 0;
    const ruler = this.ruler && !this.nondoc && !this.preview ? 1 : 0;
    const split = app.windows?.split ? 4 : 0;
    // A menu (^K ^O ^P ^Q, the Edit Menu at help level 3, a prompt) must fit too, with a few lines under it.
    const top = this.topPanel();
    const menu = top ? (top.minHeight ? top.minHeight(cols) : top.height(cols)) : 0;
    return Math.max(MIN_EDIT_ROWS, 1 + menu + ruler + (menu ? 3 : 4) + split + fkeys);
  }

  draw(fb: Framebuffer) {
    const app = this.app;
    const cols = fb.cols;
    const rows = fb.rows;
    let row = 0;
    if (this.statusRows) {
      this.drawStatus(fb);
      row = 1;
    }
    const panel = this.topPanel();
    const panelRow = row;
    const panelH = panel ? panel.height(cols) : 0;
    row += panelH;
    const fkeyRows = app.settings.showFkeyLabels && app.helpLevel >= 1 ? 2 : 0;
    const bottom = rows - fkeyRows;
    const w = app.windows;
    if (w?.split && w.eds.includes(this)) {
      // Two windows: the other one first, so this one's cursor is the one shown.
      const areas = w.areas(row, bottom);
      w.eds.forEach((ed, i) => {
        const a = areas[i];
        if (a && ed !== this) ed.drawWindow(fb, a.top, a.rows, i > 0, false);
      });
      const mine = areas[w.eds.indexOf(this)];
      if (mine) this.drawWindow(fb, mine.top, mine.rows, w.eds.indexOf(this) > 0, true);
    } else {
      this.drawWindow(fb, row, Math.max(1, bottom - row), false, true);
    }
    if (fkeyRows) this.drawFkeys(fb, rows - 2);
    if (panel) panel.draw(fb, panelRow);
  }

  /**
   * One window of text: its ruler, then its lines. The lower of two windows
   * always starts with a ruler line, which divides the screen.
   */
  drawWindow(fb: Framebuffer, top: number, height: number, lower: boolean, active: boolean) {
    const showRuler = this.ruler && !this.nondoc && !this.preview;
    const hasRuler = showRuler || lower;
    const row = hasRuler ? top + 1 : top;
    this.textTop = row;
    this.textRows = Math.max(1, top + height - row);
    this.textCols = fb.cols - 1;
    this.scrollToCursor();
    if (showRuler) this.drawRuler(fb, top, active);
    else if (lower) fb.fill(top, 0, fb.cols, 0xc4, F_REVERSE);
    this.drawText(fb, active);
  }

  /**
   * WordStar 5's status line, as on the screen figures and Andy's photo:
   *   "^K C:NAME        P1  L1  C1  .00"  Insert Align           RgtJust   Large-File"
   * Command at column 0, the file at 3, the cursor indicator from 18 (page,
   * line, column, then inches across the page with its point at 30), Insert
   * at 37, Align at 44, RgtJust at 60 (measured on the manual's screen
   * figure, p. 64). Fields move right only when a long name or number needs
   * the room.
   */
  drawStatus(fb: Framebuffer) {
    const F = F_REVERSE;
    fb.fill(0, 0, fb.cols, 32, F);
    // The command being typed, or which window the cursor is in.
    fb.text(0, 0, this.app.cmd.slice(0, 2) || (this.app.windows?.numberOf(this) ?? ""), F);
    const name = this.waiting ? "Wait" : this.displayName;
    const maxName = Math.max(12, fb.cols - 60);
    const shown = name.length > maxName ? "..." + name.slice(name.length - maxName + 3) : name;
    let end = fb.text(0, 3, shown, F);
    const put = (want: number, s: string) => {
      if (!s) return want;
      const at = Math.max(want, end + 1);
      end = fb.text(0, at, s, F);
      return at;
    };
    const pcol = printColumns(this.doc.text(this.cursor.line), this.nondoc, this.tabWidth)[this.cursor.col];
    const p = Math.max(18, end + 2);
    if (this.nondoc) {
      put(p + 4, `L${this.cursor.line + 1}`);
      put(p + 8, `C${pcol + 1}`);
      put(p + 19, this.protectedFile ? "Prtect" : this.insert ? "Insert" : "");
      put(p + 32, this.autoIndent ? "Auto-In" : "");
      put(p + 51, this.statusRight);
      return;
    }
    const pag = this.pagination();
    put(p, `P${pag.page[this.cursor.line]}`);
    put(p + 4, `L${pag.lineInPage[this.cursor.line]}`);
    put(p + 8, `C${pcol + 1}`);
    // Inches from the left margin of the page, 10 columns to the inch: .00" 1.50"
    const inches = (pcol / 10).toFixed(2).replace(/^0(?=\.)/, "") + '"';
    put(p + 12 - inches.indexOf("."), inches);
    put(p + 19, this.protectedFile ? "Prtect" : this.insert ? "Insert" : "");
    const f = this.format();
    put(p + 26, this.preview ? "Preview" : this.marginRelease ? "Mar-Rel" : this.autoAlign && f.alignWrap ? "Align" : "");
    put(p + 32, f.spacing > 1 ? `LinSp-${f.spacing}` : "");
    put(p + 32, this.decimal ? "Decimal" : this.columnMode ? (this.columnReplace ? "ColRep" : "Column") : "");
    put(p + 42, f.justify ? "RgtJust" : "");
    put(p + 51, this.statusRight || (this.doc.size() > LARGE_FILE ? "Large-File" : ""));
  }

  drawRuler(fb: Framebuffer, row: number, active = true) {
    const f = this.format();
    const last = Math.max(f.right, ...f.tabs, ...f.decimalTabs, this.tempIndent);
    let s = "";
    for (let c = 1; c <= last; c++) {
      let ch = "-";
      if (c === f.left) ch = "L";
      else if (c === f.right) ch = "R";
      else if (f.para && c === f.para) ch = "P";
      else if (f.decimalTabs.includes(c)) ch = "#";
      else if (f.tabs.includes(c)) ch = "!";
      if (this.tempIndent && c === this.tempIndent) ch = "V";
      s += ch;
    }
    // WordStar 5 shows the ruler in the same reverse video as the status line.
    fb.fill(row, 0, fb.cols, 32, F_REVERSE);
    fb.text(row, 0, s.slice(this.leftCol, this.leftCol + fb.cols - 1), F_REVERSE);
    // Release 5 marks the cursor's column with one cell in normal video.
    if (active) {
      const x = printColumns(this.doc.text(this.cursor.line))[this.cursor.col] - this.leftCol;
      if (x >= 0 && x < fb.cols - 1) fb.set(row, x, s.charCodeAt(this.leftCol + x) || 32, 0);
    }
  }

  drawFkeys(fb: Framebuffer, row: number) {
    const s = this.app.settings;
    const w = Math.max(8, Math.floor(fb.cols / 10));
    for (let i = 0; i < 10; i++) {
      const x = i * w;
      const n = i + 1;
      const digit = n === 10 ? "0" : String(n);
      fb.set(row, x, n === 10 ? 0x31 : 32, 0);
      const top = (s.fkeyLabels["S-F" + n] ?? "").slice(0, w - 1).padEnd(w - 1);
      fb.text(row, x + 1, top, F_REVERSE);
      fb.text(row + 1, x, digit, 0);
      const bot = (s.fkeyLabels["F" + n] ?? "").slice(0, w - 1).padEnd(w - 1);
      fb.text(row + 1, x + 1, bot, F_REVERSE);
      fb.setHot(row, x, w, "S-F" + n);
      fb.setHot(row + 1, x, w, "F" + n);
    }
  }

  /** Map character attributes to screen flags. */
  private flagsFor(attr: number): number {
    let f = 0;
    if (attr & (A_BOLD | A_DOUBLE)) f |= F_BRIGHT;
    if (attr & A_UNDER) f |= F_UNDER;
    if (attr & (A_ITALIC | A_SUPER | A_SUB | A_STRIKE)) f |= F_ALT;
    if (attr & A_CONTROL) f = F_CONTROL;
    if (attr & A_SOFTMARK) f |= F_DIM;
    return f;
  }

  /** Is the block (both markers, in order, not hidden) displayed as highlighted text? */
  blockValid(): boolean {
    return this.blockB.set && this.blockK.set && comparePos(this.blockB, this.blockK) < 0;
  }

  blockShown(): boolean {
    return this.blockValid() && !this.blockHidden;
  }

  /** Build the display cells for a document line, with markers and block highlighting. */
  rowCells(i: number): { cells: RowCell[]; srcToCell: number[] } {
    const text = this.doc.text(i);
    const isDot = !this.nondoc && text.startsWith(".");
    const startAttr = this.nondoc || isDot ? 0 : this.attrs.startAttr(i);
    const v = viewLine(
      text,
      isDot ? 0 : startAttr,
      {
        showControls: this.nondoc || (this.showControls && !this.preview),
        softSpaceDots: this.softDots,
        nondoc: this.nondoc,
        tabWidth: this.nondoc ? this.tabWidth : 8,
        embedded: this.notes.size ? (ch) => this.embeddedView(ch) : undefined,
      },
      this.doc.line(i).end === "soft",
    );
    const cells: RowCell[] = v.cells.map((c) => ({ glyph: c.glyph, flags: isDot ? 0 : this.flagsFor(c.attr), src: c.src }));
    if (!isDot && !this.nondoc && this.app.settings.spellUnderline) this.underlineMisspelled(i, text, cells, v.srcToCell);
    // Block highlighting.
    if (this.blockShown()) {
      const b = this.blockB;
      const k = this.blockK;
      if (i >= b.line && i <= k.line) {
        if (this.columnMode) {
          const cb = this.displayColOf(b);
          const ck = this.displayColOf(k);
          const lo = Math.min(cb, ck);
          const hi = Math.max(cb, ck);
          for (let x = lo; x < Math.min(hi, cells.length); x++) cells[x].flags |= F_BLOCK;
        } else {
          for (const c of cells) {
            const p = { line: i, col: c.src };
            if (comparePos(p, b) >= 0 && comparePos(p, k) < 0) c.flags |= F_BLOCK;
          }
        }
      }
    }
    // Inline markers: <B> <K> when the block is not displayed; place markers as digits.
    const marks: Array<{ col: number; glyphs: string }> = [];
    if (!this.blockShown()) {
      if (this.blockB.set && this.blockB.line === i && !this.blockHidden) marks.push({ col: this.blockB.col, glyphs: "<B>" });
      if (this.blockK.set && this.blockK.line === i && !this.blockHidden) marks.push({ col: this.blockK.col, glyphs: "<K>" });
    }
    if (!this.blockHidden) {
      this.markers.forEach((m, n) => {
        if (m.set && m.line === i) marks.push({ col: m.col, glyphs: String(n) });
      });
    }
    const srcToCell = [...v.srcToCell];
    if (marks.length) {
      marks.sort((a, b) => b.col - a.col);
      for (const m of marks) {
        const at = srcToCell[Math.min(m.col, text.length)];
        const ins: RowCell[] = [...m.glyphs].map((g) => ({ glyph: g.charCodeAt(0), flags: F_MARKER, src: -1 }));
        cells.splice(at, 0, ...ins);
        for (let s = 0; s < srcToCell.length; s++) if (srcToCell[s] >= at && s >= m.col) srcToCell[s] += ins.length;
      }
    }
    return { cells, srcToCell };
  }

  /**
   * The red wavy underline under misspelled words. The word being typed (the
   * cursor just after it) is left until the cursor moves on.
   */
  private underlineMisspelled(i: number, text: string, cells: RowCell[], srcToCell: number[]) {
    const re = new RegExp(WORD.source, "g");
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const end = m.index + m[0].length;
      if (i === this.cursor.line && this.cursor.col === end) continue;
      // Part of a longer token (a file name, an address, "x2"): leave it.
      if (/[\w@\\/]/.test(text[end] ?? "") || /[\w@\\/]/.test(text[m.index - 1] ?? "")) continue;
      if (!misspelled(this.app, m[0])) continue;
      for (let c = m.index; c < end; c++) {
        const cell = cells[srcToCell[c]];
        if (cell && cell.src === c) cell.flags |= F_MISSPELL;
      }
    }
  }

  /** Display column (cell index) of a document position, ignoring markers. */
  displayColOf(p: Pos): number {
    const text = this.doc.text(p.line);
    const v = viewLine(
      text,
      0,
      { showControls: this.nondoc || (this.showControls && !this.preview), softSpaceDots: false, nondoc: this.nondoc, tabWidth: this.nondoc ? this.tabWidth : 8 },
      this.doc.line(p.line).end === "soft",
    );
    return v.srcToCell[Math.min(p.col, text.length)];
  }

  /** String index on a line closest to (at or before) display column x. */
  colAtDisplay(line: number, x: number): number {
    const text = this.doc.text(line);
    const v = viewLine(
      text,
      0,
      { showControls: this.nondoc || (this.showControls && !this.preview), softSpaceDots: false, nondoc: this.nondoc, tabWidth: this.nondoc ? this.tabWidth : 8 },
      this.doc.line(line).end === "soft",
    );
    let best = 0;
    for (let s = 0; s <= text.length; s++) {
      if (v.srcToCell[s] <= x) best = s;
      else break;
    }
    return this.skipHidden(line, best, 1);
  }

  /** Characters that occupy no screen cell (hidden controls, blobs) are skipped by the cursor. */
  isHiddenChar(line: number, col: number): boolean {
    const t = this.doc.text(line);
    if (col >= t.length) return false;
    const c = t.charCodeAt(col);
    // A note or paragraph number the cursor can rest on is one that shows on screen.
    if (isBlob(c)) return !this.embeddedView(t[col]);
    if (this.nondoc) return false;
    const showCtl = this.showControls && !this.preview;
    if (t[col] === SOFT_HYPHEN) return !showCtl && !(this.doc.line(line).end === "soft" && col === t.length - 1);
    if (c < 0x20 && c !== 9 && t[col] !== ACTIVE_HYPHEN) return !showCtl && c !== 0x0f;
    return false;
  }

  skipHidden(line: number, col: number, dir: 1 | -1): number {
    const len = this.doc.text(line).length;
    while (col >= 0 && col < len && this.isHiddenChar(line, col)) col += dir;
    return Math.max(0, Math.min(len, col));
  }

  scrollToCursor() {
    const pag = this.pagination();
    const curRow = pag.rowOfLine[Math.min(this.cursor.line, pag.rowOfLine.length - 1)];
    const n = this.textRows;
    if (curRow < this.topRow) {
      this.topRow = this.topRow - curRow > n ? Math.max(0, curRow - Math.floor(n / 3)) : curRow;
    } else if (curRow >= this.topRow + n) {
      this.topRow = curRow - (this.topRow + n) > n ? curRow - Math.floor(n / 3) : curRow - n + 1;
    }
    this.topRow = Math.max(0, Math.min(this.topRow, Math.max(0, pag.rows.length - 1)));
    const x = this.cursorCell();
    if (x < this.leftCol) this.leftCol = Math.max(0, x - 20 - (x % 10));
    else if (x >= this.leftCol + this.textCols) this.leftCol = x - this.textCols + 20;
  }

  cursorCell(): number {
    const { srcToCell } = this.rowCells(this.cursor.line);
    return srcToCell[Math.min(this.cursor.col, srcToCell.length - 1)];
  }

  drawText(fb: Framebuffer, showCursor = true) {
    const pag = this.pagination();
    const W = this.textCols;
    for (let r = 0; r < this.textRows; r++) {
      const y = this.textTop + r;
      fb.fill(y, 0, fb.cols, 32, 0);
      const ri = this.topRow + r;
      if (ri >= pag.rows.length) {
        fb.set(y, fb.cols - 1, 0x5e, F_FLAG); // "^": past the end of the file
        continue;
      }
      const v = pag.rows[ri];
      if (v <= BREAK) {
        fb.fill(y, 0, W, 0x2d, F_DIM);
        fb.set(y, fb.cols - 1, 0x50, F_FLAG); // "P"
        continue;
      }
      const { cells, srcToCell } = this.rowCells(v);
      for (let x = 0; x < W; x++) {
        const c = cells[this.leftCol + x];
        if (!c) break;
        fb.set(y, x, c.glyph, c.flags);
      }
      fb.set(y, fb.cols - 1, this.flagChar(v, cells.length).charCodeAt(0), F_FLAG);
      if (showCursor && v === this.cursor.line) {
        const cx = srcToCell[Math.min(this.cursor.col, srcToCell.length - 1)] - this.leftCol;
        fb.setCursor(y, Math.max(0, Math.min(W - 1, cx)));
      }
    }
  }

  flagChar(i: number, width: number): string {
    const line = this.doc.line(i);
    if (!this.nondoc && line.text.startsWith(".") && !this.preview) return dotFlag(line.text);
    if (!this.blockHidden && this.blockB.set && this.blockB.line === i) return "B";
    if (!this.blockHidden && this.blockK.set && this.blockK.line === i) return "K";
    if (!this.nondoc && line.text.includes("\x0C")) return "F";
    if (width > this.leftCol + this.textCols) return "+";
    switch (line.end) {
      case "hard":
        return "<";
      case "cr":
        return "-";
      case "lf":
        return "J";
      default:
        return " ";
    }
  }

  // ---------------------------------------------------------------- the command loop

  async run(): Promise<SessionEnd> {
    this.app.view = this;
    this.app.cmd = "";
    while (!this.ended) {
      let key: Key | null = null;
      if (this.alignAt && !this.app.input.pending) {
        // Auto-align waits for a pause in typing.
        key = await this.app.input.nextWithin(timing.autoAlignPause);
        if (!key) {
          await this.autoAlignNow();
          continue;
        }
      }
      key ??= await this.app.input.next();
      const version = this.doc.version;
      try {
        await this.dispatch(key);
        await this.noteEdit(key, version);
      } catch (e) {
        if (e instanceof Interrupt) continue;
        await this.app.message(e instanceof Error ? e.message : String(e));
      }
      if (!this.app.input.pending) this.app.cmd = "";
    }
    this.dropAlign();
    return this.ended;
  }

  /** ^OA. */
  setAutoAlign(on: boolean) {
    this.autoAlign = on;
    if (!on) this.dropAlign();
  }

  private dropAlign() {
    if (this.alignAt) this.doc.unregisterAnchor(this.alignAt);
    this.alignAt = null;
  }

  /**
   * After a command: remember an edited line for auto-align, or align the
   * line edited before if the cursor has left it. Aligning commands, block
   * and file commands (^B ^QU ^K.. ^O..) don't count as edits.
   */
  private async noteEdit(key: Key, version: number) {
    const cmd = this.app.cmd;
    const edited = this.doc.version !== version && key.k !== "^B" && cmd !== "QU" && !/^[KO]/.test(cmd);
    if (this.alignAt) {
      const moved = this.cursor.line !== this.alignAt.line;
      // Typing that wraps onto the next line stays in the same paragraph: wait for the pause.
      const elsewhere = paragraphStart(this.doc, this.cursor.line) !== paragraphStart(this.doc, Math.min(this.alignAt.line, this.doc.lineCount - 1));
      if (edited ? elsewhere : moved) await this.autoAlignNow();
    }
    if (edited && this.autoAlign && !this.nondoc && !this.ended) {
      if (!this.alignAt) {
        this.alignAt = new Anchor("auto-align");
        this.doc.registerAnchor(this.alignAt);
      }
      this.alignAt.setTo({ line: this.cursor.line, col: 0 });
    }
  }

  /** Align the paragraph holding the edited line, keeping the cursor on the same character. */
  async autoAlignNow() {
    const at = this.alignAt;
    this.dropAlign();
    if (!at?.set || !this.autoAlign || this.nondoc || this.readOnly || this.marginRelease || !this.wordWrap) return;
    const line = Math.min(at.line, this.doc.lineCount - 1);
    if (this.doc.text(line).startsWith(".")) return;
    const start = paragraphStart(this.doc, line);
    const f = this.format(start);
    if (!f.alignWrap) return;
    const cur = new Anchor("auto-align-cursor");
    cur.setTo(this.cursor);
    this.doc.registerAnchor(cur);
    try {
      await alignParagraph(this.doc, start, f, { tempIndent: this.tempIndent }, null, this.justifyParity);
    } finally {
      this.doc.unregisterAnchor(cur);
    }
    this.cursor = this.doc.clampPos(cur);
  }

  /** Expand a function key (or a named special) into keys pushed to the front of the queue. */
  expandFkey(k: string): boolean {
    const def = this.app.settings.fkeys[k];
    if (def === undefined) return false;
    this.app.input.unshift(parseKeys(def).map((x) => ({ k: x, synthetic: true })));
    return true;
  }

  async dispatch(key: Key) {
    const k = key.k;
    if (/^[SCA]-F\d+$|^F\d+$/.test(k)) {
      if (!this.expandFkey(k)) this.app.beep();
      return;
    }
    // Commands end decimal-tab entry; Esc (shorthand, e.g. Esc = for the last math result) keeps it.
    if (k !== "^D" && k !== "^S" && k !== "Esc" && k.length > 1 && this.decimal) this.decimal = null;
    if (k.length === 1) return this.typeChar(k);
    if (k === "Tap") return this.tapAt(key.at);
    if (k === "PickFile") return;
    await command(this, key);
  }

  // ---------------------------------------------------------------- helpers used by commands

  setCursor(p: Pos) {
    this.cursor = this.doc.clampPos(p);
  }

  /** Remember the position for ^QP. */
  markPrev() {
    this.prevPos = { ...this.cursor };
  }

  /** Refuse an editing command on a protected file. Returns true if refused. */
  async refuseIfProtected(): Promise<boolean> {
    if (!this.readOnly) return false;
    await this.app.message("That document is protected.");
    return true;
  }

  textAt(line: number) {
    return this.doc.text(line);
  }

  /** Characters up to the current position in the unerase sense. */
  saveUnerase(text: string) {
    if (!text) return;
    this.unerase = text;
    this.columnUnerase = null;
  }

  /** Ask before a deletion too big for the unerase buffer. */
  async confirmBigDelete(len: number, block = false): Promise<boolean> {
    if (len <= this.app.settings.unerasePool) return true;
    const a = await this.app.ask(block ? "The block is too large to unerase later. Erase anyway (Y/N)?" : "Too large to unerase. Delete anyway (Y/N)?");
    return a === true;
  }

  // ---------------------------------------------------------------- typing

  async typeChar(ch: string) {
    if (await this.refuseIfProtected()) return;
    const doc = this.doc;
    const t = doc.text(this.cursor.line);
    if (this.decimal && this.decimal.line === this.cursor.line) {
      if (ch === "." || !this.insert) {
        this.decimal = null;
      } else {
        // Characters go in to the left of the decimal tab stop; the blank before them is used up.
        const s = this.decimal.start;
        if (s > 0 && (t[s - 1] === " " || t[s - 1] === SOFT_SPACE)) {
          doc.delete({ line: this.cursor.line, col: s - 1 }, { line: this.cursor.line, col: s });
          this.decimal.start = s - 1;
          this.cursor = doc.insert({ line: this.cursor.line, col: this.cursor.col - 1 }, ch);
          return;
        }
        this.decimal = null;
      }
    }
    if (this.insert || this.cursor.col >= t.length) {
      this.cursor = doc.insert(this.cursor, ch);
    } else {
      // Overtype (insert off) replaces the character under the cursor.
      const p = this.cursor;
      doc.delete(p, { line: p.line, col: p.col + 1 });
      this.cursor = doc.insert(p, ch);
    }
    if (this.nondoc) return;
    await this.afterTyping(ch);
  }

  /** Word wrap (or beep past the margin) after a character was typed. */
  async afterTyping(ch: string) {
    if (this.marginRelease) return;
    const line = this.cursor.line;
    const text = this.doc.text(line);
    if (text.startsWith(".")) return;
    const f = this.format(line);
    const pc = printColumns(text)[this.cursor.col];
    if (pc <= f.right) return;
    if (!this.wordWrap || !f.alignWrap) {
      if (ch !== " ") this.app.beep();
      return;
    }
    const p = wrapAtCursor(this.doc, this.cursor, f, this.tempIndent, this.justifyParity.flip);
    if (p) {
      this.justifyParity.flip = !this.justifyParity.flip;
      this.cursor = p;
    }
  }

  /** Soft-space indentation for a new line at the current margins. */
  indentFor(line: number, firstOfParagraph: boolean): string {
    if (this.nondoc) return "";
    const f = this.format(line);
    let col = this.tempIndent > 0 ? this.tempIndent : firstOfParagraph && f.para > 0 ? f.para : f.left;
    if (this.marginRelease) col = 1;
    return SOFT_SPACE.repeat(Math.max(0, col - 1));
  }

  /** Enter (^M). */
  async enter() {
    const doc = this.doc;
    if (!this.insert) {
      // Insert off: move to the beginning of the next line.
      if (this.cursor.line < doc.lineCount - 1) {
        this.setCursor({ line: this.cursor.line + 1, col: 0 });
        this.tempIndent = 0;
        return;
      }
    }
    if (await this.refuseIfProtected()) return;
    if (this.nondoc) {
      const t = doc.text(this.cursor.line);
      const lead = this.autoIndent ? (/^[ \t]*/.exec(t)?.[0] ?? "") : "";
      this.cursor = doc.insert(this.cursor, SEP_HARD + lead);
      return;
    }
    const f = this.format();
    this.tempIndent = 0;
    this.marginRelease = false;
    let s = SEP_HARD;
    for (let k = 1; k < f.spacing; k++) s += SEP_SOFT;
    const indent = this.indentFor(this.cursor.line, true);
    // Trailing soft spaces before the cursor are margin padding, not text.
    this.cursor = doc.insert(this.cursor, s + indent);
  }

  /** ^N: a hard return after the cursor; the cursor stays. */
  async splitLine() {
    if (await this.refuseIfProtected()) return;
    const p = { ...this.cursor };
    this.doc.insert(p, SEP_HARD);
    this.cursor = p;
  }

  async tab() {
    const doc = this.doc;
    const t = doc.text(this.cursor.line);
    if (this.nondoc) {
      if (await this.refuseIfProtected()) return;
      if (this.insert || this.cursor.col >= t.length) this.cursor = doc.insert(this.cursor, "\t");
      else {
        // Insert off: move to the next tab position.
        const pc = printColumns(t, true, this.tabWidth);
        const target = (Math.floor(pc[this.cursor.col] / this.tabWidth) + 1) * this.tabWidth;
        let c = this.cursor.col;
        while (c < t.length && pc[c] < target) c++;
        this.cursor = { line: this.cursor.line, col: c };
      }
      return;
    }
    const f = this.format();
    const pc = printColumns(t);
    const cur = pc[this.cursor.col] + 1; // 1-based
    const stop = nextTab(f, cur);
    if (!stop) return;
    if (!this.insert) {
      // Move past existing text to the tab column, padding with spaces at the end of the line.
      let c = this.cursor.col;
      while (c < t.length && pc[c] + 1 < stop.col) c++;
      this.cursor = { line: this.cursor.line, col: c };
      const have = pc[c] + 1;
      if (c >= t.length && have < stop.col) {
        if (await this.refuseIfProtected()) return;
        this.cursor = doc.insert(this.cursor, " ".repeat(stop.col - have));
      }
    } else {
      if (await this.refuseIfProtected()) return;
      this.cursor = doc.insert(this.cursor, " ".repeat(stop.col - cur));
    }
    if (stop.decimal && this.insert) this.decimal = { line: this.cursor.line, start: this.cursor.col };
  }

  // ---------------------------------------------------------------- deletion

  async deleteLeft() {
    if (await this.refuseIfProtected()) return;
    const p = this.cursor;
    if (p.col > 0) {
      let c = p.col - 1;
      while (c > 0 && this.isHiddenChar(p.line, c)) c--;
      this.doc.delete({ line: p.line, col: c }, p);
      this.cursor = { line: p.line, col: c };
    } else if (p.line > 0) {
      const prev = this.doc.text(p.line - 1).length;
      this.doc.delete({ line: p.line - 1, col: prev }, p);
      this.cursor = { line: p.line - 1, col: prev };
    }
  }

  async deleteChar() {
    if (await this.refuseIfProtected()) return;
    const p = this.cursor;
    const t = this.doc.text(p.line);
    if (p.col < t.length && this.notes.has(t[p.col])) {
      // A note goes with its reference; ^U brings both back.
      const e = this.notes.get(t[p.col])!;
      if (e.kind !== "paranum" && this.app.helpLevel >= 1) {
        const a = await this.app.ask(`Delete this ${e.kind === "index" ? "index entry" : e.kind} (Y/N)?`);
        if (a !== true) return;
      }
      this.saveUnerase(this.doc.delete(p, { line: p.line, col: p.col + 1 }));
      return;
    }
    if (p.col < t.length) this.doc.delete(p, { line: p.line, col: p.col + 1 });
    else if (p.line < this.doc.lineCount - 1) this.doc.delete(p, { line: p.line + 1, col: 0 });
  }

  /** ^T: delete a word (to the next blank or . , : ; ! ?), or the return at the end of a line. */
  async deleteWord() {
    if (await this.refuseIfProtected()) return;
    const p = this.cursor;
    const t = this.doc.text(p.line);
    const blank = (c: string) => c === " " || c === SOFT_SPACE || c === "\t";
    const punct = (c: string) => ".,:;!?".includes(c);
    if (p.col >= t.length) {
      if (p.line >= this.doc.lineCount - 1) return;
      this.saveUnerase(this.doc.delete(p, { line: p.line + 1, col: 0 }));
      return;
    }
    let j = p.col;
    if (blank(t[j])) while (j < t.length && blank(t[j])) j++;
    else if (punct(t[j])) {
      j++;
      while (j < t.length && blank(t[j])) j++;
    } else {
      while (j < t.length && !blank(t[j]) && !punct(t[j])) j++;
      while (j < t.length && blank(t[j])) j++;
    }
    this.saveUnerase(this.doc.delete(p, { line: p.line, col: j }));
  }

  /** ^Y: delete the line including its return. */
  async deleteLine() {
    if (await this.refuseIfProtected()) return;
    const l = this.cursor.line;
    const end = l < this.doc.lineCount - 1 ? { line: l + 1, col: 0 } : { line: l, col: this.doc.text(l).length };
    const len = this.doc.slice({ line: l, col: 0 }, end).length;
    if (!(await this.confirmBigDelete(len))) return;
    this.saveUnerase(this.doc.delete({ line: l, col: 0 }, end));
    this.cursor = { line: Math.min(l, this.doc.lineCount - 1), col: 0 };
  }

  async deleteRange(a: Pos, b: Pos) {
    if (comparePos(a, b) >= 0) return;
    const len = this.doc.slice(a, b).length;
    if (!(await this.confirmBigDelete(len))) return;
    this.saveUnerase(this.doc.delete(a, b));
    this.cursor = a;
  }

  async unerase_() {
    if (await this.refuseIfProtected()) return;
    if (this.columnUnerase) {
      // The last deletion was a column block: put the column back at the cursor.
      const p = { ...this.cursor };
      pasteColumn(this, this.columnUnerase, p.line, this.displayColOf(p));
      this.cursor = p;
      return;
    }
    if (this.unerase === null) return;
    const p = { ...this.cursor };
    this.doc.insert(p, this.unerase);
    this.cursor = p;
  }

  // ---------------------------------------------------------------- cursor movement

  left() {
    const p = this.cursor;
    if (p.col > 0) {
      let c = p.col - 1;
      while (c > 0 && this.isHiddenChar(p.line, c)) c--;
      this.cursor = { line: p.line, col: c };
    } else if (p.line > 0) this.cursor = { line: p.line - 1, col: this.doc.text(p.line - 1).length };
  }

  right() {
    const p = this.cursor;
    const len = this.doc.text(p.line).length;
    if (p.col < len) this.cursor = { line: p.line, col: this.skipHidden(p.line, p.col + 1, 1) };
    else if (p.line < this.doc.lineCount - 1) this.cursor = { line: p.line + 1, col: this.skipHidden(p.line + 1, 0, 1) };
  }

  /** Previous/next line that is visible (dot lines are hidden in preview). */
  visibleLine(from: number, dir: 1 | -1): number {
    let l = from + dir;
    while (l >= 0 && l < this.doc.lineCount) {
      if (!(this.preview && this.doc.text(l).startsWith("."))) return l;
      l += dir;
    }
    return -1;
  }

  vertical(dir: 1 | -1) {
    const l = this.visibleLine(this.cursor.line, dir);
    if (l < 0) return;
    const x = this.displayColOf(this.cursor);
    this.cursor = { line: l, col: this.colAtDisplay(l, x) };
  }

  wordLeft() {
    const blank = (c: string | undefined) => c === undefined || c === " " || c === SOFT_SPACE || c === "\t" || c.charCodeAt(0) < 0x20;
    let { line, col } = this.cursor;
    for (;;) {
      const t = this.doc.text(line);
      // Move left over blanks, then to the start of the word.
      let c = col;
      while (c > 0 && blank(t[c - 1])) c--;
      if (c === 0) {
        if (line === 0) {
          this.cursor = { line: 0, col: 0 };
          return;
        }
        line--;
        col = this.doc.text(line).length;
        if (col === 0) continue;
        const tt = this.doc.text(line);
        if (!blank(tt[col - 1])) {
          while (col > 0 && !blank(tt[col - 1])) col--;
          this.cursor = { line, col };
          return;
        }
        continue;
      }
      while (c > 0 && !blank(t[c - 1])) c--;
      this.cursor = { line, col: c };
      return;
    }
  }

  wordRight() {
    const blank = (c: string | undefined) => c === undefined || c === " " || c === SOFT_SPACE || c === "\t" || c.charCodeAt(0) < 0x20;
    let { line, col } = this.cursor;
    const t = this.doc.text(line);
    while (col < t.length && !blank(t[col])) col++;
    for (;;) {
      const tt = this.doc.text(line);
      while (col < tt.length && blank(tt[col])) col++;
      if (col < tt.length) {
        this.cursor = { line, col };
        return;
      }
      if (line >= this.doc.lineCount - 1) {
        this.cursor = { line, col: tt.length };
        return;
      }
      line++;
      col = 0;
    }
  }

  /** Line shown at a screen row of the text window (or null for page breaks / past the end). */
  /** A tap in the text area moves the cursor there. */
  tapAt(at: { row: number; col: number } | undefined) {
    if (!at) return;
    const r = at.row - this.textTop;
    if (r < 0 || r >= this.textRows) return;
    const line = this.lineAtRow(r) ?? this.doc.lineCount - 1;
    this.markPrev();
    this.setCursor({ line, col: this.colAtDisplay(line, this.leftCol + at.col) });
  }

  lineAtRow(r: number): number | null {
    const pag = this.pagination();
    const ri = this.topRow + r;
    if (ri < 0 || ri >= pag.rows.length) return null;
    const v = pag.rows[ri];
    return v <= BREAK ? BREAK - v : v;
  }

  /** ^R / ^C: scroll a screen; the cursor goes to column 1 on the same screen row. */
  screen(dir: 1 | -1) {
    const pag = this.pagination();
    const curRow = pag.rowOfLine[this.cursor.line] - this.topRow;
    const step = Math.max(1, this.textRows - 1);
    const maxTop = Math.max(0, pag.rows.length - 1);
    const newTop = Math.max(0, Math.min(maxTop, this.topRow + dir * step));
    if (newTop === this.topRow) {
      this.cursor = dir > 0 ? { line: this.doc.lineCount - 1, col: 0 } : { line: 0, col: 0 };
      return;
    }
    this.topRow = newTop;
    let r = Math.max(0, Math.min(this.textRows - 1, curRow));
    let l = this.lineAtRow(r);
    while (l === null && r > 0) l = this.lineAtRow(--r);
    this.cursor = { line: l ?? this.doc.lineCount - 1, col: 0 };
  }

  /** ^W / ^Z: scroll one line; the cursor moves with the text. */
  scrollLine(dir: 1 | -1) {
    const pag = this.pagination();
    const maxTop = Math.max(0, pag.rows.length - 1);
    const t = Math.max(0, Math.min(maxTop, this.topRow + dir));
    if (t === this.topRow) return;
    this.topRow = t;
    const row = pag.rowOfLine[this.cursor.line] - this.topRow;
    if (row < 0) {
      const l = this.lineAtRow(0) ?? 0;
      this.cursor = { line: l, col: 0 };
    } else if (row >= this.textRows) {
      const l = this.lineAtRow(this.textRows - 1) ?? this.doc.lineCount - 1;
      this.cursor = { line: l, col: 0 };
    }
  }

  // ---------------------------------------------------------------- prefix menus

  /**
   * Read the second key of a ^K ^O ^P ^Q command. At help levels 2-3 the
   * menu appears if the key doesn't come within the menu delay. Space or
   * Esc cancels (returns null).
   */
  async prefix(letter: "K" | "O" | "P" | "Q" | "ON"): Promise<Key | null> {
    this.app.cmd = letter;
    const input = this.app.input;
    let key: Key | null;
    if (this.app.helpLevel >= 2) {
      key = await input.nextWithin(this.app.settings.menuDelay);
      if (!key) {
        this.prefixPanel = this.menuPanel(letter);
        try {
          key = await input.next();
        } finally {
          this.prefixPanel = null;
        }
      }
    } else key = await input.next();
    if (key.k === " " || key.k === "Esc") {
      this.app.cmd = "";
      return null;
    }
    return key;
  }

  menuPanel(letter: string): Panel | null {
    switch (letter) {
      case "K":
        return new BoxPanel("BLOCK & SAVE MENU", () => this.blockMenuRows());
      case "O":
        if (this.nondoc) return null;
        return new BoxPanel("ONSCREEN FORMAT MENU", () => this.onscreenMenuRows());
      case "P":
        return new BoxPanel("PRINT CONTROLS MENU", () => PRINT_MENU);
      case "Q":
        return new BoxPanel("QUICK MENU", () => QUICK_MENU);
      case "ON":
        return new BoxPanel("NOTES MENU", () => NOTES_MENU);
    }
    return null;
  }

  blockMenuRows(): string[] {
    const flip = (a: string, b: string, cond: boolean) => (r: string) => (cond ? r.replace(a, b) : r);
    return BLOCK_MENU.map(flip("turn disp on ", "turn disp off", this.blockShown()))
      .map(flip("turn column mode on ", "turn column mode off", this.columnMode))
      .map(flip("turn column replace on ", "turn column replace off", this.columnReplace));
  }

  onscreenMenuRows(): string[] {
    const f = this.format();
    const rows = [...ONSCREEN_MENU];
    const flip = (i: number, a: string, b: string, cond: boolean) => {
      if (cond) rows[i] = rows[i].replace(a, b.padEnd(a.length));
    };
    flip(1, "turn word wrap off", "turn word wrap on", !this.wordWrap);
    flip(2, "turn right justify off", "turn right justify on", !f.justify);
    flip(1, "turn print controls off", "turn print controls on", !this.showControls);
    flip(2, "turn hyphen help on", "turn hyphen help off", this.hyphenHelp);
    flip(3, "turn preview on", "turn preview off", this.preview);
    flip(4, "turn ruler off", "turn ruler on", !this.ruler);
    flip(7, "turn auto-align off", "turn auto-align on", !this.autoAlign);
    return rows;
  }

  // ---------------------------------------------------------------- aligning

  /** Hyphen help: let the user place a hyphen in the word at the margin. */
  async hyphenDecide(req: HyphenRequest): Promise<number | null | "cancel"> {
    const app = this.app;
    const save = { ...this.cursor };
    const wordStart = req.wordPos;
    let n = req.maxSplit;
    const posFor = (count: number) => {
      let seen = 0;
      const t = this.doc.text(wordStart.line);
      let c = wordStart.col;
      while (c < t.length && seen < count) {
        if (t.charCodeAt(c) >= 0x20) seen++;
        c++;
      }
      return { line: wordStart.line, col: c };
    };
    const panel: Panel = {
      height: () => (app.helpLevel >= 2 ? 3 : 1),
      draw: (fb, row) => {
        const lines =
          app.helpLevel >= 2
            ? [
                "To hyphenate, move the cursor with {^S} and {^D} to where the hyphen should go and type {-}.",
                "{^B} don't hyphenate this word        {^U} turn hyphen help off for this paragraph",
                "",
              ]
            : ["Hyphen help: {-} hyphenate  {^B} skip  {^U} stop"];
        lines.forEach((l, i) => {
          fb.fill(row + i, 0, fb.cols, 32, 0);
          fb.rich(row + i, 0, l, 0, F_BRIGHT);
        });
      },
    };
    try {
      return await app.withPanel(panel, async () => {
        for (;;) {
          this.cursor = posFor(n);
          const k = (await app.input.next()).k;
          if (k === "-") return n;
          if (k === "^B") return null;
          if (k === "^U") return "cancel";
          if (k === "^S" && n > 1) n--;
          else if (k === "^D" && n < req.maxSplit) n++;
          else app.beep();
        }
      });
    } finally {
      this.cursor = save;
    }
  }

  /** ^B: align from the cursor line to the end of the paragraph. */
  async alignFromCursor(): Promise<boolean> {
    if (await this.refuseIfProtected()) return false;
    if (this.nondoc) {
      // Nondocuments: ^B clears the 8th bit of the line (text is already 7-bit here).
      return true;
    }
    let start = this.cursor.line;
    // Skip blank spacing lines and dot commands.
    while (start < this.doc.lineCount - 1 && (this.doc.text(start).split(SOFT_SPACE).join("") === "" || this.doc.text(start).startsWith("."))) {
      if (this.doc.line(start).end !== "soft" && this.doc.text(start).split(SOFT_SPACE).join("") === "" && !this.doc.text(start).startsWith(".")) break;
      start++;
    }
    const f = this.format(start);
    if (!f.alignWrap) {
      const { e } = paragraphRange(this.doc, start);
      this.cursor = { line: Math.min(e + 1, this.doc.lineCount - 1), col: 0 };
      return true;
    }
    const res = await alignParagraph(this.doc, start, f, { tempIndent: this.tempIndent }, this.hyphenHelp ? (r) => this.hyphenDecide(r) : null, this.justifyParity);
    this.tempIndent = 0;
    const next = Math.min(res.nextLine, this.doc.lineCount - 1);
    this.cursor = { line: next, col: 0 };
    if (res.nextLine >= this.doc.lineCount) this.cursor = { line: this.doc.lineCount - 1, col: this.doc.text(this.doc.lineCount - 1).length };
    return !res.cancelled;
  }

  /** Text of the marked block as flat text. */
  blockText(): string {
    return this.doc.slice(this.blockB, this.blockK);
  }

  setSoftEnd(line: number) {
    this.doc.setLineEnd(line, "soft");
  }

  /** Insert a ^P print control (or line end) at the cursor. */
  async insertControl(letter: string) {
    if (await this.refuseIfProtected()) return;
    if (letter === "M") {
      this.cursor = this.doc.insert(this.cursor, SEP_CR);
      return;
    }
    if (letter === "J" && !this.nondoc) {
      this.cursor = this.doc.insert(this.cursor, SEP_LF);
      return;
    }
    const code = letter === "@" ? 0 : letter === "6" ? 0x1e : letter === "-" ? 0x1f : letter.charCodeAt(0) - 64;
    if (code < 0 || code >= 32) {
      this.app.beep();
      return;
    }
    if (!this.nondoc && (code === 0x1e || code === 0x1f)) {
      this.app.beep();
      return;
    }
    this.cursor = this.doc.insert(this.cursor, String.fromCharCode(code));
  }

  /** Where the screen cursor is on the text window, for commands like ^QE. */
  firstScreenLine(): number {
    for (let r = 0; r < this.textRows; r++) {
      const l = this.lineAtRow(r);
      if (l !== null && this.pagination().rows[this.topRow + r] >= 0) return l;
    }
    return this.cursor.line;
  }

  lastScreenLine(): number {
    for (let r = this.textRows - 1; r >= 0; r--) {
      const l = this.lineAtRow(r);
      if (l !== null && this.pagination().rows[this.topRow + r] >= 0) return l;
    }
    return this.cursor.line;
  }

  get centerPadding() {
    return centerPad(this.app.fb.cols);
  }
}
