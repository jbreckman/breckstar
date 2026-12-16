/**
 * The settings screen (F12, or the application menu): this program's
 * equivalent of WSCHANGE, drawn in WordStar's style. Press a letter to
 * change a setting; display changes show at once. Esc saves and returns,
 * ^U discards the changes.
 */
import { F_BRIGHT, F_REVERSE, type Framebuffer } from "../screen/framebuffer";
import { FONTS } from "../screen/fonts";
import { THEMES } from "../screen/themes";
import type { App, View } from "./app";
import { escapeRich } from "./app";
import { formatKeys, parseKeys } from "./keys";
import { defaultSettings, type CtrlChoice, type Settings } from "./settings";
import { fixkeyMenu } from "./fixkey";
import { showCode } from "./smartkey";
import { BoxPanel, drawBox, rememberAnswer, type Panel } from "./ui";
import { addPersonalWord, removePersonalWord } from "./spell";

interface Item {
  key: string;
  label: string;
  value: (s: Settings) => string;
  change: (app: App, s: Settings) => Promise<void> | void;
  /** Shown only where this is true (default: everywhere). */
  only?: (app: App) => boolean;
}

/** The items this host shows. */
const shown = (app: App, items: Item[]) => items.filter((i) => !i.only || i.only(app));

const onOff = (b: boolean) => (b ? "ON" : "OFF");

function cycle<T>(list: readonly T[], cur: T): T {
  const i = list.indexOf(cur);
  return list[(i + 1) % list.length];
}

const CTRL_CHOICES: { id: CtrlChoice; name: string }[] = [
  { id: "ctrl", name: "Ctrl" },
  { id: "meta", name: "Cmd / Win key" },
  { id: "ctrl+meta", name: "Ctrl or Cmd" },
  { id: "alt", name: "Alt / Option" },
  { id: "ctrl+alt", name: "Ctrl or Alt" },
];

async function askNumber(app: App, q: string, min: number, max: number): Promise<number | null> {
  for (;;) {
    const r = await app.prompt(q, { maxLength: 6 });
    if (r.kind !== "ok" || !r.value.trim()) return null;
    const n = Number(r.value.trim());
    if (Number.isFinite(n) && n >= min && n <= max) return n;
    await app.message(`Type a number from ${min} to ${max}.`);
  }
}

const DISPLAY: Item[] = [
  { key: "A", label: "Screen colors", value: (s) => THEMES.find((t) => t.id === s.theme)?.name ?? s.theme, change: (_a, s) => void (s.theme = cycle(THEMES.map((t) => t.id), s.theme)) },
  { key: "B", label: "Character set", value: (s) => FONTS.find((f) => f.id === s.font)?.name ?? s.font, change: (_a, s) => void (s.font = cycle(FONTS.map((f) => f.id), s.font)) },
  {
    key: "C",
    label: "Zoom",
    value: (s) => (s.zoom === "auto" ? "Auto" : `${s.zoom}x`),
    change: async (app, s) => {
      const r = await app.prompt("Zoom (Enter for automatic; 1 to 8, e.g. 1.5)?", { maxLength: 5 });
      if (r.kind !== "ok") return;
      const v = r.value.trim().replace(/x$/i, "");
      if (!v || /^a/i.test(v)) s.zoom = "auto";
      else if (Number(v) >= 0.5 && Number(v) <= 8) s.zoom = Number(v);
      else await app.message("Type a zoom from 0.5 to 8, or press Enter for automatic.");
    },
  },
  { key: "D", label: "Fill the window", value: (s) => onOff(s.fillWindow), change: (_a, s) => void (s.fillWindow = !s.fillWindow) },
  { key: "E", label: "Classic rows", value: (s) => String(s.classicRows), change: (_a, s) => void (s.classicRows = cycle([25, 43, 50], s.classicRows)) },
  { key: "F", label: "CRT 4:3 shape", value: (s) => onOff(s.crtAspect), change: (_a, s) => void (s.crtAspect = !s.crtAspect) },
  { key: "G", label: "Cursor blinks", value: (s) => onOff(s.cursorBlink), change: (_a, s) => void (s.cursorBlink = !s.cursorBlink) },
  {
    key: "8",
    label: "Cursor shape",
    value: (s) => (s.cursorShape === "underline" ? "Underline" : "Block"),
    change: (_a, s) => void (s.cursorShape = s.cursorShape === "underline" ? "block" : "underline"),
  },
  { key: "H", label: "Fkey labels", value: (s) => onOff(s.showFkeyLabels), change: (_a, s) => void (s.showFkeyLabels = !s.showFkeyLabels) },
  { key: "I", label: "Beep", value: (s) => onOff(s.beep), change: (_a, s) => void (s.beep = !s.beep) },
  {
    key: "6",
    label: "Max: full screen",
    value: (s) => onOff(s.maximizeFullScreen),
    change: (_a, s) => void (s.maximizeFullScreen = !s.maximizeFullScreen),
    // macOS's green button already goes full screen.
    only: (app) => app.host.kind === "electron" && app.host.os !== "mac",
  },
];

const KEYBOARD: Item[] = [
  { key: "K", label: "Ctrl key is", value: (s) => CTRL_CHOICES.find((c) => c.id === s.ctrlKey)?.name ?? s.ctrlKey, change: (_a, s) => void (s.ctrlKey = cycle(CTRL_CHOICES.map((c) => c.id), s.ctrlKey)) },
  { key: "L", label: "Copy/paste keys", value: (s) => onOff(s.clipboardKeys), change: (_a, s) => void (s.clipboardKeys = !s.clipboardKeys) },
  {
    key: "M",
    label: "Menu delay",
    value: (s) => `${s.menuDelay} ms`,
    change: async (app, s) => {
      const n = await askNumber(app, "Delay before ^K ^O ^P ^Q menus appear, in milliseconds (0-5000)?", 0, 5000);
      if (n !== null) s.menuDelay = Math.round(n);
    },
  },
  {
    key: "N",
    label: "Start help level",
    value: (s) => String(s.helpLevel),
    change: (app, s) => {
      s.helpLevel = (s.helpLevel + 4) % 5;
      app.helpLevel = s.helpLevel;
    },
  },
  {
    key: "J",
    label: "Touch toolbar",
    value: (s) => ({ auto: "Auto (touch)", on: "ON", off: "OFF" })[s.touchControls],
    change: (_a, s) => void (s.touchControls = cycle(["auto", "on", "off"] as const, s.touchControls)),
  },
  { key: "O", label: "Function keys", value: () => "(press O)", change: (app, s) => functionKeys(app, s) },
  {
    key: "P",
    label: "Unerase size",
    value: (s) => `${s.unerasePool} chars`,
    change: async (app, s) => {
      const n = await askNumber(app, "Largest deletion ^U can restore, in characters (1-100000)?", 1, 100000);
      if (n !== null) s.unerasePool = Math.round(n);
    },
  },
  {
    key: "Q",
    label: "Shorthand space",
    value: (s) => `${s.shorthandSpace} bytes`,
    change: async (app, s) => {
      const n = await askNumber(app, "Shorthand memory in bytes (512-8192)?", 512, 8192);
      if (n !== null) s.shorthandSpace = Math.round(n);
    },
  },
  { key: "9", label: "Spelling marks", value: (s) => onOff(s.spellUnderline), change: (_a, s) => void (s.spellUnderline = !s.spellUnderline) },
  { key: "0", label: "Personal dict.", value: (s) => `${s.personalDictionary.length} word${s.personalDictionary.length === 1 ? "" : "s"}`, change: (app) => personalDictionary(app) },
  {
    key: "Z",
    label: "SmartKey",
    value: (s) => (s.smartKey ? `ON  (${showCode(s.smartKeyEscape)} defines)` : "OFF"),
    change: (app, s) => fixkeyMenu(app, s),
  },
];

const FILES: Item[] = [
  { key: "R", label: "Make .BAK files", value: (s) => onOff(s.backups), change: (_a, s) => void (s.backups = !s.backups) },
  { key: "S", label: "Upper-case names", value: (s) => onOff(s.uppercaseNames), change: (_a, s) => void (s.uppercaseNames = !s.uppercaseNames) },
  { key: "T", label: "WS3 word ends", value: (s) => onOff(s.highBitWordEnds), change: (_a, s) => void (s.highBitWordEnds = !s.highBitWordEnds) },
  {
    key: "U",
    label: "Hide extensions",
    value: (s) => s.hiddenExtensions.join(" ") || "(none)",
    change: async (app, s) => {
      const r = await app.prompt("Extensions to hide from the directory (e.g. .COM .EXE)?", { initial: s.hiddenExtensions.join(" "), maxLength: 70 });
      if (r.kind === "ok") s.hiddenExtensions = r.value.split(/[\s,;]+/).filter(Boolean).map((x) => (x.startsWith(".") ? x : "." + x).toUpperCase());
    },
  },
  {
    key: "V",
    label: "Start directory",
    value: (s) => s.startDirectory || "(home folder)",
    change: async (app, s) => {
      const r = await app.prompt("Directory to log onto at startup (Enter for the home folder)?", { initial: s.startDirectory, maxLength: 200 });
      if (r.kind === "ok") s.startDirectory = r.value.trim();
    },
  },
  {
    key: "W",
    label: "Default printer",
    value: (s) => s.defaultPrinter,
    change: (_a, s) => void (s.defaultPrinter = cycle(["SYSTEM", "PDF", "ASCII", "XTRACT"], s.defaultPrinter)),
  },
  { key: "X", label: "Hyphen help", value: (s) => onOff(s.hyphenHelp), change: (_a, s) => void (s.hyphenHelp = !s.hyphenHelp) },
  { key: "Y", label: "Index every word", value: (s) => onOff(s.indexEveryWord), change: (_a, s) => void (s.indexEveryWord = !s.indexEveryWord) },
  { key: "4", label: "Right justify", value: (s) => onOff(s.justify), change: (_a, s) => void (s.justify = !s.justify) },
  { key: "5", label: "Ruler line", value: (s) => onOff(s.ruler), change: (_a, s) => void (s.ruler = !s.ruler) },
  {
    key: "7",
    label: "Find options",
    value: (s) => s.findOptions || "(none)",
    change: async (app, s) => {
      const r = await app.prompt("Find options to use when you type none (e.g. G)?", { initial: s.findOptions, maxLength: 16 });
      if (r.kind !== "ok") return;
      const v = r.value.toUpperCase().replace(/\s+/g, "");
      if (/^[WUB?GMNRA0-9]*$/.test(v)) s.findOptions = v;
      else await app.message("Options are W U B ? G M N R A and a number.");
    },
  },
];

const ALL = [...DISPLAY, ...KEYBOARD, ...FILES];

/** Visible width of a rich string ({} marks highlighting, {{ }} are literal braces). */
function visible(r: string): number {
  return r.replace(/\{\{|\}\}/g, "x").replace(/[{}]/g, "").length;
}

/** One item: " K Label........... value", 39 columns. */
function itemRow(it: Item, s: Settings): string {
  let v = it.value(s);
  if (v.length > 18) v = v.slice(0, 17) + ".";
  return ` {${it.key}} ${it.label.padEnd(17)}${escapeRich(v)}`;
}

/** Two columns of items, 39 columns each. */
function pairRows(left: Item[], right: Item[], s: Settings): string[] {
  const rows: string[] = [];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const l = left[i] ? itemRow(left[i], s) : "";
    const r = right[i] ? itemRow(right[i], s) : "";
    rows.push(l + " ".repeat(Math.max(1, 39 - visible(l))) + r);
  }
  return rows;
}

class SettingsView implements View {
  constructor(
    private app: App,
    private s: Settings,
  ) {}
  rows(): string[] {
    const s = this.s;
    return [
      "  {DISPLAY}                                {KEYBOARD AND EDITING}",
      ...pairRows(shown(this.app, DISPLAY), KEYBOARD, s),
      "",
      "  {FILES, PRINTING AND NEW DOCUMENTS}",
      ...pairRows(FILES.slice(0, 5), FILES.slice(5), s),
      "",
      ...(this.app.host.kind === "browser"
        ? [" {1} upload files to this disk   {2} download a file   {3} use a folder as drive B:"]
        : []),
      " {Esc} save and return    {^U} cancel changes    {!} restore all defaults",
    ];
  }
  /** The whole settings box, and the notes under it. */
  minRows(): number {
    return 1 + this.rows().length + 2 + 2;
  }
  draw(fb: Framebuffer) {
    const app = this.app;
    fb.fill(0, 0, fb.cols, 32, F_REVERSE);
    fb.text(0, 0, app.cmd.slice(0, 2), F_REVERSE);
    const t = "Settings";
    fb.text(0, Math.floor((fb.cols - t.length) / 2), t, F_REVERSE);
    let row = 1;
    if (app.panel) {
      app.panel.draw(fb, row);
      return;
    }
    row += drawBox(fb, row, "SETTINGS", this.rows());
    const notes = [
      `Screen: ${fb.cols} columns by ${fb.rows} rows.  Zoom keys: ${app.host.os === "mac" ? "Cmd" : "Ctrl"}+= and ${app.host.os === "mac" ? "Cmd" : "Ctrl"}+-.  F11: full screen.`,
      "Settings are saved for this computer" + (app.host.kind === "browser" ? " (in this browser)." : "."),
    ];
    for (const n of notes) if (row < fb.rows) fb.text(row++, 1, n.slice(0, fb.cols - 2), F_BRIGHT);
    fb.setCursor(0, 0, false);
  }
}

/** Show the settings screen until Esc (save) or ^U (discard). */
export async function settingsScreen(app: App): Promise<void> {
  const before = structuredClone(app.settings);
  const s = app.settings;
  const prevView = app.view;
  const prevPanel = app.panel;
  const prevCmd = app.cmd;
  app.panel = null;
  const view = new SettingsView(app, s);
  app.view = view;
  try {
    for (;;) {
      app.cmd = "";
      const k = (await app.input.next()).k;
      if (k === "Esc" || k === "Settings") {
        await app.saveSettings();
        return;
      }
      if (k === "^U") {
        // Words added to or taken from the personal dictionary are already saved.
        Object.assign(s, before, { personalDictionary: s.personalDictionary });
        app.helpLevel = s.helpLevel;
        return;
      }
      if (app.host.kind === "browser" && (k === "1" || k === "2" || k === "3")) {
        await browserFiles(app, k);
        continue;
      }
      if (k === "!") {
        const a = await app.ask("Restore every setting to its original value (Y/N)?");
        if (a) {
          const d = defaultSettings(app.host.os);
          // Keep the user's own word lists.
          Object.assign(s, d, { personalDictionary: s.personalDictionary, shorthand: s.shorthand, smartKeyDefs: s.smartKeyDefs });
          app.helpLevel = s.helpLevel;
        }
      } else {
        const item = shown(app, ALL).find((i) => i.key === (k.length === 1 ? k.toUpperCase() : ""));
        if (!item) {
          app.beep();
          continue;
        }
        app.cmd = item.key;
        await item.change(app, s);
      }
      app.applyDisplaySettings();
    }
  } finally {
    app.applyDisplaySettings();
    app.view = prevView;
    app.panel = prevPanel;
    app.cmd = prevCmd;
  }
}

/**
 * The personal dictionary: the words the spelling check and the red underline
 * accept besides the dictionary's own. Typing a word adds it, or takes it out
 * if it is already there. (A word can also be added at ^QL or ^QN with A.)
 */
async function personalDictionary(app: App) {
  for (;;) {
    const words = [...app.settings.personalDictionary].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    const per = Math.max(1, Math.floor((app.fb.cols - 2) / 20));
    const list: string[] = [];
    for (let i = 0; i < words.length; i += per) list.push(" " + words.slice(i, i + per).map((w) => escapeRich(w.length > 18 ? w.slice(0, 17) + "~" : w).padEnd(19)).join(" "));
    const above: Panel = new BoxPanel("PERSONAL DICTIONARY", () => [
      ...(list.length ? list : ["  (no words yet)"]),
      "",
      "  Type a word to add it, or one in the list to take it out; {Enter} alone: done.",
    ]);
    const r = await app.prompt("Word to add or remove?", { maxLength: 40, above });
    const w = r.kind === "ok" ? r.value.trim() : "";
    if (!w) return;
    if (/\s/.test(w)) {
      await app.message("Type one word at a time.");
      continue;
    }
    if (app.settings.personalDictionary.some((x) => x.toLowerCase() === w.toLowerCase())) await removePersonalWord(app, w);
    else await addPersonalWord(app, w);
  }
}

/** Change a function key's definition (and its label for F1-F10 and Shift-F1-F10). */
async function functionKeys(app: App, s: Settings) {
  const names: Record<string, string> = { "": "", "S-": "Shift-", "C-": "Ctrl-", "A-": "Alt-" };
  const panelLines = () => {
    const out = ["  {Key}       {Definition}           {Key}         {Definition}"];
    for (let i = 1; i <= 10; i++) {
      const a = `F${i}`;
      const b = `S-F${i}`;
      out.push(`  ${a.padEnd(10)}${escapeRich((s.fkeys[a] ?? "").slice(0, 20)).padEnd(23)}${("Shift-F" + i).padEnd(14)}${escapeRich((s.fkeys[b] ?? "").slice(0, 20))}`);
    }
    out.push("");
    for (let i = 1; i <= 10; i++) {
      const a = `C-F${i}`;
      const b = `A-F${i}`;
      out.push(`  ${("Ctrl-F" + i).padEnd(10)}${escapeRich((s.fkeys[a] ?? "").slice(0, 20)).padEnd(23)}${("Alt-F" + i).padEnd(14)}${escapeRich((s.fkeys[b] ?? "").slice(0, 20))}`);
    }
    return out;
  };
  const panel = {
    height: () => 3 + panelLines().length,
    draw: (fb: Framebuffer, row: number) => {
      const used = drawBox(fb, row, "FUNCTION KEYS", [
        " Press the function key to change (with Shift, Ctrl or Alt if you like).",
        " Definitions use WordStar notation: ^KS = Ctrl-K S,  {Del},  {Enter},  ^^ = a caret.",
        " {Esc} done",
      ]);
      panelLines().forEach((l, i) => {
        fb.fill(row + used + i, 0, fb.cols, 32, 0);
        fb.rich(row + used + i, 0, l, 0, 0);
      });
    },
  };
  for (;;) {
    const k = (await app.withPanel(panel, () => app.input.next())).k;
    if (k === "Esc" || k === "^U") return;
    const m = /^([SCA]-)?F(\d+)$/.exec(k);
    if (!m) {
      app.beep();
      continue;
    }
    const mod = m[1] ?? "";
    const label = `${names[mod]}F${m[2]}`;
    rememberAnswer("fkey-def", s.fkeys[k] ?? "");
    const r = await app.prompt(`New definition for ${label}?`, { initial: s.fkeys[k] ?? "", recall: "fkey-def", maxLength: 70 });
    if (r.kind !== "ok") continue;
    const def = formatKeys(parseKeys(r.value));
    if (def) s.fkeys[k] = r.value;
    else delete s.fkeys[k];
    if (mod === "" || mod === "S-") {
      const lr = await app.prompt(`Label for ${label} (7 characters)?`, { initial: s.fkeyLabels[k] ?? "", maxLength: 7 });
      if (lr.kind === "ok") s.fkeyLabels[k] = lr.value;
    }
  }
}

/** Browser only: move files between this computer and WordStar's disk. */
async function browserFiles(app: App, k: string) {
  const host = app.host;
  if (k === "1" && host.importFiles) {
    const paths = await host.importFiles();
    await app.directory.load(app.logged);
    if (paths.length) await app.message(`${paths.length} file${paths.length === 1 ? "" : "s"} copied to ${host.fs.label(host.fs.dirname(paths[0]))}.`);
  } else if (k === "2" && host.exportFile) {
    const r = await app.prompt("File to download?", { file: true, recall: "download", maxLength: 64 });
    if (r.kind !== "ok" || !r.value.trim()) return;
    const p = await app.findExisting(app.resolvePath(r.value.trim()));
    if (!p) return void (await app.message("Can't find that file. It may be misspelled or on a different disk or directory."));
    await host.exportFile(p);
  } else if (k === "3" && host.mountFolder) {
    const root = await host.mountFolder();
    if (!root) return void (await app.message("No folder was chosen. (Using a folder needs Chrome or Edge.)"));
    app.logged = root;
    await app.directory.load(root);
    await app.message(`The folder is now drive ${root.replace(/[:\\/]+$/, "")}: and is the logged drive.`);
  }
}
