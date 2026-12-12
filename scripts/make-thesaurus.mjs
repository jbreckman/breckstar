// Builds the thesaurus (^QJ) from the WordNet 3.1 database in the wordnet-db
// package, which is only needed at build time. Writes src/generated/thesaurus.txt
// (not committed), a compact text file the app loads the first time ^QJ is used:
//
//   WNTHES 1
//   # WordNet's licence, which must travel with every copy of its data
//   <pos> TAB <lemmas, |-separated> TAB <related senses, base-36 ids> TAB <definition>
//   ... one line per sense, numbered from 0 ...
//   @@
//   <word, lower case> TAB <sense ids, most common first>
//
// pos is n (noun), v (verb), a (adjective) or r (adverb). Related senses supply
// more synonyms: similar adjectives, and the kinds of / kind of a noun or verb.
// Usage: node scripts/make-thesaurus.mjs [--force]
import { readFileSync, writeFileSync, mkdirSync, statSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "src/generated/thesaurus.txt");
const require = createRequire(import.meta.url);
const dict = path.join(path.dirname(require.resolve("wordnet-db/package.json")), "dict");

const POS = [
  ["noun", "n"],
  ["verb", "v"],
  ["adj", "a"],
  ["adv", "r"],
];

const force = process.argv.includes("--force");
const sources = POS.flatMap(([f]) => [path.join(dict, "data." + f), path.join(dict, "index." + f)]);
const newest = Math.max(...sources.map((f) => statSync(f).mtimeMs), statSync(fileURLToPath(import.meta.url)).mtimeMs);
if (!force && existsSync(out) && statSync(out).mtimeMs >= newest) process.exit(0);

/** Synsets by "pos:offset" (adjective satellites are filed as adjectives). */
const synsets = new Map();
const order = [];

function lemma(raw) {
  return raw.replace(/\((a|p|ip)\)$/, "").replace(/_/g, " ");
}

for (const [file, pos] of POS) {
  for (const line of readFileSync(path.join(dict, "data." + file), "latin1").split("\n")) {
    if (!line || line.startsWith("  ")) continue;
    const bar = line.indexOf(" | ");
    const f = (bar < 0 ? line : line.slice(0, bar)).trim().split(" ");
    const offset = f[0];
    const wcnt = parseInt(f[3], 16);
    const words = [];
    let i = 4;
    for (let k = 0; k < wcnt; k++, i += 2) words.push(lemma(f[i]));
    const pcnt = parseInt(f[i++], 10);
    const ptrs = [];
    for (let k = 0; k < pcnt; k++, i += 4) {
      const p = f[i + 2] === "s" ? "a" : f[i + 2];
      ptrs.push({ sym: f[i], key: p + ":" + f[i + 1] });
    }
    // The definition, without its quoted examples.
    let gloss = bar < 0 ? "" : line.slice(bar + 3).trim();
    const ex = gloss.indexOf('; "');
    if (ex >= 0) gloss = gloss.slice(0, ex);
    gloss = gloss.replace(/\s+/g, " ").replace(/\t/g, " ").trim();
    const key = pos + ":" + offset;
    synsets.set(key, { id: order.length, pos, words, ptrs, gloss });
    order.push(key);
  }
}

// More synonyms where WordNet's own sets are small.
const related = (s) => {
  const want = s.pos === "a" ? ["&"] : s.pos === "r" ? ["\\"] : ["~", "@"];
  const ids = [];
  for (const sym of want) for (const p of s.ptrs) if (p.sym === sym && synsets.has(p.key)) ids.push(synsets.get(p.key).id);
  return ids.slice(0, 10);
};

const licence = readFileSync(path.join(path.dirname(dict), "LICENSE"), "utf8");
const lines = ["WNTHES 1", ...licence.trimEnd().split("\n").map((l) => "# " + l.trimEnd())];
for (const key of order) {
  const s = synsets.get(key);
  lines.push(`${s.pos}\t${s.words.join("|")}\t${related(s).map((n) => n.toString(36)).join(",")}\t${s.gloss}`);
}
lines.push("@@");

/** word -> [{ pos, tagged, ids }] */
const index = new Map();
for (const [file, pos] of POS) {
  for (const line of readFileSync(path.join(dict, "index." + file), "latin1").split("\n")) {
    if (!line || line.startsWith("  ")) continue;
    const f = line.trim().split(" ");
    const word = f[0].replace(/_/g, " ");
    const cnt = parseInt(f[2], 10);
    const pcnt = parseInt(f[3], 10);
    const tagged = parseInt(f[5 + pcnt], 10);
    const offsets = f.slice(6 + pcnt, 6 + pcnt + cnt);
    const ids = offsets.map((o) => synsets.get(pos + ":" + o)?.id).filter((n) => n !== undefined);
    if (!index.has(word)) index.set(word, []);
    index.get(word).push({ pos, tagged, ids });
  }
}
for (const word of [...index.keys()].sort()) {
  // Parts of speech in order of use (WordNet's tagged sense counts), senses most common first.
  const parts = index.get(word).sort((a, b) => b.tagged - a.tagged);
  lines.push(`${word}\t${parts.flatMap((p) => p.ids).map((n) => n.toString(36)).join(",")}`);
}

mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, lines.join("\n") + "\n");
console.log(`thesaurus: ${order.length} senses, ${index.size} words -> ${path.relative(root, out)}`);
