/**
 * Screen furniture shared by the Opening Menu and the editor: the status
 * line, double-line menu boxes, prompts with WordStar's line editing, yes/no
 * questions, messages and the file directory display.
 *
 * Everything on screen is drawn by "layers": the App redraws the whole
 * framebuffer from its current view whenever the program waits for a key.
 * Interactive pieces (prompts, menus) are Panels that the current view
 * places at the top of the screen, under the status line.
 */
import { Framebuffer, F_BORDER, F_BRIGHT, F_REVERSE, F_TITLE } from "../screen/framebuffer";
import type { DirEntry, Host } from "../platform/types";
import { Input } from "./input";
import type { Key } from "./keys";
import type { Settings } from "./settings";

/** A block of rows drawn below the status line. */
export interface Panel {
  height(cols: number): number;
  draw(fb: Framebuffer, row: number): void;
}

/** Spread a menu title: "EDIT MENU" -> " E D I T   M E N U ". */
export function spacedTitle(t: string): string {
  return " " + t.split(" ").map((w) => [...w].join(" ")).join("   ") + " ";
}

/** Horizontal offset that centres 80-column content on a wider screen. */
export function centerPad(cols: number, width = 80): number {
  return Math.max(0, Math.floor((cols - width) / 2));
}

/** Draw a full-width double-line box with a title; rows are 78-column rich strings. Returns rows used. */
export function drawBox(fb: Framebuffer, row: number, title: string, rows: string[]): number {
  const w = fb.cols;
  const t = spacedTitle(title);
  const left = Math.floor((w - t.length) / 2);
  fb.set(row, 0, 0xc9, F_BORDER);
  fb.fill(row, 1, w - 2, 0xcd, F_BORDER);
  fb.set(row, w - 1, 0xbb, F_BORDER);
  fb.text(row, left, t, F_TITLE | F_BRIGHT);
  const pad = centerPad(w) ;
  for (let i = 0; i < rows.length; i++) {
    const r = row + 1 + i;
    fb.fill(r, 0, w, 32, 0);
    fb.set(r, 0, 0xba, F_BORDER);
    fb.set(r, w - 1, 0xba, F_BORDER);
    fb.rich(r, 1 + pad, rows[i], 0, F_BRIGHT);
  }
  const b = row + rows.length + 1;
  fb.set(b, 0, 0xc8, F_BORDER);
  fb.fill(b, 1, w - 2, 0xcd, F_BORDER);
  fb.set(b, w - 1, 0xbc, F_BORDER);
  return rows.length + 2;
}

export class BoxPanel implements Panel {
  constructor(
    public title: string,
    public rows: () => string[],
  ) {}
  height() {
    return this.rows().length + 2;
  }
  draw(fb: Framebuffer, row: number) {
    drawBox(fb, row, this.title, this.rows());
  }
}

/** Plain lines of text (rich strings), optionally followed by more panels. */
export class TextPanel implements Panel {
  constructor(public lines: () => string[]) {}
  height() {
    return this.lines().length;
  }
  draw(fb: Framebuffer, row: number) {
    this.lines().forEach((l, i) => {
      fb.fill(row + i, 0, fb.cols, 32, 0);
      fb.rich(row + i, 0, l, 0, F_BRIGHT);
    });
  }
}

export class StackPanel implements Panel {
  constructor(public parts: Panel[]) {}
  height(cols: number) {
    return this.parts.reduce((h, p) => h + p.height(cols), 0);
  }
  draw(fb: Framebuffer, row: number) {
    for (const p of this.parts) {
      p.draw(fb, row);
      row += p.height(fb.cols);
    }
  }
}

/** The two help lines WordStar shows under a filename prompt. */
export const FILE_PROMPT_HELP = [
  "  {◄┘} done   | Backspace or {^H} erase left | {^X} move cursor to directory",
  "  {^U} cancel |             {Del} erase      |",
];
/** Help lines under other prompts (no directory). */
export const PROMPT_HELP = [
  "  {◄┘} done   | Backspace or {^H} erase left | {^R} restore previous answer",
  "  {^U} cancel |             {Del} erase      |",
];

export function formatSize(bytes: number): string {
  // DOS WordStar shows sizes in K with one decimal and no leading zero: ".1k", "3.5k", "14k".
  const k = bytes / 1024;
  if (k >= 1024 * 10) return `${Math.round(k / 1024)}M`;
  if (k >= 100) return `${Math.round(k)}k`;
  let s = (Math.ceil(k * 10) / 10).toFixed(1);
  if (s.startsWith("0")) s = s.slice(1);
  if (s === ".0") s = ".1";
  return s.endsWith(".0") && k >= 10 ? `${Math.round(k)}k` : `${s}k`;
}

export function formatFree(bytes: number | null): string {
  if (bytes === null) return "";
  const k = bytes / 1024;
  if (k >= 10 * 1024 * 1024) return `${Math.round(k / 1024 / 1024)}G free`;
  if (k >= 10 * 1024) return `${Math.round(k / 1024)}M free`;
  return `${Math.round(k)}k free`;
}

/** The file directory shown at the Opening Menu and under filename prompts. */
export class Directory {
  entries: DirEntry[] = [];
  dir = "";
  free: number | null = null;
  scroll = 0;
  /** Index of the highlighted entry when the cursor is in the directory, else -1. */
  selected = -1;
  spec = "*";
  error = "";

  constructor(
    private host: Host,
    private settings: () => Settings,
  ) {}

  display(e: DirEntry): string {
    const n = e.isDir ? "\\" + e.name : e.name;
    return this.settings().uppercaseNames ? n.toUpperCase() : n;
  }

  async load(dir: string) {
    this.dir = dir;
    this.error = "";
    try {
      const list = await this.host.fs.list(dir);
      const hidden = this.settings().hiddenExtensions.map((x) => x.toUpperCase());
      const re = specToRegex(this.spec);
      this.entries = list
        .filter((e) => !e.name.startsWith("."))
        .filter((e) => e.isDir || !hidden.some((h) => e.name.toUpperCase().endsWith(h)))
        .filter((e) => e.isDir || re.test(e.name))
        .sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { sensitivity: "base" })));
    } catch {
      this.entries = [];
      this.error = "Can't read that directory.";
    }
    try {
      this.free = await this.host.fs.freeSpace(dir);
    } catch {
      this.free = null;
    }
    this.scroll = 0;
    this.selected = -1;
  }

  perRow(cols: number) {
    return Math.max(1, Math.floor(cols / 20));
  }

  /** Draw the heading and as many entry rows as fit in `maxRows` (heading included). */
  draw(fb: Framebuffer, row: number, maxRows: number) {
    const per = this.perRow(fb.cols);
    const totalRows = Math.ceil(this.entries.length / per);
    const visible = Math.max(0, maxRows - 1);
    if (this.selected >= 0) {
      const r = Math.floor(this.selected / per);
      if (r < this.scroll) this.scroll = r;
      if (r >= this.scroll + visible) this.scroll = r - visible + 1;
    }
    this.scroll = Math.max(0, Math.min(this.scroll, Math.max(0, totalRows - visible)));
    fb.fill(row, 0, fb.cols, 32, 0);
    let c = fb.text(row, 0, "DIRECTORY", F_BRIGHT);
    c = fb.text(row, 12, this.host.fs.label(this.dir), F_BRIGHT);
    c = fb.text(row, c + 2, formatFree(this.free), F_BRIGHT);
    if (totalRows > visible) {
      c = fb.rich(row, Math.max(c + 3, 36), "{^W} scroll up   {^Z} scroll down", 0, F_BRIGHT);
    }
    if (this.error) fb.text(row, c + 3, this.error);
    for (let r = 0; r < visible; r++) {
      const y = row + 1 + r;
      fb.fill(y, 0, fb.cols, 32, 0);
      for (let k = 0; k < per; k++) {
        const idx = (this.scroll + r) * per + k;
        const e = this.entries[idx];
        if (!e) break;
        const x = k * 20;
        const size = e.isDir ? "" : formatSize(e.size);
        fb.text(y, x + 4 - size.length, size);
        // 20-column cells: size (4), blank, name (up to 14), blank. Longer names end in "~".
        let name = this.display(e);
        if (name.length > 14) name = name.slice(0, 13) + "~";
        fb.text(y, x + 5, name, idx === this.selected ? F_REVERSE : 0);
        fb.setHot(y, x, 19, "file:" + (e.isDir ? e.name + "\\" : e.name));
        if (idx === this.selected) fb.setCursor(y, x + 5);
      }
    }
  }

  /** Rows needed to show everything (heading included), capped. */
  wantedRows(cols: number, cap: number) {
    return Math.min(cap, 1 + Math.max(1, Math.ceil(this.entries.length / this.perRow(cols))));
  }
}

function specToRegex(spec: string): RegExp {
  const s = spec.trim() || "*";
  const parts = s.split(/[;,\s]+/).filter(Boolean);
  const res = parts.map((p) => {
    // DOS: "*" alone (or "*.*") matches everything, "X*.LTR" etc.
    if (p === "*" || p === "*.*") return ".*";
    return p
      .split("")
      .map((ch) => (ch === "*" ? ".*" : ch === "?" ? "." : ch.replace(/[.+^${}()|[\]\\]/g, "\\$&")))
      .join("");
  });
  return new RegExp(`^(?:${res.join("|")})$`, "i");
}

export type PromptResult = { kind: "ok"; value: string } | { kind: "esc"; value: string } | { kind: "cancel" };

export interface PromptOptions {
  initial?: string;
  /** Key under which the previous answer is remembered (for ^R). */
  recall?: string;
  maxLength?: number;
  /** Esc ends the prompt (e.g. "use cursor column", "skip remaining options"). */
  allowEsc?: boolean;
  /** Directory the user can move into with ^X to pick a file. */
  directory?: Directory | null;
  /** Allow ^P to enter control characters and ^N for a carriage return (find/replace). */
  controls?: boolean;
  /** Return as soon as a single character has been typed (no Enter needed). */
  single?: boolean;
}

/** An editable prompt answer, drawn by its panel. */
export class Field {
  value = "";
  cursor = 0;
  row = -1;
  col = 0;
  active = true;
  constructor(initial = "") {
    this.value = initial;
    this.cursor = initial.length;
  }
  /** Draw at (row, col) and place the screen cursor. */
  draw(fb: Framebuffer, row: number, col: number) {
    this.row = row;
    this.col = col;
    let c = col;
    let cursorCol = col;
    for (let i = 0; i <= this.value.length; i++) {
      if (i === this.cursor) cursorCol = c;
      if (i === this.value.length) break;
      const ch = this.value[i];
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        fb.set(row, c++, 0x5e, F_BRIGHT);
        fb.set(row, c++, code + 64, F_BRIGHT);
      } else c = fb.text(row, c, ch);
    }
    if (this.active) fb.setCursor(row, Math.min(fb.cols - 1, cursorCol));
  }
}

/** A question line followed by its answer field (and optional help lines). */
export class PromptPanel implements Panel {
  constructor(
    public question: string,
    public field: Field,
    public help: string[] = [],
    public before: string[] = [],
  ) {}
  height() {
    return this.before.length + 1 + this.help.length;
  }
  draw(fb: Framebuffer, row: number) {
    for (const l of this.before) {
      fb.fill(row, 0, fb.cols, 32, 0);
      fb.rich(row++, 0, l, 0, F_BRIGHT);
    }
    fb.fill(row, 0, fb.cols, 32, 0);
    const c = fb.rich(row, 0, this.question, 0, F_BRIGHT);
    this.field.draw(fb, row, c + 1);
    row++;
    for (const h of this.help) {
      fb.fill(row, 0, fb.cols, 32, 0);
      fb.rich(row++, 0, h, 0, F_BRIGHT);
    }
  }
}

export interface Beeper {
  beep(): void;
}

const recallStore = new Map<string, string>();

export function rememberAnswer(key: string, value: string) {
  recallStore.set(key, value);
}

export function recalled(key: string): string | undefined {
  return recallStore.get(key);
}

/**
 * Edit a field with WordStar's prompt keys until Enter, Esc (if allowed) or
 * ^U. Keys: ^S/^D move, ^A/^F word, ^H/Backspace erase left, ^G/Del erase,
 * ^Y erase all, ^R restore the previous answer, ^X move to the directory.
 */
export async function editField(input: Input, field: Field, opts: PromptOptions, beeper: Beeper): Promise<PromptResult> {
  const max = opts.maxLength ?? 79;
  const insert = (s: string) => {
    if (field.value.length + s.length > max) {
      beeper.beep();
      return;
    }
    field.value = field.value.slice(0, field.cursor) + s + field.value.slice(field.cursor);
    field.cursor += s.length;
  };
  for (;;) {
    const key: Key = await input.next();
    const k = key.k;
    if (k === "^M") {
      if (opts.recall) rememberAnswer(opts.recall, field.value);
      return { kind: "ok", value: field.value };
    }
    if (k === "^U") return { kind: "cancel" };
    if (k === "PickFile" && key.text !== undefined) {
      // A file tapped in the directory.
      field.value = key.text;
      field.cursor = key.text.length;
      if (opts.recall) rememberAnswer(opts.recall, key.text);
      return { kind: "ok", value: key.text };
    }
    if (k === "Tap") continue;
    if (k === "Esc") {
      if (opts.allowEsc) {
        if (opts.recall && field.value) rememberAnswer(opts.recall, field.value);
        return { kind: "esc", value: field.value };
      }
      beeper.beep();
      continue;
    }
    if (k === "^S") field.cursor = Math.max(0, field.cursor - 1);
    else if (k === "^D") field.cursor = Math.min(field.value.length, field.cursor + 1);
    else if (k === "^A") {
      let c = field.cursor;
      while (c > 0 && field.value[c - 1] === " ") c--;
      while (c > 0 && field.value[c - 1] !== " ") c--;
      field.cursor = c;
    } else if (k === "^F") {
      let c = field.cursor;
      while (c < field.value.length && field.value[c] !== " ") c++;
      while (c < field.value.length && field.value[c] === " ") c++;
      field.cursor = c;
    } else if (k === "^H") {
      if (field.cursor > 0) {
        field.value = field.value.slice(0, field.cursor - 1) + field.value.slice(field.cursor);
        field.cursor--;
      }
    } else if (k === "^G" || k === "Del") {
      field.value = field.value.slice(0, field.cursor) + field.value.slice(field.cursor + 1);
    } else if (k === "^Y") {
      field.value = "";
      field.cursor = 0;
    } else if (k === "^R") {
      const r = opts.recall ? recalled(opts.recall) : undefined;
      if (r !== undefined) {
        field.value = r;
        field.cursor = r.length;
      } else beeper.beep();
    } else if (k === "^X" && opts.directory && opts.directory.entries.length) {
      const picked = await pickFromDirectory(input, opts.directory, field, beeper);
      if (picked !== null) {
        field.value = picked;
        field.cursor = picked.length;
        if (opts.recall) rememberAnswer(opts.recall, picked);
        return { kind: "ok", value: picked };
      }
    } else if (k === "^P" && opts.controls) {
      const n = await input.next();
      if (n.k === "Esc") insert("\x1B");
      else if (/^\^[A-Z@\]\\6-]$/.test(n.k)) {
        const code = n.k === "^@" ? 0 : n.k === "^6" ? 0x1e : n.k === "^-" ? 0x1f : n.k.charCodeAt(1) - 64;
        insert(String.fromCharCode(code));
      } else if (n.k.length === 1) {
        const c = n.k.toUpperCase().charCodeAt(0);
        if (c >= 64 && c < 96) insert(String.fromCharCode(c - 64));
      }
    } else if (k === "^N" && opts.controls) {
      insert("\n"); // a carriage return in a find/replace string
    } else if (k.length === 1) {
      insert(k);
      if (opts.single) return { kind: "ok", value: field.value };
    } else if (k === "^I") insert(" ");
    else beeper.beep();
  }
}

/** Move a highlight around the directory; Enter picks, ^U/Esc goes back to the prompt. */
async function pickFromDirectory(input: Input, dir: Directory, field: Field, beeper: Beeper): Promise<string | null> {
  dir.selected = Math.max(0, Math.min(dir.selected, dir.entries.length - 1));
  field.active = false;
  try {
    for (;;) {
      const per = Math.max(1, dir.perRow(80));
      const k = (await input.next()).k;
      const n = dir.entries.length;
      if (k === "^M") {
        const e = dir.entries[dir.selected];
        return e.isDir ? e.name + "\\" : e.name;
      }
      if (k === "^U" || k === "Esc" || k === "^X" && dir.selected >= n - per) {
        if (k !== "^X") return null;
      }
      if (k === "^D") dir.selected = Math.min(n - 1, dir.selected + 1);
      else if (k === "^S") dir.selected = Math.max(0, dir.selected - 1);
      else if (k === "^X") dir.selected = Math.min(n - 1, dir.selected + per);
      else if (k === "^E") {
        if (dir.selected - per < 0) return null; // back up into the prompt
        dir.selected -= per;
      } else if (k === "^Z" || k === "^C") dir.selected = Math.min(n - 1, dir.selected + per * 4);
      else if (k === "^W" || k === "^R") dir.selected = Math.max(0, dir.selected - per * 4);
      else beeper.beep();
    }
  } finally {
    dir.selected = -1;
    field.active = true;
  }
}
