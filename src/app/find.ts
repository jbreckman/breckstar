/**
 * Find (^QF), find and replace (^QA) and find again (^L).
 */
import { ACTIVE_HYPHEN, Pos, SEP_HARD, SOFT_HYPHEN, SOFT_SPACE } from "../core/doc";
import { paragraphStart } from "../core/align";
import type { Editor } from "./editor";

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
  global: boolean;
}

let last: FindState | null = null;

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
  const st: Partial<FindState> = { wholeWord: false, ignoreCase: false, wildcard: false, backward: false, global: false, noAsk: false, align: false, count: 1 };
  let num = "";
  for (const ch of opts) {
    const u = ch.toUpperCase();
    if (/[0-9]/.test(ch)) num += ch;
    else if (u === "W") st.wholeWord = true;
    else if (u === "U") st.ignoreCase = true;
    else if (u === "B") st.backward = true;
    else if (u === "?") st.wildcard = true;
    else if (u === "G") st.global = true;
    else if (u === "R" && isReplace) st.global = true;
    else if (u === "N" && isReplace) st.noAsk = true;
    else if (u === "A" && isReplace) st.align = true;
    else if (ch === " ") continue;
    else return { st, bad: ch };
  }
  if (num) st.count = Math.max(1, Number(num));
  if (isReplace && st.global && !num) st.count = Infinity;
  return { st, bad: null };
}

/** ^QF / ^QA. */
export async function findCommand(ed: Editor, replace: boolean) {
  const app = ed.app;
  app.cmd = replace ? "QA" : "QF";
  if (replace && (await ed.refuseIfProtected())) return;
  const what = await app.prompt("Find What?", { recall: "find", controls: true, maxLength: 65, before: [] });
  if (what.kind !== "ok" || what.value === "") return;
  let repl: string | null = null;
  if (replace) {
    const r = await app.prompt("Replace with?", { recall: "replace", controls: true, maxLength: 65, before: [] });
    if (r.kind !== "ok") return;
    repl = r.value;
  }
  const help = replace
    ? [
        "{W} whole words      {U} ignore case       {B} search backward   {N} replace without asking",
        "{G} entire file      {R} rest of file      {A} align paragraphs  {?} ? is a wild card",
        "A number replaces that many occurrences.",
      ]
    : ["{W} whole words      {U} ignore case       {B} search backward", "{G} entire file      {?} ? is a wild card  A number finds that occurrence."];
  let st: FindState;
  for (;;) {
    const o = await app.prompt("Option(s)?", { recall: replace ? "replace-opts" : "find-opts", maxLength: 20, before: app.helpLevel >= 2 ? help : [] });
    if (o.kind !== "ok") return;
    const { st: parsed, bad } = parseOptions(o.value, replace);
    if (bad) {
      await app.message(`${bad} is not a valid option.`);
      continue;
    }
    st = { ...(parsed as FindState), what: what.value, replace: repl, options: o.value };
    break;
  }
  last = st;
  ed.markPrev();
  if (st.global) ed.cursor = st.backward ? ed.doc.endPos() : { line: 0, col: 0 };
  await run(ed, st, true);
}

/** ^L: repeat the last find or replace. */
export async function findAgain(ed: Editor) {
  const app = ed.app;
  app.cmd = "L";
  if (!last) return void app.beep();
  const st = { ...last, global: false, count: last.replace !== null && last.count === Infinity ? Infinity : 1 };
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
      doc.delete(m.a, m.b);
      const end = doc.insert(m.a, st.replace.replace(/\n/g, SEP_HARD));
      ed.cursor = st.backward ? m.a : end;
      if (st.align && !ed.nondoc) {
        const save = { ...ed.cursor };
        ed.cursor = { line: paragraphStart(doc, m.a.line), col: 0 };
        await ed.alignFromCursor();
        ed.cursor = doc.clampPos(save);
      }
    }
    done++;
    if (st.count === 1 && !st.global) return;
  }
}

async function notFound(ed: Editor, st: FindState, first: boolean) {
  const shown = st.what.replace(/\n/g, "^N").replace(/[\x00-\x1F]/g, (c) => "^" + String.fromCharCode(c.charCodeAt(0) + 64));
  await ed.app.message(first ? `*** NOT FOUND: "${shown}"` : "*** End of search.");
}
