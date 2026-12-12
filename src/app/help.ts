/**
 * The help system: ^J while editing, J at the Opening Menu, and Esc ^J
 * (shorthand). Help screens come from helptext.ts and are split into
 * screens that fit the display; Esc moves on, ^U returns.
 */
import { F_BORDER, F_BRIGHT, type Framebuffer } from "../screen/framebuffer";
import type { App } from "./app";
import type { Editor } from "./editor";
import { keyLetter } from "./keys";
import { HELP } from "./helptext";
import { BoxPanel, centerPad, editField, Field, StackPanel, TextPanel, type Panel } from "./ui";

/** Lines shown under the Edit Menu by ^J. */
const EDIT_HELP_INTRO = [
  "Hold down the Ctrl key and press the letter of the command you want help with.",
  "Press {?} for the status line and screen, {.} for dot commands, {^J} to set the",
  "help level, a function key for the function and PC keys, {Esc} to return.",
];

const OPENING_HELP_INTRO = [
  "Type the letter of the command you want help with.",
  "Press {J} again to set the help level, or {Esc} to return.",
];

const GROUP_PROMPT = "Press the letter of the command you want help with, or {Esc} to return.";

/** Help text lines followed by a horizontal rule. */
class HelpPanel implements Panel {
  constructor(private lines: string[]) {}
  height() {
    return this.lines.length + 1;
  }
  draw(fb: Framebuffer, row: number) {
    this.lines.forEach((l, i) => {
      fb.fill(row + i, 0, fb.cols, 32, 0);
      fb.rich(row + i, 0, l, 0, F_BRIGHT);
    });
    fb.fill(row + this.lines.length, 0, fb.cols, 0xc4, F_BORDER);
  }
}

/**
 * Split help lines into screens of at most `maxRows` lines. A line holding
 * only "\f" forces a new screen; otherwise a screen is broken at a blank
 * line near its end when there is one. Blank lines at the top or bottom of
 * a screen are dropped.
 */
export function paginate(lines: string[], maxRows: number): string[][] {
  const max = Math.max(1, maxRows);
  const pages: string[][] = [];
  const trim = (p: string[]) => {
    let a = 0;
    let b = p.length;
    while (a < b && p[a].trim() === "") a++;
    while (b > a && p[b - 1].trim() === "") b--;
    return p.slice(a, b);
  };
  const sections: string[][] = [[]];
  for (const l of lines) {
    if (l === "\f") sections.push([]);
    else sections[sections.length - 1].push(l);
  }
  for (const sec of sections) {
    let rest = trim(sec);
    while (rest.length > max) {
      let cut = max;
      // Prefer to break at a blank line in the last third of the screen.
      for (let i = max; i > Math.floor((max * 2) / 3); i--) {
        if (rest[i] !== undefined && rest[i].trim() === "") {
          cut = i;
          break;
        }
      }
      pages.push(trim(rest.slice(0, cut)));
      rest = trim(rest.slice(cut));
    }
    if (rest.length) pages.push(rest);
  }
  return pages.length ? pages : [[]];
}

/** Wait for one of the given keys (others beep). */
async function waitFor(app: App, keys: string[]): Promise<string> {
  for (;;) {
    const k = (await app.input.next()).k;
    if (keys.includes(k)) return k;
    app.beep();
  }
}

/**
 * Show help lines a screen at a time. `returnTo` names where ^U goes
 * ("editing"). Returns false if the user pressed ^U.
 */
export async function showHelp(app: App, lines: string[], returnTo?: string): Promise<boolean> {
  // The panel may use all but 3 rows: text, a blank line, the footer and the rule.
  const pages = paginate(lines, Math.max(4, app.fb.rows - 3 - 3));
  const more = `Press {Esc} for more help, {^U} to return${returnTo ? " to " + returnTo : ""}.`;
  for (let i = 0; i < pages.length; i++) {
    const last = i === pages.length - 1;
    const panel = new HelpPanel([...pages[i], "", last ? "Press {Esc} to continue." : more]);
    const k = await app.withPanel(panel, () => waitFor(app, ["Esc", "^U"]));
    if (k === "^U") return false;
  }
  return true;
}

async function showKey(app: App, id: string, returnTo?: string): Promise<boolean> {
  const text = HELP[id];
  if (!text) {
    app.beep();
    return false;
  }
  await showHelp(app, text, returnTo);
  return true;
}

/**
 * The ^J ^J / J J help-level box (Release 5, manual p. 62). Changes the
 * level for this session only; the default is on the settings screen.
 */
export async function chooseHelpLevel(app: App): Promise<void> {
  const field = new Field("");
  // Box rows start at screen column 1: the digits are in column 24, the answer in 27.
  const rows = () => [
    "                       {4}  Pull-down menus",
    " Choose a new help     {3}  Classic menus--all menus on",
    " level or press Esc    {2}  Classic menus--Edit menu off, submenus on",
    " to cancel.            {1}  All menus off, confirmations off",
    "                       {0}  Function key labels off, allow hidden block changes",
    ` Current help level:   {${app.helpLevel}}`,
  ];
  const box = new BoxPanel("HELP LEVEL", rows);
  const panel: Panel = {
    height: () => box.height(),
    draw: (fb: Framebuffer, row: number) => {
      box.draw(fb, row);
      field.draw(fb, row + 6, 27 + centerPad(fb.cols));
    },
  };
  for (;;) {
    field.value = "";
    field.cursor = 0;
    const r = await app.withPanel(panel, () => editField(app.input, field, { maxLength: 1, single: true }, app));
    if (r.kind !== "ok") return;
    const v = r.value.trim();
    if (/^[0-4]$/.test(v)) {
      app.setHelpLevel(Number(v));
      return;
    }
    app.beep();
  }
}

/** Help id for a key pressed at the ^J question (not a prefix key), or null. */
function editKeyId(k: string): string | null {
  if (/^\^[A-Z]$/.test(k)) return k;
  if (/^[a-zA-Z]$/.test(k)) return "^" + k.toUpperCase();
  if (k === "Del" || k === "^6" || k === "^\\") return k;
  if (/^([SCA]-)?F\d+$/.test(k) || ["C-PrtSc", "Copy", "Paste", "Ruler"].includes(k)) return "FKEYS";
  return null;
}

/** Help id for the second key of a ^K ^O ^P ^Q command, or null. */
function groupKeyId(letter: string, k: string): string | null {
  if (letter === "Q" && k === "Del") return "^QDel";
  if (letter === "P") {
    if (k === "^M") return "^PM";
    const L = keyLetter(k);
    if (HELP["^P" + L]) return "^P" + L;
    if (/^\^.$/.test(k) || /^[A-Za-z@[\]\\6-]$/.test(k)) return "^POTHER";
    return null;
  }
  const L = keyLetter(k);
  return HELP["^" + letter + L] ? "^" + letter + L : null;
}

/** ^J ^K etc.: the group's menu and explanation, then help for the second key. */
async function groupHelp(ed: Editor, letter: "K" | "O" | "P" | "Q"): Promise<void> {
  const app = ed.app;
  const parts: Panel[] = [];
  const box = ed.menuPanel(letter);
  if (box) parts.push(box);
  parts.push(new TextPanel(() => [...(HELP["^" + letter] ?? []), "", GROUP_PROMPT]));
  const panel = new StackPanel(parts);
  for (;;) {
    app.cmd = "J" + letter;
    const k = (await app.withPanel(panel, () => app.input.next())).k;
    if (k === "Esc" || k === "^U" || k === " ") return;
    const id = groupKeyId(letter, k);
    if (id) {
      app.cmd = "J" + letter + (id.length === 3 ? id[2] : "");
      await showKey(app, id, "editing");
      return;
    }
    app.beep();
  }
}

/** ^J while editing. */
export async function editHelp(ed: Editor): Promise<void> {
  const app = ed.app;
  const panel = new StackPanel([new BoxPanel("EDIT MENU", () => ed.editMenuRows()), new TextPanel(() => EDIT_HELP_INTRO)]);
  try {
    for (;;) {
      app.cmd = "J";
      const k = (await app.withPanel(panel, () => app.input.next())).k;
      if (k === "Esc" || k === "^U") return;
      if (k === "?") return void (await showKey(app, "STATUS", "editing"));
      if (k === ".") return void (await showKey(app, "DOT", "editing"));
      if (k === "^J") return chooseHelpLevel(app);
      if (k === "^K" || k === "^P" || k === "^Q") return groupHelp(ed, k[1] as "K" | "P" | "Q");
      if (k === "^O") {
        if (ed.nondoc) return void (await showKey(app, "^O:N", "editing"));
        return groupHelp(ed, "O");
      }
      const id = editKeyId(k);
      if (id && HELP[id]) return void (await showKey(app, id, "editing"));
      app.beep();
    }
  } finally {
    app.cmd = "";
  }
}

/** J at the Opening Menu. */
export async function openingHelp(app: App): Promise<void> {
  const panel = new TextPanel(() => OPENING_HELP_INTRO);
  try {
    for (;;) {
      app.cmd = "J";
      const k = (await app.withPanel(panel, () => app.input.next())).k;
      if (k === "Esc" || k === "^U") return;
      const L = keyLetter(k);
      if (L === "J") return chooseHelpLevel(app);
      if (HELP["OPEN:" + L]) return void (await showKey(app, "OPEN:" + L, "the Opening Menu"));
      app.beep();
    }
  } finally {
    app.cmd = "";
  }
}

/** Esc ^J: help for shorthand. */
export async function shorthandHelp(app: App): Promise<void> {
  await showKey(app, "Esc");
}
