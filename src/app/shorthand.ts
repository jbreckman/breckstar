/**
 * Shorthand (Esc): the Shorthand Menu, the definitions screen (?) and the
 * expansion of a definition into keystrokes. Works in the editor and at the
 * Opening Menu: the expansion is pushed to the front of the keyboard queue,
 * so a definition can contain any command, including other shorthands.
 * ^U stops a running (or looping) expansion.
 */
import { F_BRIGHT } from "../screen/framebuffer";
import { formatDollars, formatResult } from "../core/mathexpr";
import { escapeRich, type App } from "./app";
import { parseKeys } from "./keys";
import type { ShorthandDef } from "./settings";
import { drawBox, editField, Field, rememberAnswer, type Panel } from "./ui";
import { shorthandHelp } from "./help";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Today's date as WordStar's @ inserts it: "September 28, 1987". */
export function formatDate(d: Date): string {
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** The time as WordStar's ! inserts it: "9:30 AM". */
export function formatTime(d: Date): string {
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

/** The fixed part of the menu (verified from the image, p.238/p.67). */
const MENU_ROWS = [
  " {?} display and/or change definitions                     {^J} help",
  "",
  " {=} result from last ^QM or ^KM math                       {$} formatted number",
  " {#} last ^QM math equation                                 {@} today's date",
  "                                                          {!} current time",
];

/** Definitions changed with "Store changes onto disk? N" last for this session only. */
let sessionDefs: Record<string, ShorthandDef> | null = null;

function definitions(app: App): Record<string, ShorthandDef> {
  return sessionDefs ?? app.settings.shorthand;
}

/** Digits before letters, as the menu lists them. */
function sortedKeys(defs: Record<string, ShorthandDef>): string[] {
  return Object.keys(defs)
    .filter((k) => /^[A-Z0-9]$/.test(k))
    .sort((a, b) => (/\d/.test(a) === /\d/.test(b) ? a.localeCompare(b) : /\d/.test(a) ? -1 : 1));
}

/** Bytes a set of definitions uses in WordStar's 512-byte shorthand memory (402 free with the defaults). */
export function bytesUsed(defs: Record<string, ShorthandDef>): number {
  let n = 1;
  for (const k of sortedKeys(defs)) n += defs[k].description.length + parseKeys(defs[k].definition).length + 5;
  return n;
}

/** Stored notation ("Sincerely,^M") -> a prompt field value with real control characters. */
export function defToField(def: string): string {
  let out = "";
  for (let i = 0; i < def.length; i++) {
    const c = def[i];
    if (c === "^" && i + 1 < def.length) {
      const n = def[++i];
      if (n === "^") out += "^";
      else {
        const code = n.toUpperCase().charCodeAt(0);
        out += code >= 64 && code < 96 ? String.fromCharCode(code - 64) : "^" + n;
      }
    } else out += c;
  }
  return out;
}

/** A prompt field value -> stored notation. */
export function fieldToDef(v: string): string {
  let out = "";
  for (const c of v) {
    const code = c.charCodeAt(0);
    if (c === "\n") out += "^M";
    else if (code < 0x20) out += "^" + String.fromCharCode(code + 64);
    else if (c === "^") out += "^^";
    else out += c;
  }
  return out;
}

/** User definitions listed under the menu: three columns, filled across. */
function listRows(defs: Record<string, ShorthandDef>, cols: number): string[] {
  const keys = sortedKeys(defs);
  const pad = Math.max(0, Math.floor((cols - 80) / 2));
  const rows: string[] = [];
  for (let i = 0; i < keys.length; i += 3) {
    let r = " ".repeat(pad);
    keys.slice(i, i + 3).forEach((k, j) => {
      const cell = ` {${k}} ${escapeRich(defs[k].description)}`;
      const width = 1 + 1 + 1 + defs[k].description.length;
      r += j < 2 ? cell + " ".repeat(Math.max(1, 28 - width)) : cell;
    });
    rows.push(r);
  }
  return rows;
}

/** Push text to be typed (as if from the keyboard) in front of the queue. */
function typeText(app: App, keys: string[]) {
  app.input.unshift(keys.map((k) => ({ k, synthetic: true })));
}

/** Esc: read the shorthand character (showing the menu after the delay) and expand it. */
export async function shorthand(app: App, _ed?: unknown): Promise<void> {
  const prevCmd = app.cmd;
  app.cmd = "";
  const defs = () => definitions(app);
  const panel: Panel = {
    height: (cols) => MENU_ROWS.length + 2 + listRows(defs(), cols).length,
    draw: (fb, row) => {
      const used = drawBox(fb, row, "SHORTHAND MENU", MENU_ROWS);
      listRows(defs(), fb.cols).forEach((l, i) => {
        fb.fill(row + used + i, 0, fb.cols, 32, 0);
        fb.rich(row + used + i, 0, l, 0, F_BRIGHT);
      });
    },
  };
  let key = app.helpLevel >= 2 ? await app.input.nextWithin(app.settings.menuDelay) : await app.input.next();
  if (!key) key = await app.withPanel(panel, () => app.input.next());
  app.cmd = prevCmd;
  const k = key.k;
  const now = new Date();
  switch (k) {
    case "^U":
    case " ":
    case "Esc":
      return;
    case "?":
      return defineScreen(app);
    case "^J":
      return shorthandHelp(app);
    case "=":
      return typeText(app, [...formatResult(app.lastMath)]);
    case "$":
      return typeText(app, [...formatDollars(app.lastMath)]);
    case "#":
      return typeText(app, [...app.lastEquation]);
    case "@":
      return typeText(app, [...formatDate(now)]);
    case "!":
      return typeText(app, [...formatTime(now)]);
  }
  const c = k.length === 1 ? k.toUpperCase() : "";
  const def = c ? defs()[c] : undefined;
  if (!def) {
    app.beep();
    return;
  }
  typeText(app, parseKeys(def.definition));
}

/** "?": display and change definitions (p.240). */
async function defineScreen(app: App) {
  const defs: Record<string, ShorthandDef> = structuredClone(definitions(app));
  let changed = false;
  let scroll = 0;
  const space = app.settings.shorthandSpace || 512;
  /** The question row inside the box, with its field. */
  let question = "Character to be defined?";
  let hint = "    (Enter {◄┘} when done.)";
  let field = new Field("");
  const listLines = () => {
    const out: string[] = [];
    for (const k of sortedKeys(defs)) {
      out.push(`{${k}}   ${escapeRich(defs[k].description)}`);
      out.push("    " + escapeRich(defs[k].definition.replace(/\^\[/g, "Esc")));
    }
    return out;
  };
  const panel: Panel = {
    height: () => app.fb.rows - 1,
    draw: (fb, row) => {
      const rows = [
        " To change a definition, enter a number or letter from the table below.",
        " To create a new definition, enter a new number or letter.",
        " To put a control key into a definition, press {^P}, then the control key.",
        "",
      ];
      const used = drawBox(fb, row, "SHORTHAND", rows);
      const qRow = row + used - 2;
      const pad = Math.floor((fb.cols - 80) / 2);
      const qc = fb.text(qRow, 2 + Math.max(0, pad), question, F_BRIGHT);
      field.draw(fb, qRow, qc + 1);
      if (hint) fb.rich(qRow, qc + 1 + Math.max(1, field.value.length + 1), hint, 0, F_BRIGHT);
      let r = row + used;
      for (; r < fb.rows; r++) fb.fill(r, 0, fb.cols, 32, 0);
      r = row + used;
      fb.rich(r++, 0, `MENU & KEY DEFINITIONS   Bytes available: ${Math.max(0, space - bytesUsed(defs))}`, 0, F_BRIGHT);
      const lines = listLines();
      const room = fb.rows - r;
      scroll = Math.max(0, Math.min(scroll, lines.length - room));
      lines.slice(scroll, scroll + room).forEach((l) => fb.rich(r++, 0, l, 0, 0));
      if (lines.length > room) fb.rich(row + used, 48, "{^W} scroll up   {^Z} scroll down", 0, 0);
    },
  };
  await app.withPanel(panel, async () => {
    for (;;) {
      question = "Character to be defined?";
      hint = "    (Enter {◄┘} when done.)";
      field = new Field("");
      const k = (await app.input.next()).k;
      if (k === "^M" || k === "^U") break;
      if (k === "^W" || k === "^Z") {
        scroll += k === "^Z" ? 2 : -2;
        continue;
      }
      const c = k.length === 1 ? k.toUpperCase() : "";
      if (!/^[A-Z0-9]$/.test(c)) {
        app.beep();
        continue;
      }
      const cur = defs[c];
      // Description (^R shows the current one).
      question = `Character to be defined? ${c}    Description for ESC menu?`;
      hint = "";
      field = new Field("");
      rememberAnswer("shorthand-description", cur?.description ?? "");
      const d = await editField(app.input, field, { maxLength: 50, recall: "shorthand-description" }, app);
      if (d.kind === "cancel") continue;
      question = `Character to be defined? ${c}    Definition?`;
      field = new Field("");
      rememberAnswer("shorthand-definition", cur ? defToField(cur.definition) : "");
      const v = await editField(app.input, field, { maxLength: 80, recall: "shorthand-definition", controls: true }, app);
      if (v.kind === "cancel") continue;
      const description = d.value.trim();
      const definition = fieldToDef(v.kind === "ok" ? v.value : "");
      const next = { ...defs };
      if (!description && !definition) delete next[c];
      else next[c] = { description, definition };
      if (bytesUsed(next) > space) {
        await app.message("Not enough space to store that definition. Increase the shorthand space in Settings (F12).");
        continue;
      }
      for (const key of Object.keys(defs)) delete defs[key];
      Object.assign(defs, next);
      changed = true;
    }
  });
  if (!changed) return;
  const store = await app.ask("Store changes onto disk?");
  if (store === null) return;
  if (store) {
    app.settings.shorthand = defs;
    sessionDefs = null;
    await app.saveSettings();
  } else sessionDefs = defs;
}
