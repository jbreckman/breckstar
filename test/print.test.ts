import { describe, expect, it } from "vitest";
import { ACTIVE_HYPHEN, Line, SOFT_HYPHEN, SOFT_SPACE } from "../src/core/doc";
import { A_BOLD, A_UNDER } from "../src/core/measure";
import { formatDocument } from "../src/print/formatter";
import { buildIndex, buildToc } from "../src/print/index";
import { applyFormat, evalCondition, splitDataLine } from "../src/print/merge";
import { pageSelected, parsePageSelection, startAnswerSkipsEnd } from "../src/print/pages";
import { pagesToHtml, pagesToText } from "../src/print/render";
import type { PLine, PPage, PrintEnv, PrintOptions } from "../src/print/types";

/** Lines with hard returns; the last one ends the file. */
function doc(...texts: string[]): Line[] {
  return texts.map((text, i) => ({ text, end: i === texts.length - 1 ? "eof" : "hard" }));
}

interface TestEnv extends PrintEnv {
  messages: string[];
  prompts: string[];
}

function makeEnv(opts: { files?: Record<string, Line[]>; data?: Record<string, string[]>; answers?: string[] } = {}): TestEnv {
  const answers = [...(opts.answers ?? [])];
  const env: TestEnv = {
    messages: [],
    prompts: [],
    async readDocument(name) {
      return opts.files?.[name.toUpperCase()] ?? null;
    },
    async readData(name) {
      return opts.data?.[name.toUpperCase()] ?? null;
    },
    async ask(prompt) {
      env.prompts.push(prompt);
      return answers.length ? answers.shift()! : null;
    },
    message(text) {
      env.messages.push(text);
    },
    isCancelled: () => false,
    now: () => new Date(1987, 8, 28, 9, 30),
  };
  return env;
}

function options(o: Partial<PrintOptions> = {}): PrintOptions {
  return { copies: 1, pauseBetweenPages: false, formFeeds: false, pages: { ranges: [] }, nondocument: false, merge: false, ...o };
}

const text = (l: PLine) => l.cells.map((c) => c.ch).join("");
const PO = " ".repeat(8);

/** Printed body lines of a page (non-blank lines between the top and bottom margins). */
function body(p: PPage, mt = 3, n = 55): string[] {
  return p.lines.slice(mt, mt + n).map(text);
}

async function print(lines: Line[], o: Partial<PrintOptions> = {}, env = makeEnv()) {
  return formatDocument(lines, options(o), env);
}

describe("page layout", () => {
  it("prints the default page: 66 lines, text from line 4, page number at column 28 + PO on line 61", async () => {
    const pages = await print(doc("Hello"));
    expect(pages).toHaveLength(1);
    const p = pages[0];
    expect(p.number).toBe(1);
    expect(p.lines).toHaveLength(66);
    expect(text(p.lines[3])).toBe(PO + "Hello");
    expect(p.lines.slice(0, 3).every((l) => l.cells.length === 0)).toBe(true);
    expect(text(p.lines[60])).toBe(" ".repeat(8 + 27) + "1");
    expect(p.lines[60].cells.findIndex((c) => c.ch === "1")).toBe(35);
  });

  it("breaks after 55 text lines and continues page numbers", async () => {
    const lines = doc(...Array.from({ length: 60 }, (_, i) => `line ${i + 1}`));
    const pages = await print(lines);
    expect(pages).toHaveLength(2);
    expect(text(pages[0].lines[57])).toBe(PO + "line 55");
    expect(text(pages[1].lines[3])).toBe(PO + "line 56");
    expect(text(pages[1].lines[60]).trim()).toBe("2");
  });

  it("never prints dot commands or comments", async () => {
    const pages = await print(doc("..comment", ".IG ignored", "text", ".XY unknown"));
    expect(body(pages[0]).filter(Boolean)).toEqual([PO + "text"]);
  });

  it(".PA starts a new page; .PA at the top of a page does nothing", async () => {
    const pages = await print(doc("a", ".PA", ".PA", "b"));
    expect(pages).toHaveLength(2);
    expect(text(pages[1].lines[3])).toBe(PO + "b");
    expect(pages[1].number).toBe(2);
  });

  it(".CP breaks only when fewer lines remain", async () => {
    const filler = Array.from({ length: 53 }, () => "x");
    const p1 = await print(doc(...filler, ".CP 3", "a", "b", "c"));
    expect(p1).toHaveLength(2);
    expect(text(p1[1].lines[3])).toBe(PO + "a");
    const p2 = await print(doc(...filler, ".CP 2", "a", "b"));
    expect(p2).toHaveLength(1);
  });

  it(".PL, .MT, .MB change the page geometry", async () => {
    const pages = await print(doc(".PL 20", ".MT 2", ".MB 3", ...Array.from({ length: 16 }, (_, i) => `l${i}`)));
    expect(pages).toHaveLength(2);
    expect(pages[0].lines).toHaveLength(20);
    expect(text(pages[0].lines[2])).toBe(PO + "l0");
    expect(text(pages[1].lines[2])).toBe(PO + "l15");
    // footer: MT 2 + 15 text lines + FM 2 → line 20
    expect(text(pages[0].lines[19]).trim()).toBe("1");
  });

  it(".LH changes lines per page", async () => {
    const pages = await print(doc(".LH 12", ...Array.from({ length: 40 }, () => "x")));
    // (66-3-8)*8/12 = 36.67 → 37 lines
    expect(pages).toHaveLength(2);
    expect(pages[0].lineHeight).toBe(12);
    expect(pages[0].lines.slice(2, 2 + 37).every((l) => text(l) === PO + "x")).toBe(true);
  });

  it(".PO sets the page offset of text and page numbers", async () => {
    const pages = await print(doc(".PO 2", "Hi"));
    expect(text(pages[0].lines[3])).toBe("  Hi");
    expect(pages[0].lines[60].cells.findIndex((c) => c.ch === "1")).toBe(2 + 27);
  });

  it(".OP omits page numbers, .PG restores, .PN renumbers, .PC moves", async () => {
    const pages = await print(doc(".OP", "a", ".PA", ".PN 7", ".PC 1", "b"));
    expect(pages[0].lines[60].cells).toHaveLength(0);
    expect(pages[1].number).toBe(7);
    expect(text(pages[1].lines[60])).toBe(PO + "7");
  });

  it("^PL ends the page early with a form feed and no footer", async () => {
    const pages = await print(doc("a", "\x0C", "b"));
    expect(pages).toHaveLength(2);
    expect(pages[0].formFeed).toBe(true);
    expect(pages[0].lines).toHaveLength(4);
    expect(text(pages[1].lines[3])).toBe(PO + "b");
  });

  it(".FI inserts a file; page numbers continue", async () => {
    const env = makeEnv({ files: { "PART2.DOC": doc("inserted", "") } });
    const pages = await print(doc("before", ".FI part2.doc", "after"), {}, env);
    expect(body(pages[0]).slice(0, 3)).toEqual([PO + "before", PO + "inserted", PO + "after"]);
  });

  it("a missing .FI file shows a message and printing continues", async () => {
    const env = makeEnv();
    const pages = await print(doc(".FI nope.doc", "x"), {}, env);
    expect(env.messages[0]).toMatch(/Can't find that file/);
    expect(text(pages[0].lines[3])).toBe(PO + "x");
  });

  it(".DM and .CS display messages", async () => {
    const env = makeEnv();
    await print(doc(".CS Clear", ".DM Hello there", "x"), {}, env);
    expect(env.messages).toEqual(["Clear", "Hello there"]);
  });

  it(".RP repeats the file", async () => {
    const pages = await print(doc(".RP 3", "x", ".PA"));
    expect(pages).toHaveLength(3);
    expect(pages.map((p) => p.number)).toEqual([1, 2, 3]);
  });
});

describe("headers and footers", () => {
  it("prints .HE on line 1 and .FO on line 61 with # as page number", async () => {
    const pages = await print(doc(".HE Title page #", ".FO  Page #", "x", ".PA", "y"));
    expect(text(pages[0].lines[0])).toBe(PO + "Title page 1");
    expect(text(pages[0].lines[60])).toBe(PO + " Page 1");
    expect(text(pages[1].lines[60])).toBe(PO + " Page 2");
  });

  it("handles \\# and \\\\, and keeps print controls", async () => {
    const pages = await print(doc(".FO Draft \\#2 \\\\ \x02#\x02", "x"));
    const l = pages[0].lines[60];
    expect(text(l)).toBe(PO + "Draft #2 \\ 1");
    expect(l.cells[l.cells.length - 1].attr & A_BOLD).toBeTruthy();
  });

  it("a header defined after the first text line starts on the next page", async () => {
    const pages = await print(doc("a", ".HE Late", "b", ".PA", "c"));
    expect(pages[0].lines[0].cells).toHaveLength(0);
    expect(text(pages[1].lines[0])).toBe(PO + "Late");
  });

  it("^PK alternates: column 1 on even pages", async () => {
    const pages = await print(doc(".FO\x0B          #", "a", ".PA", "b"));
    expect(text(pages[0].lines[60])).toBe(PO + " ".repeat(9) + "1");
    expect(text(pages[1].lines[60])).toBe(PO + "2");
  });

  it("three headers stack above the header margin; blank header needs two spaces", async () => {
    const pages = await print(doc(".MT 7", ".HM 4", ".H1 one", ".H2  ", ".H3 three", "x"));
    expect(text(pages[0].lines[0])).toBe(PO + "one");
    expect(pages[0].lines[1].cells).toHaveLength(0);
    expect(text(pages[0].lines[2])).toBe(PO + "three");
    expect(text(pages[0].lines[7])).toBe(PO + "x");
  });

  it("turning the footer off restores the page number", async () => {
    const pages = await print(doc(".FO My footer", ".FO", "x"));
    expect(text(pages[0].lines[60]).trim()).toBe("1");
  });
});

describe("print controls", () => {
  it("bold carries across lines until toggled off", async () => {
    const pages = await print(doc("a\x02b", "c\x02d"));
    const l1 = pages[0].lines[3].cells.slice(8);
    const l2 = pages[0].lines[4].cells.slice(8);
    expect(l1.map((c) => c.attr & A_BOLD)).toEqual([0, A_BOLD]);
    expect(l2.map((c) => c.attr & A_BOLD)).toEqual([A_BOLD, 0]);
  });

  it("soft spaces print as spaces; soft hyphens only at a soft line end; active hyphen prints", async () => {
    const lines: Line[] = [
      { text: `one${SOFT_SPACE}${SOFT_SPACE}two hy${SOFT_HYPHEN}`, end: "soft" },
      { text: `phen ex${SOFT_HYPHEN}am ple${ACTIVE_HYPHEN}`, end: "soft" },
      { text: "x\x0Fy", end: "eof" },
    ];
    const pages = await print(lines);
    expect(body(pages[0]).slice(0, 3)).toEqual([PO + "one  two hy-", PO + "phen exam ple-", PO + "x y"]);
  });

  it("underlines words but not the spaces between them unless .UL on", async () => {
    const off = await print(doc("\x13a b\x13"));
    expect(off[0].lines[3].cells.slice(8).map((c) => !!(c.attr & A_UNDER))).toEqual([true, false, true]);
    const on = await print(doc(".UL on", "\x13a b\x13"));
    expect(on[0].lines[3].cells.slice(8).map((c) => !!(c.attr & A_UNDER))).toEqual([true, true, true]);
  });

  it("^H overprints the previous character in the same cell", async () => {
    const pages = await print(doc("e\x08'x"));
    const cells = pages[0].lines[3].cells.slice(8);
    expect(cells.map((c) => c.ch)).toEqual(["e'", "x"]);
  });

  it("an overprint line (^P Enter) is marked and shares the vertical position", async () => {
    const lines: Line[] = [
      { text: "abc", end: "cr" },
      { text: "___", end: "hard" },
      { text: "next", end: "eof" },
    ];
    const pages = await print(lines);
    const p = pages[0];
    expect(p.lines[3].overprint).toBe(true);
    expect(text(p.lines[4])).toBe(PO + "___");
    expect(text(p.lines[5])).toBe(PO + "next");
    expect(p.lines).toHaveLength(67);
    const t = pagesToText(pages, { formFeeds: true });
    expect(t.split("\r\n").slice(3, 5)).toEqual([PO + "___", PO + "next"]);
  });

  it("tabs expand to 8 columns and blobs print nothing", async () => {
    const pages = await print(doc("a\tb\uE100c"));
    expect(text(pages[0].lines[3])).toBe(PO + "a       bc");
  });
});

describe("nondocument printing", () => {
  it("prints dot commands as text, 55 lines a page, no page numbers", async () => {
    const lines = doc(".PA", ...Array.from({ length: 60 }, () => "x"));
    const pages = await print(lines, { nondocument: true });
    expect(pages).toHaveLength(2);
    expect(text(pages[0].lines[3])).toBe(PO + ".PA");
    expect(pages[0].lines[60].cells).toHaveLength(0);
  });
});

describe("page selection and copies", () => {
  it("parses the Starting/Ending page answers", () => {
    expect(parsePageSelection("", "")).toEqual({ ranges: [] });
    expect(parsePageSelection("3", "5")).toEqual({ ranges: [[3, 5]] });
    expect(parsePageSelection("3", "")).toEqual({ ranges: [[3, Infinity]] });
    expect(parsePageSelection("1-3,5", "9")).toEqual({ ranges: [[1, 3], [5, 5]] });
    expect(parsePageSelection("2E", "")).toEqual({ ranges: [[2, Infinity]], parity: "even" });
    expect(parsePageSelection("o", "")).toEqual({ ranges: [], parity: "odd" });
    expect(startAnswerSkipsEnd("1-3,5")).toBe(true);
    expect(startAnswerSkipsEnd("4")).toBe(false);
    expect(startAnswerSkipsEnd("E")).toBe(true);
    const sel = parsePageSelection("1-3,5", "");
    expect([1, 2, 3, 4, 5, 6].filter((n) => pageSelected(sel, n))).toEqual([1, 2, 3, 5]);
  });

  it("prints only the selected pages, repeated per copy", async () => {
    const lines = doc("1", ".PA", "2", ".PA", "3", ".PA", "4");
    const pages = await print(lines, { pages: parsePageSelection("E", ""), copies: 2 });
    expect(pages.map((p) => p.number)).toEqual([2, 4, 2, 4]);
  });
});

describe("merge printing", () => {
  it("splits data fields with quotes and doubled quotes", () => {
    expect(splitDataLine(`John Doe, Mr. Doe, 43 Oak Drive, ,  "Concord, CA 94567"  `, ",")).toEqual([
      "John Doe",
      "Mr. Doe",
      "43 Oak Drive",
      "",
      "Concord, CA 94567",
    ]);
    expect(splitDataLine(`"Al ""Scarface"" Capone", 'John "Bud" Moore, Jr.'`, ",")).toEqual(['Al "Scarface" Capone', 'John "Bud" Moore, Jr.']);
    expect(splitDataLine("a*b, c*", "*")).toEqual(["a", "b, c", ""]);
  });

  it("repeats the master once per record (.DF/.RV), reading short records from the next line", async () => {
    const env = makeEnv({ data: { "LIST.DTA": ['John Doe, "Concord, CA"', "Jane Smith", '"Reno, NV"'] } });
    const master = doc(".OP", ".DF list.dta", ".RV name, city", "Dear &name& of &city&.", ".PA");
    const pages = await print(master, { merge: true }, env);
    expect(pages).toHaveLength(2);
    expect(text(pages[0].lines[3])).toBe(PO + "Dear John Doe of Concord, CA.");
    expect(text(pages[1].lines[3])).toBe(PO + "Dear Jane Smith of Reno, NV.");
  });

  it("without merge (P), variables print as written", async () => {
    const pages = await print(doc(".SV name, Bob", "Hi &name&"));
    expect(text(pages[0].lines[3])).toBe(PO + "Hi &name&");
  });

  it("omits an empty &var/O& line and prints undefined variables by name", async () => {
    const env = makeEnv({ data: { "D.DTA": ["Richard Kelley, 72 Live Oak Dr., , Novato"] } });
    const master = doc(".DF d.dta", ".RV name, a1, a2, city", "&name&", "&a1/O&", "&a2/o&", "&city& &zip&");
    const pages = await print(master, { merge: true }, env);
    expect(body(pages[0]).slice(0, 4)).toEqual([PO + "Richard Kelley", PO + "72 Live Oak Dr.", PO + "Novato &zip&", ""]);
  });

  it("predefined variables: page, line, date, time", async () => {
    const pages = await print(doc("p&#& l&_& &@& &!&"), { merge: true });
    expect(text(pages[0].lines[3])).toBe(PO + "p1 l4 September 28, 1987 9:30 AM");
  });

  it(".SV with quotes, recursion and formats", async () => {
    const master = doc(
      `.SV co ="  MedCom, Inc."`,
      ".SV var1, trip to Disneyland",
      ".SV prize, &var1&",
      ".SV 6 = LLXL",
      ".SV n, $$$,$$$.99",
      "[&co&] a &prize& &num/6& &amt/n&",
      ".SV num, 1234",
      ".SV amt, 1234.5",
      "&num/6& &amt/n&",
    );
    const pages = await print(master, { merge: true });
    expect(text(pages[0].lines[3])).toBe(PO + "[  MedCom, Inc.] a trip to Disneyland &num/6& &amt/n&");
    expect(text(pages[0].lines[4])).toBe(PO + "12X4  $1,234.50");
  });

  it("text and number formats (manual examples)", () => {
    expect(applyFormat("74.97", "99999.99")).toBe("00074.97");
    expect(applyFormat("74.97", "ZZZZZ.ZZ")).toBe("   74.97");
    expect(applyFormat("74.97", "*****.**")).toBe("***74.97");
    expect(applyFormat("74", "*****.**")).toBe("***74.00");
    expect(applyFormat("74.97", "$$$$$.99")).toBe("  $74.97");
    expect(applyFormat("-24.41", "-$$$$$.99")).toBe("  -$24.41");
    expect(applyFormat("4.7888", "9999.999")).toBe("0004.788");
    expect(applyFormat("1111", "9999.999")).toBe("1111.000");
    expect(applyFormat("7497", "99,999")).toBe("07,497");
    expect(applyFormat("74", "99,999")).toBe("00,074");
    expect(applyFormat("-74.97", "(****.99)")).toBe("  (74.97)");
    expect(applyFormat("123456", "999.99")).toBe("??????");
    expect(applyFormat("1234", "LLXL")).toBe("12X4");
    expect(applyFormat("1234", "  LLLL")).toBe("  34  ");
    expect(applyFormat("abc", "RRRRR")).toBe("  abc");
    expect(applyFormat("abcdefg", "RRRRR")).toBe("cdefg");
    expect(applyFormat("abcdefg", "LLLLL")).toBe("abcde");
    expect(applyFormat("ab", "CCCCCC")).toBe("  ab  ");
  });

  it(".IF / .EL / .EI with string and numeric operators, nested", async () => {
    const sub = (s: string) => s.replace("&PET&", "Dog").replace("&AMT&", "$12.45");
    expect(evalCondition("&PET& = dog", sub)).toBe(true);
    expect(evalCondition("&PET&= cat", sub)).toBe(false);
    expect(evalCondition("&PET& <> cat", sub)).toBe(true);
    expect(evalCondition("cat < catalog", sub)).toBe(true);
    expect(evalCondition("2 < apple", sub)).toBe(true);
    expect(evalCondition("&AMT& #= 12.45", sub)).toBe(true);
    expect(evalCondition("&AMT& = 12.45", sub)).toBe(false);
    expect(evalCondition("63121 # < > 63121", sub)).toBe(false);
    expect(evalCondition("100 #> 25", sub)).toBe(true);
    expect(evalCondition("&PET&", sub)).toBe(true);
    expect(evalCondition("0.00", sub)).toBe(false);
    expect(evalCondition("&X&=", () => "")).toBe(true);
    expect(evalCondition(`"&PET&" = "  dog"`, (s) => s.replace("&PET&", "  dog"))).toBe(true);

    const master = doc(
      ".SV pet, cat",
      ".SV total, 300",
      ".IF &pet& = dog",
      "dog text",
      ".EL",
      ".IF &total& #> 250.00",
      "big cat",
      ".EL",
      "small cat",
      ".EI",
      ".EI",
      "end",
    );
    const pages = await print(master, { merge: true });
    expect(body(pages[0]).filter(Boolean)).toEqual([PO + "big cat", PO + "end"]);
  });

  it(".GO bottom skips to the next record", async () => {
    const env = makeEnv({ data: { "D.DTA": ["a, 1", "b, 0", "c, 1"] } });
    const master = doc(".DF d.dta", ".RV n, ok", ".IF &ok& #= 0", ".GO b", ".EI", "&n&");
    const pages = await print(master, { merge: true }, env);
    expect(body(pages[0]).filter(Boolean)).toEqual([PO + "a", PO + "c"]);
  });

  it(".AV asks with the NAME? prompt or a given prompt; .MA computes", async () => {
    const env = makeEnv({ answers: ["Bob", "3"] });
    const master = doc(".AV name", '.AV "How many? ", qty', ".MA total = &qty& * 2.5", "&name& &total&");
    const pages = await print(master, { merge: true }, env);
    expect(env.prompts).toEqual(["NAME?", "How many? "]);
    expect(text(pages[0].lines[3])).toBe(PO + "Bob 7.5");
  });

  it("cancelling at .AV stops printing", async () => {
    const env = makeEnv({ answers: [] });
    const pages = await print(doc("a", ".AV x", "b"), { merge: true }, env);
    expect(pages).toHaveLength(0);
  });

  it(".PF reformats paragraphs with inserted data (dis), not with .PF off", async () => {
    const para: Line[] = [
      { text: "This contract is entered into on the &day& day ", end: "soft" },
      { text: "of &month&.", end: "hard" },
    ];
    const master: Line[] = [
      { text: ".RM 40", end: "hard" },
      { text: ".OJ off", end: "hard" },
      { text: ".SV day, twenty-seventh", end: "hard" },
      { text: ".SV month, September", end: "hard" },
      ...para,
      { text: ".PF off", end: "hard" },
      ...para,
      { text: "", end: "eof" },
    ];
    const pages = await print(master, { merge: true });
    const b = body(pages[0]).filter(Boolean);
    expect(b.slice(0, 2)).toEqual([PO + "This contract is entered into on the", PO + "twenty-seventh day of September."]);
    expect(b[2]).toBe(PO + "This contract is entered into on the twenty-seventh day");
    for (const l of b.slice(0, 2)) expect(l.length - 8).toBeLessThanOrEqual(40);
  });
});

describe("index and table of contents", () => {
  it("builds the index from ^PK marks and .IX entries", async () => {
    const env = makeEnv();
    const lines = doc(
      "Some \x0Bphrase to index\x0B here.",
      ".IX Phrase to index, Subreference",
      "more text",
      ".PA",
      ".IX apple",
      "text with \x0Bphrase to\x0B",
      "\x0Bindex\x0B and \x0BZebra\x0B",
      ".IX -Naming files, see Files",
    );
    const idx = await buildIndex(lines, { everyWord: false, exclude: new Set() }, env);
    expect(idx.map((l) => l.text)).toEqual(["apple, 2", "index, 2", "Naming files, see Files", "phrase to, 2", "phrase to index, 1", "  Subreference, 1", "Zebra, 2", ""]);
    expect(idx[idx.length - 1].end).toBe("eof");
  });

  it("indexes every word minus the exclusion list", async () => {
    const idx = await buildIndex(doc("The cat and the dog.", ".PA", "A cat!"), { everyWord: true, exclude: new Set(["the", "and", "a"]) }, makeEnv());
    expect(idx.map((l) => l.text)).toEqual(["cat, 1, 2", "dog, 1", ""]);
  });

  it("respects the start and end pages", async () => {
    const idx = await buildIndex(doc("\x0Bone\x0B", ".PA", "\x0Btwo\x0B"), { everyWord: false, exclude: new Set(), startPage: 2 }, makeEnv());
    expect(idx.map((l) => l.text)).toEqual(["two, 2", ""]);
  });

  it("builds the tables of contents with page numbers", async () => {
    const lines = doc(
      ".TC DEFINITION ........ #",
      "Definition",
      ".PA",
      ".TC   Looking It Up \\#3 ..... #",
      ".TC1 Figure 1 ..... #",
      "Looking",
    );
    const toc = await buildToc(lines, {}, makeEnv());
    expect([...toc.keys()]).toEqual([".TOC", ".TO1"]);
    expect(toc.get(".TOC")!.map((l) => l.text)).toEqual(["DEFINITION ........ 1", "  Looking It Up #3 ..... 2", ""]);
    expect(toc.get(".TO1")!.map((l) => l.text)).toEqual(["Figure 1 ..... 2", ""]);
  });
});

describe("renderers", () => {
  it("pagesToText pads full pages without form feeds and trims with form feeds", async () => {
    const pages = await print(doc("Hello", ".PA", "World"));
    const plain = pagesToText(pages, { formFeeds: false });
    const rows = plain.split("\r\n");
    expect(rows).toHaveLength(66 * 2 + 1);
    expect(rows[3]).toBe(PO + "Hello");
    expect(rows[66 + 3]).toBe(PO + "World");
    expect(plain).not.toContain("\f");
    const ff = pagesToText(pages, { formFeeds: true });
    const ffPages = ff.split("\f");
    expect(ffPages).toHaveLength(3);
    expect(ffPages[0].split("\r\n")).toHaveLength(62);
    expect(ffPages[0].split("\r\n")[60]).toBe(" ".repeat(35) + "1");
  });

  it("pagesToHtml produces a standalone document with escaped, styled text", async () => {
    const pages = await print(doc("a < b & \x02bold\x02", ".PA", "x"));
    const html = pagesToHtml(pages, { title: "T & U" });
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("<title>T &amp; U</title>");
    expect(html).toContain("@page { size: letter; margin: 0; }");
    expect(html.match(/<section class="page"/g)).toHaveLength(2);
    expect(html).toContain("a &lt; b &amp; ");
    expect(html).toContain('<span class="b">bold</span>');
    expect(html).toContain("top:0.5000in");
  });
});
