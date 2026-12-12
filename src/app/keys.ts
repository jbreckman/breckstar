/**
 * Keyboard: turns browser key events into WordStar keys, and parses key
 * sequences written in WordStar notation ("^KS", "Sincerely,^M^M").
 *
 * A key is a string:
 *  - a single printable character ("a", "é", "│")
 *  - "^A" .. "^Z", "^6", "^\\", "^]", "^-", "^@"  (control keys; ^H = Backspace, ^I = Tab, ^M = Enter)
 *  - "Esc", "Del", "F1".."F10", "S-F1", "C-F1", "A-F1" (function keys before mapping)
 *  - app keys: "Copy", "Paste", "Settings", "Fullscreen", "ZoomIn", "ZoomOut", "Ruler", "C-PrtSc"
 */
import { cp437ToUnicode, isRepresentable } from "../core/cp437";
import type { CtrlChoice } from "./settings";

export interface Key {
  k: string;
  /** For "Paste": the clipboard text. */
  text?: string;
  /** Produced by a function key or shorthand expansion, not typed. */
  synthetic?: boolean;
  /** For "Tap": the screen cell tapped. */
  at?: { row: number; col: number };
  /**
   * The PC key that produced it, when that is not the key itself (Enter for
   * ^M, Home for ^Q E): "" for the later keys of a key that sends several.
   * SmartKey records and shows keys by these names.
   */
  name?: string;
}

/** SmartKey's names for the PC keys that WordStar sees as control keys. */
const PC_NAMES: Record<string, string> = {
  Backspace: "BkSp", Tab: "Tab", Enter: "Enter", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
  PageUp: "PgUp", PageDown: "PgDn", Insert: "Ins", Home: "Home", End: "End", "C-Home": "^Home", "C-End": "^End",
  "C-PageUp": "^PgUp", "C-PageDown": "^PgDn", "C-ArrowLeft": "^Left", "C-ArrowRight": "^Right",
};

/** Names for keys a mapping produced from the PC key `pc` (see Key.name). */
export function pcNames(pc: string, keys: string[]): (string | undefined)[] {
  const n = PC_NAMES[pc];
  return keys.map((_, i) => (n === undefined ? undefined : i === 0 ? n : ""));
}

/** Keys that are the same as a control key in WordStar. */
const NAMED_TO_CTRL: Record<string, string> = {
  Backspace: "^H",
  Tab: "^I",
  Enter: "^M",
  ArrowUp: "^E",
  ArrowDown: "^X",
  ArrowLeft: "^S",
  ArrowRight: "^D",
  PageUp: "^R",
  PageDown: "^C",
  Insert: "^V",
};

/** IBM PC keypad keys that WordStar treats as two-key commands. */
const NAMED_TO_SEQ: Record<string, string[]> = {
  Home: ["^Q", "E"],
  End: ["^Q", "X"],
  "C-Home": ["^Q", "R"],
  "C-End": ["^Q", "C"],
  "C-PageUp": ["^W"],
  "C-PageDown": ["^Z"],
  "C-ArrowLeft": ["^A"],
  "C-ArrowRight": ["^F"],
};

export interface KeyMapperOptions {
  ctrlKey: CtrlChoice;
  clipboardKeys: boolean;
  os: string;
}

/**
 * Stateful mapper (Alt + numeric keypad entry needs state). Call `down` for
 * keydown events and `up` for keyup; each returns the WordStar keys produced
 * (possibly none) and whether the browser's default action must be stopped.
 */
export class KeyMapper {
  private altDigits = "";
  constructor(public opts: KeyMapperOptions) {}

  private isWsCtrl(e: KeyboardEvent): boolean {
    switch (this.opts.ctrlKey) {
      case "ctrl":
        return e.ctrlKey;
      case "meta":
        return e.metaKey;
      case "alt":
        return e.altKey;
      case "ctrl+meta":
        return e.ctrlKey || e.metaKey;
      case "ctrl+alt":
        return e.ctrlKey || e.altKey;
    }
  }

  /** `pc`: the PC key, when the keys are WordStar's for it (Enter -> ^M); see pcNames. */
  down(e: KeyboardEvent): { keys: string[]; prevent: boolean; pc?: string } {
    // Phone keyboards often send "Unidentified" (the text arrives as an input event instead).
    if (e.isComposing || e.key === "Dead" || e.key === "Process" || e.key === "Unidentified") return { keys: [], prevent: false };
    const key = e.key;
    const wsCtrl = this.isWsCtrl(e);
    const mac = this.opts.os === "mac";
    const metaIsCtrl = this.opts.ctrlKey === "meta" || this.opts.ctrlKey === "ctrl+meta";
    const altIsCtrl = this.opts.ctrlKey === "alt" || this.opts.ctrlKey === "ctrl+alt";

    if (["Shift", "Control", "Alt", "Meta", "CapsLock", "NumLock", "ScrollLock", "OS", "AltGraph"].includes(key)) {
      if (key === "Alt") this.altDigits = "";
      return { keys: [], prevent: key === "Alt" };
    }

    // Alt + numeric keypad digits: the extended character is entered when Alt is released.
    if (e.altKey && !altIsCtrl && /^Numpad[0-9]$/.test(e.code)) {
      this.altDigits += e.code.slice(6);
      return { keys: [], prevent: true };
    }

    // Host shortcuts that must keep working (Mac Cmd+Q/H/M/Tab/`, etc.).
    if (mac && e.metaKey && !metaIsCtrl) {
      const k = key.toLowerCase();
      if (this.opts.clipboardKeys && k === "c") return { keys: ["Copy"], prevent: true };
      if (this.opts.clipboardKeys && k === "v") return { keys: ["Paste"], prevent: true };
      if (k === "=" || k === "+") return { keys: ["ZoomIn"], prevent: true };
      if (k === "-") return { keys: ["ZoomOut"], prevent: true };
      return { keys: [], prevent: false };
    }
    if (this.opts.clipboardKeys && key === "Insert" && e.ctrlKey) return { keys: ["Copy"], prevent: true };
    if (this.opts.clipboardKeys && key === "Insert" && e.shiftKey) return { keys: ["Paste"], prevent: true };

    if (key === "F11") return { keys: ["Fullscreen"], prevent: true };
    if (key === "F12") return { keys: ["Settings"], prevent: true };
    if (key === "PrintScreen" && e.ctrlKey) return { keys: ["C-PrtSc"], prevent: true };
    // Shift-Tab moves back a field in a dialog box.
    if (key === "Tab" && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) return { keys: ["S-Tab"], prevent: true };

    // Function keys.
    const fm = /^F([1-9]|10)$/.exec(key);
    if (fm) {
      const prefix = e.altKey ? "A-" : e.ctrlKey ? "C-" : e.shiftKey ? "S-" : "";
      return { keys: [prefix + key], prevent: true };
    }

    // Keypad / editing keys.
    if (key === "Escape") return { keys: ["Esc"], prevent: true };
    if (key === "Delete") return { keys: ["Del"], prevent: true };
    const physCtrl = e.ctrlKey || (wsCtrl && !e.altKey);
    if (physCtrl || wsCtrl) {
      const seq = NAMED_TO_SEQ["C-" + key];
      if (seq) return { keys: seq, prevent: true, pc: "C-" + key };
    }
    if (NAMED_TO_SEQ[key]) return { keys: NAMED_TO_SEQ[key], prevent: true, pc: key };
    if (key === "Enter" && wsCtrl) return { keys: ["^J"], prevent: true }; // Ctrl-Enter is a line feed (^J) on the PC
    if (NAMED_TO_CTRL[key]) return { keys: [NAMED_TO_CTRL[key]], prevent: true, pc: key };

    // Ctrl + key.
    if (wsCtrl) {
      if ((key === "=" || key === "+") && !e.altKey) return { keys: ["ZoomIn"], prevent: true };
      if (key === "-" && e.shiftKey === false && e.ctrlKey && !e.altKey && this.opts.ctrlKey === "ctrl") {
        return { keys: ["ZoomOut"], prevent: true };
      }
      let letter = "";
      if (/^[a-zA-Z]$/.test(key)) letter = key.toUpperCase();
      else if (/^Key[A-Z]$/.test(e.code)) letter = e.code.slice(3);
      if (letter) return { keys: ["^" + letter], prevent: true };
      if (key === "6" || key === "^" || e.code === "Digit6") return { keys: ["^6"], prevent: true };
      if (key === "2" || key === "@") return { keys: ["^@"], prevent: true };
      if (key === "\\" || key === "|" || e.code === "Backslash") return { keys: ["^\\"], prevent: true };
      if (key === "[" || key === "{") return { keys: ["Esc"], prevent: true };
      if (key === "]" || key === "}") return { keys: ["^]"], prevent: true };
      if (key === "-" || key === "_") return { keys: ["^-"], prevent: true };
      // Ctrl + other digits produce nothing on the PC; treat them as the digit
      // (handy for ^K0 / ^Q0 typed with Ctrl still held).
      if (/^[0-9]$/.test(key)) return { keys: [key], prevent: true };
      if (/^Digit[0-9]$/.test(e.code)) return { keys: [e.code.slice(5)], prevent: true };
      return { keys: [], prevent: true };
    }

    // Printable characters.
    if ([...key].length === 1) {
      if (e.ctrlKey || e.metaKey) return { keys: [], prevent: false };
      const ch = key === " " ? " " : key;
      if (isRepresentable(ch) && ch.charCodeAt(0) >= 0x20) return { keys: [ch], prevent: true };
      return { keys: [], prevent: true };
    }
    return { keys: [], prevent: false };
  }

  up(e: KeyboardEvent): string[] {
    if (e.key === "Alt" && this.altDigits) {
      const n = parseInt(this.altDigits, 10) % 256;
      this.altDigits = "";
      if (n === 0) return [];
      if (n < 32) return ["^" + String.fromCharCode(64 + n)];
      return [cp437ToUnicode(n)];
    }
    return [];
  }
}

/**
 * Parse WordStar key notation: "^X" = Ctrl-X, "^^" = a caret, "{Name}" = a
 * named key ({Del}, {Esc}, {Enter}, {Tab}, {Ruler}), anything else literal.
 */
/** Names allowed inside {braces} in key definitions; anything else in braces is literal text. */
const KEY_NAMES = /^(Del|Enter|Tab|S-Tab|Esc|Ruler|Copy|Paste|Settings|Fullscreen|ZoomIn|ZoomOut|C-PrtSc|(?:[SCA]-)?F\d{1,2})$/;

export function parseKeys(s: string): string[] {
  const out: string[] = [];
  const chars = [...s];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (c === "^" && i + 1 < chars.length) {
      const n = chars[++i];
      if (n === "^") out.push("^");
      else if (n === "[") out.push("Esc");
      else out.push("^" + n.toUpperCase());
      continue;
    }
    if (c === "{") {
      const close = chars.indexOf("}", i);
      const name = close > i + 1 ? chars.slice(i + 1, close).join("") : "";
      if (KEY_NAMES.test(name)) {
        out.push(name === "Enter" ? "^M" : name === "Tab" ? "^I" : name);
        i = close;
        continue;
      }
    }
    if (c === "\n") {
      out.push("^M");
      continue;
    }
    if (c === "\r") continue;
    out.push(c);
  }
  return out;
}

/** Write keys in WordStar notation (inverse of parseKeys). */
export function formatKeys(keys: string[]): string {
  return keys
    .map((k) => {
      if (k === "^") return "^^";
      if (k === "Esc") return "^[";
      if (k.length === 1) return k;
      if (/^\^.$/.test(k)) return k;
      return `{${k}}`;
    })
    .join("");
}

/** True for a key that is a control key (or the Esc/Del specials). */
export function isCtrlKey(k: string): boolean {
  return k.length === 2 && k[0] === "^";
}

/** The letter of a control key ("^K" -> "K"), or the key itself uppercased. */
export function keyLetter(k: string): string {
  if (isCtrlKey(k)) return k[1];
  return k.length === 1 ? k.toUpperCase() : k;
}
