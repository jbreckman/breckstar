/**
 * Screen and file conveniences: the block cursor, a screen that stays
 * readable on a short window, the directory's columns and typeahead, the red
 * underline under misspelled words, and the file type at "save as".
 */
import { describe, expect, it } from "vitest";
import { run, type Running } from "./harness";
import { Framebuffer, F_MISSPELL } from "../src/screen/framebuffer";
import { Renderer } from "../src/screen/renderer";
import { fontById } from "../src/screen/fonts";
import { themeById } from "../src/screen/themes";
import { shorten } from "../src/app/ui";
import { withTypeExt } from "../src/app/files";
import { defaultSettings } from "../src/app/settings";

async function editing(text: string, settings: Record<string, unknown> = {}, name = "SCENE"): Promise<Running> {
  const ws = await run(settings);
  await ws.write(ws.app.resolvePath(name), text);
  await ws.keys("D");
  await ws.type(name + "\n");
  return ws;
}

/** A renderer drawing into memory, for looking at pixels. */
function paintTo(fb: Framebuffer, shape: "block" | "underline") {
  let image: { width: number; height: number; data: Uint8ClampedArray } | null = null;
  const ctx = {
    createImageData: (w: number, h: number) => (image = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => {},
  };
  const canvas = { getContext: () => ctx, style: {} as Record<string, string>, width: 0, height: 0 };
  const r = new Renderer(canvas as unknown as HTMLCanvasElement, fb, fontById("vga9x16"), themeById("mono"));
  r.cursorShape = shape;
  r.paint();
  r.destroy();
  const font = fontById("vga9x16");
  const px = (x: number, y: number) => {
    const i = (y * fb.cols * font.w + x) * 4;
    return [...image!.data.slice(i, i + 3)].join(",");
  };
  return { px, font, canvas, renderer: r };
}

describe("the cursor", () => {
  it("is a block: the character under it in reverse video", () => {
    const fb = new Framebuffer(80, 25);
    fb.text(0, 0, "A");
    fb.setCursor(0, 0, true);
    const blank = paintTo(fb, "block").px(0, 0);
    const fb2 = new Framebuffer(80, 25);
    fb2.text(0, 0, "A");
    fb2.setCursor(5, 5, true);
    const normal = paintTo(fb2, "underline").px(0, 0);
    // The top-left pixel of "A" is background normally, foreground under the block cursor.
    expect(blank).not.toBe(normal);
  });

  it("can still be the PC's underline (settings)", () => {
    const fb = new Framebuffer(80, 25);
    fb.text(0, 0, "A");
    fb.setCursor(0, 0, true);
    const { px, font } = paintTo(fb, "underline");
    expect(px(0, 0)).not.toBe(px(0, font.h - 2));
  });

  it("is a block by default", async () => {
    const ws = await run();
    expect(ws.app.settings.cursorShape).toBe("block");
    expect(defaultSettings("windows").cursorShape).toBe("block");
  });
});

describe("a short window", () => {
  const sized = (minRows: number) => {
    const fb = new Framebuffer(80, 25);
    const { renderer } = paintTo(fb, "block");
    return renderer.layout(1440, 300, { zoom: "auto", fill: true, classicRows: 25, crtAspect: false, minRows });
  };

  it("keeps the text its size and shows fewer rows while just editing", () => {
    const editing = sized(8);
    const menu = sized(25);
    expect(editing.zoom).toBeGreaterThan(menu.zoom);
    expect(editing.rows).toBeLessThan(25);
    expect(editing.rows).toBeGreaterThanOrEqual(8);
    expect(menu.rows).toBeGreaterThanOrEqual(25);
  });

  it("needs few rows to edit, and more while a menu is open", async () => {
    const ws = await editing("Rain.\n");
    expect(ws.app.neededRows()).toBeLessThanOrEqual(8);
    await ws.keys("^J"); // help is a panel the size of the screen
    expect(ws.app.neededRows()).toBeGreaterThan(8);
    await ws.keys("^[");
    expect(ws.app.neededRows()).toBeLessThanOrEqual(8);
  });

  it("the editor works on a screen of only 8 rows", async () => {
    const ws = await editing(Array.from({ length: 30 }, (_, i) => `Line ${i + 1}.`).join("\n") + "\n");
    ws.app.fb.resize(80, 8);
    ws.app.redraw();
    await ws.keys("^C^C");
    ws.app.redraw();
    const s = ws.screen();
    expect(s).toHaveLength(8);
    const cur = ws.editor().cursor.line + 1;
    expect(s.join("\n")).toContain(`Line ${cur}.`);
  });
});

describe("the directory", () => {
  const listing = async (names: string[]) => {
    const ws = await run();
    for (const n of names) await ws.write(ws.app.resolvePath(n), "x\n");
    await ws.app.directory.load(ws.app.logged);
    ws.app.redraw();
    return ws;
  };
  const dirRows = (w: Running) => {
    const s = w.screen();
    return s.slice(s.findIndex((l) => l.startsWith("DIRECTORY")) + 1).filter(Boolean);
  };

  it("always has at least two columns: a very long name is shortened, keeping its extension", async () => {
    const ws = await listing(["B.DOC", "Some screenplay draft with an extremely long name for testing.fdx", "C.DOC"]);
    expect(dirRows(ws)[0]).toMatch(/^B\.DOC +\.1k {3}C\.DOC +\.1k {3}SOME SCREENPLAY DRAFT WITH AN~\.FDX \.1k$/);
    const longs = await listing(["First very long screenplay name of all.fdx", "Second very long screenplay name of all.fdx", "Third very long screenplay name of all.fdx"]);
    const rows = dirRows(longs);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe("FIRST VERY LONG SCREENPLAY NA~.FDX .1k   SECOND VERY LONG SCREENPLAY N~.FDX .1k");
    expect(shorten("Moonrise First Draft.fdx", 12)).toBe("Moonris~.fdx");
    expect(shorten("SHORT.DOC", 12)).toBe("SHORT.DOC");
  });

  it("fills the rows under a file prompt", async () => {
    const names = Array.from({ length: 120 }, (_, i) => `FILE${String(i).padStart(3, "0")}.DOC`);
    const ws = await listing(names);
    await ws.keys("D");
    const s = ws.screen();
    const head = s.findIndex((l) => l.startsWith("DIRECTORY"));
    expect(s.slice(head + 1).every((l) => l.startsWith("FILE"))).toBe(true);
  });

  it("filters to the names that start with what is typed (typeahead)", async () => {
    const ws = await listing(["LAMP1", "LAMP2.DOC", "RAIN", "CLAMP.TXT"]);
    await ws.keys("D");
    await ws.type("la");
    expect(dirRows(ws).join(" ")).toMatch(/^LAMP1 .* LAMP2\.DOC/);
    expect(dirRows(ws).join(" ")).not.toContain("RAIN");
    expect(ws.screen().join("\n")).toContain('2 of 4 match "la"');
    // Nothing starts with it: names that contain it.
    await ws.type("mp2");
    expect(dirRows(ws).join(" ")).toContain("LAMP2.DOC");
    await ws.keys("^Y");
    await ws.type("amp");
    expect(dirRows(ws).join(" ")).toContain("CLAMP.TXT");
    expect(dirRows(ws).join(" ")).toContain("LAMP1");
    // ^X picks from what is shown.
    await ws.keys("^Y");
    await ws.type("ra");
    await ws.keys("^X^M");
    expect(ws.editor().path.toUpperCase()).toMatch(/RAIN$/);
  });

  it("shows every file again after the prompt", async () => {
    const ws = await listing(["LAMP1", "RAIN"]);
    await ws.keys("D");
    await ws.type("la");
    await ws.keys("^U");
    expect(dirRows(ws).join(" ")).toContain("RAIN");
  });
});

describe("misspelled words", () => {
  const waitForDictionary = async (ws: Running) => {
    for (let i = 0; i < 200; i++) {
      ws.app.redraw();
      if (ws.app.fb.flags.some((f) => f & F_MISSPELL)) return;
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const marked = (ws: Running, row: number) => {
    const fb = ws.app.fb;
    let s = "";
    for (let c = 0; c < fb.cols; c++) s += fb.flags[row * fb.cols + c] & F_MISSPELL ? "~" : " ";
    return s.trimEnd();
  };
  const textRow = (ws: Running, text: string) => ws.screen().findIndex((l) => l.startsWith(text));

  it("get a red wavy underline (on by default)", async () => {
    const ws = await editing("The lmap is lit by DR. QWZX.\n", { spellUnderline: true });
    await ws.keys("{F10}");
    await waitForDictionary(ws);
    const row = textRow(ws, "The lmap");
    // Words in capitals (a character cue) are left alone.
    expect(marked(ws, row)).toBe("    ~~~~");
    expect(defaultSettings("mac").spellUnderline).toBe(true);
  }, 20000);

  it("not the word being typed, until the cursor moves on", async () => {
    const ws = await editing("\n", { spellUnderline: true });
    await ws.type("A lmap");
    await waitForDictionary(ws);
    const row = textRow(ws, "A lmap");
    expect(marked(ws, row)).toBe("");
    await ws.type(" ");
    await waitForDictionary(ws);
    expect(marked(ws, row)).toBe("  ~~~~");
  }, 20000);

  it("a word added to the personal dictionary (A at ^QN) loses it; taken out at settings, it comes back", async () => {
    const ws = await editing("Zorbly lamps.\n", { spellUnderline: true });
    await ws.keys("{F10}");
    await waitForDictionary(ws);
    const row = textRow(ws, "Zorbly");
    expect(marked(ws, row)).toBe("~~~~~~");
    await ws.keys("^QR^QN");
    for (let i = 0; i < 100 && !ws.screen().join("\n").includes("S P E L L"); i++) await ws.settle();
    await ws.keys("A");
    ws.app.redraw();
    expect(marked(ws, row)).toBe("");
    expect(ws.app.settings.personalDictionary).toContain("Zorbly");
    const { removePersonalWord } = await import("../src/app/spell");
    await removePersonalWord(ws.app, "zorbly");
    ws.app.redraw();
    expect(ws.app.settings.personalDictionary).not.toContain("Zorbly");
    expect(marked(ws, row)).toBe("~~~~~~");
  }, 20000);

  it("can be turned off", async () => {
    const ws = await editing("The lmap.\n", { spellUnderline: false });
    await ws.keys("{F10}");
    await new Promise((r) => setTimeout(r, 50));
    ws.app.redraw();
    expect(ws.app.fb.flags.some((f) => f & F_MISSPELL)).toBe(false);
  });
});

describe("save as a type of file", () => {
  it("changes the extension to match the type", () => {
    expect(withTypeExt("Moonrise", "docx")).toBe("Moonrise.docx");
    expect(withTypeExt("MOONRISE", "docx")).toBe("MOONRISE.DOCX");
    expect(withTypeExt("Moonrise.docx", "fdx")).toBe("Moonrise.fdx");
    expect(withTypeExt("LETTER.DOC", "rtf")).toBe("LETTER.RTF");
    expect(withTypeExt("Moonrise.fdx", "wordstar")).toBe("Moonrise.ws");
    expect(withTypeExt("Moonrise", "wordstar")).toBe("Moonrise");
    expect(withTypeExt("notes.txt", "text")).toBe("notes.txt");
  });

  it("Tab steps through the types at ^KT, and the document is saved in that format", async () => {
    const ws = await editing("Rain on the roof.\n");
    await ws.keys("^KT");
    expect(ws.screen().join("\n")).toMatch(/Type: +WordStar +Text +Word +RTF +HTML +Final Draft/);
    await ws.type("Moonrise");
    await ws.keys("^I^I");
    expect(ws.screen().join("\n")).toContain("Name of file to save as? Moonrise.docx");
    ws.app.typeKey({ k: "S-Tab" });
    await ws.settle();
    expect(ws.screen().join("\n")).toContain("Name of file to save as? Moonrise.txt");
    await ws.keys("^M");
    const out = await ws.read(ws.app.resolvePath("Moonrise.txt"));
    // Plain text: no WordStar header.
    expect(out.startsWith("Rain on the roof.")).toBe(true);
  });

  it("a type chosen before the name is typed adds its extension", async () => {
    const ws = await editing("Rain.\n");
    await ws.keys("^KT");
    ws.app.typeKey({ k: "SaveType:fdx" });
    await ws.settle();
    await ws.type("Moonrise\n");
    const out = await ws.read(ws.app.resolvePath("Moonrise.fdx"));
    expect(out).toContain("<FinalDraft");
  });

  it("an extension typed picks its type", async () => {
    const ws = await editing("Rain.\n");
    await ws.keys("^KT");
    await ws.type("Moonrise.rtf");
    const typeRow = ws.screen().find((l) => l.startsWith("Type:"))!;
    expect(typeRow).toContain("RTF");
    await ws.keys("^M");
    expect(await ws.read(ws.app.resolvePath("Moonrise.rtf"))).toMatch(/^\{\\rtf1/);
  });
});
