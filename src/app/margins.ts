/**
 * The Margins & Tabs dialog box of Release 5 (^OL ^OR ^OI ^OS; Reference
 * p. 158, Training p. 29). It shows the settings in effect at the cursor in
 * inches, and puts a dot command in the text for each one changed:
 * .lm 1" .rm 4" .tb 1.1" 2.0" ... (the number as typed, with an inch mark).
 */
import { SEP_HARD } from "../core/doc";
import { dotLines, dotWidth, parseDot, type FormatState } from "../core/format";
import { DialogBox, runDialog, type DialogItem } from "./dialog";
import type { Editor } from "./editor";
import { showHelp } from "./help";

export type MarginField = "left" | "right" | "tabs" | "spacing";

/** Inches as the dialog shows them: .00" 6.40" 11.00" */
export function inches(v: number): string {
  return v.toFixed(2).replace(/^0(?=\.)/, "") + '"';
}

/** Page settings that only the printout uses, as set by the dot commands above a line. */
function pageSettings(ed: Editor, line: number) {
  const s = { hm: 2, fm: 2, poEven: 8, poOdd: 8 };
  for (let i = 0; i < line; i++) {
    const d = parseDot(ed.doc.text(i));
    if (!d) continue;
    if (d.code === "HM" || d.code === "FM") {
      const v = dotLines(d.arg);
      if (v !== null && v >= 0) s[d.code === "HM" ? "hm" : "fm"] = v;
    } else if (d.code === "PO") {
      const side = /^[eo](?![a-z])/i.exec(d.arg)?.[0].toLowerCase();
      const v = dotWidth(side ? d.arg.slice(1) : d.arg);
      if (v === null || v < 0) continue;
      if (side !== "o") s.poEven = v;
      if (side !== "e") s.poOdd = v;
    }
  }
  return s;
}

function tabText(f: FormatState): string {
  return [...f.tabs.map((t) => ({ t, s: String(t) })), ...f.decimalTabs.map((t) => ({ t, s: "#" + t }))]
    .sort((a, b) => a.t - b.t)
    .map((x) => x.s)
    .join(" ");
}

export async function marginsDialog(ed: Editor, start: MarginField) {
  const app = ed.app;
  app.cmd = { left: "OL", right: "OR", tabs: "OI", spacing: "OS" }[start];
  if (await ed.refuseIfProtected()) return;
  const line = ed.cursor.line;
  const f = ed.format();
  const ps = pageSettings(ed, line);
  const col = (c: number) => inches((c - 1) / 10);
  const lines = (n: number) => inches(n / 6);
  const width = (n: number) => inches(n / 10);
  // Left column: label, dot command, current value (ending at column 21), a 7-cell field at 23.
  const left: Array<[string, string, string, string]> = [
    ["left", "Left", ".lm", col(f.left)],
    ["right", "Right", ".rm", col(f.right)],
    ["para", "Paragraph", ".pm", f.para ? col(f.para) : ""],
    ["top", "Top", ".mt", lines(f.marginTop)],
    ["bottom", "Bottom", ".mb", lines(f.marginBottom)],
    ["header", "Header", ".hm", lines(ps.hm)],
    ["footer", "Footer", ".fm", lines(ps.fm)],
  ];
  const items: DialogItem[] = [];
  const notes: Array<[number, number, string]> = [
    [0, 2, "{Margins}"],
    [9, 2, "{Tabs}"],
    [12, 2, "Press {F1} for help."],
  ];
  left.forEach(([id, label, dot, cur], i) => {
    const shown = cur || "(none)";
    notes.push([i + 1, 12, dot]);
    items.push({ id, label, at: [i + 1, 2], show: [i + 1, 22 - shown.length], current: shown, field: [i + 1, 23, 7], value: cur.padStart(6), dots: true });
  });
  // Right column: label at 38, dot command ending at 58, current value ending at 65, field at 67.
  const right: Array<[string, number, string, string, string, number]> = [
    ["length", 1, "Page length", ".pl", lines(f.pageLength), 7],
    ["even", 3, "Even page offset", ".poe", width(ps.poEven), 7],
    ["odd", 4, "Odd page offset", ".poo", width(ps.poOdd), 7],
    ["spacing", 6, "Line spacing", ".ls", String(f.spacing), 1],
  ];
  for (const [id, row, label, dot, cur, w] of right) {
    notes.push([row, 59 - dot.length, dot]);
    items.push({ id, label, at: [row, 38], show: [row, 66 - cur.length], current: cur, field: [row, 67, w], value: w === 1 ? cur : cur.padStart(6), dots: true, digits: w === 1 });
  }
  notes.push([10, 12, ".tb"]);
  const tabs = tabText(f);
  items.push({ id: "tabs", label: "Tab stops", at: [10, 2], show: [10, 16], current: tabs, field: [11, 16, 63], value: tabs, dots: true });

  const box = new DialogBox("MARGINS & TABS", 13, items);
  box.titleCol = 25;
  box.notes.push(...notes);
  box.focus(items.findIndex((it) => it.id === start));
  const answers = await runDialog(app, box, () => marginsHelp(ed));
  if (!answers) return;

  const DOT: Record<string, string> = { left: ".lm", right: ".rm", para: ".pm", top: ".mt", bottom: ".mb", header: ".hm", footer: ".fm", length: ".pl", even: ".poe", odd: ".poo", spacing: ".ls", tabs: ".tb" };
  const out: string[] = [];
  for (const it of items) {
    const typed = answers[it.id].trim();
    if (typed === it.value.trim()) continue; // unchanged
    const inch = (s: string) => s.replace(/"$/, "") + '"';
    if (it.id === "spacing") {
      if (!/^[1-9]$/.test(typed)) return void (await app.message("Spacing can only be from 1 through 9."));
      out.push(`.ls ${typed}`);
    } else if (it.id === "tabs") {
      if (/^0$/.test(typed) || !typed) out.push(".tb 0");
      else {
        const list = typed.split(/[\s,]+/).filter(Boolean);
        if (!list.every((t) => /^#?\d*\.?\d+"?$/.test(t))) return void (await app.message("Invalid tab stop. Type numbers in inches, such as .5 1.0 #2.5"));
        // Shown in columns, so a whole number stays a column; 1.1 or 2" is inches.
        out.push(".tb " + list.map((t) => (/[."]/.test(t) ? inch(t) : t)).join(" "));
      }
    } else if (it.id === "para" && !typed) out.push(".pm");
    else {
      if (!/^[+-]?\d*\.?\d+"?$/.test(typed)) return void (await app.message("Type a number in inches, such as .5 or 1.25"));
      out.push(`${DOT[it.id]} ${inch(typed)}`);
    }
  }
  if (!out.length) return;
  // The dot commands go in column 1 above the cursor's line; the cursor stays on its text.
  const at = ed.cursor;
  ed.doc.insert({ line, col: 0 }, out.join(SEP_HARD) + SEP_HARD);
  ed.cursor = { line: at.line + out.length, col: at.col };
  ed.fmtVersion++;
}

async function marginsHelp(ed: Editor) {
  await showHelp(ed.app, [
    "{MARGINS & TABS}",
    "",
    "Move between the settings with {Tab} or {Enter} ({Shift-Tab} or {^E} to go",
    "back). Type a new setting in inches (you don't type the inch mark): typing",
    "replaces the setting shown, and {^R} brings it back. Press {F10} or {^K} to",
    "put the changes in your document as dot commands above the cursor line;",
    "{^U}, {F2} or {Esc} cancels.",
    "",
    "{Paragraph}  the first line of each paragraph; delete the number to turn",
    "           the paragraph margin off.",
    "{Tab stops}  separated by spaces or commas: inches (1.5) or columns (16);",
    "           {#} before one makes it a decimal tab, and {0} clears all tabs.",
    "{Line spacing}  1 through 9.",
    "",
    "Existing text is realigned when you edit it, or with {^B} and {^QU}.",
  ]);
}
