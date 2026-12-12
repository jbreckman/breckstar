/**
 * The print formatter: turns document lines into physical printed pages
 * (manual §8: page layout, headers/footers, print controls, .FI chaining and
 * nesting, merge printing).
 *
 * Page model (defaults .PL 66 .MT 3 .MB 8 .HM 2 .FM 2 .LH 8 .PO 8):
 *   - text lines per page = ceil((PL − MT − MB) × 8 / LH);
 *   - the last header line prints HM lines above the first text line, earlier
 *     header lines stack above it (line 1 by default);
 *   - the first footer line prints FM lines below the last text line of a full
 *     page (line 61 by default); with no footer defined the page number prints
 *     there at column .PC (28);
 *   - every printed line, headers and footers included, is preceded by .PO
 *     blanks.
 * With a line height other than 8 the whole page is expressed in lines of that
 * height (PPage.lineHeight): the margins (always measured in 1/6 inch) are
 * converted to the nearest whole number of such lines. The line height in
 * effect when a page starts applies to the whole page.
 */
import { alignParagraph } from "../core/align";
import { Doc, Line, LineEnd } from "../core/doc";
import { applyDot, cloneFormat, defaultFormat, dotLines, dotNumber, dotWidth, onOff, parseDot } from "../core/format";
import { evaluate, formatResult } from "../core/mathexpr";
import { HFLine, expandPageNumber, parseHF, rawAfterCode, spaces, textToCells } from "./cells";
import {
  DataReader,
  PH_LINE,
  PH_PAGE,
  SubstContext,
  evalCondition,
  formatDate,
  formatTime,
  omitRefOnLine,
  parseAV,
  parseAssign,
  parseDF,
  parseFI,
  substitute,
  varKey,
} from "./merge";
import { pageSelected } from "./pages";
import type { PCell, PLine, PPage, PrintEnv, PrintOptions } from "./types";
import { A_SUPER } from "../core/measure";
import { defaultNoteStyle, isNote, noteLabel, parseNoteStyle, type Embedded, type Note, type NoteKind, type NoteStyle } from "../core/notes";
import { DEFAULT_PARA_STYLE, formatParaNumber, nextAtLevel, parseParaDot } from "../core/paranum";

/** Observers used by the index and table-of-contents builders. */
export interface FormatHooks {
  /** Every dot command executed, with the number of the page the next text line will print on. */
  onDot?(code: string, text: string, page: number): void;
  /** Every body text line placed on a page (after merge substitution). */
  onText?(text: string, page: number): void;
  /** An index entry made with ^ONI. */
  onIndexEntry?(entry: string, page: number): void;
}

export interface FormatterOptions {
  nondocument: boolean;
  merge: boolean;
  hooks?: FormatHooks;
  /** WordStar 5 notes and paragraph numbers in the document, by placeholder character. */
  embedded?: ReadonlyMap<string, Embedded>;
}

/** Line numbering (.L#). */
interface LineNumbering {
  continuous: boolean;
  spacing: number;
  column: number;
}

/** .FI nesting limit: the document plus 8 nested files. */
const MAX_FRAMES = 9;
/** Guard against endless .GO top loops. */
const MAX_STEPS = 2_000_000;

interface Cond {
  parentActive: boolean;
  cond: boolean;
  inElse: boolean;
}

/** A file being printed (the document, or one inserted with .FI). */
interface Frame {
  lines: Line[];
  idx: number;
  /** Data file opened by .DF in this file (this file repeats per record). */
  data: DataReader | null;
  dataTried: boolean;
  dataDone: boolean;
  /** Data was read during the current pass. */
  consumed: boolean;
  repeatLeft: number;
  rpSeen: boolean;
  cond: Cond[];
}

interface PageBuild {
  number: number;
  body: PLine[];
  /** Text lines used (overprinted lines don't advance). */
  used: number;
  cap: number;
  topLines: number;
  hmLines: number;
  total: number;
  lh: number;
  po: number;
  headers: (HFLine | null)[];
  /** Footnote lines (separator included) waiting for the bottom of the page. */
  foot: PLine[];
}

function newFrame(lines: Line[]): Frame {
  return { lines, idx: 0, data: null, dataTried: false, dataDone: false, consumed: false, repeatLeft: 0, rpSeen: false, cond: [] };
}

function condActive(f: Frame): boolean {
  const c = f.cond[f.cond.length - 1];
  if (!c) return true;
  return c.parentActive && (c.inElse ? !c.cond : c.cond);
}

/** Has something that prints (not just print controls and blanks). */
function hasPrintable(s: string): boolean {
  return /[^\x00-\x1F \uE0A0\uE100-\uF8FF]/.test(s);
}

export class PrintFormatter {
  readonly pages: PPage[] = [];
  cancelled = false;
  private stack: Frame[] = [];
  private page: PageBuild | null = null;
  /** Number of the current page, or of the next page when none is started. */
  private pageNo = 1;
  private pl = 66;
  private mt = 3;
  private mb = 8;
  private hm = 2;
  private fm = 2;
  private lh = 8;
  private po = 8;
  private poOdd = 8;
  private poEven = 8;
  private pc = 28;
  private pageNumbers = true;
  private headers: (HFLine | null)[] = [null, null, null];
  private footers: (HFLine | null)[] = [null, null, null];
  private ul = false;
  private pf: "on" | "off" | "dis" = "dis";
  private fmt = defaultFormat();
  private attr = { attr: 0 };
  private vars = new Map<string, string>();
  /** After ^PJ (line feed only): column where the next line starts. */
  private lfCarry = -1;
  // Release 5 notes: numbering (.F# .E#), conversion (.CV), endnotes held for .PE.
  private fStyle: NoteStyle = defaultNoteStyle();
  private eStyle: NoteStyle = defaultNoteStyle();
  private fCount = 0;
  private eCount = 0;
  private convert = new Map<NoteKind, NoteKind>();
  private endnotes: { ref: string; note: Note }[] = [];
  /** Footnote lines that didn't fit at the bottom of the last page. */
  private footCarry: PLine[] = [];
  private paraPrev: number[] = [];
  private paraStyle = DEFAULT_PARA_STYLE;
  private lineNumbers: LineNumbering | null = null;
  private lineNumbersNext: LineNumbering | null | undefined = undefined;
  private lineCount = 0;
  private steps = 0;

  constructor(
    private env: PrintEnv,
    private opts: FormatterOptions,
  ) {
    if (opts.nondocument) this.pageNumbers = false;
  }

  /** Page number of the current (or next) page. */
  get currentPage(): number {
    return this.page ? this.page.number : this.pageNo;
  }

  async run(lines: Line[]): Promise<void> {
    this.stack.push(newFrame(lines));
    while (this.stack.length && !this.cancelled) {
      if (++this.steps > MAX_STEPS) break;
      if (this.steps % 64 === 0 && this.env.isCancelled()) {
        this.cancelled = true;
        break;
      }
      const f = this.stack[this.stack.length - 1];
      if (f.idx >= f.lines.length) {
        this.endFrame(f);
        continue;
      }
      const line = f.lines[f.idx];
      // The empty line after the file's last return is not a printed line.
      if (f.idx === f.lines.length - 1 && line.text === "") {
        f.idx++;
        continue;
      }
      if (this.opts.nondocument) {
        f.idx++;
        this.emitText(line.text, line.end);
        continue;
      }
      if (line.text.startsWith(".")) {
        f.idx++;
        await this.dot(line.text, f);
        continue;
      }
      if (!condActive(f)) {
        f.idx++;
        continue;
      }
      if (this.opts.merge) await this.mergeParagraph(f);
      else {
        f.idx++;
        this.emitText(line.text, line.end);
      }
    }
    if (this.env.isCancelled()) this.cancelled = true;
    if (this.cancelled) return;
    // Endnotes print after the text; footnotes that didn't fit get a page of their own.
    this.printEndnotes();
    if (this.page) this.finishPage(false);
    while (this.footCarry.length && !this.cancelled) {
      this.startPage();
      const p = this.page!;
      const take = this.footCarry.splice(0, p.cap);
      p.body.push(...take);
      p.used = take.length;
      this.finishPage(false);
    }
  }

  // -------------------------------------------------------------------------
  // Files, repetition and data

  private endFrame(f: Frame) {
    if (f.data && !f.dataDone && f.consumed && !f.data.atEnd) {
      // Merge: the file holding .DF prints again for the next record.
      this.restart(f);
      return;
    }
    if (!f.data && f.repeatLeft > 0) {
      f.repeatLeft--;
      this.restart(f);
      return;
    }
    this.stack.pop();
  }

  private restart(f: Frame) {
    f.idx = 0;
    f.cond = [];
    f.consumed = false;
  }

  private async insertFile(arg: string) {
    const name = parseFI(arg);
    if (!name || this.stack.length >= MAX_FRAMES) return;
    const lines = await this.env.readDocument(name);
    if (!lines) {
      this.env.message(`Can't find that file. ${name}`, false);
      return;
    }
    this.stack.push(newFrame(lines));
  }

  /** The data ran out at .RV: stop printing the file that holds .DF. */
  private endOfData(owner: Frame) {
    owner.dataDone = true;
    owner.idx = owner.lines.length;
    while (this.stack.length && this.stack[this.stack.length - 1] !== owner) this.stack.pop();
  }

  // -------------------------------------------------------------------------
  // Variables

  private date = () => this.env.now();

  /** Context for body text: &#& and &_& become placeholders resolved when the line is placed. */
  private bodyCtx: SubstContext = {
    vars: this.vars,
    predefined: (n) => (n === "#" ? PH_PAGE : n === "_" ? PH_LINE : this.predefinedNow(n)),
  };

  /** Context for dot commands and headers: everything resolved now. */
  private nowCtx: SubstContext = {
    vars: this.vars,
    predefined: (n) => {
      if (n === "#") return String(this.currentPage);
      if (n === "_") return String(this.page ? this.page.topLines + this.page.used + 1 : this.topLinesNow() + 1);
      return this.predefinedNow(n);
    },
  };

  private predefinedNow(n: string): string | null {
    if (n === "@") return formatDate(this.date());
    if (n === "!") return formatTime(this.date());
    return null;
  }

  private topLinesNow(): number {
    return this.lh === 8 ? this.mt : Math.round((this.mt * 8) / this.lh);
  }

  private sub(s: string): string {
    return this.opts.merge ? substitute(s, this.nowCtx).text : s;
  }

  // -------------------------------------------------------------------------
  // Dot commands

  private async dot(text: string, f: Frame) {
    const d = parseDot(text);
    if (!d) return;
    const code = d.code;
    const merge = this.opts.merge;
    if (merge && (code === "IF" || code === "EL" || code === "EI")) {
      this.conditional(code, rawAfterCode(text), f);
      return;
    }
    if (merge && !condActive(f)) return;
    this.opts.hooks?.onDot?.(code, text, this.currentPage);
    const raw = rawAfterCode(text).replace(/^[ \uE0A0]+/, "");
    const arg = this.sub(d.arg);
    const n = () => dotNumber(arg);
    switch (code) {
      case "F#":
        this.fStyle = parseNoteStyle(arg, this.fStyle);
        this.fCount = 0;
        break;
      case "E#":
        this.eStyle = parseNoteStyle(arg, this.eStyle);
        this.eCount = 0;
        break;
      case "CV": {
        const m = /^([fecak])\s*>\s*([fecak])/i.exec(arg.trim());
        const K: Record<string, NoteKind> = { f: "footnote", e: "endnote", c: "comment", a: "annotation" };
        if (m && K[m[1].toLowerCase()] && K[m[2].toLowerCase()]) this.convert.set(K[m[1].toLowerCase()], K[m[2].toLowerCase()]);
        break;
      }
      case "PE":
        this.printEndnotes();
        break;
      case "P#": {
        const d = parseParaDot(arg);
        if (d.style) this.paraStyle = d.style;
        if (d.start) {
          this.paraPrev = d.start.slice();
          this.paraPrev[this.paraPrev.length - 1]--;
        }
        break;
      }
      case "L#": {
        // .L# [p|d][1|2][,column]: off with 0 or nothing; a change takes effect on the next page.
        const m = /^\s*([pd])?\s*([0-9])?\s*(?:,\s*(\d+))?/i.exec(arg) ?? [];
        const spacing = Number(m[2] ?? 0);
        const ln: LineNumbering | null = spacing > 0 ? { continuous: (m[1] ?? "p").toLowerCase() === "d", spacing, column: m[3] ? Number(m[3]) : 3 } : null;
        if (this.page && this.page.used > 0) this.lineNumbersNext = ln;
        else {
          this.lineNumbers = ln;
          this.lineCount = 0;
        }
        break;
      }
      case "PA":
        if (this.page) this.finishPage(false);
        break;
      case "CP": {
        const v = n();
        if (this.page && v !== null && this.page.cap - this.page.used < v) this.finishPage(false);
        break;
      }
      case "PL": {
        const v = dotLines(arg);
        if (v !== null && v > 0) this.pl = v;
        break;
      }
      case "MT":
      case "MB":
      case "HM":
      case "FM": {
        const v = dotLines(arg) ?? 0;
        if (v < 0) break;
        if (code === "MT") this.mt = v;
        else if (code === "MB") this.mb = v;
        else if (code === "HM") this.hm = v;
        else this.fm = v;
        break;
      }
      case "PO": {
        // .POE / .POO: the offset of even or odd pages only (Release 5).
        const side = /^[eo](?![a-z])/i.exec(arg)?.[0].toLowerCase();
        const v = dotWidth(side ? arg.slice(1) : arg) ?? 0;
        if (v < 0) break;
        if (side !== "o") this.poEven = Math.min(v, 255);
        if (side !== "e") this.poOdd = Math.min(v, 255);
        if (!side) this.po = Math.min(v, 255);
        break;
      }
      case "LH": {
        const v = n();
        if (v !== null && v >= 1 && v <= 255) this.lh = v;
        break;
      }
      case "PC": {
        const v = n();
        if (v !== null && v >= 1) this.pc = v;
        break;
      }
      case "PN": {
        // .pn n restarts the numbers at n; either way page numbers print
        // (a bare .pn at the top of a script is how they are turned on).
        const v = n();
        if (v !== null) {
          if (this.page) this.page.number = v;
          this.pageNo = v;
        }
        this.pageNumbers = true;
        break;
      }
      case "OP":
        this.pageNumbers = false;
        break;
      case "PG":
        this.pageNumbers = true;
        break;
      case "HE":
      case "H1":
      case "H2":
      case "H3":
        this.headers[code === "HE" ? 0 : Number(code[1]) - 1] = parseHF(rawAfterCode(text));
        break;
      case "FO":
      case "F1":
      case "F2":
      case "F3":
        this.footers[code === "FO" ? 0 : Number(code[1]) - 1] = parseHF(rawAfterCode(text));
        break;
      case "LM":
      case "RM":
      case "PM":
      case "LS":
      case "OJ":
      case "RR":
      case "AW":
        applyDot(this.fmt, d, text);
        break;
      case "UL": {
        const v = onOff(arg);
        if (v !== null) this.ul = v;
        break;
      }
      case "PF": {
        const a = arg.trim().toUpperCase();
        if (a.startsWith("DIS") || a.startsWith("D")) this.pf = "dis";
        else {
          const v = onOff(a);
          if (v !== null) this.pf = v ? "on" : "off";
        }
        break;
      }
      case "FI":
        await this.insertFile(arg);
        break;
      case "DM":
        this.env.message(this.sub(raw), false);
        break;
      case "CS":
        this.env.message(this.sub(raw), true);
        break;
      case "RP": {
        const v = n();
        if (!f.rpSeen && v !== null && v > 1) f.repeatLeft = v - 1;
        f.rpSeen = true;
        break;
      }
      default:
        if (merge) await this.mergeDot(code, raw, arg, f);
        break;
    }
  }

  private conditional(code: string, raw: string, f: Frame) {
    if (code === "IF") {
      const parentActive = condActive(f);
      const cond = parentActive ? evalCondition(raw, (s) => substitute(s, this.nowCtx).text) : false;
      f.cond.push({ parentActive, cond, inElse: false });
    } else if (code === "EL") {
      const top = f.cond[f.cond.length - 1];
      if (top) top.inElse = true;
    } else f.cond.pop();
  }

  private async mergeDot(code: string, raw: string, arg: string, f: Frame) {
    switch (code) {
      case "DF": {
        if (f.dataTried) break;
        f.dataTried = true;
        const { file, sep } = parseDF(arg);
        const data = file ? await this.env.readData(file) : null;
        if (!data) this.env.message(`Can't find that file. ${file}`, false);
        else f.data = new DataReader(data, sep);
        break;
      }
      case "RV": {
        let owner: Frame | null = null;
        for (let i = this.stack.length - 1; i >= 0; i--)
          if (this.stack[i].data) {
            owner = this.stack[i];
            break;
          }
        if (!owner || !owner.data) break;
        if (owner.data.atEnd) {
          this.endOfData(owner);
          break;
        }
        for (const name of raw.split(",")) {
          if (!name.trim()) continue;
          this.vars.set(varKey(name), owner.data.next() ?? "");
        }
        owner.consumed = true;
        break;
      }
      case "AV": {
        const av = parseAV(raw);
        if (!av) break;
        const ans = await this.env.ask(this.sub(av.prompt));
        if (ans === null) {
          this.cancelled = true;
          break;
        }
        this.vars.set(varKey(av.name), ans.slice(0, 80));
        break;
      }
      case "SV": {
        const a = parseAssign(raw);
        if (a) this.vars.set(varKey(a.name), this.sub(a.value));
        break;
      }
      case "MA": {
        const a = parseAssign(raw);
        if (!a) break;
        try {
          this.vars.set(varKey(a.name), formatResult(evaluate(this.sub(a.value))));
        } catch {
          this.env.message("Can't understand equation.", false);
        }
        break;
      }
      case "GO": {
        const a = arg.trim().toUpperCase();
        if (a.startsWith("T")) {
          f.idx = 0;
          f.cond = [];
        } else if (a.startsWith("B")) f.idx = f.lines.length;
        break;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Text

  /** Merge printing: a paragraph at a time, so it can be reformatted (.PF). */
  private async mergeParagraph(f: Frame) {
    const start = f.idx;
    let e = start;
    while (e < f.lines.length - 1 && f.lines[e].end === "soft" && !f.lines[e + 1].text.startsWith(".")) e++;
    f.idx = e + 1;
    const out: Line[] = [];
    let firstIns = -1;
    for (let i = start; i <= e; i++) {
      const l = f.lines[i];
      if (i === f.lines.length - 1 && l.text === "") continue;
      const r = substitute(l.text, this.bodyCtx);
      if (omitRefOnLine(l.text) && !/[^\s\uE0A0\x00-\x1F]/.test(r.text)) continue;
      if (r.inserted && firstIns < 0) firstIns = out.length;
      out.push({ text: r.text, end: l.end });
    }
    let lines = out;
    if (this.pf !== "off" && this.fmt.alignWrap && out.some((l) => hasPrintable(l.text))) {
      const from = this.pf === "on" ? 0 : firstIns;
      if (from >= 0) lines = await this.reformat(out, from);
    }
    for (const l of lines) {
      if (this.cancelled) return;
      this.emitText(l.text, l.end);
    }
  }

  /** Print-time reformatting with the dot-command margins, from line `from` of the paragraph. */
  private async reformat(lines: Line[], from: number): Promise<Line[]> {
    const pre = from > 0 ? [{ ...lines[from - 1], end: "soft" as LineEnd }] : [];
    const body = lines.slice(from).map((l) => ({ ...l }));
    const lastEnd = body[body.length - 1].end;
    body[body.length - 1].end = "hard";
    const doc = Doc.fromLines([...pre, ...body, { text: "", end: "eof" }]);
    await alignParagraph(doc, pre.length, cloneFormat(this.fmt), { tempIndent: 0 }, null);
    const result = doc.lines.slice(pre.length, doc.lines.length - 1).map((l) => ({ ...l }));
    if (result.length) result[result.length - 1].end = lastEnd;
    return [...lines.slice(0, from), ...result];
  }

  /** Print one line of text (a ^PL inside it ends the page). */
  private emitText(text: string, end: LineEnd) {
    const parts = text.split("\x0C");
    for (let k = 0; k < parts.length; k++) {
      if (k > 0) {
        if (!this.page) this.startPage();
        this.finishPage(true);
      }
      const part = parts[k];
      if (parts.length > 1 && !hasPrintable(part)) {
        textToCells(part, this.attr, { softEnd: false, underlineSpaces: this.ul }); // toggles only
        continue;
      }
      this.emitLine(part, k === parts.length - 1 ? end : "hard");
    }
  }

  private emitLine(text: string, end: LineEnd) {
    if (!this.page) this.startPage();
    const page = this.page!;
    const lineNo = page.topLines + page.used + 1;
    const t = text.split(PH_PAGE).join(String(page.number)).split(PH_LINE).join(String(lineNo));
    this.opts.hooks?.onText?.(t, page.number);
    const cells = textToCells(t, this.attr, { softEnd: end === "soft", underlineSpaces: this.ul, embedded: (ch, attr) => this.embeddedCells(ch, attr) });
    let row: PCell[] = [];
    if (this.lfCarry >= 0) row = cells.length ? [...spaces(this.lfCarry), ...cells] : [];
    else if (cells.length) row = [...spaces(this.po), ...cells];
    this.lfCarry = end === "lf" ? Math.max(row.length, this.po) : -1;
    const advances = end !== "cr";
    if (advances && this.lineNumbers) row = this.numberLine(row);
    const pl: PLine = { cells: row };
    if (!advances) pl.overprint = true;
    page.body.push(pl);
    if (advances) page.used++;
    if (page.used >= this.bodyCap(page)) this.finishPage(false);
  }

  /** Text lines the page has room for once its footnotes are placed (at least 3). */
  private bodyCap(p: PageBuild): number {
    return Math.max(Math.min(3, p.cap), p.cap - p.foot.length);
  }

  /** .L#: the line's number in the margin, ending `column` columns left of the text. */
  private numberLine(row: PCell[]): PCell[] {
    const ln = this.lineNumbers!;
    const n = ++this.lineCount;
    if ((n - 1) % ln.spacing !== 0) return row;
    const digits = String(n);
    let out = row.length ? row.slice() : spaces(this.po);
    let end = this.po - ln.column;
    if (end - digits.length + 1 < 0) {
      // Not enough page offset: move the line right.
      const shift = digits.length - 1 - end;
      out = [...spaces(shift), ...out];
      end += shift;
    }
    [...digits].forEach((ch, i) => (out[end - digits.length + 1 + i] = { ch, attr: 0 }));
    return out;
  }

  /**
   * What a note or paragraph number prints in the text: footnote and
   * endnote references are numbered in order and print superscript (the
   * note itself goes to the bottom of the page or the endnotes);
   * comments and index entries print nothing.
   */
  private embeddedCells(ch: string, attr: number): PCell[] | null {
    const e = this.opts.embedded?.get(ch);
    if (!e) return null;
    if (e.kind === "paranum") {
      this.paraPrev = nextAtLevel(this.paraPrev, Math.max(1, Math.min(8, e.level)));
      return [...formatParaNumber(this.paraPrev, this.paraStyle)].map((c) => ({ ch: c, attr }));
    }
    if (!isNote(e)) return null;
    if (e.kind === "index") {
      this.opts.hooks?.onIndexEntry?.(e.lines.map((l) => l.text).join(" ").trim(), this.currentPage);
      return null;
    }
    const kind = this.convert.get(e.kind) ?? e.kind;
    let ref: string;
    if (kind === "footnote") ref = noteLabel(this.fStyle.style, this.fStyle.start + this.fCount++);
    else if (kind === "endnote") ref = noteLabel(this.eStyle.style, this.eStyle.start + this.eCount++);
    else if (kind === "annotation") ref = e.mark;
    else return null; // comments don't print
    if (kind === "endnote") this.endnotes.push({ ref, note: e });
    else this.addFootnote(ref, e);
    return [...ref].map((c) => ({ ch: c, attr: (attr | A_SUPER) & ~0 }));
  }

  /** A note's printed lines: its reference (superscript), then its text. */
  private noteLines(ref: string, note: Note): PLine[] {
    const out: PLine[] = [];
    const st = { attr: 0 };
    let first = true;
    for (const l of note.lines) {
      if (l.text.startsWith(".")) continue;
      let cells = textToCells(l.text, st, { softEnd: l.end === "soft", underlineSpaces: this.ul });
      if (first) {
        cells = [...[...ref].map((c) => ({ ch: c, attr: A_SUPER })), ...(ref ? [{ ch: " ", attr: 0 }] : []), ...cells];
        first = false;
      }
      out.push({ cells: cells.length ? [...spaces(this.po), ...cells] : [] });
    }
    while (out.length > 1 && !out[out.length - 1].cells.length) out.pop();
    return out;
  }

  private separator(): PLine {
    return { cells: [...spaces(this.po), ...[..."-".repeat(20)].map((c) => ({ ch: c, attr: 0 }))] };
  }

  private addFootnote(ref: string, note: Note) {
    if (!this.page) this.startPage();
    const p = this.page!;
    if (!p.foot.length) p.foot.push(this.separator());
    else p.foot.push({ cells: [] });
    p.foot.push(...this.noteLines(ref, note));
  }

  /** .PE and the end of the document: the endnotes so far, in the text. */
  private printEndnotes() {
    const list = this.endnotes;
    this.endnotes = [];
    list.forEach(({ ref, note }, i) => {
      if (i > 0) this.pushBody({ cells: [] });
      for (const l of this.noteLines(ref, note)) this.pushBody(l);
    });
  }

  private pushBody(l: PLine) {
    if (!this.page) this.startPage();
    const p = this.page!;
    p.body.push(l);
    p.used++;
    if (p.used >= this.bodyCap(p)) this.finishPage(false);
  }

  // -------------------------------------------------------------------------
  // Pages

  private startPage() {
    // .POE / .POO: odd and even pages may have different offsets.
    this.po = this.pageNo % 2 ? this.poOdd : this.poEven;
    const lh = this.lh;
    const conv = (n: number) => (lh === 8 ? n : Math.round((n * 8) / lh));
    const cap = Math.max(1, Math.ceil(((this.pl - this.mt - this.mb) * 8) / lh));
    const topLines = conv(this.mt);
    this.page = {
      number: this.pageNo,
      body: [],
      used: 0,
      cap,
      topLines,
      hmLines: conv(this.hm),
      total: Math.max(topLines + cap, conv(this.pl)),
      lh,
      po: this.po,
      headers: this.opts.nondocument ? [null, null, null] : [...this.headers],
      foot: [],
    };
    // Footnotes continued from the last page, then the line numbering set during it.
    if (this.footCarry.length) this.page.foot.push(this.separator(), ...this.footCarry.splice(0));
    if (this.lineNumbersNext !== undefined) {
      this.lineNumbers = this.lineNumbersNext;
      this.lineNumbersNext = undefined;
      this.lineCount = 0;
    }
    if (this.lineNumbers && !this.lineNumbers.continuous) this.lineCount = 0;
  }

  private hfLine(h: HFLine, page: number, po: number): PLine {
    const col = h.alternate && page % 2 === 0 ? 1 : h.col;
    const body = expandPageNumber(this.opts.merge ? substitute(h.body, this.nowCtx).text : h.body, page);
    const cells = textToCells(" ".repeat(col - 1) + body, { attr: 0 }, { softEnd: false, underlineSpaces: this.ul });
    return { cells: cells.length ? [...spaces(po), ...cells] : [] };
  }

  private finishPage(formFeed: boolean) {
    const p = this.page!;
    this.page = null;
    this.pageNo = p.number + 1;
    const conv = (n: number) => (p.lh === 8 ? n : Math.round((n * 8) / p.lh));
    const lines: PLine[] = [];
    for (let i = 0; i < p.topLines; i++) lines.push({ cells: [] });
    let nHeaders = 0;
    p.headers.forEach((h, i) => {
      if (h) nHeaders = i + 1;
    });
    if (nHeaders) {
      const last = p.topLines - p.hmLines; // 1-based line of the last header line
      const first = Math.max(1, last - nHeaders + 1);
      for (let j = 0; j < nHeaders; j++) {
        const idx = first - 1 + j;
        const h = p.headers[j];
        if (h && idx >= 0 && idx < p.topLines) lines[idx] = this.hfLine(h, p.number, p.po);
      }
    }
    lines.push(...p.body);
    const page: PPage = { number: p.number, lines };
    if (p.lh !== 8) page.lineHeight = p.lh;
    if (formFeed) {
      page.formFeed = true;
      this.pages.push(page);
      return;
    }
    // Footnotes at the bottom of the text area; what doesn't fit goes on to the next page.
    const room = Math.max(0, p.cap - p.used);
    const foot = p.foot.slice(0, room);
    if (p.foot.length > room) this.footCarry.push(...p.foot.slice(room).filter((l, i) => i > 0 || l.cells.length));
    for (let k = p.used; k < p.cap - foot.length; k++) lines.push({ cells: [] });
    lines.push(...foot);
    const nBottom = Math.max(0, p.total - p.topLines - p.cap);
    const bottom: PLine[] = [];
    for (let i = 0; i < nBottom; i++) bottom.push({ cells: [] });
    const fmLines = conv(this.fm);
    if (!this.opts.nondocument) {
      if (this.footers.some(Boolean)) {
        this.footers.forEach((h, j) => {
          if (h && fmLines + j < nBottom) bottom[fmLines + j] = this.hfLine(h, p.number, this.po);
        });
      } else if (this.pageNumbers && fmLines < nBottom) {
        const digits = String(p.number);
        bottom[fmLines] = { cells: [...spaces(this.po + this.pc - 1), ...[...digits].map((ch) => ({ ch, attr: 0 }))] };
      }
    }
    lines.push(...bottom);
    this.pages.push(page);
  }
}

/**
 * Format a document for printing: all physical pages of the selected pages,
 * repeated for the number of copies.
 */
export async function formatDocument(lines: Line[], opts: PrintOptions, env: PrintEnv, embedded?: ReadonlyMap<string, Embedded>): Promise<PPage[]> {
  const f = new PrintFormatter(env, { nondocument: opts.nondocument, merge: opts.merge && !opts.nondocument, embedded });
  await f.run(lines);
  const selected = f.pages.filter((p) => pageSelected(opts.pages, p.number));
  const out: PPage[] = [];
  const copies = Math.max(1, Math.floor(opts.copies || 1));
  for (let c = 0; c < copies; c++) for (const p of selected) out.push(c === 0 ? p : { ...p });
  return out;
}
