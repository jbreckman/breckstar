/**
 * Spelling check (^QL check rest, ^QN check word, ^QO enter word) with the
 * Spelling Check Menu. Uses an English Hunspell dictionary plus the user's
 * personal dictionary (saved in settings).
 */
import { Anchor, SOFT_HYPHEN } from "../core/doc";
import { paragraphStart } from "../core/align";
import type { Editor } from "./editor";
import { BoxPanel, type Panel } from "./ui";
import { escapeRich, type App } from "./app";

interface Speller {
  correct(w: string): boolean;
  suggest(w: string): string[];
  add(w: string): void;
  remove(w: string): void;
}

let speller: Promise<Speller> | null = null;
/** The dictionary once it has loaded (the underline needs an answer at once). */
let loaded: Speller | null = null;
/** Words already looked up for the underline. */
const verdicts = new Map<string, boolean>();

async function loadSpeller(personal: string[]): Promise<Speller> {
  const [{ default: nspell }, aff, dic] = await Promise.all([
    import("nspell"),
    import("../assets/dict/en.aff?raw").then((m) => m.default),
    import("../assets/dict/en.dic?raw").then((m) => m.default),
  ]);
  const sp = nspell(aff, dic);
  // Words WordStar's own dictionary knew that a modern one may not.
  for (const w of ["WordStar", "MicroPro", "MailMerge", "SpellStar", "StarIndex", "CorrectStar", "WSCHANGE", "nondocument", "nondocuments"]) sp.add(w);
  for (const w of personal) sp.add(w);
  return {
    correct: (w) => sp.correct(w),
    suggest: (w) => sp.suggest(w),
    add: (w) => void sp.add(w),
    remove: (w) => void sp.remove(w),
  };
}

function getSpeller(app: App): Promise<Speller> {
  if (!speller) {
    const p = loadSpeller(app.settings.personalDictionary);
    speller = p;
    p.then((sp) => (loaded = sp)).catch(() => {});
    // A failed download (e.g. a flaky connection) is retried next time, not remembered.
    p.catch((e) => {
      console.error("spelling dictionary:", e);
      if (speller === p) speller = null;
    });
  }
  return speller;
}

export const WORD = /[A-Za-zÀ-ɏ](?:[A-Za-zÀ-ɏ'\x1E]*[A-Za-zÀ-ɏ])?/g;

/**
 * For the red underline: is this word (as WORD matches it) misspelled? Null
 * while the dictionary is still loading (it starts loading here, and the
 * screen is redrawn when it is ready). Words in capitals (character cues,
 * scene headings) and words with digits are left alone, as word processors do.
 */
export function misspelled(app: App, raw: string): boolean | null {
  if (!loaded) {
    getSpeller(app)
      .then(() => app.redraw())
      .catch(() => {});
    return null;
  }
  const w = clean(raw).replace(/^'+|'+$/g, "");
  if (w.length < 2 || /\d/.test(w) || w === w.toUpperCase()) return false;
  let v = verdicts.get(w);
  if (v === undefined) {
    v = !loaded.correct(w);
    verdicts.set(w, v);
  }
  return v;
}

/** Add a word to the personal dictionary (saved in the settings). */
export async function addPersonalWord(app: App, w: string) {
  w = w.trim();
  if (!w) return;
  (await getSpeller(app).catch(() => null))?.add(w);
  verdicts.clear();
  if (!app.settings.personalDictionary.includes(w)) {
    app.settings.personalDictionary.push(w);
    await app.saveSettings();
  }
}

/** Take a word out of the personal dictionary. */
export async function removePersonalWord(app: App, w: string) {
  const list = app.settings.personalDictionary;
  const i = list.findIndex((x) => x === w) >= 0 ? list.indexOf(w) : list.findIndex((x) => x.toLowerCase() === w.toLowerCase());
  if (i < 0) return;
  const [gone] = list.splice(i, 1);
  (await getSpeller(app).catch(() => null))?.remove(gone);
  verdicts.clear();
  await app.saveSettings();
}

function clean(w: string) {
  return w.split(SOFT_HYPHEN).join("");
}

class SpellPanel implements Panel {
  word = "";
  suggestions: string[] = [];
  group = 0;
  global = false;
  autoAlign = true;
  enterMode = false;
  note = "";
  height() {
    return 6 + 2 + 1;
  }
  shown() {
    return this.suggestions.slice(this.group * 9, this.group * 9 + 9);
  }
  draw(fb: import("../screen/framebuffer").Framebuffer, row: number) {
    const rows = this.enterMode
      ? [
          "  {I} enter another word        {E} enter correction          {^U} quit",
          "  {R} insert word at cursor",
          "",
        ]
      : [
          "  {I} ignore, check next word     {E} enter correction          {^U} quit",
          `  {A} add to personal dictionary  {T} turn auto-align ${this.autoAlign ? "off" : "on "}`,
          `  {B} bypass this time only       {G} global replacement is ${this.global ? "on " : "off"}`,
        ];
    if (this.suggestions.length > 9) rows[2] = rows[2].padEnd(64) + "{M} more";
    const box = new BoxPanel("SPELLING CHECK MENU", () => rows);
    box.draw(fb, row);
    let r = row + box.height();
    const sug = this.shown()
      .map((s, i) => `{${i + 1}} ${escapeRich(s)}`)
      .join("  ");
    for (const l of ["", `       Word:  "${escapeRich(this.word)}"${this.note ? "   " + this.note : ""}`, `Suggestions:  ${sug}`]) {
      fb.fill(r, 0, fb.cols, 32, 0);
      fb.rich(r++, 0, l);
    }
  }
}

type Outcome = { kind: "ignore" | "bypass" | "add" | "quit" } | { kind: "replace"; with: string };

async function menu(ed: Editor, panel: SpellPanel): Promise<Outcome> {
  const app = ed.app;
  return app.withPanel(panel, async () => {
    for (;;) {
      const key = (await app.input.next()).k;
      const k = key.length === 2 && key[0] === "^" && key !== "^U" ? key[1] : key.toUpperCase();
      if (key === "^U") return { kind: "quit" };
      if (/^[1-9]$/.test(k)) {
        const s = panel.shown()[Number(k) - 1];
        if (s) return { kind: "replace", with: s };
        app.beep();
        continue;
      }
      switch (k) {
        case "I":
          return { kind: "ignore" };
        case "A":
          if (!panel.enterMode) return { kind: "add" };
          break;
        case "B":
          if (!panel.enterMode) return { kind: "bypass" };
          break;
        case "T":
          panel.autoAlign = !panel.autoAlign;
          continue;
        case "G":
          panel.global = !panel.global;
          continue;
        case "M":
          if (panel.suggestions.length > 9) panel.group = (panel.group + 1) % Math.ceil(panel.suggestions.length / 9);
          continue;
        case "R":
          if (panel.enterMode) return { kind: "replace", with: panel.word };
          break;
        case "E": {
          const r = await app.prompt("Replace with?", { maxLength: 60, initial: "" });
          if (r.kind === "ok" && r.value.trim()) return { kind: "replace", with: r.value.trim() };
          continue;
        }
      }
      app.beep();
    }
  });
}

export async function spellCheck(ed: Editor, mode: "rest" | "word" | "enter") {
  const app = ed.app;
  app.cmd = mode === "rest" ? "QL" : mode === "word" ? "QN" : "QO";
  ed.waiting = true;
  app.redraw();
  let sp: Speller;
  try {
    sp = await getSpeller(ed.app);
  } catch {
    ed.waiting = false;
    await app.message(["Can't check spelling. Possible reasons:", "1. Spelling is turned off", "2. Not enough memory", "3. Can't find the dictionary"]);
    return;
  } finally {
    ed.waiting = false;
  }
  const panel = new SpellPanel();
  const addPersonal = (w: string) => addPersonalWord(app, w);

  if (mode === "enter") {
    panel.enterMode = true;
    for (;;) {
      const r = await app.prompt("Word to check?", { maxLength: 40 });
      if (r.kind !== "ok" || !r.value.trim()) return;
      const w = r.value.trim();
      panel.word = w;
      const ok = sp.correct(w);
      panel.note = ok ? "is spelled correctly" : "";
      panel.suggestions = ok ? [] : sp.suggest(w);
      panel.group = 0;
      const o = await menu(ed, panel);
      if (o.kind === "quit") return;
      if (o.kind === "replace") {
        if (await ed.refuseIfProtected()) return;
        ed.cursor = ed.doc.insert(ed.cursor, o.with);
        return;
      }
    }
  }

  const ignore = new Set<string>();
  const globalRepl = new Map<string, string>();
  let { line, col } = ed.cursor;
  // Start at the beginning of the word under the cursor.
  const t0 = ed.doc.text(line);
  while (col > 0 && /[A-Za-z\u00C0-\u024F'\x1E]/.test(t0[col - 1])) col--;
  outer: while (line < ed.doc.lineCount) {
    const text = ed.doc.text(line);
    if (mode === "rest" && !ed.nondoc && text.startsWith(".")) {
      line++;
      col = 0;
      continue;
    }
    WORD.lastIndex = col;
    let m: RegExpExecArray | null;
    while ((m = WORD.exec(text))) {
      const raw = m[0];
      const w = clean(raw).replace(/^'+|'+$/g, "");
      const start = m.index;
      const end = start + raw.length;
      if (app.input.peekQueued()?.k === "^U") {
        await app.input.next();
        return;
      }
      const good = !w || ignore.has(w.toLowerCase()) || /\d/.test(w) || sp.correct(w);
      if (good && mode === "rest") continue;
      ed.cursor = { line, col: start };
      if (good) {
        await app.message(`"${w}" is spelled correctly.`, { flush: false });
        return;
      }
      let replacement = globalRepl.get(w);
      if (replacement === undefined) {
        panel.word = w;
        panel.note = "";
        panel.suggestions = sp.suggest(w);
        panel.group = 0;
        const o = await menu(ed, panel);
        if (o.kind === "quit") return;
        if (o.kind === "ignore") ignore.add(w.toLowerCase());
        if (o.kind === "add") await addPersonal(w);
        if (o.kind === "replace") {
          replacement = o.with;
          if (panel.global) globalRepl.set(w, o.with);
          panel.global = false;
        }
      }
      if (replacement === undefined) {
        if (mode === "word") return;
        continue;
      }
      if (await ed.refuseIfProtected()) return;
      ed.doc.delete({ line, col: start }, { line, col: end });
      ed.doc.insert({ line, col: start }, replacement);
      // Track the corrected word through realignment.
      const mark = new Anchor("spell");
      mark.setTo({ line, col: start });
      ed.doc.registerAnchor(mark);
      if (panel.autoAlign && !ed.nondoc && !text.startsWith(".")) {
        ed.cursor = { line: paragraphStart(ed.doc, line), col: 0 };
        await ed.alignFromCursor();
      }
      const at = mark.pos ?? { line, col: start };
      ed.doc.unregisterAnchor(mark);
      ed.cursor = { line: at.line, col: at.col + replacement.length };
      if (mode === "word") return;
      // The corrected word is checked next.
      line = at.line;
      col = at.col;
      continue outer;
    }
    line++;
    col = 0;
  }
}

