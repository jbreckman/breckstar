/**
 * The function keys and their labels, as on a working WordStar's screen:
 *   Display Center  ChkRest ChkWord Del Blk HideBlk MoveBlk CopyBlk NoBreak1Break
 *  1Help   2Undo   3Undrlin4Bold   5UndLine6Save   7Beg Blk8End Blk9Top Fil0Bot Fil
 */
import { describe, expect, it } from "vitest";
import { run, type Running } from "./harness";
import { DEFAULT_FKEYS, DEFAULT_FKEY_LABELS, mergeSettings } from "../src/app/settings";

async function editing(text: string, settings: Record<string, unknown> = {}): Promise<Running> {
  const ws = await run(settings);
  await ws.write(ws.app.resolvePath("SCENE"), text);
  await ws.keys("D");
  await ws.type("SCENE\n");
  return ws;
}

describe("function key labels", () => {
  it("match the two bottom lines of the screen", async () => {
    const ws = await editing("Rain.\n", { showFkeyLabels: true });
    const s = ws.screen();
    expect(s[s.length - 2]).toBe(" Display Center  ChkRest ChkWord Del Blk HideBlk MoveBlk CopyBlk NoBreak1Break");
    expect(s[s.length - 1]).toBe("1Help   2Undo   3Undrlin4Bold   5UndLine6Save   7Beg Blk8End Blk9Top Fil0Bot Fil");
  });
});

describe("function keys", () => {
  it("F5 starts or ends underlining", async () => {
    const ws = await editing("Rain.\n");
    await ws.keys("{F5}");
    await ws.type("wet");
    await ws.keys("{F5}");
    expect(ws.editor().doc.lines[0].text).toBe("\x13wet\x13Rain.");
  });

  it("F6 saves, F7 and F8 mark a block, F9 and F10 go to the top and bottom", async () => {
    const ws = await editing("One.\nTwo.\nThree.\n");
    await ws.keys("{F7}^X{F8}");
    const ed = ws.editor();
    expect(ed.blockB.pos).toEqual({ line: 0, col: 0 });
    expect(ed.blockK.pos).toEqual({ line: 1, col: 0 });
    await ws.keys("{F10}");
    expect(ed.cursor.line).toBe(ed.doc.lineCount - 1);
    await ws.keys("{F9}");
    expect(ed.cursor).toEqual({ line: 0, col: 0 });
    await ws.keys("X{F6}");
    expect(await ws.read(ws.app.resolvePath("SCENE"))).toContain("XOne.");
  });

  it("Shift-F9 keeps lines together and Shift-F10 starts a new page", async () => {
    const ws = await editing("VERA\nNot me.\n");
    await ws.keys("^X^D^D{S-F10}");
    expect(ws.editor().doc.lines.slice(0, 3).map((l) => l.text)).toEqual(["VERA", ".pa", "Not me."]);
    await ws.keys("^E^E{S-F9}");
    expect(ws.editor().doc.lines.slice(0, 4).map((l) => l.text)).toEqual([".cp 3", "VERA", ".pa", "Not me."]);
  });
});

describe("saved settings from an earlier version", () => {
  it("take the new keys where they were never changed, and keep the ones that were", () => {
    const old = {
      fkeys: { F5: "^Y", F6: "^T", F7: "^B", F8: "{Ruler}", F9: "^KS", F10: "My macro", "S-F9": "^KB", "S-F10": "^KK" },
      fkeyLabels: { F5: "DelLine", F6: "DelWord", F7: "Align", F8: "Ruler", F9: "Save &", F10: "Mine", "S-F9": "Beg Blk", "S-F10": "End Blk" },
    };
    const s = mergeSettings(old, "mac");
    for (const k of ["F5", "F6", "F7", "F8", "F9", "S-F9", "S-F10"]) {
      expect(s.fkeys[k]).toBe(DEFAULT_FKEYS[k]);
      expect(s.fkeyLabels[k]).toBe(DEFAULT_FKEY_LABELS[k]);
    }
    expect(s.fkeys.F10).toBe("My macro");
    expect(s.fkeyLabels.F10).toBe("Mine");
  });

  it("F5 from the release that underlined the whole line now starts or ends underlining", () => {
    const s = mergeSettings({ fkeys: { F5: "^QS^PS^QD^PS" }, fkeyLabels: { F5: "UndLine" } }, "mac");
    expect(s.fkeys.F5).toBe("^PS");
    expect(s.fkeyLabels.F5).toBe("UndLine");
  });
});
