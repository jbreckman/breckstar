/**
 * WordStar 5 notes (^ON): footnotes, endnotes, annotations and comments
 * typed in a window at the bottom of the screen, index entries (^ONI), and
 * paragraph numbers (^OZ).
 *
 * The Notes Menu letters are from What's New (p. 33); the menu box and the
 * prompts are reconstructions (the manual pictures neither).
 */
import { alignParagraph } from "../core/align";
import { Doc, type Line } from "../core/doc";
import { NOTE_LETTER, noteText, type Note, type NoteKind } from "../core/notes";
import { formatParaNumber, MAX_LEVELS, nextAtLevel, paraNumberBefore } from "../core/paranum";
import { Editor } from "./editor";
import { spellCheck } from "./spell";
import { TextPanel } from "./ui";

export const NOTES_MENU = [
  "   CREATE A NOTE                 NOTE TOOLS",
  "  {F} footnote                    {D} display/edit note",
  "  {E} endnote                     {G} find a note",
  "  {A} annotation                  {U} align notes",
  "  {C} comment (not printed)       {V} convert note type",
  "  {I} index entry                 {L} spell check notes",
];

const KIND_BY_LETTER: Record<string, NoteKind> = { F: "footnote", E: "endnote", A: "annotation", C: "comment", I: "index" };

const BUSY = "Second window is in use, or there is insufficient memory.";

/** ^ON and its second letter. */
export async function notesCommand(ed: Editor, letter: string) {
  const app = ed.app;
  app.cmd = "ON" + letter;
  if (ed.nondoc) return void app.beep();
  switch (letter) {
    case "F":
    case "E":
    case "C":
      return createNote(ed, KIND_BY_LETTER[letter]);
    case "A": {
      if (await ed.refuseIfProtected()) return;
      const r = await app.prompt("Annotation mark (printed as the reference)?", { maxLength: 10, recall: "annotation" });
      if (r.kind !== "ok" || !r.value.trim()) return;
      return createNote(ed, "annotation", r.value.trim());
    }
    case "I":
      return indexEntry(ed);
    case "D":
      return displayNote(ed);
    case "G":
      return findNote(ed);
    case "U":
      return alignNotes(ed);
    case "V":
      return convertNote(ed);
    case "L":
      return spellNotes(ed);
    default:
      app.beep();
  }
}

/** The note character at the cursor (or just before it). */
export function noteAtCursor(ed: Editor, kinds?: NoteKind[]): string | null {
  const t = ed.doc.text(ed.cursor.line);
  for (const c of [ed.cursor.col, ed.cursor.col - 1]) {
    const ch = t[c];
    const e = ch ? ed.notes.get(ch) : undefined;
    if (e && e.kind !== "paranum" && (!kinds || kinds.includes(e.kind))) return ch;
  }
  return null;
}

function removeChar(ed: Editor, ch: string) {
  for (let i = 0; i < ed.doc.lineCount; i++) {
    const col = ed.doc.text(i).indexOf(ch);
    if (col >= 0) {
      ed.doc.delete({ line: i, col }, { line: i, col: col + 1 });
      return;
    }
  }
}

async function createNote(ed: Editor, kind: NoteKind, mark = "") {
  const app = ed.app;
  if (await ed.refuseIfProtected()) return;
  if (app.windows?.split || !app.windows) return void (await app.message(BUSY));
  const ch = ed.newEmbedChar();
  ed.notes.set(ch, { kind, lines: [{ text: "", end: "eof" }], mark, conv: 0 });
  const at = { ...ed.cursor };
  ed.doc.insert(at, ch);
  ed.cursor = { line: at.line, col: at.col + 1 };
  openNoteWindow(ed, ch, true);
}

const TITLE: Record<NoteKind, string> = { footnote: "FOOTNOTE", endnote: "ENDNOTE", annotation: "ANNOTATION", comment: "COMMENT", index: "INDEX ENTRY" };

/** Edit a note in the window at the bottom of the screen; ^KD puts it back. */
function openNoteWindow(ed: Editor, ch: string, isNew: boolean) {
  const app = ed.app;
  const w = app.windows!;
  const note = ed.notes.get(ch) as Note;
  const lines: Line[] = note.lines.map((l) => ({ ...l }));
  const ned = new Editor(app, ed.path, lines, false, "wordstar", null, new Map(), ed.readOnly);
  ned.autoAlign = ed.autoAlign;
  ned.showControls = ed.showControls;
  const host = {
    parent: ed,
    ch,
    isNew,
    saved: false,
    title: () => `${TITLE[note.kind]} ${ed.noteRefs().get(ch) ?? ""}`.trim(),
  };
  ned.noteHost = host;
  ned.onClose = () => {
    if (!host.saved && isNew) removeChar(ed, ch);
    if (note.kind === "index" && !noteText(note)) removeChar(ed, ch);
  };
  w.eds.push(ned);
  w.size = { which: 1, n: Math.min(10, Math.max(4, Math.floor((app.fb.rows - 2) / 3))) };
  ed.ended = "switch";
}

/** ^KS / ^KD / ^KX in a note window: the note takes the window's text. */
export function commitNote(ned: Editor) {
  const h = ned.noteHost!;
  const note = h.parent.notes.get(h.ch) as Note;
  note.lines = ned.doc.lines.map((l) => ({ ...l }));
  h.saved = true;
  h.parent.doc.modified = true;
  ned.doc.modified = false;
}

async function displayNote(ed: Editor) {
  const app = ed.app;
  const ch = noteAtCursor(ed);
  if (!ch) return void (await app.message("Move the cursor to a note's reference first (^OD shows comments and index entries)."));
  if (app.windows?.split || !app.windows) return void (await app.message(BUSY));
  openNoteWindow(ed, ch, false);
}

async function indexEntry(ed: Editor) {
  const app = ed.app;
  if (await ed.refuseIfProtected()) return;
  const r = await app.prompt("Index entry?", { maxLength: 50, recall: "index-entry" });
  if (r.kind !== "ok" || !r.value.trim()) return;
  const ch = ed.newEmbedChar();
  ed.notes.set(ch, { kind: "index", lines: [{ text: r.value.trim().slice(0, 50), end: "eof" }], mark: "", conv: 0 });
  ed.cursor = ed.doc.insert(ed.cursor, ch);
}

/**
 * ^ONG: the next note of a type (F E A C I), with a reference (3, F3, E2,
 * a mark), or containing some text; from the cursor, wrapping to the top.
 */
async function findNote(ed: Editor) {
  const app = ed.app;
  const r = await app.prompt("Find which note? Type F E A C or I for the next of that kind, a number (F3, E2), or text:", { maxLength: 40, recall: "find-note" });
  if (r.kind !== "ok") return;
  const q = r.value.trim();
  const refs = ed.noteRefs();
  const kind = /^[FEACI]$/i.test(q) ? KIND_BY_LETTER[q.toUpperCase()] : null;
  const numbered = /^([FE])?\s*(\S+)$/i.exec(q);
  const matches = (ch: string): boolean => {
    const e = ed.notes.get(ch);
    if (!e || e.kind === "paranum") return false;
    if (!q) return true;
    if (kind) return e.kind === kind;
    if (numbered && refs.get(ch) === numbered[2] && (!numbered[1] || NOTE_LETTER[e.kind] === numbered[1].toUpperCase())) return true;
    return noteText(e).toLowerCase().includes(q.toLowerCase());
  };
  const n = ed.doc.lineCount;
  const start = ed.cursor;
  for (let k = 0; k <= n; k++) {
    const line = (start.line + k) % n;
    const t = ed.doc.text(line);
    const from = k === 0 ? start.col + 1 : 0;
    for (let c = from; c < t.length; c++) {
      if (k === n && c >= start.col) break;
      if (ed.notes.has(t[c]) && matches(t[c])) {
        ed.markPrev();
        ed.cursor = { line, col: c };
        return;
      }
    }
  }
  await app.message("Not found.");
}

/** ^ONV: make a note another kind of note. */
async function convertNote(ed: Editor) {
  const app = ed.app;
  if (await ed.refuseIfProtected()) return;
  const ch = noteAtCursor(ed, ["footnote", "endnote", "annotation", "comment"]);
  if (!ch) return void (await app.message("Move the cursor to a note's reference first."));
  const note = ed.notes.get(ch) as Note;
  const r = await app.prompt("Convert to footnote, endnote, annotation or comment (F/E/A/C)?", { single: true, maxLength: 1 });
  if (r.kind !== "ok") return;
  const to = KIND_BY_LETTER[r.value.toUpperCase()];
  if (!to || to === "index") return void app.beep();
  if (to === "annotation" && !note.mark) {
    const m = await app.prompt("Annotation mark (printed as the reference)?", { maxLength: 10, recall: "annotation" });
    if (m.kind !== "ok" || !m.value.trim()) return;
    note.mark = m.value.trim();
  }
  note.kind = to;
  note.conv = 0;
  ed.doc.modified = true;
  ed.doc.touch();
}

/** ^ONU: align the text of the notes from the cursor on (after their margins change). */
async function alignNotes(ed: Editor) {
  if (await ed.refuseIfProtected()) return;
  for (const ch of notesFrom(ed)) {
    const note = ed.notes.get(ch) as Note;
    const doc = Doc.fromLines(note.lines.map((l) => ({ ...l })));
    const ned = new Editor(ed.app, ed.path, note.lines, false, "wordstar", null, new Map(), false);
    let line = 0;
    while (line < doc.lineCount) {
      const res = await alignParagraph(doc, line, ned.format(line), { tempIndent: 0 }, null);
      line = Math.max(line + 1, res.nextLine);
    }
    note.lines = doc.lines.map((l) => ({ ...l }));
  }
  ed.doc.modified = true;
}

/** The note characters from the cursor to the end of the document. */
function notesFrom(ed: Editor): string[] {
  const out: string[] = [];
  for (let i = ed.cursor.line; i < ed.doc.lineCount; i++) {
    const t = ed.doc.text(i);
    for (let c = i === ed.cursor.line ? ed.cursor.col : 0; c < t.length; c++) {
      const e = ed.notes.get(t[c]);
      if (e && e.kind !== "paranum" && e.kind !== "index") out.push(t[c]);
    }
  }
  return out;
}

/** ^ONL: check the spelling of the notes (^QL skips them), each in the note window. */
async function spellNotes(ed: Editor) {
  const app = ed.app;
  const w = app.windows;
  if (!w || w.split) return void (await app.message(BUSY));
  const chars = notesFrom(ed);
  if (!chars.length) return void (await app.message("No notes from here to the end of the document."));
  for (const ch of chars) {
    const note = ed.notes.get(ch) as Note;
    const ned = new Editor(app, ed.path, note.lines.map((l) => ({ ...l })), false, "wordstar", null, new Map(), ed.readOnly);
    ned.noteHost = { parent: ed, ch, isNew: false, saved: false, title: () => `${TITLE[note.kind]} ${ed.noteRefs().get(ch) ?? ""}`.trim() };
    w.eds.push(ned);
    w.active = 1;
    w.size = { which: 1, n: 8 };
    const prevView = app.view;
    app.view = ned;
    try {
      await spellCheck(ned, "rest");
    } finally {
      app.view = prevView;
      w.eds.pop();
      w.active = 0;
      w.size = null;
    }
    if (ned.doc.modified) {
      note.lines = ned.doc.lines.map((l) => ({ ...l }));
      ed.doc.modified = true;
    }
  }
}

// ------------------------------------------------------------- paragraph numbers

/**
 * ^OZ: put a paragraph number at the cursor (or change the one there). The
 * prompt shows the previous number and the new one; ← / ^S moves up a
 * level, → / ^D down a level, Enter accepts (Reference p. 190).
 */
export async function paragraphNumber(ed: Editor) {
  const app = ed.app;
  app.cmd = "OZ";
  if (ed.nondoc) return void app.beep();
  if (await ed.refuseIfProtected()) return;
  const t = ed.doc.text(ed.cursor.line);
  const onCh = t[ed.cursor.col];
  const existing = onCh && ed.notes.get(onCh)?.kind === "paranum" ? onCh : null;
  const { levels: prev, style } = paraNumberBefore(ed.doc.lines, ed.notes, ed.cursor.line, ed.cursor.col);
  let level = existing ? (ed.notes.get(existing) as { level: number }).level : Math.max(1, prev.length);
  const panel = new TextPanel(() => [
    ` Paragraph number    previous: {${prev.length ? formatParaNumber(prev, style) : "none"}}    new: {${formatParaNumber(nextAtLevel(prev, level), style)}}`,
    ` {←} or {^S} up a level   {→} or {^D} down a level   {◄┘} accept   {Esc} cancel`,
    "",
  ]);
  const ok = await app.withPanel(panel, async () => {
    for (;;) {
      const k = (await app.input.next()).k;
      if (k === "^M") return true;
      if (k === "Esc" || k === "^U") return false;
      if (k === "^S") level = Math.max(1, level - 1);
      else if (k === "^D") level = Math.min(MAX_LEVELS, prev.length + 1, level + 1);
      else app.beep();
    }
  });
  if (!ok) return;
  const levels = nextAtLevel(prev, level);
  const data = {
    kind: "paranum" as const,
    level,
    stored: levels.map((n) => n - 1),
    format: style,
    forward: Math.max(0, level - prev.length),
    backward: Math.max(0, prev.length - level),
  };
  if (existing) {
    ed.notes.set(existing, data);
    ed.doc.touch();
    ed.doc.modified = true;
    return;
  }
  const ch = ed.newEmbedChar();
  ed.notes.set(ch, data);
  ed.cursor = ed.doc.insert(ed.cursor, ch);
}
