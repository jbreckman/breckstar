/**
 * Index (I at the Opening Menu) and table of contents (T) generation
 * (manual pp.174-176, 250-251). Page numbers come from the same pagination as
 * printing (PrintFormatter), so .FI files, .PA, .PN etc. are honoured.
 */
import { ACTIVE_HYPHEN, Line, SOFT_HYPHEN, SOFT_SPACE } from "../core/doc";
import { expandPageNumber, rawAfterCode } from "./cells";
import { PrintFormatter } from "./formatter";
import type { PrintEnv } from "./types";

/** Longest index phrase (entry plus subentry). */
const MAX_PHRASE = 50;

export interface IndexOptions {
  /** Index every word (minus the exclusion lists), not just ^PK / .IX entries. */
  everyWord: boolean;
  /** Words to leave out (WSINDEX.XCL plus <doc>.XCL), any case. */
  exclude: Set<string>;
  startPage?: number;
  endPage?: number;
}

interface SubEntry {
  display: string;
  pages: Set<number>;
}

interface Entry {
  display: string;
  pages: Set<number>;
  subs: Map<string, SubEntry>;
}

function inRange(p: number, o: { startPage?: number; endPage?: number }): boolean {
  return (o.startPage === undefined || p >= o.startPage) && (o.endPage === undefined || p <= o.endPage);
}

function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function toLines(texts: string[]): Line[] {
  return [...texts.map((text) => ({ text, end: "hard" as const })), { text: "", end: "eof" }];
}

/** Printable text of a phrase: print controls dropped, blanks collapsed. */
function cleanPhrase(s: string): string {
  return s
    .replace(new RegExp(SOFT_SPACE, "g"), " ")
    .replace(/[\x00-\x1F\uE100-\uF8FF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_PHRASE)
    .trim();
}

/**
 * Build the .IDX file: entries alphabetically (ignoring case), each followed
 * by its page numbers ("Phrase, 1, 4, 7"); subentries indented two spaces
 * under their entry; cross references (.IX -text) without page numbers.
 */
export async function buildIndex(lines: Line[], opts: IndexOptions, env: PrintEnv): Promise<Line[]> {
  const entries = new Map<string, Entry>();
  const exclude = new Set([...opts.exclude].map((w) => w.trim().toUpperCase()));
  const pending: Array<{ main: string; sub: string | null }> = [];
  let mark: { text: string; page: number } | null = null;
  let carry = ""; // word broken by a hyphen at the end of the previous line

  const entryFor = (main: string): Entry => {
    const key = main.toUpperCase();
    let e = entries.get(key);
    if (!e) {
      e = { display: main, pages: new Set(), subs: new Map() };
      entries.set(key, e);
    }
    return e;
  };
  const add = (mainRaw: string, subRaw: string | null, page: number | null) => {
    const main = cleanPhrase(mainRaw);
    if (!main) return;
    const e = entryFor(main);
    const sub = subRaw === null ? "" : cleanPhrase(subRaw).slice(0, Math.max(0, MAX_PHRASE - main.length));
    if (sub) {
      const key = sub.toUpperCase();
      let s = e.subs.get(key);
      if (!s) {
        s = { display: sub, pages: new Set() };
        e.subs.set(key, s);
      }
      if (page !== null) s.pages.add(page);
    } else if (page !== null) e.pages.add(page);
  };

  const indexWords = (text: string, page: number) => {
    let t = text.replace(new RegExp(`[${SOFT_SPACE}\x0F]`, "g"), " ").replace(new RegExp(SOFT_HYPHEN, "g"), "");
    t = carry + t.replace(/[\x00-\x08\x0B-\x1D\uE100-\uF8FF]/g, "");
    carry = "";
    const broken = t.endsWith(ACTIVE_HYPHEN);
    const words = t.split(/\s+/);
    if (broken) carry = (words.pop() ?? "").replace(ACTIVE_HYPHEN, "");
    for (const raw of words) {
      const w = raw.replace(new RegExp(ACTIVE_HYPHEN, "g"), "-").replace(/^[^A-Za-z0-9\x80-\uFFFF]+|[^A-Za-z0-9\x80-\uFFFF]+$/g, "");
      if (!/[A-Za-z\x80-\uFFFF]/.test(w) || exclude.has(w.toUpperCase())) continue;
      if (inRange(page, opts)) add(w, null, page);
    }
  };

  const f = new PrintFormatter(env, {
    nondocument: false,
    merge: false,
    hooks: {
      onDot(code, text, page) {
        if (code !== "IX") return;
        const raw = cleanPhrase(rawAfterCode(text));
        if (!raw) return;
        if (raw.startsWith("-")) {
          if (inRange(page, opts)) add(raw.slice(1), null, null);
          return;
        }
        const comma = raw.indexOf(",");
        pending.push(comma < 0 ? { main: raw, sub: null } : { main: raw.slice(0, comma), sub: raw.slice(comma + 1) });
      },
      onText(text, page) {
        for (const p of pending.splice(0)) if (inRange(page, opts)) add(p.main, p.sub, page);
        // ^PK ... ^PK marks (may run over several lines).
        for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          if (ch === "\x0B") {
            if (mark) {
              if (inRange(mark.page, opts)) add(mark.text, null, mark.page);
              mark = null;
            } else mark = { text: "", page };
          } else if (mark) {
            if (ch === ACTIVE_HYPHEN && i === text.length - 1) continue;
            mark.text += ch === SOFT_SPACE || ch === "\x0F" ? " " : ch === ACTIVE_HYPHEN ? "-" : ch;
          }
        }
        if (mark && !text.endsWith(ACTIVE_HYPHEN)) mark.text += " ";
        if (opts.everyWord) indexWords(text, page);
      },
    },
  });
  await f.run(lines);
  const last = f.pages.length ? f.pages[f.pages.length - 1].number : f.currentPage;
  for (const p of pending) if (inRange(last, opts)) add(p.main, p.sub, last);

  const pageList = (s: Set<number>) =>
    [...s]
      .sort((a, b) => a - b)
      .map((n) => ", " + n)
      .join("");
  const out: string[] = [];
  for (const key of [...entries.keys()].sort(compareKeys)) {
    const e = entries.get(key)!;
    out.push(e.display + pageList(e.pages));
    for (const sk of [...e.subs.keys()].sort(compareKeys)) {
      const s = e.subs.get(sk)!;
      out.push("  " + s.display + pageList(s.pages));
    }
  }
  return toLines(out);
}

/**
 * Build the tables of contents from .TC (→ ".TOC") and .TC1-.TC9
 * (→ ".TO1"-".TO9") entries: `#` becomes the page number of the following
 * text line, `\#` a literal #. Extra blanks after the command indent the
 * entry (the first blank only separates it from the command).
 */
export async function buildToc(lines: Line[], opts: { startPage?: number; endPage?: number }, env: PrintEnv): Promise<Map<string, Line[]>> {
  const tables = new Map<string, string[]>([[".TOC", []]]);
  const pending: Array<{ ext: string; text: string }> = [];
  const put = (p: { ext: string; text: string }, page: number) => {
    if (!inRange(page, opts)) return;
    if (!tables.has(p.ext)) tables.set(p.ext, []);
    tables.get(p.ext)!.push(expandPageNumber(p.text, page));
  };
  const f = new PrintFormatter(env, {
    nondocument: false,
    merge: false,
    hooks: {
      onDot(code, text) {
        if (code !== "TC") return;
        let r = rawAfterCode(text);
        let ext = ".TOC";
        if (/^[1-9]/.test(r)) {
          ext = ".TO" + r[0];
          r = r.slice(1);
        }
        pending.push({ ext, text: r.replace(new RegExp(SOFT_SPACE, "g"), " ").replace(/^ /, "") });
      },
      onText(_text, page) {
        for (const p of pending.splice(0)) put(p, page);
      },
    },
  });
  await f.run(lines);
  const last = f.pages.length ? f.pages[f.pages.length - 1].number : f.currentPage;
  for (const p of pending) put(p, last);
  const out = new Map<string, Line[]>();
  const keys = [...tables.keys()].sort((a, b) => (a === ".TOC" ? -1 : b === ".TOC" ? 1 : compareKeys(a, b)));
  for (const k of keys) out.set(k, toLines(tables.get(k)!));
  return out;
}
