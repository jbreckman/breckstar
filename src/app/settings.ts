/**
 * User settings (the WSCHANGE equivalents plus display options), persisted
 * by the host.
 */
import { defsFromCodes, type MacroKey, type SmartDefs } from "./smartkey";

export type CtrlChoice = "ctrl" | "meta" | "alt" | "ctrl+meta" | "ctrl+alt";

export interface ShorthandDef {
  description: string;
  /** Key sequence in WordStar notation ("^B", "Sincerely,^M^M"). */
  definition: string;
}

export interface Settings {
  version: 1;
  theme: string;
  font: string;
  /** CSS pixels per font pixel, or "auto". */
  zoom: number | "auto";
  fillWindow: boolean;
  classicRows: number;
  crtAspect: boolean;
  /**
   * Desktop app on Windows/Linux: maximizing the window makes it full screen
   * (no title bar, over the taskbar). Read by the Electron main process too.
   */
  maximizeFullScreen: boolean;
  cursorBlink: boolean;
  /** "block": the character under the cursor in reverse video; "underline": the PC's thin cursor. */
  cursorShape: "block" | "underline";
  /** Misspelled words get a red wavy underline as you type. */
  spellUnderline: boolean;
  /** Which physical modifier key(s) act as WordStar's Ctrl key. */
  ctrlKey: CtrlChoice;
  /** Cmd+C / Cmd+V (Mac) and Ctrl+Ins / Shift+Ins copy the block / paste. */
  clipboardKeys: boolean;
  /** Help level WordStar starts with (0-3). */
  helpLevel: number;
  /** Delay (ms) before a prefix menu (^K ^O ^P ^Q) appears. */
  menuDelay: number;
  /** Function key assignments: "F1", "S-F1", "C-F1", "A-F1" ... -> key sequence in WordStar notation. */
  fkeys: Record<string, string>;
  /** On-screen keyboard toolbar and tapping: "auto" (touch screens), "on" or "off". */
  touchControls: "auto" | "on" | "off";
  /** Show the function-key labels at the bottom of the screen. */
  showFkeyLabels: boolean;
  /** Labels shown for F1-F10 (bottom row) and Shift-F1..F10 (top row). */
  fkeyLabels: Record<string, string>;
  /** Make a .BAK copy when saving over a file. */
  backups: boolean;
  /** Write WordStar 3/4 style high-bit word ends when saving documents. */
  highBitWordEnds: boolean;
  /** Show file names in upper case in the directory, as DOS does. */
  uppercaseNames: boolean;
  /** File extensions hidden from the directory display. */
  hiddenExtensions: string[];
  /** Unerase buffer size in characters (^U). */
  unerasePool: number;
  /** Beep (e.g. typing past the margin with word wrap off). */
  beep: boolean;
  shorthand: Record<string, ShorthandDef>;
  /** Shorthand memory in bytes (WSCHANGE's setting; WordStar ships with 512). */
  shorthandSpace: number;
  personalDictionary: string[];
  /** Default hyphen help, justification, etc. for new editing sessions. */
  hyphenHelp: boolean;
  /**
   * Right justification where a document starts (WSCHANGE's setting). WordStar
   * shipped with it on; BreckStar starts ragged right. ^OJ and .OJ still change it.
   */
  justify: boolean;
  /** Show the ruler line above the text when a document opens (^OT changes it). */
  ruler: boolean;
  /**
   * Find options used when none are typed (WSCHANGE's setting): they fill the
   * Options field of the Find and Find & Replace dialogs. N, A, R and M only
   * count when replacing.
   */
  findOptions: string;
  /** Logged directory to start in ("" = host default). */
  startDirectory: string;
  /** Index: "index every word" default. */
  indexEveryWord: boolean;
  /** Default printer name at "Name of printer?". */
  defaultPrinter: string;
  /** SmartKey keyboard redefinition (see smartkey.ts). */
  smartKey: boolean;
  /** SmartKey's SMART key, which starts and ends a definition (a 7-bit code; ` by default). */
  smartKeyEscape: number;
  /** SmartKey's SS (supershift) key, or -1 for none (~ by default). */
  smartKeyLeadIn: number;
  /** SmartKey definitions: key id -> the keys it sends (see smartkey.ts). */
  smartKeyDefs: SmartDefs;
}

/**
 * The function keys, in WordStar notation: the set on a working WordStar's
 * screen (its labels are below). Ctrl and Alt are WordStar's keyboard template.
 */
export const DEFAULT_FKEYS: Record<string, string> = {
  F1: "^J",
  F2: "^U",
  F3: "^PS",
  F4: "^PB",
  // Starts or ends underlining, like F3.
  F5: "^PS",
  F6: "^KS",
  F7: "^KB",
  F8: "^KK",
  F9: "^QR",
  F10: "^QC",
  "S-F1": "^OD",
  "S-F2": "^OC",
  "S-F3": "^QL",
  "S-F4": "^QN",
  "S-F5": "^KY",
  "S-F6": "^KH",
  "S-F7": "^KV",
  "S-F8": "^KC",
  // Keep the next lines on one page (.CP), or start a new page (.PA), on a line of its own above the cursor.
  "S-F9": "^QS^N.cp 3",
  "S-F10": "^QS^N.pa",
  "C-F1": "^QF",
  "C-F2": "^L",
  "C-F3": "^QA",
  "C-F4": "^QI",
  "C-F5": "^QY",
  "C-F6": "^Q{Del}",
  "C-F7": "^QU",
  "C-F8": "^OO",
  "C-F9": "^QS",
  "C-F10": "^QD",
  "A-F1": "│",
  "A-F2": "─",
  "A-F3": "┌",
  "A-F4": "┐",
  "A-F5": "└",
  "A-F6": "┘",
  "A-F7": "┬",
  "A-F8": "┴",
  "A-F9": "├",
  "A-F10": "┤",
};

/** The labels WordStar shows on the bottom two lines of the editing screen. */
export const DEFAULT_FKEY_LABELS: Record<string, string> = {
  F1: "Help",
  F2: "Undo",
  F3: "Undrlin",
  F4: "Bold",
  F5: "UndLine",
  F6: "Save",
  F7: "Beg Blk",
  F8: "End Blk",
  F9: "Top Fil",
  F10: "Bot Fil",
  "S-F1": "Display",
  "S-F2": "Center",
  "S-F3": "ChkRest",
  "S-F4": "ChkWord",
  "S-F5": "Del Blk",
  "S-F6": "HideBlk",
  "S-F7": "MoveBlk",
  "S-F8": "CopyBlk",
  "S-F9": "NoBreak",
  "S-F10": "Break",
};

/** Function keys whose definition or label changed: [key, old definition, old label]. */
const OLD_FKEYS: Array<[string, string, string]> = [
  ["F5", "^Y", "DelLine"],
  ["F5", "^QS^PS^QD^PS", "UndLine"],
  ["F6", "^T", "DelWord"],
  ["F7", "^B", "Align"],
  ["F8", "{Ruler}", "Ruler"],
  ["F9", "^KS", "Save &"],
  ["F10", "^KD", "Done"],
  ["S-F9", "^KB", "Beg Blk"],
  ["S-F10", "^KK", "End Blk"],
];

/** The shorthand definitions WordStar ships with (Shorthand Menu, p.239). */
export const DEFAULT_SHORTHAND: Record<string, ShorthandDef> = {
  C: { description: "Center", definition: "^OC" },
  M: { description: "Memo", definition: "Memorandum" },
  P: { description: "Previous Paragraph", definition: "^A^QH^M^F" },
  S: { description: "Sincerely", definition: "Sincerely,^M^M^M" },
  T: { description: "Transpose Word", definition: "^T^F^U" },
};

export function defaultSettings(os: string): Settings {
  return {
    version: 1,
    theme: "mono",
    font: "vga9x16",
    zoom: "auto",
    fillWindow: true,
    classicRows: 25,
    crtAspect: false,
    maximizeFullScreen: true,
    cursorBlink: true,
    cursorShape: "block",
    spellUnderline: true,
    ctrlKey: "ctrl",
    clipboardKeys: true,
    helpLevel: 2,
    menuDelay: 1000,
    fkeys: { ...DEFAULT_FKEYS },
    showFkeyLabels: false,
    fkeyLabels: { ...DEFAULT_FKEY_LABELS },
    backups: true,
    highBitWordEnds: false,
    uppercaseNames: os !== "linux",
    hiddenExtensions: [".COM", ".EXE", ".OVR", ".$A$", ".$B$", ".$C$", ".DS_STORE"],
    unerasePool: 500,
    beep: true,
    shorthand: structuredClone(DEFAULT_SHORTHAND),
    shorthandSpace: 512,
    touchControls: "auto",
    personalDictionary: [],
    hyphenHelp: false,
    justify: false,
    ruler: false,
    findOptions: "G",
    startDirectory: "",
    indexEveryWord: false,
    defaultPrinter: "SYSTEM",
    smartKey: true,
    smartKeyEscape: 0x60,
    smartKeyLeadIn: 0x7e,
    smartKeyDefs: {},
  };
}

/** Merge stored settings over the defaults, ignoring anything malformed. */
export function mergeSettings(stored: unknown, os: string): Settings {
  const s = defaultSettings(os);
  if (!stored || typeof stored !== "object") return s;
  const o = stored as Record<string, unknown>;
  for (const k of Object.keys(s) as (keyof Settings)[]) {
    if (!(k in o)) continue;
    const v = o[k];
    const d = s[k];
    if (typeof d === typeof v || (k === "zoom" && (v === "auto" || typeof v === "number"))) {
      if (d && typeof d === "object" && !Array.isArray(d) && v && typeof v === "object") {
        (s as unknown as Record<string, unknown>)[k] = { ...(d as object), ...(v as object) };
      } else (s as unknown as Record<string, unknown>)[k] = v;
    }
  }
  if (o.shorthand && typeof o.shorthand === "object") s.shorthand = o.shorthand as Record<string, ShorthandDef>;
  if (o.smartKeyDefs && typeof o.smartKeyDefs === "object") {
    const codes: Record<string, number[]> = {};
    const defs: SmartDefs = {};
    for (const [k, v] of Object.entries(o.smartKeyDefs as Record<string, unknown>)) {
      if (!Array.isArray(v) || !v.length) continue;
      // Earlier versions kept key codes (SmartKey 3.2).
      const n = Number(k);
      if (Number.isInteger(n) && n >= 0 && n < 256 && v.every((c) => Number.isInteger(c) && c >= 0 && c < 128)) codes[k] = v as number[];
      else if (v.every((m) => m && typeof m === "object" && typeof m.k === "string" && (m.n === undefined || typeof m.n === "string")))
        defs[k] = (v as MacroKey[]).map((m) => (m.n === undefined ? { k: m.k } : { k: m.k, n: m.n }));
    }
    const lead = typeof o.smartKeyLeadIn === "number" && o.smartKeyLeadIn >= 0 ? String.fromCharCode(o.smartKeyLeadIn) : "~";
    s.smartKeyDefs = { ...defsFromCodes(codes, lead), ...defs };
  }
  // Function keys still as an earlier version shipped them take the new set; changed ones stay.
  for (const [k, def, label] of OLD_FKEYS) {
    if (s.fkeys[k] === def) s.fkeys[k] = DEFAULT_FKEYS[k];
    if (s.fkeyLabels[k] === label) s.fkeyLabels[k] = DEFAULT_FKEY_LABELS[k];
  }
  // SmartKey 3.2's defaults (escape ~, no lead-in) become SmartKey II Plus's (SMART `, SS ~).
  if (o.smartKeyEscape === 0x7e && o.smartKeyLeadIn === -1) {
    s.smartKeyEscape = 0x60;
    s.smartKeyLeadIn = 0x7e;
  }
  if (!(s.smartKeyEscape >= 0 && s.smartKeyEscape < 128)) s.smartKeyEscape = 0x60;
  if (!(s.smartKeyLeadIn >= -1 && s.smartKeyLeadIn < 128) || s.smartKeyLeadIn === s.smartKeyEscape) s.smartKeyLeadIn = -1;
  s.helpLevel = Math.max(0, Math.min(4, Math.round(s.helpLevel)));
  return s;
}
