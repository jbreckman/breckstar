/**
 * WordStar Professional Release 5 behaviour, driven through the whole
 * program (Opening Menu, editor, prompts) with made-up text.
 */
import { afterEach, describe, expect, it } from "vitest";
import { run, type Running } from "./harness";
import { timing } from "../src/app/editor";
import { sortKey } from "../src/app/commands";

let ws: Running | null = null;
afterEach(() => {
  ws = null;
  timing.autoAlignPause = 600;
});

async function edit(name: string, text?: string, settings: Record<string, unknown> = {}): Promise<Running> {
  ws = await run(settings);
  if (text !== undefined) await ws.write(ws.app.resolvePath(name), text);
  await ws.keys("D");
  await ws.type(name + "\n");
  if (text === undefined) await ws.keys("Y");
  return ws;
}

describe("WordStar 5 screens", () => {
  it("shows the BLOCK & SAVE MENU as on a working WordStar 5", async () => {
    ws = await run({ menuDelay: 0 });
    await ws.keys("D");
    await ws.type("SCENE\n");
    await ws.keys("Y^K");
    const inside = ws.screen().slice(2, 10).map((r) => r.slice(1, 79).trimEnd());
    expect(ws.row(1)).toContain(" B L O C K   &   S A V E   M E N U ");
    expect(inside).toEqual([
      "     SAVE                     BLOCK              FILE                 CURSOR",
      " D save  T save as  B begin block    C copy    O copy             0-9 set",
      " S save & resume    K end block      V move    E rename               marker",
      " X save & exit      H turn disp on   Y delete  J delete",
      " Q abandon changes  W write to disk  M math    P print                CASE",
      '    WINDOW          ? word count     Z sort    L change drive/dir   " upper',
      " A copy between     N turn column mode on      R insert a file      ' lower",
      " G move between     I turn column replace on   F run a DOS command  . sentence",
    ]);
  });

  it("shows the classic Opening Menu of Release 5", async () => {
    ws = await run();
    const s = ws.screen().join("\n");
    expect(s).toContain("D open a document");
    expect(s).toContain("S speed write (new file)");
    expect(s).toContain("N open a nondocument");
    expect(s).toContain("L change drive/directory");
    expect(s).toContain("C protect/unprotect a file");
    expect(s).toContain("A additional");
    expect(s).toContain("Esc shorthand");
    expect(s).toContain("W settings");
    expect(s).not.toContain("not in WordStar");
  });

  it("shows the Release 5 Edit Menu wording", async () => {
    await edit("MEMO", undefined, { helpLevel: 3 }); // the Edit Menu shows only at help level 3
    const s = ws!.screen().join("\n");
    expect(s).toMatch(/CURSOR +SCROLL +DELETE +OTHER +MENUS/);
    expect(s).toContain("^R screen up");
    expect(s).toContain("^C screen");
    expect(s).toContain("^U undo");
  });

  it("lays out the status line as Release 5 does", async () => {
    const w = await edit("MEMO");
    const status = w.row(0);
    expect(status.indexOf("MEMO")).toBe(3);
    expect(status.indexOf("P1")).toBe(18);
    expect(status.indexOf("L1")).toBe(22);
    expect(status.indexOf("C1")).toBe(26);
    expect(status.indexOf('.00"')).toBe(30);
    expect(status.indexOf("Insert")).toBe(37);
    expect(status.indexOf("Align")).toBe(44);
    expect(status.indexOf("RgtJust")).toBe(60);
    await w.type("Nine");
    expect(w.row(0).indexOf("C5")).toBe(26);
    expect(w.row(0).indexOf('.40"')).toBe(30);
    await w.type(" more letters");
    expect(w.row(0)).toMatch(/C18 +1\.70"/);
  });

  it("draws the ruler in reverse video under the status line", async () => {
    const w = await edit("MEMO");
    const rulerRow = w.screen().findIndex((l) => /^L-+/.test(l));
    expect(rulerRow).toBeGreaterThan(0);
    expect(w.app.fb.flags[rulerRow * w.app.fb.cols + 5]).not.toBe(0);
    // The cursor's column (C1) is the one cell in normal video.
    expect(w.app.fb.flags[rulerRow * w.app.fb.cols]).toBe(0);
    await w.type("abc");
    expect(w.app.fb.flags[rulerRow * w.app.fb.cols]).not.toBe(0);
    expect(w.app.fb.flags[rulerRow * w.app.fb.cols + 3]).toBe(0);
  });

  it("shows Large-File for a big document", async () => {
    const big = Array.from({ length: 2000 }, (_, i) => `Line ${i} of a long and thoroughly invented report.`).join("\r\n");
    const w = await edit("BIG.TXT", big);
    expect(w.row(0)).toContain("Large-File");
  });
});

describe("file directory", () => {
  async function listing(names: string[]): Promise<Running> {
    ws = await run();
    for (const n of names) await ws.write(ws.app.resolvePath(n), "x".repeat(1800));
    await ws.app.directory.load(ws.app.logged);
    await ws.keys("D");
    return ws;
  }
  const dirRows = (w: Running) => {
    const s = w.screen();
    return s.slice(s.findIndex((l) => l.startsWith("DIRECTORY")) + 1).filter(Boolean);
  };

  it("keeps WordStar 5's 20-column cells for short names", async () => {
    const w = await listing(["A.DOC", "B.DOC", "C.DOC", "D.DOC", "E.DOC"]);
    expect(dirRows(w)).toEqual(["A.DOC        1.8k   B.DOC        1.8k   C.DOC        1.8k   D.DOC        1.8k", "E.DOC        1.8k"]);
  });

  it("shows long names whole, widening only their column", async () => {
    const w = await listing(["A.DOC", "B", "Chapter One - The Beginning.ws", "LETTER", "MEMO.TXT", "Moonrise First Draft for Q2.fdx", "notes.txt"]);
    expect(dirRows(w)).toEqual([
      "A.DOC        1.8k   B            1.8k   CHAPTER ONE - THE BEGINNING.WS  1.8k",
      "LETTER       1.8k   MEMO.TXT     1.8k   MOONRISE FIRST DRAFT FOR Q2.FDX 1.8k",
      "NOTES.TXT    1.8k",
    ]);
  });

  it("moves straight down a column with ^X", async () => {
    const w = await listing(["A.DOC", "B", "Chapter One - The Beginning.ws", "LETTER", "MEMO.TXT", "Moonrise First Draft for Q2.fdx", "notes.txt"]);
    await w.keys("^X");
    expect(w.app.directory.selected).toBe(0);
    await w.keys("^X^D^D");
    expect(w.app.directory.entries[w.app.directory.selected].name).toBe("Moonrise First Draft for Q2.fdx");
  });
});

describe("help level", () => {
  it("defaults to help level 2: no Edit Menu, no function-key labels", async () => {
    const w = await edit("MEMO");
    expect(w.app.helpLevel).toBe(2);
    expect(w.screen().join("\n")).not.toContain("E D I T");
    expect(w.screen().join("\n")).not.toContain("UndLine");
  });

  it("J J shows the Release 5 HELP LEVEL box and changes the level", async () => {
    ws = await run();
    await ws.keys("JJ");
    const s = ws.screen().join("\n");
    expect(s).toContain("H E L P   L E V E L");
    expect(s).toContain("4  Pull-down menus");
    expect(s).toContain("2  Classic menus--Edit menu off, submenus on");
    expect(s).toMatch(/Current help level: +2/);
    await ws.keys("3");
    expect(ws.app.helpLevel).toBe(3);
  });

  it("keeps a help level chosen at J J for the next start", async () => {
    ws = await run();
    await ws.keys("JJ1");
    expect(ws.app.helpLevel).toBe(1);
    const saved = structuredClone(await ws.app.host.loadSettings());
    const next = await run(saved as Record<string, unknown>);
    expect(next.app.helpLevel).toBe(1);
  });
});

describe("Speed Write and ^KT", () => {
  it("opens an unnamed document and asks for a name when saving", async () => {
    ws = await run();
    await ws.keys("S");
    expect(ws.editor().path).toBe("");
    await ws.type("Notes from the harbor.");
    await ws.keys("^KD");
    expect(ws.screen().join("\n")).toContain("Name of file to save as?");
    await ws.type("HARBOR.DOC\n");
    expect(await ws.read(ws.app.resolvePath("HARBOR.DOC"))).toContain("Notes from the harbor.");
  });

  it("^KT saves under a new name and leaves the original alone", async () => {
    const w = await edit("FIRST.DOC", "Original text.\r\n");
    await w.type("New ");
    await w.keys("^KT");
    await w.type("SECOND.DOC\n");
    expect(await w.read(w.app.resolvePath("SECOND.DOC"))).toContain("New Original text.");
    expect(await w.read(w.app.resolvePath("FIRST.DOC"))).toBe("Original text.\r\n");
    expect(w.screen().join("\n")).toContain("O P E N I N G");
  });

  it("A at the Opening Menu offers the settings screen", async () => {
    ws = await run();
    let opened = false;
    ws.app.openSettings = async () => {
      opened = true;
    };
    await ws.keys("A");
    expect(ws.screen().join("\n")).toContain("S settings");
    await ws.keys("S");
    expect(opened).toBe(true);
  });
});

describe("Esc and F10 at prompts", () => {
  it("Esc backs out of a prompt", async () => {
    ws = await run();
    await ws.keys("D");
    expect(ws.screen().join("\n")).toContain("Document to open?");
    await ws.type("SOMETHING");
    await ws.keys("{Esc}");
    expect(ws.screen().join("\n")).not.toContain("Document to open?");
    expect(ws.screen().join("\n")).toContain("O P E N I N G");
  });
});

describe("new block commands", () => {
  const markAll = async (w: Running) => {
    await w.keys("^QR^KB^QC^KK");
  };

  it("^K? counts words and characters in the block or the file", async () => {
    const w = await edit("COUNT.TXT", "The quick fox\r\njumps over it.\r\n");
    await w.keys("^K?");
    expect(w.screen().join("\n")).toContain("File: 6 words, 27 characters.");
  });

  it("^K. converts the block to sentence case", async () => {
    const w = await edit("CASE.TXT", "THE STORM ENDED. i THINK SO! WHAT NOW?\r\n");
    await markAll(w);
    await w.keys("^K.");
    expect(w.editor().doc.text(0)).toBe("The storm ended. I think so! What now?");
  });

  it("^KZ sorts the lines of the block", async () => {
    const w = await edit("LIST.TXT", "pear\r\nApple\r\n42 boxes\r\n banana\r\n");
    await markAll(w);
    await w.keys("^KZ");
    await w.type("A");
    expect([0, 1, 2, 3].map((i) => w.editor().doc.text(i))).toEqual([" banana", "42 boxes", "Apple", "pear"]);
    await w.keys("^KZ"); // the block is still marked
    await w.type("D");
    expect([0, 1, 2, 3].map((i) => w.editor().doc.text(i))).toEqual(["pear", "Apple", "42 boxes", " banana"]);
  });

  it("orders spaces, then symbols, numbers and letters", () => {
    const sorted = ["b", "#", "1", " ", "A"].sort((x, y) => (sortKey(x) < sortKey(y) ? -1 : 1));
    expect(sorted).toEqual([" ", "#", "1", "A", "b"]);
  });
});

describe("^QI with + and -", () => {
  it("moves forward and back by pages", async () => {
    const text = Array.from({ length: 200 }, (_, i) => `Line ${i + 1}`).join("\r\n");
    const w = await edit("PAGES.TXT", text);
    await w.keys("^QI");
    await w.type("+2\n");
    expect(w.row(0)).toContain("P3 ");
    await w.keys("^QI");
    await w.type("-1\n");
    expect(w.row(0)).toContain("P2 ");
  });
});

describe("auto-align", () => {
  const para =
    "The lighthouse keeper climbed the stairs every evening at dusk and lit the great lamp that warned the fishing boats away from the rocks below.";

  it("realigns an edited paragraph when typing pauses, keeping the cursor on its character", async () => {
    timing.autoAlignPause = 20;
    const w = await edit("KEEPER");
    await w.type(para);
    await w.keys("^QR");
    await w.type("Each night, ");
    await new Promise((r) => setTimeout(r, 60));
    await w.settle();
    const ed = w.editor();
    const lines = [0, 1, 2].map((i) => ed.doc.text(i).replace(/\uE0A0/g, " "));
    for (const l of lines) expect(l.trimEnd().length).toBeLessThanOrEqual(65);
    expect(lines.join(" ").replace(/ +/g, " ")).toContain("Each night, The lighthouse keeper");
    // The cursor is still just after "Each night, ".
    expect(ed.doc.text(ed.cursor.line).slice(0, ed.cursor.col).replace(/\uE0A0/g, " ").replace(/ +/g, " ").trimStart()).toBe("Each night, ");
  });

  it("realigns when the cursor leaves the edited line", async () => {
    timing.autoAlignPause = 60_000;
    const w = await edit("KEEPER");
    await w.type(para + "\n\nSecond paragraph.");
    await w.keys("^QR");
    await w.type("Each night, ");
    const before = w.editor().doc.text(0).replace(/\uE0A0/g, " ").trimEnd().length;
    expect(before).toBeGreaterThan(65); // not aligned yet: still typing
    await w.keys("^X^X^X^X");
    expect(w.editor().doc.text(0).replace(/\uE0A0/g, " ").trimEnd().length).toBeLessThanOrEqual(65);
  });

  it("^OA turns it off for the session, and the status line drops Align", async () => {
    timing.autoAlignPause = 20;
    const w = await edit("KEEPER");
    await w.type(para);
    await w.keys("^OA");
    expect(w.row(0)).not.toContain("Align");
    await w.keys("^QR");
    await w.type("Each night, ");
    await new Promise((r) => setTimeout(r, 60));
    await w.settle();
    expect(w.editor().doc.text(0).replace(/\uE0A0/g, " ").trimEnd().length).toBeGreaterThan(65);
  });
});

describe("windows", () => {
  async function twoWindows() {
    const w = await edit("FIRST.DOC", "Alpha line one.\r\nAlpha line two.\r\n");
    await w.write(w.app.resolvePath("SECOND.DOC"), "Bravo text here.\r\n");
    await w.keys("^OK");
    await w.type("SECOND.DOC\n");
    return w;
  }

  it("^OK splits the screen, with the second file's ruler dividing the windows", async () => {
    const w = await twoWindows();
    const s = w.screen();
    expect(w.row(0)).toMatch(/^2  /);
    expect(w.row(0)).toContain("SECOND.DOC");
    const rulers = s.map((l, i) => (/^L-+/.test(l) ? i : -1)).filter((i) => i >= 0);
    expect(rulers.length).toBe(2);
    expect(s[rulers[0] + 1]).toContain("Alpha line one.");
    expect(s[rulers[1] + 1]).toContain("Bravo text here.");
    expect(w.app.fb.cursor.row).toBe(rulers[1] + 1);
  });

  it("^OK again moves the cursor to the other window", async () => {
    const w = await twoWindows();
    await w.keys("^OK");
    expect(w.row(0)).toMatch(/^1  /);
    expect(w.row(0)).toContain("FIRST.DOC");
    await w.type("New ");
    expect(w.screen().join("\n")).toContain("New Alpha line one.");
  });

  it("^KA copies and ^KG moves the other window's block", async () => {
    const w = await twoWindows();
    await w.keys("^OK"); // to FIRST.DOC
    await w.keys("^KB^X^KK"); // mark its first line
    await w.keys("^OK"); // back to SECOND.DOC
    await w.keys("^KA");
    expect(w.editor().doc.text(0)).toBe("Alpha line one.");
    expect(w.editor().doc.text(1)).toBe("Bravo text here.");
    const first = w.app.windows!.eds[0];
    expect(first.doc.text(0)).toBe("Alpha line one.");
    await w.keys("^KG");
    expect(first.doc.text(0)).toBe("Alpha line two.");
  });

  it("^OM sizes the current window; 0 gives it the whole screen", async () => {
    const w = await twoWindows();
    await w.keys("^OM");
    await w.type("2\n");
    let s = w.screen();
    const lower = s.findIndex((l, i) => i > 2 && /^L-+/.test(l) && s[i + 1]?.includes("Bravo"));
    expect(lower).toBe(w.app.fb.rows - 2);
    await w.keys("^OM");
    await w.type("0\n");
    s = w.screen();
    expect(s.join("\n")).not.toContain("Alpha");
    await w.keys("^OK");
    s = w.screen();
    expect(s.join("\n")).toContain("Alpha");
    expect(s.join("\n")).not.toContain("Bravo");
  });

  it("^KQ closes only the window the cursor is in", async () => {
    const w = await twoWindows();
    await w.keys("^KQ");
    expect(w.app.windows!.split).toBe(false);
    expect(w.row(0)).toContain("FIRST.DOC");
    expect(w.row(0)).not.toMatch(/^[12] /);
    expect(w.screen().filter((l) => /^L-+/.test(l)).length).toBe(1);
  });
});

describe("Print dialog box", () => {
  it("lays out the Print dialog as on the manual's figure", async () => {
    ws = await run();
    await ws.write(ws.app.resolvePath("NOTE.DOC"), "A short invented note.\r\n");
    await ws.keys("P");
    const s = ws.screen();
    expect(s[1].length).toBe(80);
    expect(s[1].indexOf("P R I N T")).toBe(35);
    expect(s[2].indexOf("File")).toBe(2);
    expect(s[5].indexOf("Page numbers")).toBe(2);
    expect(s[5].indexOf("All")).toBe(16);
    expect(s[5].indexOf("Pause between pages")).toBe(51);
    expect(s[6].indexOf("All/even/odd pages")).toBe(2);
    expect(s[6].indexOf("Use form feeds")).toBe(51);
    expect(s[7].indexOf("Printer name")).toBe(2);
    expect(s[7].indexOf("Nondocument")).toBe(51);
    expect(s[8].indexOf("Number of copies")).toBe(51);
    expect(s[9].indexOf("Redirect output to")).toBe(2);
    expect(s[9].indexOf("(none)")).toBe(23);
    expect(s[11].indexOf("Press F1 for help.")).toBe(2);
    expect(s[12].length).toBe(80);
    expect(s[13]).toBe("");
    // The file field is in reverse video and has the cursor.
    expect(ws.app.fb.flags[3 * 80 + 8]).not.toBe(0);
    expect(ws.app.fb.cursor.row).toBe(3);
    await ws.keys("^U");
    expect(ws.screen().join("\n")).toContain("D open a document");
  });

  it("prints selected pages to a file with F10", async () => {
    ws = await run();
    const text = ".pl 8\r\n.mt 0\r\n.mb 0\r\n.he\r\n.fo\r\n" + Array.from({ length: 20 }, (_, i) => `Row ${i + 1}`).join("\r\n") + "\r\n";
    await ws.write(ws.app.resolvePath("ROWS.DOC"), text);
    await ws.keys("P^Y");
    await ws.type("ROWS.DOC");
    await ws.keys("^I^Y");
    await ws.type("2");
    await ws.keys("^I^I^Y");
    await ws.type("ASCII");
    await ws.keys("^I");
    await ws.type("OUT.TXT");
    await ws.keys("{F10}");
    const out = await ws.read(ws.app.resolvePath("OUT.TXT"));
    expect(out).toContain("Row 9");
    expect(out).not.toContain("Row 1\r");
    expect(out).not.toContain("Row 17");
  });

  it("one-letter fields take only their letters, and Shift-Tab moves back", async () => {
    ws = await run();
    await ws.keys("P^I^I");
    await ws.type("x");
    expect(ws.row(6).slice(30, 31)).toBe("A");
    await ws.type("e");
    expect(ws.row(6).slice(30, 31)).toBe("E");
    await ws.keys("{S-Tab}");
    expect(ws.app.fb.cursor.row).toBe(5);
    await ws.keys("{Esc}");
  });

  it("^KP asks print or merge print", async () => {
    await edit("MEMO", "Invented memo text.\r\n");
    await ws!.keys("^KP");
    expect(ws!.screen().join("\n")).toContain("Print (P) or merge print (M)?");
    await ws!.keys("M");
    expect(ws!.row(1)).toContain("M E R G E   P R I N T");
    await ws!.keys("^U");
  });
});

describe("notes (^ON)", () => {
  async function withFootnote() {
    const w = await edit("ESSAY.DOC", "The river rose early.\r\n");
    await w.keys("^QD"); // end of the line, before the period would be nicer; the end will do
    await w.keys("^ONF");
    await w.type("An invented gauge reading.");
    await w.keys("^KD");
    return w;
  }

  it("^ONF types the note in a window at the bottom, and ^KD puts it in the text", async () => {
    const w = await edit("ESSAY.DOC", "The river rose early.\r\n");
    await w.keys("^QD^ONF");
    expect(w.row(0)).toMatch(/^2 +FOOTNOTE 1/);
    const rulers = w.screen().filter((l) => /^L-+/.test(l));
    expect(rulers.length).toBe(2);
    await w.type("An invented gauge reading.");
    await w.keys("^KD");
    expect(w.app.windows!.split).toBe(false);
    // Print controls shown (^OD on): the reference and the first words in brackets.
    expect(w.screen().join("\n")).toContain("The river rose early.[1 An invented gauge");
    await w.keys("^OD");
    expect(w.screen().join("\n")).toContain("The river rose early.1");
  });

  it("saves the note as a WordStar 5 footnote sequence and reads it back", async () => {
    const w = await withFootnote();
    await w.keys("^KS");
    const bytes = await w.fs.read(w.app.resolvePath("ESSAY.DOC"));
    const at = bytes.indexOf(0x1d);
    expect(at).toBeGreaterThan(0);
    expect(bytes[at + 3]).toBe(3); // footnote
    const count = bytes[at + 1] | (bytes[at + 2] << 8);
    expect(bytes[at + count + 2]).toBe(0x1d);
    expect(new TextDecoder("latin1").decode(bytes.slice(at, at + count + 3))).toContain("An invented gauge reading.");
    await w.keys("^KQ");
    await w.keys("D");
    await w.type("ESSAY.DOC\n");
    const ed = w.editor();
    const notes = [...ed.notes.values()];
    expect(notes.length).toBe(1);
    expect(notes[0].kind).toBe("footnote");
    expect(w.screen().join("\n")).toContain("[1 An invented gauge");
  });

  it("deleting the reference removes the note; ^U brings it back", async () => {
    const w = await withFootnote();
    await w.keys("^QS^QD^S");
    await w.keys("^G");
    expect(w.screen().join("\n")).toContain("(Y/N)");
    await w.keys("Y");
    expect(w.editor().doc.text(0)).toBe("The river rose early.");
    await w.keys("^U");
    expect(w.screen().join("\n")).toContain("[1 An invented gauge");
  });

  it("prints footnotes at the bottom of the page under 20 dashes, numbered in order", async () => {
    const w = await withFootnote();
    await w.keys("^QC^M");
    await w.type("A second line");
    await w.keys("^ONF");
    await w.type("Another made-up source.");
    await w.keys("^KD^KS");
    await w.keys("^KPP^Y");
    await w.type("ESSAY.DOC");
    await w.keys("^I^I^I^Y");
    await w.type("ASCII");
    await w.keys("^I");
    await w.type("ESSAY.TXT");
    await w.keys("{F10}");
    const out = (await w.read(w.app.resolvePath("ESSAY.TXT"))).split(/\r?\n/);
    const sep = out.findIndex((l) => l.trim() === "-".repeat(20));
    expect(sep).toBeGreaterThan(5);
    expect(out[sep + 1]).toContain("1 An invented gauge reading.");
    expect(out.slice(sep).join("\n")).toContain("2 Another made-up source.");
    const body = out.findIndex((l) => l.includes("The river rose early."));
    expect(out[body]).toMatch(/early\.1$/);
    expect(body).toBeLessThan(sep);
  });

  it("endnotes print after the text; comments don't print; .f# letters footnotes", async () => {
    const w = await edit("PLAN.DOC", ".f# a\r\nFirst point.\r\nSecond point.\r\n");
    await w.keys("^X^QD^ONF");
    await w.type("lettered note");
    await w.keys("^KD^X^QD^ONE");
    await w.type("closing note");
    await w.keys("^KD^ONC");
    await w.type("private remark");
    await w.keys("^KD^KS^KPP^Y");
    await w.type("PLAN.DOC");
    await w.keys("^I^I^I^Y");
    await w.type("ASCII");
    await w.keys("^I");
    await w.type("PLAN.TXT{F10}".replace("{F10}", ""));
    await w.keys("{F10}");
    const out = await w.read(w.app.resolvePath("PLAN.TXT"));
    expect(out).toContain("First point.a");
    expect(out).toContain("a lettered note");
    expect(out).toContain("Second point.1");
    expect(out).toMatch(/Second point\.1\s*\r?\n(\s*\r?\n)*\s*1 closing note/);
    expect(out).not.toContain("private remark");
  });

  it("^ONI makes an index entry, shown only with print controls displayed", async () => {
    const w = await edit("BOOK.DOC", "Granite quarries.\r\n");
    await w.keys("^ONI");
    await w.type("Quarries, granite\n");
    expect(w.screen().join("\n")).toContain("[Quarries, granite]Granite");
    await w.keys("^OD");
    expect(w.screen().join("\n")).toContain("Granite quarries.");
    expect(w.screen().join("\n")).not.toContain("Quarries, granite");
  });

  it("^ONC can't open a note while a second window is open", async () => {
    const w = await edit("ONE.DOC", "Text.\r\n");
    await w.write(w.app.resolvePath("TWO.DOC"), "More.\r\n");
    await w.keys("^OK");
    await w.type("TWO.DOC\n");
    await w.keys("^ONC");
    expect(w.screen().join("\n")).toContain("Second window is in use, or there is insufficient memory.");
  });
});

describe("paragraph numbers (^OZ)", () => {
  it("numbers paragraphs and moves between levels as the manual shows", async () => {
    const w = await edit("OUTLINE.DOC", "");
    await w.keys("^OZ^M");
    await w.type(" Opening\n");
    await w.keys("^OZ{Right}^M".replace("{Right}", "^D"));
    await w.type(" Report\n");
    await w.keys("^OZ^D^M");
    await w.type(" Action items\n");
    await w.keys("^OZ^M");
    await w.type(" Accomplishments\n");
    await w.keys("^OZ^S^M");
    await w.type(" Issues\n");
    await w.keys("^OZ^S^S^M");
    await w.type(" Second topic");
    const s = w.screen().join("\n");
    for (const t of ["1. Opening", "1.1. Report", "1.1.1. Action items", "1.1.2. Accomplishments", "1.2. Issues", "2. Second topic"]) expect(s).toContain(t);
  });

  it("renumbers when one is deleted, and .p# sets the style", async () => {
    const w = await edit("OUTLINE.DOC", ".p# Z.9.z\r\n");
    await w.keys("^X");
    await w.keys("^OZ^M");
    await w.type(" Alpha\n");
    await w.keys("^OZ^M");
    await w.type(" Beta\n");
    await w.keys("^OZ^D^M");
    await w.type(" Gamma");
    let s = w.screen().join("\n");
    expect(s).toContain("A Alpha");
    expect(s).toContain("B Beta");
    expect(s).toContain("B.1 Gamma");
    await w.keys("^QR^X^QS^G");
    s = w.screen().join("\n");
    expect(s).toContain("A Beta");
    expect(s).toContain("A.1 Gamma");
  });
});

describe("Release 5 dot commands", () => {
  it("flags the new commands", async () => {
    const { dotFlag } = await import("../src/core/format");
    expect(dotFlag(".f# A")).toBe(".");
    expect(dotFlag(".p# 3.3")).toBe(".");
    expect(dotFlag(".l# d2,4")).toBe(":");
    expect(dotFlag(".cv f>e")).toBe(":");
    expect(dotFlag(".pe")).toBe(":");
    expect(dotFlag(".co 2")).toBe(".");
  });

  it(".l# prints line numbers in the margin", async () => {
    const w = await edit("BRIEF.DOC", ".l# 1\r\nOne.\r\nTwo.\r\nThree.\r\n");
    await w.keys("^KS^KPP^Y");
    await w.type("BRIEF.DOC");
    await w.keys("^I^I^I^Y");
    await w.type("ASCII");
    await w.keys("^I");
    await w.type("BRIEF.TXT");
    await w.keys("{F10}");
    const out = (await w.read(w.app.resolvePath("BRIEF.TXT"))).split(/\r?\n/);
    expect(out.find((l) => l.includes("One."))).toMatch(/^ *1 +One\.$/);
    expect(out.find((l) => l.includes("Three."))).toMatch(/^ *3 +Three\.$/);
  });
});

describe("Margins & Tabs dialog box", () => {
  it("lays out the dialog as on the manual's figure", async () => {
    const w = await edit("LAYOUT.DOC", "Some text.\r\n");
    await w.keys("^OL");
    const s = w.screen();
    expect(w.row(0).startsWith("OL")).toBe(true);
    expect(s[1].indexOf("M A R G I N S   &   T A B S")).toBe(25);
    expect(s[2].indexOf("Margins")).toBe(2);
    expect(s[3]).toMatch(/^. Left      \.lm   \.00" úú\.00"/);
    expect(s[3].indexOf("Page length")).toBe(38);
    expect(s[3].indexOf(".pl")).toBe(56);
    expect(s[3].indexOf('11.00" 11.00"')).toBe(60);
    expect(s[4]).toMatch(/^. Right     \.rm  6\.40" ú6\.40"/);
    expect(s[5]).toContain("Paragraph .pm (none)");
    expect(s[5].indexOf(".poe")).toBe(55);
    expect(s[6]).toMatch(/Top       \.mt   \.50"/);
    expect(s[7]).toMatch(/Bottom    \.mb  1\.33"/);
    expect(s[8].indexOf("Line spacing")).toBe(38);
    expect(s[12]).toContain("Tab stops .tb 6 11 16 21 26 31 36 41 46 51 56");
    expect(s[13].indexOf("6ú11ú16")).toBe(16); // spaces in a field show as middle dots (CP437 FAh)
    expect(s[14]).toContain("Press F1 for help.");
    expect(w.app.fb.cursor).toMatchObject({ row: 3, col: 23 });
    await w.keys("^U");
    expect(w.editor().doc.text(0)).toBe("Some text.");
  });

  it("puts a dot command for each changed setting above the cursor line", async () => {
    const w = await edit("LAYOUT.DOC", "Some text.\r\n");
    await w.keys("^OR");
    await w.type("4");
    await w.keys("{F10}");
    expect(w.editor().doc.text(0)).toBe('.rm 4"');
    expect(w.editor().doc.text(1)).toBe("Some text.");
    expect(w.editor().format(1).right).toBe(41);
    await w.keys("^OI");
    await w.type("1.1 2.0 #3.2");
    await w.keys("{F10}");
    expect(w.editor().doc.text(1)).toBe('.tb 1.1" 2.0" #3.2"');
    expect(w.editor().format(2)).toMatchObject({ tabs: [12, 21], decimalTabs: [33] });
    await w.keys("^OS");
    await w.type("2");
    await w.keys("^K");
    expect(w.editor().doc.text(2)).toBe(".ls 2");
    expect(w.row(0)).toContain("LinSp-2");
  });

  it("reads Release 5 measures in typed dot commands", async () => {
    const { FormatTracker, defaultFormat } = await import("../src/core/format");
    const { Doc } = await import("../src/core/doc");
    const doc = Doc.fromLines(
      ['.lm 1"', "a", ".lm +.5\"", "b", ".rm-5", "c", ".rr1", "d", ".pm", ".mt 1\"", "e", ".tb 0", "f"].map((text) => ({ text, end: "hard" as const })),
    );
    const t = new FormatTracker(doc, defaultFormat());
    expect(t.at(1).left).toBe(11);
    expect(t.at(3).left).toBe(16);
    expect(t.at(5).right).toBe(60);
    expect(t.at(7)).toMatchObject({ left: 6, right: 60 });
    expect(t.at(10).marginTop).toBe(6);
    expect(t.at(12).tabs).toEqual([]);
  });
});

describe("Release 5 print controls", () => {
  it("^P. fills with periods to the next tab stop", async () => {
    const w = await edit("TOC.DOC", "");
    await w.type("Intro");
    await w.keys("^P.");
    await w.type("1");
    expect(w.editor().doc.text(0)).toBe("Intro" + "....." + "1"); // from C6 to the tab at 11
    await w.keys("^QS^QD^M");
    await w.type("Chapter one");
    await w.keys("^P.");
    expect(w.editor().doc.text(1)).toBe("Chapter one" + ".".repeat(4)); // C12 to 16
  });

  it("^P0 shows the extended characters and puts in the one whose code is typed", async () => {
    const w = await edit("SIGNS.DOC", "");
    await w.keys("^P0");
    expect(w.screen().join("\n")).toContain("E X T E N D E D   C H A R A C T E R S");
    expect(w.screen().join("\n")).toContain("Character code?");
    await w.type("21\n");
    await w.keys("^P0");
    await w.type("156\n");
    expect(w.editor().doc.text(0)).toBe("§£");
  });
});
