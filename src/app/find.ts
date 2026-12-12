/**
 * Find (^QF), find and replace (^QA) and find again (^L).
 */
import { ACTIVE_HYPHEN, Pos, SEP_HARD, SOFT_HYPHEN, SOFT_SPACE } from "../core/doc";
import { paragraphStart } from "../core/align";
import type { Editor } from "./editor";
import type { App } from "./app";
import { DialogBox, runDialog, type DialogItem } from "./dialog";
import { showHelp } from "./help";
import { HELP } from "./helptext";
import { rememberAnswer } from "./ui";

interface FindState {
  what: string;
  replace: string | null;
  options: string;
  /** Occurrences left to find/replace for a numeric option, or Infinity for global. */
  count: number;
  backward: boolean;
  wholeWord: boolean;
  ignoreCase: boolean;
  wildcard: boolean;
  noAsk: boolean;
  align: boolean;
  /** G: from the beginning (the end with B); with ^QA, every occurrence. */
  global: boolean;
  /** R (^QA): every occurrence from the cursor on. */
  rest: boolean;
  /** M (^QA): the replacement takes the case of the text it replaces. */
  keepCase: boolean;
}

/** The last find or replace, for ^L and the dialogs (one per running WordStar). */
const lastFind = new WeakMap<App, FindState>();

/** The document as one searchable string, with a map back to positions. */
function projection(ed: Editor): { text: string; pos: Pos[] } {
  const doc = ed.doc;
  let text = "";
  const pos: Pos[] = [];
  for (let l = 0; l < doc.lineCount; l++) {
    const t = doc.text(l);
    if (ed.preview && t.startsWith(".")) {
      // still searchable; preview only hides them
    }
    for (let c = 0; c < t.length; c++) {
      const ch = t[c];
      if (ch === SOFT_SPACE || ch === SOFT_HYPHEN) continue;
      if (ch === ACTIVE_HYPHEN && c === t.length - 1 && doc.line(l).end === "soft") continue;
      text += ch;
      pos.push({ line: l, col: c });
    }
    const end = doc.line(l).end;
    if (end === "eof") continue;
    if (end === "soft") {
      // Words joined across a soft return are found; a soft line normally keeps its trailing blank.
      continue;
    }
    text += "\n";
    pos.push({ line: l, col: t.length });
  }
  pos.push(doc.endPos());
  return { text, pos };
}

function escapeRe(s: string) {
  return s.replace(/[.*+^${}()|[\]\\]/g, "\\$&");
}

function buildRegex(st: FindState): RegExp {
  let src = "";
  for (const ch of st.what) {
    if (st.wildcard && ch === "?") src += "[^\\n]";
    else src += escapeRe(ch);
  }
  if (st.wholeWord) src = `(?<![A-Za-z0-9'\\u0080-\\uFFFF])${src}(?![A-Za-z0-9'\\u0080-\\uFFFF])`;
  return new RegExp(src, st.ignoreCase ? "gi" : "g");
}

function indexOfPos(proj: { pos: Pos[] }, p: Pos): number {
  // First projected index at or after p.
  const arr = proj.pos;
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const q = arr[mid];
    if (q.line < p.line || (q.line === p.line && q.col < p.col)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Find the next match from the cursor. Returns [start, end) positions or null. */
function findNext(ed: Editor, st: FindState): { a: Pos; b: Pos } | null {
  const proj = projection(ed);
  const re = buildRegex(st);
  const at = indexOfPos(proj, ed.cursor);
  if (!st.backward) {
    re.lastIndex = at;
    const m = re.exec(proj.text);
    if (!m || m[0].length === 0) return null;
    return { a: proj.pos[m.index], b: endPos(proj, m.index + m[0].length) };
  }
  let best: RegExpExecArray | null = null;
  re.lastIndex = 0;
  for (let m = re.exec(proj.text); m; m = re.exec(proj.text)) {
    if (m.index >= at) break;
    best = m;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (!best) return null;
  return { a: proj.pos[best.index], b: endPos(proj, best.index + best[0].length) };
}

function endPos(proj: { text: string; pos: Pos[] }, i: number): Pos {
  // The position just after projected char i-1.
  const prev = proj.pos[i - 1];
  if (proj.text[i - 1] === "\n") return { line: prev.line + 1, col: 0 };
  return { line: prev.line, col: prev.col + 1 };
}

function parseOptions(opts: string, isReplace: boolean): { st: Partial<FindState>; bad: string | null } {
  const st: Partial<FindState> = { wholeWord: false, ignoreCase: false, wildcard: false, backward: false, global: false, rest: false, noAsk: false, align: false, keepCase: false, count: 1 };
  let num = "";
  for (const ch of opts) {
    const u = ch.toUpperCase();
    if (/[0-9]/.test(ch)) num += ch;
    else if (u === "W") st.wholeWord = true;
    else if (u === "U") st.ignoreCase = true;
    else if (u === "B") st.backward = true;
    else if (u === "?") st.wildcard = true;
    else if (u === "G") st.global = true;
    else if (u === "R" && isReplace) st.rest = true;
    else if (u === "N" && isReplace) st.noAsk = true;
    else if (u === "A" && isReplace) st.align = true;
    else if (u === "M" && isReplace) st.keepCase = true;
    else if (ch === " ") continue;
    else return { st, bad: ch };
  }
  if (num) st.count = Math.max(1, Number(num));
  if (isReplace && (st.global || st.rest) && !num) st.count = Infinity;
  return { st, bad: null };
}

/** The default options (WSCHANGE's): N, A, R and M only count when replacing. */
function defaultOptions(ed: Editor, replace: boolean): string {
  const d = (ed.app.settings.findOptions ?? "").toUpperCase();
  return replace ? d : d.replace(/[NARM]/g, "");
}

/** The replacement in the case of the text it replaces (option M). */
function keepCase(found: string, repl: string): string {
  const letters = found.replace(/[^A-Za-z]/g, "");
  if (!letters || !repl) return repl;
  if (letters.length > 1 && letters === letters.toUpperCase()) return repl.toUpperCase();
  if (letters === letters.toLowerCase()) return repl.toLowerCase();
  if (letters[0] === letters[0].toUpperCase()) return repl[0].toUpperCase() + repl.slice(1).toLowerCase();
  return repl;
}

/**
 * The Find dialog (^QF) and the Find & Replace dialog (^QA), as WordStar 5
 * draws them under the status line:
 *
 *   ╔═══════════════════════════════════ F I N D ═══════════════════════════════╗
 *   ║ Find    (the last text found, bold)                                        ║
 *   ║         [field...............................................................]
 *   ║ Options G                                                                  ║
 *   ║         [G               ]                                                 ║
 *   ║ W whole words   U ignore case   B search backward   ? wild cards           ║
 *   ║ G search entire file                                                       ║
 *   ║                                                                            ║
 *   ║ Press F1 for help.                                                         ║
 *   ╚════════════════════════════════════════════════════════════════════════════╝
 *
 * The find and replacement fields start empty, with the last ones above them
 * (^R brings them back); an empty find field looks for the last text again.
 * The options field holds the default options. Tab or Enter moves on, F10 or
 * ^K (or Enter on the options) starts, ^U or Esc cancels.
 */
function findDialog(ed: Editor, replace: boolean): DialogBox {
  const last = lastFind.get(ed.app);
  const prevWhat = last?.what ?? "";
  const prevRepl = last?.replace ?? "";
  const opts = defaultOptions(ed, replace);
  const items: DialogItem[] = [{ id: "what", label: "Find", at: [0, 2], show: [0, 10], current: prevWhat, field: [1, 10, 68], value: "", recall: "find", controls: true, maxLength: 65 }];
  if (replace) items.push({ id: "repl", label: "Replace", at: [2, 2], show: [2, 10], current: prevRepl ? undefined : "(none)", field: [3, 10, 68], value: "", recall: "replace", controls: true, maxLength: 65 });
  if (replace && prevRepl) items[1].current = prevRepl;
  const o = replace ? 4 : 2;
  items.push({ id: "opts", label: "Options", at: [o, 2], show: [o, 10], current: opts, field: [o + 1, 10, 16], value: opts, maxLength: 16 });
  const box = new DialogBox(replace ? "FIND & REPLACE" : "FIND", replace ? 9 : 8, items);
  box.notes = replace
    ? [
        [6, 2, "{W} whole words   {U} ignore case   {M} maintain case   {?} wild cards   {A} align"],
        [7, 2, "{R} rest of file  {G} replace throughout file          {N} don't ask    {B} backward"],
        [8, 2, "Press {F1} for help."],
      ]
    : [
        [4, 2, "{W} whole words   {U} ignore case   {B} search backward   {?} wild cards"],
        [5, 2, "{G} search entire file"],
        [7, 2, "Press {F1} for help."],
      ];
  return box;
}

/** ^QF / ^QA. */
export async function findCommand(ed: Editor, replace: boolean) {
  const app = ed.app;
  app.cmd = replace ? "QA" : "QF";
  if (replace && (await ed.refuseIfProtected())) return;
  const box = findDialog(ed, replace);
  let st: FindState;
  for (;;) {
    const a = await runDialog(app, box, () => findHelp(app, replace));
    if (!a) return;
    const what = a.what || lastFind.get(app)?.what || "";
    if (!what) {
      // Nothing to look for yet: back to the find field.
      app.beep();
      box.focus(0);
      continue;
    }
    // Options left empty take the defaults; a space alone means none.
    const typed = a.opts === "" ? defaultOptions(ed, replace) : a.opts;
    const { st: parsed, bad } = parseOptions(typed, replace);
    if (bad) {
      await app.message(`${bad} is not a valid option.`);
      box.focus(box.items.length - 1);
      continue;
    }
    st = { ...(parsed as FindState), what, replace: replace ? a.repl : null, options: typed };
    rememberAnswer("find", what);
    break;
  }
  lastFind.set(app, st);
  ed.markPrev();
  if (st.global) ed.cursor = st.backward ? ed.doc.endPos() : { line: 0, col: 0 };
  await run(ed, st, true);
}

async function findHelp(app: App, replace: boolean) {
  await showHelp(app, HELP[replace ? "^QA" : "^QF"]);
}

/** ^L: repeat the last find or replace. */
export async function findAgain(ed: Editor) {
  const app = ed.app;
  app.cmd = "L";
  const last = lastFind.get(app);
  if (!last) return void app.beep();
  const st = { ...last, global: false, rest: false, count: last.replace !== null && last.count === Infinity ? Infinity : 1 };
  ed.markPrev();
  await run(ed, st, false);
}

async function run(ed: Editor, st: FindState, first: boolean) {
  const app = ed.app;
  const doc = ed.doc;
  let done = 0;
  // ^QF with a number finds the nth occurrence.
  if (st.replace === null) {
    let m = null;
    for (let i = 0; i < st.count; i++) {
      m = findNext(ed, st);
      if (!m) break;
      ed.cursor = st.backward ? m.a : m.b;
    }
    if (!m) {
      await notFound(ed, st, first);
      return;
    }
    ed.lastFind.setTo(m.a);
    ed.lastJump = "find";
    return;
  }
  for (;;) {
    if (done >= st.count) return;
    const k = app.input.peekQueued();
    if (k?.k === "^U") {
      await app.input.next();
      return;
    }
    const m = findNext(ed, st);
    if (!m) {
      if (done === 0 || st.count !== Infinity) await notFound(ed, st, first && done === 0);
      return;
    }
    ed.lastFind.setTo(m.a);
    ed.lastJump = "find";
    ed.cursor = st.backward ? m.a : m.b;
    let doIt = true;
    if (!st.noAsk) {
      ed.statusRight = "Replace Y/N";
      try {
        for (;;) {
          const key = (await app.input.next()).k.toUpperCase();
          if (key === "Y") break;
          if (key === "N") {
            doIt = false;
            break;
          }
          if (key === "^U" || key === "ESC") return;
          app.beep();
        }
      } finally {
        ed.statusRight = "";
      }
    }
    if (doIt) {
      const found = doc.slice(m.a, m.b);
      const repl = st.keepCase ? keepCase(found, st.replace) : st.replace;
      doc.delete(m.a, m.b);
      const end = doc.insert(m.a, repl.replace(/\n/g, SEP_HARD));
      ed.cursor = st.backward ? m.a : end;
      if (st.align && !ed.nondoc) {
        const save = { ...ed.cursor };
        ed.cursor = { line: paragraphStart(doc, m.a.line), col: 0 };
        await ed.alignFromCursor();
        ed.cursor = doc.clampPos(save);
      }
    }
    done++;
    if (st.count === 1 && !st.global && !st.rest) return;
  }
}

async function notFound(ed: Editor, st: FindState, first: boolean) {
  const shown = st.what.replace(/\n/g, "^N").replace(/[\x00-\x1F]/g, (c) => "^" + String.fromCharCode(c.charCodeAt(0) + 64));
  await ed.app.message(first ? `*** NOT FOUND: "${shown}"` : "*** End of search.");
}
