/**
 * SmartKey II Plus (FBN Software; IBM-PC v2.1A), the keyboard redefinition
 * utility running underneath WordStar. It sits between the keyboard and
 * WordStar, so WordStar only ever sees the keys SmartKey passes on.
 *
 *   SMART <key> <definition> SMART   define <key> (SMART is ` by default)
 *   SMART <key> SMART                return <key> to its own meaning
 *   SS <key>                         a "supershifted" key: ~a is a different key from a
 *                                    (SS is ~ by default; SS SS types the SS character)
 *
 * Any key can be defined, and any key can go in a definition: letters,
 * control keys, function keys, Enter, Del, the arrows ... While a definition
 * is typed, SmartKey's window covers the bottom of the screen: a banner
 * ("SmartKey II Plus IBM-PC v2.1A   SMART=`   SS=~", and the space left) over
 * a panel showing "Define <key> to <definition", with keys that are not
 * characters shown by name: [Enter], [F5], [Del], [^K] ...
 *
 * The definition files of SmartKey's CP/M ancestor (.DEF, a 1K key table and
 * heap; see readDefFile) can still be saved and loaded from the settings
 * screen, for the definitions they can hold.
 */
import type { Key } from "./keys";
import { F_REVERSE } from "../screen/framebuffer";
import type { Settings } from "./settings";

/** Bytes for definitions in a CP/M definition file's heap. */
export const HEAP_SPACE = 509;

/** The 7-bit code of a key, or null for keys that have none (function keys, é, ...). */
export function keyToCode(k: string): number | null {
  if (k.length === 1) {
    const c = k.charCodeAt(0);
    return c >= 0x20 && c < 0x7f ? c : null;
  }
  if (k === "Esc") return 0x1b;
  if (k === "Del") return 0x7f;
  if (k === "^@") return 0;
  if (/^\^[A-Z]$/.test(k)) return k.charCodeAt(1) - 64;
  if (k === "^\\") return 0x1c;
  if (k === "^]") return 0x1d;
  if (k === "^6") return 0x1e;
  if (k === "^-") return 0x1f;
  return null;
}

/** The key for a code (bit 7 ignored). */
export function codeToKey(c: number): string {
  c &= 0x7f;
  if (c === 0x1b) return "Esc";
  if (c === 0x7f) return "Del";
  if (c === 0) return "^@";
  if (c < 0x1b) return "^" + String.fromCharCode(c + 64);
  if (c === 0x1c) return "^\\";
  if (c === 0x1d) return "^]";
  if (c === 0x1e) return "^6";
  if (c === 0x1f) return "^-";
  return String.fromCharCode(c);
}

/** How SmartKey echoes a code: ^C for control characters, a leading period for bit 7. */
export function showCode(c: number): string {
  const lo = c & 0x7f;
  const s = lo < 0x20 ? "^" + String.fromCharCode(lo + 64) : lo === 0x7f ? "^?" : String.fromCharCode(lo);
  return (c & 0x80 ? "." : "") + s;
}


/** A key in a definition: the WordStar key it sends, and the PC key's name ("Enter", "Home"; "" for the later keys of a key that sends several). */
export interface MacroKey {
  k: string;
  n?: string;
}

/** Definitions: key id (see keyId) -> the keys it sends. */
export type SmartDefs = Record<string, MacroKey[]>;

/** Keys of definition space (the banner shows what is left). */
export const CAPACITY = 30000;

/** Keys the definitions take. */
export function spaceUsed(defs: SmartDefs): number {
  return Object.values(defs).reduce((n, d) => n + d.length, 0);
}

/** Which key this is, as a definition is filed under: the PC key's name in braces, or the key. */
export function keyId(key: { k: string; name?: string }): string {
  return key.name ? `{${key.name}}` : key.k;
}

const SHIFT_NAMES: Record<string, string> = { "S-": "Shift-", "C-": "^", "A-": "Alt-" };

/** A key as SmartKey shows it: characters as themselves, other keys by name in brackets. */
export function showKey(m: MacroKey): string {
  if (m.n === "") return "";
  const name = m.n ?? m.k;
  if (!m.n && [...m.k].length === 1) return m.k;
  const f = /^([SCA]-)(F\d+)$/.exec(name);
  if (f) return `[${SHIFT_NAMES[f[1]]}${f[2]}]`;
  return `[${name}]`;
}

/** A key id (see keyId) as SmartKey shows it; "~" + id for a supershifted key. */
export function showId(id: string, ss: string): string {
  if (id.length > 1 && id.startsWith(ss)) return ss + showId(id.slice(ss.length), ss);
  const named = /^\{(.+)\}$/.exec(id);
  return showKey(named ? { k: "", n: named[1] } : { k: id });
}

export function showDefinition(id: string, def: MacroKey[], ss = "~"): string {
  return `${showId(id, ss)} ${def.map(showKey).join("")}`;
}

/** Definitions from a CP/M definition file (key codes; bit 7: a lead-in key). */
export function defsFromCodes(codes: Record<string, number[]>, ss = "~"): SmartDefs {
  const out: SmartDefs = {};
  for (const [key, d] of Object.entries(codes)) {
    const c = Number(key);
    const id = (c & 0x80 ? ss : "") + codeToKey(c);
    out[id] = d.map((x) => ({ k: codeToKey(x) }));
  }
  return out;
}

/** Definitions as key codes, for a CP/M definition file; those it cannot hold are counted. */
export function defsToCodes(defs: SmartDefs, ss = "~"): { codes: Record<string, number[]>; skipped: number } {
  const codes: Record<string, number[]> = {};
  let skipped = 0;
  for (const [id, d] of Object.entries(defs)) {
    const shifted = id.length > 1 && id.startsWith(ss);
    const base = keyToCode(shifted ? id.slice(ss.length) : id);
    const body = d.filter((m) => m.n !== "").map((m) => (m.n && !["Enter", "Tab", "BkSp"].includes(m.n) ? null : keyToCode(m.k)));
    if (base === null || body.some((c) => c === null) || d.some((m, i) => m.n === "" && i > 0)) {
      skipped++;
      continue;
    }
    codes[String(base | (shifted ? 0x80 : 0))] = body as number[];
  }
  return { codes, skipped };
}

/** What SmartKey needs from the program around it. */
export interface SmartKeyHost {
  settings: Settings;
  /** Hand a key to WordStar. */
  pushKey(k: Key): void;
  redraw(): void;
  beep(): void;
  saveSettings(): Promise<void>;
  cursorRow(): number;
  rows(): number;
}

/** Keys that belong to this program, not to the keyboard SmartKey watched. */
const APP_KEYS = new Set(["Settings", "Fullscreen", "ZoomIn", "ZoomOut", "OpenFile", "CloseRequest", "Copy", "Paste", "Tap"]);

export const BANNER = "SmartKey II Plus IBM-PC v2.1A";
/** Rows SmartKey's window takes at the bottom of the screen: the banner and a three-row panel. */
export const WINDOW_ROWS = 5;

export class SmartKey {
  private mode: "idle" | "key" | "def" = "idle";
  /** The supershift key was pressed: the next key is supershifted. */
  private ssPending = false;
  /** The later keys of a PC key that sends several (Home = ^Q E) are dropped: its first was. */
  private dropRest = false;
  private target = "";
  private buf: MacroKey[] = [];
  /** While set, keys pass straight through (e.g. when asking for a new escape character). */
  suspended = false;

  constructor(private host: SmartKeyHost) {}

  get active() {
    return this.host.settings.smartKey && !this.suspended;
  }

  /** True while SmartKey's window is up (a definition is being typed). */
  get defining() {
    return this.mode !== "idle";
  }

  private get smart() {
    return String.fromCharCode(this.host.settings.smartKeyEscape);
  }

  private get ss() {
    const c = this.host.settings.smartKeyLeadIn;
    return c >= 0 ? String.fromCharCode(c) : "";
  }

  /** A key from the keyboard. */
  feed(key: Key) {
    if (!this.active || key.synthetic || APP_KEYS.has(key.k)) {
      this.host.pushKey(key);
      return;
    }
    // The rest of a several-key PC key whose first key SmartKey took.
    if (key.name === "") {
      if (this.dropRest) return;
      if (this.mode === "def") this.buf.push({ k: key.k, n: "" });
      else if (this.mode === "idle") this.host.pushKey(key);
      return;
    }
    this.dropRest = false;
    const plain = !key.name && key.k.length === 1;
    const isSmart = plain && key.k === this.smart;
    const isSS = plain && this.ss !== "" && key.k === this.ss;
    switch (this.mode) {
      case "idle": {
        if (this.ssPending) {
          this.ssPending = false;
          if (isSS) return this.host.pushKey(key);
          this.play(key, this.ss + keyId(key));
          return;
        }
        if (isSmart) {
          this.mode = "key";
          this.host.redraw();
          return;
        }
        if (isSS) {
          this.ssPending = true;
          return;
        }
        this.play(key, keyId(key));
        return;
      }
      case "key": {
        if (this.ssPending) {
          this.ssPending = false;
          if (!isSS) {
            this.choose(this.ss + keyId(key));
            return;
          }
        } else if (isSS) {
          this.ssPending = true;
          this.host.redraw();
          return;
        } else if (isSmart) {
          // SMART SMART: nothing to define; the SMART character itself is typed.
          this.close();
          this.host.pushKey(key);
          return;
        }
        this.choose(keyId(key));
        if (key.name) this.dropRest = true;
        return;
      }
      case "def":
        if (isSmart) {
          this.finish();
          return;
        }
        if (spaceUsed(this.host.settings.smartKeyDefs) - (this.host.settings.smartKeyDefs[this.target]?.length ?? 0) + this.buf.length >= CAPACITY) {
          this.host.beep();
          return;
        }
        this.buf.push(key.name ? { k: key.k, n: key.name } : { k: key.k });
        this.host.redraw();
        return;
    }
  }

  /** Send a key, or its definition. */
  private play(key: Key, id: string) {
    const def = this.host.settings.smartKeyDefs[id];
    if (!def) {
      this.host.pushKey(key);
      return;
    }
    // Definitions are not recursive: their keys go straight to WordStar.
    for (const m of def) this.host.pushKey({ k: m.k });
    if (key.name) this.dropRest = true;
  }

  private choose(id: string) {
    this.target = id;
    this.buf = [];
    this.mode = "def";
    this.host.redraw();
  }

  private finish() {
    const s = this.host.settings;
    const defs = { ...s.smartKeyDefs };
    const def = this.buf;
    const same = def.length === 1 && keyId({ k: def[0].k, name: def[0].n }) === this.target;
    if (def.length === 0 || same) delete defs[this.target];
    else defs[this.target] = def;
    s.smartKeyDefs = defs;
    void this.host.saveSettings();
    this.close();
  }

  private close() {
    this.mode = "idle";
    this.ssPending = false;
    this.buf = [];
    this.host.redraw();
  }

  /** Abandon a definition in progress (e.g. when SmartKey is turned off). */
  reset() {
    this.mode = "idle";
    this.ssPending = false;
    this.dropRest = false;
    this.buf = [];
  }

  /** The prompt shown in the panel. */
  promptText(): string {
    if (this.mode === "idle") return "";
    if (this.mode === "key") return this.ssPending ? `Define <${this.ss}` : "";
    return `Define <${showId(this.target, this.ss)}> to <${this.buf.map(showKey).join("")}`;
  }

  /** The banner: name and version, the SMART and SS keys, and the definition space left. */
  bannerText(cols: number): string {
    const s = this.host.settings;
    const free = String(CAPACITY - spaceUsed(s.smartKeyDefs));
    const ss = this.ss ? `SS=${this.ss}` : "SS=";
    const cells = new Array<string>(Math.max(cols, 80)).fill(" ");
    const put = (col: number, t: string) => [...t].forEach((ch, i) => (cells[col + i] = ch));
    put(1, BANNER);
    put(37, ".");
    put(42, `SMART=${this.smart}`);
    put(57, ss);
    put(70, free);
    return cells.join("").slice(0, cols);
  }

  /** SmartKey's window over the bottom of the screen while a definition is typed. */
  drawOverlay(fb: { rows: number; cols: number; fill(r: number, c: number, n: number, ch: number, f: number): void; text(r: number, c: number, s: string, f: number): void; setCursor(r: number, c: number, v?: boolean): void }) {
    if (this.mode === "idle") return;
    const top = Math.max(0, fb.rows - WINDOW_ROWS);
    // The banner, a double rule under it, then the panel, all in the same light colors.
    fb.fill(top, 0, fb.cols, 32, F_REVERSE);
    fb.text(top, 0, this.bannerText(fb.cols), F_REVERSE);
    if (fb.rows - top > 2) fb.fill(top + 1, 0, fb.cols, 0xcd, F_REVERSE);
    const first = Math.min(top + 2, fb.rows - 1);
    const panelRows = fb.rows - first;
    for (let r = 0; r < panelRows; r++) fb.fill(first + r, 0, fb.cols, 32, F_REVERSE);
    // The prompt, wrapped over the panel's rows (the end of a long one shows).
    const width = fb.cols - 1;
    const text = this.promptText();
    const lines: string[] = [];
    for (let i = 0; i < text.length || lines.length === 0; i += width) lines.push(text.slice(i, i + width));
    const shown = lines.slice(-Math.max(1, panelRows));
    shown.forEach((l, i) => fb.text(first + i, 0, l, F_REVERSE));
    const last = shown[shown.length - 1];
    fb.setCursor(first + shown.length - 1, Math.min(last.length, fb.cols - 1), true);
  }
}

/** A definition file in SmartKey's 1K format. */
export function writeDefFile(escape: number, defs: Record<string, number[]>): Uint8Array {
  const out = new Uint8Array(1024);
  const heap = 512;
  out[heap] = escape & 0xff;
  let p = 1;
  for (const k of Object.keys(defs).map(Number).sort((a, b) => a - b)) {
    const d = defs[String(k)];
    if (!d.length || p + d.length > 1 + HEAP_SPACE) continue;
    out[k * 2] = p & 0xff;
    out[k * 2 + 1] = p >> 8;
    d.forEach((c, i) => (out[heap + p + i] = (c & 0x7f) | (i === d.length - 1 ? 0x80 : 0)));
    p += d.length;
  }
  out[heap + 510] = p & 0xff;
  out[heap + 511] = p >> 8;
  return out;
}

/** Read a definition file; null if it is not one. */
export function readDefFile(bytes: Uint8Array): { escape: number; defs: Record<string, number[]> } | null {
  if (bytes.length !== 1024) return null;
  const heap = 512;
  const defs: Record<string, number[]> = {};
  for (let k = 0; k < 256; k++) {
    const p = bytes[k * 2] | (bytes[k * 2 + 1] << 8);
    if (p === 0) continue;
    if (p > HEAP_SPACE) return null;
    const d: number[] = [];
    for (let i = p; ; i++) {
      if (i > HEAP_SPACE) return null;
      const b = bytes[heap + i];
      d.push(b & 0x7f);
      if (b & 0x80) break;
    }
    defs[String(k)] = d;
  }
  return { escape: bytes[heap] & 0x7f, defs };
}
