/**
 * The thesaurus (^QJ): the THESAURUS MENU over the text, as in the Release 5
 * manual (p. 49 and pp. 218-219):
 *
 *   Word: "scarf"                                                L cross ref
 *   ◄─┘ choose  ^U cancel   I enter word   K define at cursor   P prev word
 *   Noun   shawl, bandanna, mantilla, muffler.
 *
 * The cursor keys move between synonyms; Enter replaces the word in the text
 * (with its capitals, then realigning the paragraph if auto-align is on).
 * L shows the synonyms of the synonym at the cursor, P goes back, I looks up
 * a typed word, K shows definitions (N next, P previous, ^U back). A word that
 * isn't listed is looked up by its root, and failing that the nearest words
 * alphabetically are offered.
 */
import { Anchor, SOFT_HYPHEN } from "../core/doc";
import { paragraphStart } from "../core/align";
import { matchCase, POS_LABEL, Thesaurus, type Meaning } from "../core/thesaurus";
import { F_BRIGHT, type Framebuffer } from "../screen/framebuffer";
import type { Editor } from "./editor";
import { drawBox, type Panel } from "./ui";
import { escapeRich } from "./app";

let loading: Promise<Thesaurus> | null = null;

function getThesaurus(): Promise<Thesaurus> {
  if (!loading) {
    const p = import("../generated/thesaurus.txt?raw").then((m) => new Thesaurus(m.default));
    loading = p;
    p.catch((e) => {
      console.error("thesaurus:", e);
      if (loading === p) loading = null;
    });
  }
  return loading;
}

/** Rows of synonyms the menu shows at once. */
const LIST_ROWS = 8;
/** Screen columns: part of speech, synonyms, and the last one used. */
const LABEL_COL = 2;
const LIST_COL = 9;
const LAST_COL = 77;
const WORD_COL = 9;

interface Item {
  text: string;
  /** Row in the list (-1: the word in quotes at the top). */
  line: number;
  col: number;
  /** Last item of its group (ends with "."). */
  last: boolean;
}

interface ListLine {
  label: string;
  /** The first line of its group (the label is shown); otherwise it is shown in parentheses at the top. */
  first: boolean;
}

interface Screen {
  /** The word looked up (shown in quotes). */
  word: string;
  /** What the word was not found as, when guesses are shown. */
  notFound: string;
  meanings: Meaning[];
  items: Item[];
  lines: ListLine[];
  /** Item at the cursor; 0 is the word itself. */
  at: number;
  top: number;
}

function layout(word: string, groups: { label: string; words: string[] }[]): Pick<Screen, "items" | "lines"> {
  const items: Item[] = [{ text: word, line: -1, col: WORD_COL, last: true }];
  const lines: ListLine[] = [];
  for (const g of groups) {
    lines.push({ label: g.label, first: true });
    let col = LIST_COL;
    g.words.forEach((w, i) => {
      const last = i === g.words.length - 1;
      if (col > LIST_COL && col + w.length + 1 > LAST_COL) {
        lines.push({ label: g.label, first: false });
        col = LIST_COL;
      }
      items.push({ text: w, line: lines.length - 1, col, last });
      col += w.length + 2;
    });
  }
  return { items, lines };
}

function synonymsScreen(word: string, meanings: Meaning[]): Screen {
  const groups = meanings.map((m) => ({ label: POS_LABEL[m.pos], words: m.synonyms }));
  return { word, notFound: "", meanings, ...layout(word, groups), at: groups.length ? 1 : 0, top: 0 };
}

function guessScreen(word: string, guesses: { words: string[]; best: number }): Screen {
  const s = layout(word, [{ label: "", words: guesses.words }]);
  return { word, notFound: word, meanings: [], ...s, at: guesses.best + 1, top: 0 };
}

class ThesaurusPanel implements Panel {
  screen: Screen | null = null;
  /** Definition mode: the definitions shown, and which one. */
  defs: { word: string; list: { pos: string; definition: string }[]; at: number } | null = null;

  height() {
    return 2 + 2 + LIST_ROWS;
  }

  draw(fb: Framebuffer, row: number) {
    const s = this.screen;
    const header = (left: string, right: string) => left + " ".repeat(Math.max(1, 61 - visible(left))) + right;
    const word = s ? escapeRich(this.defs?.word ?? s.word) : "";
    const rows = this.defs
      ? [
          header(` {Word:} "${word}"`, `{N} next definition`),
          header(" {^U} back to synonyms", `{P} prev definition`),
        ]
      : [
          header(` {Word:} "${word}"${s?.notFound ? "  not found: nearest words" : ""}`, "{L} cross ref"),
          " {◄─┘} choose  {^U} cancel   {I} enter word   {K} define at cursor   {P} prev word",
        ];
    for (let i = 0; i < LIST_ROWS; i++) rows.push("");
    drawBox(fb, row, "THESAURUS MENU", rows);
    const listRow = row + 3;
    if (this.defs) {
      this.drawDefinition(fb, listRow);
      fb.setCursor(row + 1, WORD_COL, true);
      return;
    }
    if (!s) return;
    const lastShown = Math.min(s.lines.length, s.top + LIST_ROWS) - 1;
    for (let l = s.top; l <= lastShown; l++) {
      const line = s.lines[l];
      const r = listRow + l - s.top;
      if (line.first) fb.text(r, LABEL_COL, line.label, F_BRIGHT);
      else if (l === s.top && line.label) fb.text(r, LABEL_COL, `(${line.label})`, F_BRIGHT);
    }
    // The last synonym shown is followed by ";" when there are more below.
    const more = lastShown < s.lines.length - 1;
    const shown = s.items.filter((it) => it.line >= s.top && it.line <= lastShown);
    shown.forEach((it, i) => {
      const r = listRow + it.line - s.top;
      const punct = more && i === shown.length - 1 ? ";" : it.last ? "." : ",";
      const sel = s.items[s.at] === it;
      fb.text(r, it.col, it.text, sel ? F_BRIGHT : 0);
      fb.text(r, it.col + it.text.length, punct, 0);
    });
    const cur = s.items[s.at];
    if (cur.line < 0) fb.setCursor(row + 1, WORD_COL, true);
    else fb.setCursor(listRow + cur.line - s.top, cur.col, true);
  }

  private drawDefinition(fb: Framebuffer, row: number) {
    const d = this.defs!;
    const def = d.list[d.at];
    if (!def) {
      fb.text(row, LIST_COL, "No definition.", 0);
      return;
    }
    fb.text(row, LABEL_COL, def.pos, F_BRIGHT);
    const lines = wrap(def.definition, LAST_COL - LIST_COL + 1);
    lines.slice(0, LIST_ROWS - 2).forEach((l, i) => fb.text(row + i, LIST_COL, l, 0));
    fb.text(row + Math.min(lines.length, LIST_ROWS - 2) + 1, LIST_COL, `(definition ${d.at + 1} of ${d.list.length})`, 0);
  }
}

function visible(r: string): number {
  return r.replace(/\{\{|\}\}/g, "x").replace(/[{}]/g, "").length;
}

function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(" ")) {
    if (line && line.length + 1 + w.length > width) {
      out.push(line);
      line = w;
    } else line = line ? line + " " + w : w;
  }
  if (line) out.push(line);
  return out;
}

const WORD = /[A-Za-zÀ-ɏ](?:[A-Za-zÀ-ɏ'\x1E-]*[A-Za-zÀ-ɏ])?/g;

/** The word at the cursor (or the next one on the line). */
function wordAtCursor(ed: Editor): { line: number; start: number; end: number; text: string } | null {
  const { line } = ed.cursor;
  const text = ed.doc.text(line);
  let col = ed.cursor.col;
  while (col > 0 && /[A-Za-zÀ-ɏ'\x1E-]/.test(text[col - 1])) col--;
  WORD.lastIndex = col;
  const m = WORD.exec(text);
  if (!m) return null;
  return { line, start: m.index, end: m.index + m[0].length, text: m[0].split(SOFT_HYPHEN).join("") };
}

export async function thesaurus(ed: Editor) {
  const app = ed.app;
  app.cmd = "QJ";
  ed.waiting = true;
  app.redraw();
  let th: Thesaurus;
  try {
    th = await getThesaurus();
  } catch {
    await app.message(["Can't use the thesaurus. Possible reasons:", "1. Not enough memory", "2. Can't find the thesaurus dictionary"]);
    return;
  } finally {
    ed.waiting = false;
  }

  const original = wordAtCursor(ed);
  const panel = new ThesaurusPanel();
  const history: Screen[] = [];
  const show = (word: string) => {
    if (panel.screen) history.push(panel.screen);
    const found = th.lookup(word);
    panel.screen = found ? synonymsScreen(found.word, found.meanings) : guessScreen(word, th.guesses(word));
  };
  if (original) show(original.text);
  else panel.screen = synonymsScreen("", []);

  const replace = async (synonym: string) => {
    if (await ed.refuseIfProtected()) return;
    if (!original) {
      ed.cursor = ed.doc.insert(ed.cursor, synonym);
      return;
    }
    const { line, start, end, text } = original;
    const word = matchCase(text, synonym);
    ed.doc.delete({ line, col: start }, { line, col: end });
    ed.doc.insert({ line, col: start }, word);
    const mark = new Anchor("thesaurus");
    mark.setTo({ line, col: start });
    ed.doc.registerAnchor(mark);
    const dotLine = !ed.nondoc && ed.doc.text(line).startsWith(".");
    if (ed.autoAlign && !ed.nondoc && !dotLine) {
      ed.cursor = { line: paragraphStart(ed.doc, line), col: 0 };
      await ed.alignFromCursor();
    }
    const at = mark.pos ?? { line, col: start };
    ed.doc.unregisterAnchor(mark);
    ed.cursor = { line: at.line, col: at.col + word.length };
  };

  await app.withPanel(panel, async () => {
    for (;;) {
      const s = panel.screen!;
      const key = (await app.input.next()).k;
      const k = key.length === 2 && key[0] === "^" && !["^U", "^M", "^E", "^X", "^S", "^D", "^R", "^C"].includes(key) ? key[1] : key.length === 1 ? key.toUpperCase() : key;

      if (panel.defs) {
        const d = panel.defs;
        if (k === "^U" || k === "Esc") panel.defs = null;
        else if (k === "N" && d.at < d.list.length - 1) d.at++;
        else if (k === "P" && d.at > 0) d.at--;
        else app.beep();
        continue;
      }

      const cur = s.items[s.at];
      const moveTo = (i: number) => {
        s.at = Math.max(0, Math.min(s.items.length - 1, i));
        const line = s.items[s.at].line;
        if (line >= 0 && line < s.top) s.top = line;
        if (line >= s.top + LIST_ROWS) s.top = line - LIST_ROWS + 1;
        if (line < 0) s.top = 0;
      };
      /** The item on another line nearest the cursor's column. */
      const onLine = (line: number) => {
        let best = -1;
        s.items.forEach((it, i) => {
          if (it.line === line && (best < 0 || Math.abs(it.col - cur.col) < Math.abs(s.items[best].col - cur.col))) best = i;
        });
        return best;
      };
      switch (k) {
        case "^U":
        case "Esc":
          return;
        case "^M":
        case "Enter":
          if (s.at === 0) app.beep();
          else if (s.notFound) show(cur.text);
          else {
            await replace(cur.text);
            return;
          }
          break;
        case "^D":
          moveTo(s.at + 1);
          break;
        case "^S":
          moveTo(s.at - 1);
          break;
        case "^X": {
          const i = cur.line + 1 < s.lines.length ? onLine(cur.line + 1) : -1;
          if (i >= 0) moveTo(i);
          else app.beep();
          break;
        }
        case "^E": {
          const i = cur.line > 0 ? onLine(cur.line - 1) : cur.line === 0 ? 0 : -1;
          if (i >= 0) moveTo(i);
          else app.beep();
          break;
        }
        case "^C":
        case "^R": {
          if (!s.lines.length) break;
          const dir = k === "^C" ? 1 : -1;
          s.top = Math.max(0, Math.min(Math.max(0, s.lines.length - LIST_ROWS), s.top + dir * LIST_ROWS));
          const i = onLine(Math.max(s.top, Math.min(s.lines.length - 1, cur.line + dir * LIST_ROWS)));
          if (i >= 0) s.at = i;
          break;
        }
        case "L":
          if (s.at === 0 || s.notFound) app.beep();
          else show(cur.text);
          break;
        case "P": {
          const prev = history.pop();
          if (prev) panel.screen = prev;
          else app.beep();
          break;
        }
        case "I": {
          const r = await app.prompt("Word to look up?", { maxLength: 40 });
          if (r.kind === "ok" && r.value.trim()) show(r.value.trim());
          break;
        }
        case "K": {
          const word = cur.text;
          if (!word) {
            app.beep();
            break;
          }
          const list = th.definitions(word).map((d) => ({ pos: POS_LABEL[d.pos], definition: d.definition, sense: d.sense }));
          if (!list.length) {
            app.beep();
            break;
          }
          // A synonym's definitions start with the meaning it was listed under.
          const group = cur.line >= 0 ? s.lines.slice(0, cur.line + 1).filter((l) => l.first).length - 1 : -1;
          const sense = s.meanings[group]?.sense;
          const start = list.findIndex((d) => d.sense === sense);
          panel.defs = { word, list, at: Math.max(0, start) };
          break;
        }
        default:
          app.beep();
      }
    }
  });
}
