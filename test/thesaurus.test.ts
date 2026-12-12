/**
 * The thesaurus (^QJ): WordNet lookups, and the THESAURUS MENU of the
 * Release 5 manual (pp. 49, 218-219), with made-up text.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { run, type Running } from "./harness";
import { matchCase, rootForms, Thesaurus } from "../src/core/thesaurus";

let th: Thesaurus;
beforeAll(() => {
  th = new Thesaurus(readFileSync(new URL("../src/generated/thesaurus.txt", import.meta.url), "utf8"));
});

describe("thesaurus lookups", () => {
  it("lists synonyms by meaning, most common first", () => {
    const l = th.lookup("wonderful")!;
    expect(l.word).toBe("wonderful");
    expect(l.meanings[0].pos).toBe("a");
    expect(l.meanings[0].synonyms).toEqual(expect.arrayContaining(["marvelous", "terrific"]));
  });

  it("adds kinds of things where WordNet's own list is short", () => {
    expect(th.lookup("scarf")!.meanings[0].synonyms).toEqual(expect.arrayContaining(["mantilla", "muffler"]));
  });

  it("looks up a word's root when the word isn't listed", () => {
    expect(rootForms("hurried")).toContain("hurry");
    const l = th.lookup("lanterns")!;
    expect(l.word).toBe("lantern");
  });

  it("offers the nearest words for one it doesn't know", () => {
    expect(th.lookup("lanternx")).toBeNull();
    const g = th.guesses("lanternx");
    expect(g.words).toContain("lantern");
    expect(g.words[g.best]).toMatch(/^lantern/);
  });

  it("gives a synonym the replaced word's capitals", () => {
    expect(matchCase("Wonderful", "terrific")).toBe("Terrific");
    expect(matchCase("WONDERFUL", "terrific")).toBe("TERRIFIC");
    expect(matchCase("wonderful", "terrific")).toBe("terrific");
  });
});

async function onWord(text: string, word: string): Promise<Running> {
  const ws = await run();
  await ws.write(ws.app.resolvePath("DIARY.DOC"), text);
  await ws.keys("D");
  await ws.type("DIARY.DOC\n");
  const line = ws.editor().doc.lines.findIndex((l) => l.text.includes(word));
  ws.editor().cursor = { line, col: ws.editor().doc.text(line).indexOf(word) };
  return ws;
}

describe("the Thesaurus Menu (^QJ)", () => {
  it("shows the word, the commands and its synonyms", async () => {
    const ws = await onWord("The keeper had a wonderful view of the bay.\n", "wonderful");
    await ws.keys("^QJ");
    const s = ws.screen();
    expect(s[1]).toContain(" T H E S A U R U S   M E N U ");
    expect(s[2]).toMatch(/^º Word: "wonderful" +L cross ref +º$/);
    expect(s[3].slice(1, 79).trimEnd()).toBe(" \x11Ä\xd9 choose  ^U cancel   I enter word   K define at cursor   P prev word");
    expect(s[4]).toMatch(/^º Adj    \w/);
    // The cursor is on the first synonym, ready to choose.
    expect(ws.app.fb.cursor).toMatchObject({ row: 4, col: 9 });
  });

  it("replaces the word with the synonym at the cursor, keeping its capitals", async () => {
    const ws = await onWord("Wonderful views, said the keeper.\n", "Wonderful");
    await ws.keys("^QJ");
    const first = th.lookup("wonderful")!.meanings[0].synonyms;
    await ws.keys("^D^M");
    const want = first[1][0].toUpperCase() + first[1].slice(1);
    expect(ws.editor().doc.text(0)).toBe(`${want} views, said the keeper.`);
  });

  it("^U leaves the text as it was", async () => {
    const ws = await onWord("A wonderful view.\n", "wonderful");
    await ws.keys("^QJ^U");
    expect(ws.editor().doc.text(0)).toBe("A wonderful view.");
    expect(ws.screen().join("\n")).not.toContain("T H E S A U R U S");
  });

  it("L shows a synonym's synonyms and P goes back", async () => {
    const ws = await onWord("A wonderful view.\n", "wonderful");
    await ws.keys("^QJ");
    const first = th.lookup("wonderful")!.meanings[0].synonyms[0];
    await ws.keys("L");
    expect(ws.row(2)).toContain(`Word: "${first}"`);
    await ws.keys("P");
    expect(ws.row(2)).toContain('Word: "wonderful"');
  });

  it("K shows definitions, N the next one, and ^U goes back", async () => {
    const ws = await onWord("The lantern was lit.\n", "lantern");
    await ws.keys("^QJ{Esc}");
    await ws.keys("^QJ^EK");
    const defs = th.definitions("lantern");
    expect(ws.screen().join("\n")).toContain(defs[0].definition.slice(0, 30));
    expect(ws.screen().join("\n")).toContain(`(definition 1 of ${defs.length})`);
    await ws.keys("^U");
    expect(ws.row(3)).toContain("choose");
  });

  it("I looks up a typed word, and a word it doesn't know gets the nearest words", async () => {
    const ws = await onWord("A wonderful view.\n", "wonderful");
    await ws.keys("^QJI");
    await ws.type("lanternx\n");
    expect(ws.row(2)).toContain('Word: "lanternx"  not found: nearest words');
    await ws.keys("^M");
    expect(ws.row(2)).toMatch(/Word: "lantern/);
  });

  it("looks up the root of an inflected word", async () => {
    const ws = await onWord("Two lanterns swung.\n", "lanterns");
    await ws.keys("^QJ");
    expect(ws.row(2)).toContain('Word: "lantern"');
  });
});
