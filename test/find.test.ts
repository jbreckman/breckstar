/**
 * Find (^QF) and Find & Replace (^QA): WordStar 5's dialog boxes, laid out as
 * on a working WordStar's screen, and the options the manual gives (p.133).
 */
import { describe, expect, it } from "vitest";
import { run, type Running } from "./harness";

async function editing(text: string, settings: Record<string, unknown> = {}): Promise<Running> {
  const ws = await run(settings);
  await ws.write(ws.app.resolvePath("SCENE"), text);
  await ws.keys("D");
  await ws.type("SCENE\n");
  return ws;
}

const lines = (ws: Running) => ws.editor().doc.lines.map((l) => l.text);

/** Type into the dialog, with Tab ("\t") moving to the next field. */
async function fill(ws: Running, text: string) {
  const parts = text.split("\t");
  for (let i = 0; i < parts.length; i++) {
    if (i) await ws.keys("^I");
    if (parts[i]) await ws.type(parts[i]);
  }
}

/** A screen row with the box drawn in Unicode. */
const BOX: Record<string, string> = { "É": "╔", "Í": "═", "»": "╗", "º": "║", "È": "╚", "¼": "╝" };
const row = (ws: Running, n: number) => ws.screen()[n].replace(/[ÉÍ»ºÈ¼]/g, (c) => BOX[c]);

describe("the Find dialog", () => {
  it("is drawn as WordStar 5 draws it", async () => {
    const ws = await editing("The lamp was lit.\n");
    await ws.keys("^QF");
    const s = ws.screen().map((_, n) => row(ws, n));
    expect(s[1]).toBe("╔" + "═".repeat(34) + " F I N D " + "═".repeat(35) + "╗");
    expect(s.slice(2, 10).map((r) => r.slice(0, 79).trimEnd())).toEqual([
      "║ Find",
      "║",
      "║ Options G",
      "║         G",
      "║ W whole words   U ignore case   B search backward   ? wild cards",
      "║ G search entire file",
      "║",
      "║ Press F1 for help.",
    ]);
    expect(s[10].startsWith("╚═")).toBe(true);
    // The cursor waits in the find field.
    expect(ws.app.fb.cursor).toMatchObject({ row: 3, col: 10 });
  });

  it("finds from the top of the file with the default option G", async () => {
    const ws = await editing("Rain.\nThe lamp.\nAnother lamp.\n");
    await ws.keys("^X^X");
    await ws.keys("^QF");
    await ws.type("lamp");
    await ws.keys("{F10}");
    expect(ws.editor().cursor).toEqual({ line: 1, col: 8 });
  });

  it("finds from the cursor when the options are cleared to a space", async () => {
    const ws = await editing("The lamp.\nRain.\nAnother lamp.\n");
    await ws.keys("^X");
    await ws.keys("^QF");
    await fill(ws, "lamp\t ");
    await ws.keys("{F10}");
    expect(ws.editor().cursor).toEqual({ line: 2, col: 12 });
  });

  it("starts with Enter on the options, and Tab and Enter move between fields", async () => {
    const ws = await editing("Rain.\nThe lamp.\n");
    await ws.keys("^QF");
    await ws.type("lamp\n");
    expect(ws.editor().cursor).toEqual({ line: 0, col: 0 }); // still in the dialog
    await ws.type("\n");
    expect(ws.editor().cursor).toEqual({ line: 1, col: 8 });
  });

  it("shows the last text found, and an empty find field looks for it again", async () => {
    const ws = await editing("lamp one, lamp two, lamp three\n");
    await ws.keys("^QF");
    await ws.type("lamp");
    await ws.keys("{F10}");
    expect(ws.editor().cursor.col).toBe(4);
    await ws.keys("^QF");
    expect(row(ws, 2)).toBe("║ Find    lamp" + " ".repeat(65) + "║");
    await fill(ws, "\t ");
    await ws.keys("{F10}");
    expect(ws.editor().cursor.col).toBe(14);
    // ^R brings the last text back into the field.
    await ws.keys("^QF^R");
    expect(ws.screen()[3].slice(10, 14)).toBe("lamp");
  });

  it("B searches backward, W whole words, U ignores case, ? is a wild card, n the nth", async () => {
    const ws = await editing("Lampshade lamp LAMP limp lamp\n");
    await ws.keys("^QD^QF");
    await fill(ws, "lamp\tB");
    await ws.keys("{F10}");
    expect(ws.editor().cursor.col).toBe(25);
    await ws.keys("^QS^QF");
    await fill(ws, "lamp\tW");
    await ws.keys("{F10}");
    expect(ws.editor().cursor.col).toBe(14);
    await ws.keys("^QS^QF");
    await fill(ws, "lamp\tGWU");
    await ws.keys("{F10}");
    expect(ws.editor().cursor.col).toBe(14);
    await ws.keys("^QF");
    await fill(ws, "l?mp\tGW?2");
    await ws.keys("{F10}");
    expect(ws.editor().cursor.col).toBe(24);
    await ws.keys("^QF");
    await fill(ws, "lamp\tGU3");
    await ws.keys("{F10}");
    expect(ws.editor().cursor.col).toBe(19);
  });

  it("^P types a control character into the find text, shown as ^B", async () => {
    const ws = await editing("Plain \x02bold\x02 text\n");
    await ws.keys("^QF^P^B");
    expect(ws.screen()[3].slice(10, 12)).toBe("^B");
    expect(ws.app.fb.cursor).toMatchObject({ row: 3, col: 12 });
    await ws.type("bold");
    await ws.keys("{F10}");
    expect(ws.editor().cursor.col).toBe(11);
  });

  it("^L finds the next one and ^QV goes back to the last found", async () => {
    const ws = await editing("lamp one, lamp two\n");
    await ws.keys("^QF");
    await ws.type("lamp");
    await ws.keys("{F10}^L");
    expect(ws.editor().cursor.col).toBe(14);
    await ws.keys("^QS^QV");
    expect(ws.editor().cursor.col).toBe(10);
  });

  it("^U and Esc leave the dialog without finding", async () => {
    const ws = await editing("Rain.\nThe lamp.\n");
    await ws.keys("^QF");
    await ws.type("lamp");
    await ws.keys("^U");
    expect(ws.screen()[1]).not.toContain("F I N D");
    await ws.keys("^QF");
    await ws.type("lamp");
    await ws.keys("Esc");
    expect(ws.editor().cursor).toEqual({ line: 0, col: 0 });
  });

  it("says when the text is not there", async () => {
    const ws = await editing("Rain.\n");
    await ws.keys("^QF");
    await ws.type("lamp");
    await ws.keys("{F10}");
    expect(ws.screen().join("\n")).toContain('*** NOT FOUND: "lamp"');
  });

  it("takes its default options from the settings", async () => {
    const ws = await editing("lamp\n", { findOptions: "UN" });
    await ws.keys("^QF");
    // N only counts when replacing.
    expect(row(ws, 4).slice(0, 14)).toBe("║ Options U   ");
  });
});

describe("the Find & Replace dialog", () => {
  it("is drawn as WordStar 5 draws it", async () => {
    const ws = await editing("The lamp was lit.\n");
    await ws.keys("^QA");
    const s = ws.screen().map((_, n) => row(ws, n));
    expect(s[1]).toBe("╔" + "═".repeat(24) + " F I N D   &   R E P L A C E " + "═".repeat(25) + "╗");
    expect(s.slice(2, 11).map((r) => r.slice(0, 79).trimEnd())).toEqual([
      "║ Find",
      "║",
      "║ Replace (none)",
      "║",
      "║ Options G",
      "║         G",
      "║ W whole words   U ignore case   M maintain case   ? wild cards   A align",
      "║ R rest of file  G replace throughout file          N don't ask    B backward",
      "║ Press F1 for help.",
    ]);
    expect(s[11].startsWith("╚═")).toBe(true);
  });

  it("G replaces throughout the file, asking at each", async () => {
    const ws = await editing("One lamp.\nTwo lamps.\n");
    await ws.keys("^X^QA");
    await fill(ws, "lamp\tcandle\t");
    await ws.keys("{F10}");
    expect(ws.screen()[0]).toContain("Replace Y/N");
    await ws.type("NY");
    expect(lines(ws).slice(0, 2)).toEqual(["One lamp.", "Two candles."]);
  });

  it("N replaces without asking; R works from the cursor on", async () => {
    const ws = await editing("lamp\nlamp\nlamp\n");
    await ws.keys("^X^QA");
    await fill(ws, "lamp\tcandle\tRN");
    await ws.keys("{F10}");
    expect(lines(ws).slice(0, 3)).toEqual(["lamp", "candle", "candle"]);
  });

  it("M keeps the case of the text replaced", async () => {
    const ws = await editing("lamp, Lamp, LAMP\n");
    await ws.keys("^QA");
    await fill(ws, "lamp\tcandle\tGNUM");
    await ws.keys("{F10}");
    expect(lines(ws)[0]).toBe("candle, Candle, CANDLE");
  });

  it("an empty replacement erases what is found, and shows next time as the last one", async () => {
    const ws = await editing("a very very old lamp\n");
    await ws.keys("^QA");
    await fill(ws, "very \t\tGN");
    await ws.keys("{F10}");
    expect(lines(ws)[0]).toBe("a old lamp");
    await ws.keys("^QA");
    expect(row(ws, 2).slice(0, 16)).toBe("║ Find    very  ");
    expect(row(ws, 4).slice(0, 17)).toBe("║ Replace (none) ");
    await ws.keys("^U^QA");
    await fill(ws, "old\tnew\tGN");
    await ws.keys("{F10}^QA");
    expect(row(ws, 4).slice(0, 15)).toBe("║ Replace new  ");
  });

  it("a number replaces that many; ^L replaces the next", async () => {
    const ws = await editing("x x x x\n");
    await ws.keys("^QA");
    await fill(ws, "x\ty\tGN2");
    await ws.keys("{F10}");
    expect(lines(ws)[0]).toBe("y y x x");
    await ws.keys("^L");
    expect(lines(ws)[0]).toBe("y y y x");
  });

  it("refuses an option it doesn't have and goes back to the options", async () => {
    const ws = await editing("lamp\n");
    await ws.keys("^QF");
    await fill(ws, "lamp\tZ");
    await ws.keys("{F10}");
    expect(ws.screen().join("\n")).toContain("Z is not a valid option.");
  });
});
