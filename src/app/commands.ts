/**
 * Editing commands: the control keys and the ^K, ^O, ^P and ^Q groups.
 */
import { comparePos, Pos, SEP_HARD, SOFT_SPACE, splitFlat } from "../core/doc";
import { centerLine } from "../core/align";
import { cloneFormat, defaultFormat, DEFAULT_TABS, parseRulerLine, rulerLineText } from "../core/format";
import { printColumns } from "../core/measure";
import { blockTotal, formatDollars, formatResult } from "../core/mathexpr";
import type { Editor } from "./editor";
import { Interrupt } from "./input";
import { keyLetter, type Key } from "./keys";
import { escapeRich } from "./app";
import * as files from "./files";
import { findCommand, findAgain } from "./find";
import { spellCheck } from "./spell";
import { shorthand } from "./shorthand";
import { mathMenu } from "./mathmenu";
import { editHelp } from "./help";

export async function command(ed: Editor, key: Key): Promise<void> {
  const app = ed.app;
  const k = key.k;
  switch (k) {
    case "^M":
      app.cmd = "";
      return ed.enter();
    case "^I":
      return ed.tab();
    case "^H":
      return ed.deleteLeft();
    case "^G":
    case "Del":
      return ed.deleteChar();
    case "^E":
      return ed.vertical(-1);
    case "^X":
      return ed.vertical(1);
    case "^S":
      return ed.left();
    case "^D":
      return ed.right();
    case "^A":
      return ed.wordLeft();
    case "^F":
      return ed.wordRight();
    case "^R":
      return ed.screen(-1);
    case "^C":
      return ed.screen(1);
    case "^W":
      return ed.scrollLine(-1);
    case "^Z":
      return ed.scrollLine(1);
    case "^T":
      return ed.deleteWord();
    case "^Y":
      return ed.deleteLine();
    case "^U":
      return ed.unerase_();
    case "^V":
      if (ed.readOnly) return void (await ed.refuseIfProtected());
      ed.insert = !ed.insert;
      return;
    case "^N":
      return ed.splitLine();
    case "^B":
      app.cmd = "B";
      await ed.alignFromCursor();
      return;
    case "^L":
      return findAgain(ed);
    case "^J":
      return editHelp(ed);
    case "^\\":
      return; // the screen is redrawn anyway
    case "^6":
      if (ed.nondoc) {
        ed.autoIndent = !ed.autoIndent;
        return;
      }
      if (await ed.refuseIfProtected()) return;
      if (ed.doc.line(ed.cursor.line).end === "hard") ed.setSoftEnd(ed.cursor.line);
      return;
    case "Esc":
      return shorthand(app, ed);
    case "^K": {
      const s = await ed.prefix("K");
      if (s) await blockCommand(ed, s);
      return;
    }
    case "^O": {
      if (ed.nondoc) {
        app.cmd = "O";
        return files.nondocTabWidth(ed);
      }
      const s = await ed.prefix("O");
      if (s) await onscreenCommand(ed, s);
      return;
    }
    case "^P": {
      const s = await ed.prefix("P");
      if (s) await printControl(ed, s);
      return;
    }
    case "^Q": {
      const s = await ed.prefix("Q");
      if (s) await quickCommand(ed, s);
      return;
    }
    case "Ruler": {
      // F8: back to the default ruler.
      const d = defaultFormat();
      ed.fmt.setOverride("left", { left: d.left }, ed.cursor.line);
      ed.fmt.setOverride("right", { right: d.right }, ed.cursor.line);
      ed.fmt.setOverride("tabs", { tabs: [...DEFAULT_TABS], decimalTabs: [] }, ed.cursor.line);
      ed.fmtVersion++;
      return;
    }
    case "C-PrtSc":
      if (await files.save(ed)) await files.printFromEditor(ed, false, true);
      return;
    case "Copy":
      return files.copyToClipboard(ed);
    case "Paste":
      return files.paste(ed, key.text);
    default:
      app.beep();
  }
}

/** Second key of a prefix command as an upper-case letter ("^B" and "b" both -> "B"). */
function letterOf(key: Key): string {
  return keyLetter(key.k);
}

// ------------------------------------------------------------------ ^K

async function blockCommand(ed: Editor, key: Key) {
  const app = ed.app;
  const L = key.k === "Del" ? "Del" : letterOf(key);
  app.cmd = "K" + (L.length === 1 ? L : "");
  if (/^[0-9]$/.test(L)) return setMarker(ed, Number(L));
  switch (L) {
    case "B":
    case "K": {
      const a = L === "B" ? ed.blockB : ed.blockK;
      if (a.set && a.line === ed.cursor.line && a.col === ed.cursor.col) a.setTo(null);
      else a.setTo(ed.cursor);
      ed.blockHidden = false;
      if (L === "K" && ed.blockB.set && ed.blockK.set && comparePos(ed.blockK, ed.blockB) <= 0 && app.helpLevel >= 2) {
        await app.message("The end of the block is at or before the start of the block.");
      }
      return;
    }
    case "H":
      ed.blockHidden = !ed.blockHidden;
      return;
    case "C":
      return copyBlock(ed, false);
    case "V":
      return copyBlock(ed, true);
    case "Y":
      return deleteBlock(ed);
    case "W":
      if (!(await checkBlock(ed))) return;
      return files.writeBlock(ed);
    case "R":
      return files.readFile(ed);
    case "N":
      ed.columnMode = !ed.columnMode;
      if (!ed.columnMode) ed.columnReplace = false;
      return;
    case "I":
      if (!ed.columnMode) {
        app.beep();
        return;
      }
      ed.columnReplace = !ed.columnReplace;
      return;
    case "M":
      return blockMath(ed);
    case '"':
    case "'":
      return caseBlock(ed, L === '"');
    case "S":
      await files.save(ed);
      return;
    case "D":
      if (await files.save(ed)) ed.ended = "opening";
      return;
    case "X":
      if (await files.save(ed)) ed.ended = "exit";
      return;
    case "Q":
      if (ed.doc.modified && !ed.readOnly) {
        const a = await app.ask("Modifications have just been made. Are you sure you want to abandon them (Y/N)?");
        if (a !== true) return;
      }
      ed.ended = "opening";
      return;
    case "P":
      return files.printFromEditor(ed, true, false);
    case "O":
      return files.copyFile(app, ed);
    case "E":
      return files.renameFile(app, ed);
    case "J":
      return files.deleteFile(app, ed);
    case "L":
      return files.changeLogged(app);
    case "F":
      return files.runCommand(app);
    default:
      app.beep();
  }
}

async function setMarker(ed: Editor, n: number) {
  const m = ed.markers[n];
  if (m.set && m.line === ed.cursor.line && m.col === ed.cursor.col) m.setTo(null);
  else m.setTo(ed.cursor);
  ed.blockHidden = false;
}

/** Block operations need a defined, visible block. */
async function checkBlock(ed: Editor): Promise<boolean> {
  const app = ed.app;
  if (!ed.blockB.set || !ed.blockK.set) {
    await app.message("You have not yet defined a block. Use ^KB and ^KK.");
    return false;
  }
  if (comparePos(ed.blockK, ed.blockB) <= 0) {
    await app.message("The end of the block is at or before the start of the block.");
    return false;
  }
  if (ed.blockHidden && app.helpLevel >= 2) {
    await app.message("Can't do block operations on a hidden block. Press ^KH and try again.");
    return false;
  }
  if (ed.columnMode && ed.displayColOf(ed.blockK) <= ed.displayColOf(ed.blockB)) {
    await app.message("In a column block, the <K> marker (column end) must be below and to the right of the <B> (column beginning).");
    return false;
  }
  return true;
}

/** Lines of a column block: [line, startCol, endCol] string ranges for display columns [x0, x1). */
function columnRanges(ed: Editor): Array<{ line: number; a: number; b: number }> {
  const x0 = ed.displayColOf(ed.blockB);
  const x1 = ed.displayColOf(ed.blockK);
  const out: Array<{ line: number; a: number; b: number }> = [];
  for (let l = ed.blockB.line; l <= ed.blockK.line; l++) {
    if (!ed.nondoc && ed.doc.text(l).startsWith(".")) continue; // dot commands are not part of a column block
    const len = ed.doc.text(l).length;
    const a = Math.min(len, ed.colAtDisplay(l, x0));
    let b = ed.colAtDisplay(l, x1);
    if (ed.displayColOf({ line: l, col: b }) < x1 && b < len) b++;
    out.push({ line: l, a, b: Math.min(len, Math.max(a, b)) });
  }
  return out;
}

function columnText(ed: Editor): string[] {
  const width = ed.displayColOf(ed.blockK) - ed.displayColOf(ed.blockB);
  return columnRanges(ed).map((r) => {
    const s = ed.doc.text(r.line).slice(r.a, r.b);
    const w = printColumns(s)[s.length];
    return s + " ".repeat(Math.max(0, width - w));
  });
}

async function copyBlock(ed: Editor, move: boolean) {
  if (await ed.refuseIfProtected()) return;
  if (!(await checkBlock(ed))) return;
  const doc = ed.doc;
  if (ed.columnMode) {
    const rows = columnText(ed);
    const x = ed.displayColOf(ed.cursor);
    const startLine = ed.cursor.line;
    if (move) {
      const rr = columnRanges(ed);
      for (const r of rr.reverse()) {
        const removed = doc.text(r.line).slice(r.a, r.b);
        doc.delete({ line: r.line, col: r.a }, { line: r.line, col: r.b });
        if (ed.columnReplace) doc.insert({ line: r.line, col: r.a }, " ".repeat(printColumns(removed)[removed.length]));
      }
    }
    pasteColumn(ed, rows, startLine, x);
    const w = ed.displayColOf(ed.blockK) - ed.displayColOf(ed.blockB);
    ed.blockB.setTo({ line: startLine, col: ed.colAtDisplay(startLine, x) });
    const lastLine = Math.min(doc.lineCount - 1, startLine + rows.length - 1);
    ed.blockK.setTo({ line: lastLine, col: ed.colAtDisplay(lastLine, x + w) });
    return;
  }
  const text = ed.blockText();
  const at = { ...ed.cursor };
  if (move) {
    if (comparePos(at, ed.blockB) > 0 && comparePos(at, ed.blockK) < 0) return; // inside the block: nothing to do
    const b = { line: ed.blockB.line, col: ed.blockB.col };
    const k = { line: ed.blockK.line, col: ed.blockK.col };
    // Place an anchor at the insertion point so it follows the deletion.
    const before = comparePos(at, b) <= 0;
    doc.delete(b, k);
    let ins: Pos = at;
    if (!before) {
      // The insertion point moved up/left by the deleted span.
      ins = shiftAfterDelete(at, b, k);
    }
    const end = doc.insert(ins, text);
    ed.blockB.setTo(ins);
    ed.blockK.setTo(end);
    ed.cursor = ins;
  } else {
    const end = doc.insert(at, text);
    void end;
    ed.cursor = at;
  }
}

/** Where a position after [b, k) ends up once that range is deleted. */
function shiftAfterDelete(p: Pos, b: Pos, k: Pos): Pos {
  if (p.line === k.line) return { line: b.line, col: b.col + (p.col - k.col) };
  return { line: p.line - (k.line - b.line), col: p.col };
}

/** Insert (or overwrite, in column replace mode) rows of text as a column at display column x. */
export function pasteColumn(ed: Editor, rows: string[], startLine: number, x: number) {
  const doc = ed.doc;
  for (let i = 0; i < rows.length; i++) {
    let l = startLine + i;
    if (l >= doc.lineCount) {
      doc.insert({ line: doc.lineCount - 1, col: doc.text(doc.lineCount - 1).length }, SEP_HARD);
      l = doc.lineCount - 1;
    }
    const t = doc.text(l);
    const w = printColumns(t)[t.length];
    if (w < x) doc.insert({ line: l, col: t.length }, " ".repeat(x - w));
    const col = ed.colAtDisplay(l, x);
    if (ed.columnReplace) {
      const end = ed.colAtDisplay(l, x + printColumns(rows[i])[rows[i].length]);
      doc.delete({ line: l, col }, { line: l, col: Math.max(col, end) });
    }
    doc.insert({ line: l, col }, rows[i]);
  }
}

async function deleteBlock(ed: Editor) {
  if (await ed.refuseIfProtected()) return;
  if (!(await checkBlock(ed))) return;
  const doc = ed.doc;
  if (ed.columnMode) {
    const rows = columnText(ed);
    if (!(await ed.confirmBigDelete(rows.join("\n").length, true))) return;
    for (const r of columnRanges(ed).reverse()) {
      const removed = doc.text(r.line).slice(r.a, r.b);
      doc.delete({ line: r.line, col: r.a }, { line: r.line, col: r.b });
      if (ed.columnReplace) doc.insert({ line: r.line, col: r.a }, " ".repeat(printColumns(removed)[removed.length]));
    }
    ed.columnUnerase = rows;
    ed.cursor = { line: ed.blockB.line, col: ed.blockB.col };
    ed.blockB.setTo(null);
    ed.blockK.setTo(null);
    return;
  }
  const text = ed.blockText();
  if (!(await ed.confirmBigDelete(text.length, true))) return;
  const b = { line: ed.blockB.line, col: ed.blockB.col };
  doc.delete(b, ed.blockK);
  ed.saveUnerase(text);
  ed.cursor = b;
  ed.blockB.setTo(null);
  ed.blockK.setTo(null);
}

async function blockMath(ed: Editor) {
  const app = ed.app;
  if (!(await checkBlock(ed))) return;
  const text = ed.columnMode ? columnText(ed).join("\n") : ed.blockText();
  const { total, count } = blockTotal(text);
  if (!count) {
    await app.message("Can't perform a sum. Block doesn't contain numbers.");
    return;
  }
  app.lastMath = total;
  await app.message(`Total: ${formatResult(total)}`, { flush: false });
}

async function caseBlock(ed: Editor, upper: boolean) {
  if (await ed.refuseIfProtected()) return;
  if (!(await checkBlock(ed))) return;
  const doc = ed.doc;
  const conv = (s: string) => (upper ? s.toUpperCase() : s.toLowerCase());
  if (ed.columnMode) {
    for (const r of columnRanges(ed)) {
      const t = doc.text(r.line);
      doc.setLineText(r.line, t.slice(0, r.a) + conv(t.slice(r.a, r.b)) + t.slice(r.b));
    }
    return;
  }
  for (let l = ed.blockB.line; l <= ed.blockK.line; l++) {
    const t = doc.text(l);
    const a = l === ed.blockB.line ? ed.blockB.col : 0;
    const b = l === ed.blockK.line ? ed.blockK.col : t.length;
    doc.setLineText(l, t.slice(0, a) + conv(t.slice(a, b)) + t.slice(b));
  }
}

// ------------------------------------------------------------------ ^O

async function onscreenCommand(ed: Editor, key: Key) {
  const app = ed.app;
  const L = letterOf(key);
  app.cmd = "O" + L;
  const line = ed.cursor.line;
  const f = ed.format();
  const bump = () => ed.fmtVersion++;
  switch (L) {
    case "L":
    case "R": {
      const cur = L === "L" ? f.left : f.right;
      const col = await askColumn(ed, `${L === "L" ? "Left" : "Right"} margin column (currently ${cur})?`, L === "L" ? "margin-l" : "margin-r");
      if (col === null) return;
      if (L === "L") {
        if (col >= f.right) return void (await app.message("Can't set the left margin at or to the right of the right margin."));
        ed.fmt.setOverride("left", { left: col }, line);
      } else {
        if (col <= f.left) return void (await app.message("Can't set the left margin at or to the right of the right margin."));
        ed.fmt.setOverride("right", { right: col }, line);
      }
      bump();
      return;
    }
    case "X":
      ed.marginRelease = !ed.marginRelease;
      return;
    case "I":
    case "N":
      return tabCommand(ed, L === "I");
    case "G": {
      // Temporary indent: one tab stop to the right of the current (temporary) left margin.
      const from = ed.tempIndent || f.left;
      const t = f.tabs.filter((c) => c > from).sort((a, b) => a - b)[0];
      if (t && t < f.right) ed.tempIndent = t;
      else app.beep();
      return;
    }
    case "F":
      return rulerFromText(ed);
    case "O": {
      if (await ed.refuseIfProtected()) return;
      const text = rulerLineText(f);
      const p = { line: ed.cursor.line, col: 0 };
      ed.doc.insert(p, text + SEP_HARD);
      ed.cursor = { line: p.line + 1, col: 0 };
      return;
    }
    case "T":
      ed.ruler = !ed.ruler;
      return;
    case "S": {
      const r = await app.prompt(`Line spacing (1-9, currently ${f.spacing})?`, { recall: "spacing", maxLength: 2, before: [] });
      if (r.kind !== "ok") return;
      const n = Number(r.value.trim());
      if (!Number.isInteger(n) || n < 1 || n > 9) return void (await app.message("Spacing can only be from 1 through 9."));
      ed.fmt.setOverride("spacing", { spacing: n }, line);
      bump();
      return;
    }
    case "C":
      if (await ed.refuseIfProtected()) return;
      {
        const map = centerLine(ed.doc, line, f);
        ed.cursor = { line, col: map(ed.cursor.col) };
      }
      return;
    case "W":
      ed.wordWrap = !ed.wordWrap;
      return;
    case "J":
      ed.fmt.setOverride("justify", { justify: !f.justify }, line);
      bump();
      return;
    case "E":
      if (await ed.refuseIfProtected()) return;
      ed.cursor = ed.doc.insert(ed.cursor, "\x1E");
      return;
    case "D":
      ed.showControls = !ed.showControls;
      ed.cursor = { line: ed.cursor.line, col: ed.skipHidden(ed.cursor.line, ed.cursor.col, 1) };
      return;
    case "H":
      ed.hyphenHelp = !ed.hyphenHelp;
      return;
    case "P":
      ed.preview = !ed.preview;
      bump();
      if (ed.preview && ed.doc.text(ed.cursor.line).startsWith(".")) {
        const l = ed.visibleLine(ed.cursor.line, 1);
        ed.cursor = { line: l >= 0 ? l : Math.max(0, ed.visibleLine(ed.cursor.line, -1)), col: 0 };
      }
      return;
    case "B":
      ed.softDots = !ed.softDots;
      return;
    default:
      app.beep();
  }
}

/** Ask for a column number; Esc = the cursor column. */
async function askColumn(ed: Editor, question: string, recall: string): Promise<number | null> {
  const app = ed.app;
  const curCol = printColumns(ed.doc.text(ed.cursor.line))[ed.cursor.col] + 1;
  for (;;) {
    const r = await app.prompt(question, {
      recall,
      allowEsc: true,
      maxLength: 5,
      before: ["Type the column number, or press {Esc} to use the cursor column."],
    });
    if (r.kind === "cancel") return null;
    if (r.kind === "esc" && !r.value.trim()) return curCol;
    const n = Number(r.value.trim());
    if (Number.isInteger(n) && n >= 1 && n <= 255) return n;
    await app.message("Type a number from 1 to 255, or press Esc.");
  }
}

async function tabCommand(ed: Editor, set: boolean) {
  const app = ed.app;
  const f = ed.format();
  const line = ed.cursor.line;
  const curCol = printColumns(ed.doc.text(line))[ed.cursor.col] + 1;
  const list = `Tabs: ${f.tabs.join(" ") || "none"}${f.decimalTabs.length ? "   Decimal tabs: " + f.decimalTabs.map((c) => "#" + c).join(" ") : ""}`;
  const before = set
    ? ["Type the column number of the tab or press {Esc} to use the cursor column.", "To set a decimal tab stop, press {#} before typing the column number or pressing {Esc}.", list]
    : [
        "Type the column number of the tab to clear, press {Esc} for the tab at the cursor column,",
        "or {A} to clear all tabs. For a decimal tab, press {#} first.",
        list,
      ];
  const r = await app.prompt(set ? "Set tab at column?" : "Clear tab at column?", { recall: set ? "tab-set" : "tab-clear", allowEsc: true, maxLength: 5, before });
  if (r.kind === "cancel") return;
  let v = r.value.trim();
  const decimal = v.startsWith("#");
  if (decimal) v = v.slice(1).trim();
  const tabs = [...f.tabs];
  const dtabs = [...f.decimalTabs];
  if (!set && v.toUpperCase() === "A") {
    ed.fmt.setOverride("tabs", { tabs: [], decimalTabs: [] }, line);
    ed.fmtVersion++;
    return;
  }
  const col = r.kind === "esc" && !v ? curCol : Number(v);
  if (!Number.isInteger(col) || col < 2 || col > 254) return void (await app.message("Only numbers from 2 through 254 are valid."));
  if (set) {
    if (tabs.length + dtabs.length >= 32) return void (await app.message("You've exceeded the maximum number of tabs. Clear a tab first."));
    const arr = decimal ? dtabs : tabs;
    if (!arr.includes(col)) arr.push(col);
    arr.sort((a, b) => a - b);
  } else {
    const arr = decimal ? dtabs : tabs;
    const i = arr.indexOf(col);
    if (i < 0) return void (await app.message("Could not find that tab."));
    arr.splice(i, 1);
  }
  ed.fmt.setOverride("tabs", { tabs, decimalTabs: dtabs }, line);
  ed.fmtVersion++;
}

async function rulerFromText(ed: Editor) {
  const app = ed.app;
  const line = ed.cursor.line;
  const t = ed.doc.text(line);
  const visible = t.replace(new RegExp(SOFT_SPACE, "g"), " ");
  if (visible.trim().length < 2) {
    await app.message("That line is too short to use as a ruler.");
    const d = defaultFormat();
    ed.fmt.setOverride("left", { left: d.left }, line);
    ed.fmt.setOverride("right", { right: d.right }, line);
    ed.fmt.setOverride("tabs", { tabs: [...d.tabs], decimalTabs: [] }, line);
    ed.fmtVersion++;
    return;
  }
  const f = ed.format();
  // A typed ruler line (".." or ".IG" comment, or a line of ruler characters).
  const body = t.startsWith("..") ? t.slice(2) : /^\.ig/i.test(t) ? t.slice(3) : t;
  const offset = t.length - body.length;
  if (/^[ \-!#LRPV]+$/i.test(body.trim()) && /[!#LR-]/.test(body)) {
    const r = parseRulerLine(".RR" + " ".repeat(Math.max(0, offset - 3)).slice(0, Math.max(0, offset - 3)) + body, f);
    const rr = offset < 3 ? parseRulerLine(".RR" + body.slice(3 - offset), f) : r;
    void rr;
    const parsed = parseRulerFrom(body, offset + 1, f.right);
    ed.fmt.setOverride("left", { left: parsed.left }, line);
    ed.fmt.setOverride("right", { right: parsed.right }, line);
    ed.fmt.setOverride("para", { para: parsed.para }, line);
    ed.fmt.setOverride("tabs", { tabs: parsed.tabs, decimalTabs: parsed.decimalTabs }, line);
    ed.fmtVersion++;
    return;
  }
  // An ordinary text line: margins from its first and last text columns.
  const pc = printColumns(t);
  let a = 0;
  while (a < t.length && (t[a] === " " || t[a] === SOFT_SPACE)) a++;
  let b = t.length;
  while (b > a && (t[b - 1] === " " || t[b - 1] === SOFT_SPACE)) b--;
  ed.fmt.setOverride("left", { left: pc[a] + 1 }, line);
  ed.fmt.setOverride("right", { right: pc[b] }, line);
  ed.fmtVersion++;
}

/** Read ruler characters starting at 1-based column `startCol`. */
function parseRulerFrom(body: string, startCol: number, right: number) {
  const r = { left: 1, right, para: 0, tabs: [] as number[], decimalTabs: [] as number[] };
  let sawR = false;
  let sawL = false;
  for (let i = 0; i < body.length; i++) {
    const col = startCol + i;
    const c = body[i].toUpperCase();
    if (c === "L") {
      r.left = col;
      sawL = true;
    } else if (c === "R") {
      r.right = col;
      sawR = true;
    } else if (c === "P") r.para = col;
    else if (c === "!") r.tabs.push(col);
    else if (c === "#") r.decimalTabs.push(col);
  }
  if (!sawL) {
    const first = body.search(/\S/);
    if (first > 0) r.left = startCol + first;
  }
  if (!sawR) r.right = startCol + body.trimEnd().length - 1;
  return r;
}

// ------------------------------------------------------------------ ^P

async function printControl(ed: Editor, key: Key) {
  const app = ed.app;
  let L: string;
  if (key.k === "^M") L = "M";
  else if (key.k === "Esc") L = "[";
  else L = keyLetter(key.k);
  app.cmd = "P" + (L.length === 1 ? L : "");
  if (!/^[A-Z@\[\\\]6-]$/.test(L)) {
    app.beep();
    return;
  }
  await ed.insertControl(L);
}

// ------------------------------------------------------------------ ^Q

async function quickCommand(ed: Editor, key: Key) {
  const app = ed.app;
  const doc = ed.doc;
  const L = key.k === "Del" || key.k === "^H" && false ? "Del" : key.k === "Del" ? "Del" : letterOf(key);
  app.cmd = "Q" + (L.length === 1 ? L : "");
  const last = doc.lineCount - 1;
  if (/^[0-9]$/.test(L)) {
    const m = ed.markers[Number(L)];
    if (!m.set) return void (await app.message("Cannot move to a marker that has not yet been defined."));
    ed.markPrev();
    ed.setCursor(m);
    return;
  }
  switch (L) {
    case "E":
      ed.markPrev();
      ed.cursor = { line: ed.firstScreenLine(), col: 0 };
      return;
    case "X": {
      ed.markPrev();
      const l = ed.lastScreenLine();
      ed.cursor = { line: l, col: doc.text(l).length };
      return;
    }
    case "S":
      ed.markPrev();
      ed.cursor = { line: ed.cursor.line, col: 0 };
      return;
    case "D":
      ed.markPrev();
      ed.cursor = { line: ed.cursor.line, col: doc.text(ed.cursor.line).length };
      return;
    case "R":
      ed.markPrev();
      ed.cursor = { line: 0, col: 0 };
      return;
    case "C":
      ed.markPrev();
      ed.cursor = { line: last, col: doc.text(last).length };
      return;
    case "B":
    case "K": {
      const a = L === "B" ? ed.blockB : ed.blockK;
      if (!a.set) {
        app.beep();
        return;
      }
      ed.markPrev();
      ed.setCursor(a);
      return;
    }
    case "P":
      if (ed.prevPos) {
        const p = ed.prevPos;
        ed.markPrev();
        ed.setCursor(p);
      }
      return;
    case "V": {
      const target = ed.lastFind.set ? ed.lastFind : ed.blockB.set ? ed.blockB : null;
      if (!target) return void app.beep();
      ed.markPrev();
      ed.setCursor(target);
      return;
    }
    case "F":
      return findCommand(ed, false);
    case "A":
      return findCommand(ed, true);
    case "G":
    case "H":
      return findChar(ed, L === "G");
    case "I":
      return gotoPage(ed);
    case "?": {
      const n = doc.slice({ line: 0, col: 0 }, ed.cursor).replace(/[]/g, "").length;
      await app.message(`Characters from the beginning of the file to the cursor: ${n}`, { flush: false });
      return;
    }
    case "Y": {
      if (await ed.refuseIfProtected()) return;
      const p = ed.cursor;
      await ed.deleteRange(p, { line: p.line, col: doc.text(p.line).length });
      return;
    }
    case "Del":
    case "H_": {
      return;
    }
    case "T":
      return deleteToChar(ed);
    case "U":
      return alignRest(ed);
    case "M":
      return mathMenu(app, ed);
    case "Q":
      return repeat(ed);
    case "W":
    case "Z":
      return continuousScroll(ed, L === "W" ? -1 : 1);
    case "L":
      return spellCheck(ed, "rest");
    case "N":
      return spellCheck(ed, "word");
    case "O":
      return spellCheck(ed, "enter");
    default:
      if (key.k === "Del" || key.k === "^H") {
        // ^Q Del: delete from the beginning of the line to the cursor.
        if (await ed.refuseIfProtected()) return;
        const p = ed.cursor;
        await ed.deleteRange({ line: p.line, col: 0 }, p);
        ed.cursor = { line: p.line, col: 0 };
        return;
      }
      app.beep();
  }
}

/** ^QG / ^QH: to the next / previous occurrence of a character. */
async function findChar(ed: Editor, forward: boolean) {
  const app = ed.app;
  const r = await app.prompt(forward ? "Go to which character (forward)?" : "Go to which character (backward)?", { maxLength: 1, before: [] , controls: true});
  if (r.kind !== "ok" || !r.value) return;
  const ch = r.value;
  const doc = ed.doc;
  const flatFrom = (p: Pos) => p;
  void flatFrom;
  let { line, col } = ed.cursor;
  if (forward) {
    col++;
    for (; line < doc.lineCount; line++, col = 0) {
      const t = doc.text(line);
      const target = ch === "\n" ? -1 : t.indexOf(ch, col);
      if (ch === "\n" && doc.line(line).end === "hard" && col <= t.length) {
        ed.markPrev();
        ed.cursor = { line, col: t.length };
        return;
      }
      if (target >= 0) {
        ed.markPrev();
        ed.cursor = { line, col: target };
        return;
      }
    }
  } else {
    col--;
    for (; line >= 0; line--) {
      const t = doc.text(line);
      if (col === -2) col = t.length;
      const target = col < 0 ? -1 : t.lastIndexOf(ch, col);
      if (target >= 0) {
        ed.markPrev();
        ed.cursor = { line, col: target };
        return;
      }
      col = -2;
    }
  }
  app.beep();
}

/** ^QT: delete up to (not including) the next occurrence of a character; Enter = the next hard return. */
async function deleteToChar(ed: Editor) {
  const app = ed.app;
  if (await ed.refuseIfProtected()) return;
  const r = await app.prompt("Delete up to which character?", { maxLength: 1, before: ["Press {◄┘} to delete to the end of the paragraph."], single: true });
  if (r.kind === "cancel") return;
  const doc = ed.doc;
  const p = ed.cursor;
  if (r.kind === "ok" && r.value === "") {
    // To the next hard carriage return.
    let l = p.line;
    while (l < doc.lineCount - 1 && doc.line(l).end === "soft") l++;
    await ed.deleteRange(p, { line: l, col: doc.text(l).length });
    return;
  }
  const ch = r.value;
  let line = p.line;
  let col = p.col + 1;
  for (; line < doc.lineCount; line++, col = 0) {
    const i = doc.text(line).indexOf(ch, col);
    if (i >= 0) {
      await ed.deleteRange(p, { line, col: i });
      return;
    }
  }
  app.beep();
}

/** ^QI: go to a page (documents) or line (nondocuments). */
async function gotoPage(ed: Editor) {
  const app = ed.app;
  const r = await app.prompt(ed.nondoc ? "Go to line number?" : "Go to page number?", { recall: ed.nondoc ? "goto-line" : "goto-page", maxLength: 6, before: [] });
  if (r.kind !== "ok") return;
  const n = Number(r.value.trim());
  if (!Number.isInteger(n) || n < 1) return void app.beep();
  ed.markPrev();
  if (ed.nondoc) {
    ed.cursor = { line: Math.min(n, ed.doc.lineCount) - 1, col: 0 };
    return;
  }
  const pag = ed.pagination();
  const curPage = pag.page[ed.cursor.line];
  if (n >= curPage) {
    // Forward: the first line of the page.
    for (let l = 0; l < ed.doc.lineCount; l++) {
      if (pag.page[l] >= n) {
        ed.cursor = { line: l, col: 0 };
        return;
      }
    }
    ed.cursor = { line: ed.doc.lineCount - 1, col: 0 };
  } else {
    // Backward: the last line of the page.
    for (let l = ed.doc.lineCount - 1; l >= 0; l--) {
      if (pag.page[l] <= n) {
        ed.cursor = { line: l, col: 0 };
        return;
      }
    }
    ed.cursor = { line: 0, col: 0 };
  }
}

/** ^QU: align the rest of the paragraphs in the file (^U stops). */
async function alignRest(ed: Editor) {
  if (await ed.refuseIfProtected()) return;
  const app = ed.app;
  while (ed.cursor.line < ed.doc.lineCount - 1) {
    const k = app.input.peekQueued();
    if (k?.k === "^U") {
      await app.input.next();
      return;
    }
    const before = ed.cursor.line;
    if (!(await ed.alignFromCursor())) return;
    if (ed.cursor.line <= before) ed.cursor = { line: before + 1, col: 0 };
  }
}

/** ^QQ: repeat a command or character until a key is pressed; digits set the speed. */
async function repeat(ed: Editor) {
  const app = ed.app;
  const first = await app.input.next();
  let speed = 3;
  const delay = () => 30 + speed * 45;
  for (;;) {
    await command(ed, first).catch((e) => {
      if (!(e instanceof Interrupt)) throw e;
    });
    if (first.k.length === 1) await ed.typeChar(first.k);
    const k = await app.input.nextWithin(delay());
    if (k) {
      if (/^[0-9]$/.test(k.k)) speed = Number(k.k);
      else return;
    }
    if (ed.ended) return;
  }
}

/** ^QW / ^QZ: scroll continuously; digits change the speed, any other key stops. */
async function continuousScroll(ed: Editor, dir: 1 | -1) {
  const app = ed.app;
  let speed = 3;
  for (;;) {
    ed.scrollLine(dir);
    const k = await app.input.nextWithin(30 + speed * 45);
    if (k) {
      if (/^[0-9]$/.test(k.k)) speed = Number(k.k);
      else return;
    }
  }
}

export { escapeRich, cloneFormat, splitFlat, formatDollars };
