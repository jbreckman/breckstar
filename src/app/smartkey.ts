/**
 * SmartKey 3.2 (FBN Software, sold by Heritage Software, 1982): the CP/M
 * keyboard redefinition utility many WordStar users ran underneath it. It
 * sits between the keyboard and WordStar, so WordStar only ever sees the
 * characters SmartKey passes on.
 *
 *   <esc><key><definition><esc>   define <key> (the escape character is ~ here;
 *                                 SmartKey shipped with ESC, which WordStar needs)
 *   <esc><key><esc>               return <key> to its own code
 *   <esc><esc>                    switch between ASCII and HEX definition entry
 *
 * While a definition is typed, SmartKey echoes it on the line below the
 * cursor: the key, a space, then the definition, with control characters
 * shown as ^C and keys with bit 7 set (see the lead-in character) as .x.
 * Definitions are not recursive.
 *
 * The optional lead-in character (application note 02/82, with the timing
 * check disabled) tags the next key: <lead-in>a is a different key from a,
 * so it can be defined without losing a. Two lead-ins pass one through.
 *
 * Definition files (.DEF) use SmartKey's own 1K format: a 512-byte key
 * table (a word for each of the 256 key codes, pointing into the heap) and
 * a 512-byte heap (the escape character, 509 bytes of definitions with bit
 * 7 set on the last byte of each, and the next-free pointer).
 */
import type { Key } from "./keys";
import type { Settings } from "./settings";

/** Bytes for definitions in SmartKey's heap. */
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

export function showDefinition(key: number, def: number[]): string {
  return `${showCode(key)} ${def.map(showCode).join("")}`;
}

/** Heap bytes the definitions take. */
export function spaceUsed(defs: Record<string, number[]>): number {
  return Object.values(defs).reduce((n, d) => n + d.length, 0);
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
const APP_KEYS = new Set(["Settings", "Fullscreen", "ZoomIn", "ZoomOut", "OpenFile", "CloseRequest"]);

export class SmartKey {
  private mode: "idle" | "key" | "def" = "idle";
  hex = false;
  private leadPending = false;
  private target = 0;
  private buf: number[] = [];
  private hexDigits = "";
  /** The echo line on the screen, if any. */
  private line: { row: number; text: string } | null = null;
  /** While set, keys pass straight through (e.g. when asking for a new escape character). */
  suspended = false;

  constructor(private host: SmartKeyHost) {}

  get active() {
    return this.host.settings.smartKey && !this.suspended;
  }

  /** True while a definition is being typed. */
  get defining() {
    return this.mode !== "idle";
  }

  /** A key from the keyboard. */
  feed(key: Key) {
    const s = this.host.settings;
    if (!this.active || key.synthetic || APP_KEYS.has(key.k)) {
      this.host.pushKey(key);
      return;
    }
    // A message line ("HEX Mode") stays until the next key.
    if (this.mode === "idle" && this.line) this.clearLine();
    let c = keyToCode(key.k);
    if (c === null) {
      this.leadPending = false;
      if (this.mode === "idle") this.host.pushKey(key);
      else this.host.beep();
      return;
    }
    const lead = s.smartKeyLeadIn;
    if (lead >= 0) {
      if (this.leadPending) {
        this.leadPending = false;
        if (c !== lead) c |= 0x80;
      } else if (c === lead) {
        this.leadPending = true;
        return;
      }
    }
    const esc = s.smartKeyEscape;
    switch (this.mode) {
      case "idle": {
        if (c === esc) {
          this.mode = "key";
          this.show("");
          return;
        }
        const def = s.smartKeyDefs[String(c)];
        if (def) for (const d of def) this.host.pushKey({ k: codeToKey(d) });
        else this.host.pushKey(c & 0x80 || key.k.length !== 1 ? { k: codeToKey(c) } : key);
        return;
      }
      case "key":
        if (c === esc) {
          this.hex = !this.hex;
          this.mode = "idle";
          this.show(`SMARTKEY: ${this.hex ? "HEX" : "ASCII"} Mode`);
          return;
        }
        this.target = c;
        this.buf = [];
        this.hexDigits = "";
        this.mode = "def";
        this.show(showCode(c) + " ");
        return;
      case "def":
        if (c === esc) {
          this.finish();
          return;
        }
        c &= 0x7f;
        if (this.hex) {
          const ch = String.fromCharCode(c);
          if (/^[0-9A-Fa-f]$/.test(ch)) this.hexDigits = (this.hexDigits + ch).slice(-2);
          else if (this.hexDigits) {
            const v = parseInt(this.hexDigits, 16);
            this.hexDigits = "";
            if (v <= 0x7f) this.add(v);
          }
        } else this.add(c);
        return;
    }
  }

  private add(c: number) {
    this.buf.push(c);
    if (this.line) this.line.text += showCode(c);
    this.host.redraw();
  }

  private finish() {
    const s = this.host.settings;
    const defs = { ...s.smartKeyDefs };
    const key = String(this.target);
    const same = this.buf.length === 1 && this.buf[0] === (this.target & 0x7f);
    if (this.buf.length === 0 || same) delete defs[key];
    else defs[key] = this.buf;
    this.mode = "idle";
    if (spaceUsed(defs) > HEAP_SPACE) {
      this.host.beep();
      this.show("SMARTKEY: Definition table full");
      return;
    }
    s.smartKeyDefs = defs;
    void this.host.saveSettings();
    this.clearLine();
  }

  /** Start a new echo line below the cursor (SmartKey sends CR LF first). */
  private show(text: string) {
    const row = this.line ? this.line.row : Math.min(this.host.rows() - 1, this.host.cursorRow() + 1);
    this.line = { row, text };
    this.host.redraw();
  }

  private clearLine() {
    this.line = null;
    this.host.redraw();
  }

  /** Abandon a definition in progress (e.g. when SmartKey is turned off). */
  reset() {
    this.mode = "idle";
    this.leadPending = false;
    this.line = null;
  }

  /** Draw the echo line over the screen, as SmartKey wrote it to the console. */
  drawOverlay(fb: { cols: number; fill(r: number, c: number, n: number, ch: number, f: number): void; text(r: number, c: number, s: string, f: number): void; setCursor(r: number, c: number, v?: boolean): void }) {
    if (!this.line) return;
    const t = this.line.text.slice(-(fb.cols - 1));
    fb.fill(this.line.row, 0, fb.cols, 32, 0);
    fb.text(this.line.row, 0, t, 0);
    fb.setCursor(this.line.row, t.length, true);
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
