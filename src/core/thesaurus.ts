/**
 * The thesaurus behind ^QJ: WordNet senses, read from the compact file that
 * scripts/make-thesaurus.mjs builds (see there for the format).
 */

export type PartOfSpeech = "n" | "v" | "a" | "r";

export const POS_LABEL: Record<PartOfSpeech, string> = { n: "Noun", v: "Verb", a: "Adj", r: "Adv" };

interface Sense {
  pos: PartOfSpeech;
  words: string[];
  related: number[];
  gloss: string;
}

/** One meaning of a word: its synonyms and its definition. */
export interface Meaning {
  pos: PartOfSpeech;
  sense: number;
  synonyms: string[];
  definition: string;
}

export interface Lookup {
  /** The word whose synonyms these are (the root, when the word itself isn't listed). */
  word: string;
  meanings: Meaning[];
}

export class Thesaurus {
  private senses: Sense[] = [];
  private index = new Map<string, number[]>();
  private sorted: string[] = [];

  constructor(text: string) {
    const lines = text.split("\n");
    if (!lines[0]?.startsWith("WNTHES")) throw new Error("not a thesaurus file");
    let i = 1;
    for (; i < lines.length && lines[i] !== "@@"; i++) {
      if (lines[i].startsWith("#")) continue;
      const [pos, words, rel, gloss] = lines[i].split("\t");
      this.senses.push({
        pos: pos as PartOfSpeech,
        words: words.split("|"),
        related: rel ? rel.split(",").map((n) => parseInt(n, 36)) : [],
        gloss: gloss ?? "",
      });
    }
    for (i++; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      const tab = line.indexOf("\t");
      const word = line.slice(0, tab);
      this.index.set(
        word,
        line
          .slice(tab + 1)
          .split(",")
          .map((n) => parseInt(n, 36)),
      );
      this.sorted.push(word);
    }
  }

  has(word: string): boolean {
    return this.index.has(word.toLowerCase());
  }

  /** The meanings of a word listed as it is (no root forms). */
  meanings(word: string): Meaning[] {
    const key = word.toLowerCase();
    const ids = this.index.get(key);
    if (!ids) return [];
    const out: Meaning[] = [];
    for (const id of ids) {
      const s = this.senses[id];
      if (!s) continue;
      const seen = new Set([key]);
      const synonyms: string[] = [];
      const add = (w: string) => {
        const k = w.toLowerCase();
        if (seen.has(k)) return;
        seen.add(k);
        synonyms.push(w);
      };
      for (const w of s.words) add(w);
      // Similar words, kinds of it and what it is a kind of: the first word of each.
      for (const r of s.related) {
        const rs = this.senses[r];
        if (!rs) continue;
        if (s.pos === "a") rs.words.forEach(add);
        else add(rs.words[0]);
      }
      if (synonyms.length) out.push({ pos: s.pos, sense: id, synonyms, definition: s.gloss });
    }
    return out;
  }

  /** The definitions of a word, most common first, with the sense each belongs to. */
  definitions(word: string): { pos: PartOfSpeech; sense: number; definition: string }[] {
    const ids = this.index.get(word.toLowerCase()) ?? [];
    return ids.map((id) => ({ pos: this.senses[id].pos, sense: id, definition: this.senses[id].gloss }));
  }

  /**
   * Synonyms for a word; when it isn't listed, for its root ("running" ->
   * "run"). Null when neither is.
   */
  lookup(word: string): Lookup | null {
    const w = word.trim();
    if (!w) return null;
    for (const cand of [w, ...rootForms(w.toLowerCase())]) {
      const meanings = this.meanings(cand);
      if (meanings.length) return { word: cand === w ? w : cand, meanings };
    }
    return null;
  }

  /** The listed words closest alphabetically, and which of them is most like it. */
  guesses(word: string, count = 24): { words: string[]; best: number } {
    const key = word.toLowerCase();
    let lo = 0;
    let hi = this.sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.sorted[mid] < key) lo = mid + 1;
      else hi = mid;
    }
    const start = Math.max(0, Math.min(this.sorted.length - count, lo - Math.floor(count / 2)));
    const words = this.sorted.slice(start, start + count);
    let best = 0;
    let bestScore = Infinity;
    words.forEach((w, i) => {
      const d = distance(key, w);
      if (d < bestScore) {
        bestScore = d;
        best = i;
      }
    });
    return { words, best };
  }
}

/** Possible roots of an inflected word, most likely first. */
export function rootForms(w: string): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    if (s.length > 1 && s !== w && !out.includes(s)) out.push(s);
  };
  const IRREGULAR: Record<string, string> = {
    men: "man", women: "woman", children: "child", feet: "foot", teeth: "tooth", mice: "mouse", geese: "goose",
    people: "person", went: "go", gone: "go", ran: "run", saw: "see", seen: "see", took: "take", taken: "take",
    gave: "give", given: "give", came: "come", made: "make", said: "say", told: "tell", thought: "think",
    brought: "bring", bought: "buy", caught: "catch", taught: "teach", found: "find", left: "leave", felt: "feel",
    kept: "keep", held: "hold", stood: "stand", wrote: "write", written: "write", spoke: "speak", spoken: "speak",
    broke: "break", broken: "break", chose: "choose", chosen: "choose", ate: "eat", eaten: "eat", fell: "fall",
    fallen: "fall", drove: "drive", driven: "drive", rode: "ride", ridden: "ride", rose: "rise", risen: "rise",
    began: "begin", begun: "begin", sang: "sing", sung: "sing", swam: "swim", drank: "drink", drunk: "drink",
    better: "good", best: "good", worse: "bad", worst: "bad", was: "be", were: "be", is: "be", are: "be", been: "be",
    had: "have", has: "have", did: "do", done: "do", does: "do",
  };
  if (IRREGULAR[w]) add(IRREGULAR[w]);
  const rules: [RegExp, string][] = [
    [/ies$/, "y"],
    [/ves$/, "f"],
    [/ves$/, "fe"],
    [/(s|x|z|ch|sh)es$/, "$1"],
    [/s$/, ""],
    [/ied$/, "y"],
    [/([^aeiou])\1ed$/, "$1"],
    [/ed$/, "e"],
    [/ed$/, ""],
    [/([^aeiou])\1ing$/, "$1"],
    [/ing$/, "e"],
    [/ing$/, ""],
    [/ier$/, "y"],
    [/iest$/, "y"],
    [/([^aeiou])\1er$/, "$1"],
    [/([^aeiou])\1est$/, "$1"],
    [/er$/, "e"],
    [/est$/, "e"],
    [/er$/, ""],
    [/est$/, ""],
    [/ily$/, "y"],
    [/ly$/, ""],
    [/'s$/, ""],
  ];
  for (const [re, rep] of rules) if (re.test(w)) add(w.replace(re, rep));
  return out;
}

/** Edit distance (Levenshtein). */
function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = t;
    }
  }
  return prev[b.length];
}

/** Give a synonym the capitals of the word it replaces. */
export function matchCase(original: string, synonym: string): string {
  if (original.length > 1 && original === original.toUpperCase() && original !== original.toLowerCase()) return synonym.toUpperCase();
  if (original[0] && original[0] !== original[0].toLowerCase()) return synonym[0].toUpperCase() + synonym.slice(1);
  return synonym;
}
