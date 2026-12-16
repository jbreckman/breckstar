/**
 * The commands on a WordStar user's own cheat sheet: a WordStar file of "the
 * basic WordStar commands" kept beside the machine. Every line of it should
 * work here as it does on that WordStar. (The text in these tests is made up.)
 */
import { describe, expect, it } from "vitest";
import { run, type Running } from "./harness";
import { KeyMapper } from "../src/app/keys";

async function editing(text: string, settings: Record<string, unknown> = {}, name = "SCENE"): Promise<Running> {
  const ws = await run(settings);
  await ws.write(ws.app.resolvePath(name), text);
  await ws.keys("D");
  await ws.type(name + "\n");
  return ws;
}

const lines = (ws: Running) => ws.editor().doc.lines.map((l) => l.text);
const atOpening = (ws: Running) => ws.screen().join("\n").includes("O P E N I N G");
const exists = async (ws: Running, name: string) => !!(await ws.fs.stat(ws.app.resolvePath(name)).catch(() => null));

/** Type into a dialog, with Tab ("\t") moving to the next field. */
async function fill(ws: Running, text: string) {
  const parts = text.split("\t");
  for (let i = 0; i < parts.length; i++) {
    if (i) await ws.keys("^I");
    if (parts[i]) await ws.type(parts[i]);
  }
}

describe("from the main menu", () => {
  it("D opens a file", async () => {
    const ws = await editing("Rain on the roof.\n");
    expect(lines(ws)[0]).toBe("Rain on the roof.");
  });

  it("O copies a file, Y deletes one, E renames one", async () => {
    const ws = await run();
    await ws.write(ws.app.resolvePath("LAMP1"), "One.\n");
    await ws.keys("O");
    await ws.type("LAMP1\nLAMP2\n");
    expect(await ws.read(ws.app.resolvePath("LAMP2"))).toContain("One.");
    await ws.keys("E");
    await ws.type("LAMP2\nLAMP3\n");
    expect(await exists(ws, "LAMP2")).toBe(false);
    expect(await exists(ws, "LAMP3")).toBe(true);
    await ws.keys("Y");
    await ws.type("LAMP3\n");
    await ws.type("Y"); // if it asks to be sure
    expect(await exists(ws, "LAMP3")).toBe(false);
  });

  it("L changes the logged directory", async () => {
    const ws = await run();
    await ws.fs.mkdir(ws.app.resolvePath("SCRIPTS"));
    await ws.keys("L");
    await ws.type("SCRIPTS\n");
    expect(ws.app.logged.toUpperCase()).toMatch(/SCRIPTS$/);
  });

  it("X exits WordStar", async () => {
    const ws = await run();
    await ws.keys("X");
    expect(ws.exited()).toBe(true);
  });

  it("the arrow keys (^E ^X ^S ^D) and PgUp/PgDn (^R ^C) don't run commands, so Down doesn't exit", async () => {
    const ws = await run();
    await ws.keys("^X^E^S^D^R^C");
    ws.app.typeKey({ k: "^X", name: "Down" });
    await ws.settle();
    expect(ws.exited()).toBe(false);
    expect(atOpening(ws)).toBe(true);
  });

  it("^F then F again, with LAMP*.*, lists only those files; ^F F *.* lists them all", async () => {
    const ws = await run();
    for (const n of ["LAMP1", "LAMP2.DOC", "RAIN"]) await ws.write(ws.app.resolvePath(n), "x\n");
    await ws.app.directory.load(ws.app.logged);
    await ws.keys("^F");
    expect(ws.app.directoryOn).toBe(false);
    await ws.keys("F");
    await ws.type("LAMP*.*\n");
    expect(ws.app.directoryOn).toBe(true);
    let names = ws.app.directory.entries.filter((e) => !e.isDir).map((e) => e.name.toUpperCase());
    expect(names.sort()).toEqual(["LAMP1", "LAMP2.DOC"]);
    await ws.keys("^FF");
    await ws.type("*.*\n");
    names = ws.app.directory.entries.filter((e) => !e.isDir).map((e) => e.name.toUpperCase());
    expect(names).toContain("RAIN");
  });
});

describe("file management", () => {
  it("^KD saves the file and returns to the menu", async () => {
    const ws = await editing("Rain.\n");
    await ws.type("Wet ");
    await ws.keys("^KD");
    expect(await ws.read(ws.app.resolvePath("SCENE"))).toContain("Wet Rain.");
    expect(atOpening(ws)).toBe(true);
  });

  it("^KS and F6 save the file and carry on where the cursor is", async () => {
    const ws = await editing("Rain.\n");
    await ws.keys("^D^D");
    await ws.type("x");
    await ws.keys("^KS");
    expect(await ws.read(ws.app.resolvePath("SCENE"))).toContain("Raxin.");
    expect(ws.editor().cursor).toEqual({ line: 0, col: 3 });
    await ws.type("y");
    await ws.keys("{F6}");
    expect(await ws.read(ws.app.resolvePath("SCENE"))).toContain("Raxyin.");
    expect(ws.editor().cursor).toEqual({ line: 0, col: 4 });
  });
});

describe("moving the cursor", () => {
  it("^F skips to the next word and ^A goes back one", async () => {
    const ws = await editing("The old lamp.\n");
    await ws.keys("^F^F");
    expect(ws.editor().cursor.col).toBe(8);
    await ws.keys("^A");
    expect(ws.editor().cursor.col).toBe(4);
  });

  it("F9 goes to the top of the file and F10 to the end", async () => {
    const ws = await editing("One.\nTwo.\nThree.\n");
    await ws.keys("{F10}");
    expect(ws.editor().cursor.line).toBe(ws.editor().doc.lineCount - 1);
    await ws.keys("{F9}");
    expect(ws.editor().cursor).toEqual({ line: 0, col: 0 });
  });

  it("Fn + down arrow (Page Down) and Fn + up arrow (Page Up) page through the file", async () => {
    const m = new KeyMapper({ ctrlKey: "ctrl", os: "mac", clipboardKeys: true } as never);
    const ev = (key: string) => ({ key, code: key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false }) as KeyboardEvent;
    expect(m.down(ev("PageDown")).keys).toEqual(["^C"]);
    expect(m.down(ev("PageUp")).keys).toEqual(["^R"]);
    const ws = await editing(Array.from({ length: 80 }, (_, i) => `Line ${i + 1}.`).join("\n") + "\n");
    await ws.keys("^C");
    expect(ws.editor().cursor.line).toBeGreaterThan(10);
    await ws.keys("^R");
    expect(ws.editor().cursor.line).toBe(0);
  });
});

describe("writing", () => {
  it("F5 starts, or ends, underlining", async () => {
    const ws = await editing("\n");
    await ws.keys("{F5}");
    await ws.type("Moonrise");
    await ws.keys("{F5}");
    expect(lines(ws)[0]).toBe("\x13Moonrise\x13");
  });

  it("^T deletes the next word and ^Y deletes the line", async () => {
    const ws = await editing("The old lamp.\nRain.\n");
    await ws.keys("^F^T");
    expect(lines(ws)[0]).toBe("The lamp.");
    await ws.keys("^Y");
    expect(lines(ws)[0]).toBe("Rain.");
  });
});

describe("formatting scripts", () => {
  it("^B reformats the paragraph, and skips ahead past it", async () => {
    const ws = await editing("");
    await ws.type("one two three four five six seven eight nine ten eleven twelve thirteen\n\nNext.\n");
    await ws.keys("^QR^T^T^T");
    expect(lines(ws)[0].startsWith("four five")).toBe(true);
    await ws.keys("^B");
    expect(lines(ws)[0]).toBe("four five six seven eight nine ten eleven twelve thirteen");
    expect(ws.editor().cursor.line).toBe(1);
    await ws.keys("^B^B");
    expect(ws.editor().cursor.line).toBe(3);
  });
});

describe("blocks", () => {
  it("F7 and F8 mark a block; ^KC copies it, ^KV moves it, ^KY deletes it, ^KH hides it", async () => {
    const ws = await editing("Alpha.\nBeta.\nGamma.\n");
    await ws.keys("{F7}^X{F8}{F10}^KC");
    expect(lines(ws).filter(Boolean)).toEqual(["Alpha.", "Beta.", "Gamma.", "Alpha."]);
    await ws.keys("^KH");
    expect(ws.editor().blockShown()).toBe(false);
    await ws.keys("^KH{F10}^KV");
    expect(lines(ws).filter(Boolean)).toEqual(["Beta.", "Gamma.", "Alpha.", "Alpha."]);
    await ws.keys("^KY");
    expect(lines(ws).filter(Boolean)).toEqual(["Beta.", "Gamma.", "Alpha."]);
  });
});

describe("copying files", () => {
  it("^KW writes the block to another file and ^KR reads another file in at the cursor", async () => {
    const ws = await editing("Alpha.\nBeta.\n");
    await ws.keys("{F7}^X{F8}^KW");
    await ws.type("PIECE\n");
    expect(await ws.read(ws.app.resolvePath("PIECE"))).toContain("Alpha.");
    await ws.keys("^KH{F10}^KR");
    await ws.type("PIECE\n");
    expect(lines(ws).filter(Boolean)).toEqual(["Alpha.", "Beta.", "Alpha."]);
  });
});

describe("printing and converting", () => {
  it("P prints a file; the ASCII printer redirected to a file makes a text file", async () => {
    const ws = await run();
    await ws.write(ws.app.resolvePath("SCENE"), "\x13Rain\x13 on the roof.\n");
    await ws.keys("P");
    await fill(ws, "SCENE\t\t\tASCII\tRAIN2");
    await ws.keys("{F10}");
    const out = await ws.read(ws.app.resolvePath("RAIN2"));
    expect(out).toContain("Rain on the roof.");
    expect(out).not.toContain("\x13");
  });

  it(".PN at the top of the first page numbers the pages", async () => {
    const ws = await run();
    await ws.write(ws.app.resolvePath("SCENE"), ".op\n.pn\nRain.\n");
    await ws.keys("P");
    await fill(ws, "SCENE\t\t\tASCII\tRAIN2");
    await ws.keys("{F10}");
    expect(await ws.read(ws.app.resolvePath("RAIN2"))).toMatch(/^\s+1\s*$/m);
    // Written without a space, as at the top of a script.
    await ws.write(ws.app.resolvePath("SCENE"), ".op\n.PN01\nRain.\n");
    await ws.keys("P");
    await fill(ws, "SCENE\t\t\tASCII\tRAIN3");
    await ws.keys("{F10}");
    expect(await ws.read(ws.app.resolvePath("RAIN3"))).toMatch(/^\s+1\s*$/m);
  });
});

describe("misc", () => {
  it("^OD shows and hides the print controls (^S marks underlining)", async () => {
    const ws = await editing("\x13Moonrise\x13\n");
    expect(ws.screen().join("\n")).toContain("^SMoonrise^S");
    await ws.keys("^OD");
    expect(ws.screen().join("\n")).not.toContain("^SMoonrise^S");
    await ws.keys("^OD");
    expect(ws.screen().join("\n")).toContain("^SMoonrise^S");
  });

  it("^QF finds a word or phrase and ^QA finds and replaces it", async () => {
    const ws = await editing("The old lamp.\n");
    await ws.keys("^QF");
    await ws.type("old lamp");
    await ws.keys("{F10}");
    expect(ws.editor().cursor.col).toBe(12);
    await ws.keys("^QA");
    await fill(ws, "old\tnew\tGN");
    await ws.keys("{F10}");
    expect(lines(ws)[0]).toBe("The new lamp.");
  });

  it("^QN checks the spelling of this word and ^QL of the rest of the file", async () => {
    const ws = await editing("The lmap is lit.\n");
    await ws.keys("^F^QN");
    expect(ws.screen().join("\n")).toMatch(/S P E L L/);
    await ws.keys("^U^QR^QL");
    expect(ws.screen().join("\n")).toMatch(/S P E L L/);
  });

  it("^QJ shows synonyms", async () => {
    const ws = await editing("A happy ending.\n");
    await ws.keys("^F^QJ");
    expect(ws.screen().join("\n")).toContain("T H E S A U R U S");
  });

  it("^OZ, then Enter, numbers a paragraph", async () => {
    const ws = await editing("\n");
    await ws.keys("^OZ");
    await ws.type("\n");
    await ws.type(" Rain");
    expect(ws.screen().join("\n")).toContain("1. Rain");
  });

  it("^OK splits the screen to see two files at once, and ^OK again leaps between them; ^KA copies between them", async () => {
    const ws = await editing("Alpha.\n");
    await ws.write(ws.app.resolvePath("OTHER"), "Beta.\n");
    await ws.keys("{F7}{F10}{F8}");
    await ws.keys("^OK");
    await ws.type("OTHER\n");
    expect(lines(ws)[0]).toBe("Beta.");
    await ws.keys("^KA");
    expect(lines(ws).filter(Boolean)).toEqual(["Alpha.", "Beta."]);
    await ws.keys("^OK");
    expect(lines(ws)[0]).toBe("Alpha.");
  });
});

describe("screw up?", () => {
  it("F6 saves what you're working on, then Escape once or twice gets out of anything", async () => {
    const ws = await editing("Rain.\n");
    await ws.type("x");
    await ws.keys("{F6}^QA");
    await ws.keys("^[");
    expect(ws.screen()[1]).not.toContain("F I N D");
    // A second Escape starts a shorthand; Escape again leaves it.
    await ws.keys("^[^[");
    expect(await ws.read(ws.app.resolvePath("SCENE"))).toContain("xRain.");
    await ws.type("y");
    expect(lines(ws)[0]).toBe("xyRain.");
  });
});
