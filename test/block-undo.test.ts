/**
 * Undoing block mistakes: ^U brings back an erased block, and ^QV goes back
 * to where a moved block was, so ^KV can move it back.
 */
import { describe, expect, it } from "vitest";
import { run, type Running } from "./harness";

async function editing(text: string): Promise<Running> {
  const ws = await run();
  await ws.write(ws.app.resolvePath("SCENE"), text);
  await ws.keys("D");
  await ws.type("SCENE\n");
  return ws;
}

const TEXT = "One.\nTwo.\nThree.\nFour.\n";

describe("undoing a block mistake", () => {
  it("^QV then ^KV moves a moved block back where it was", async () => {
    const ws = await editing(TEXT);
    // Mark "Two." and move it to the end.
    await ws.keys("^X^KB^X^KK^QC^KV");
    expect(ws.editor().doc.lines.map((l) => l.text).slice(0, 4)).toEqual(["One.", "Three.", "Four.", "Two."]);
    await ws.keys("^QV");
    expect(ws.editor().cursor).toEqual({ line: 1, col: 0 });
    await ws.keys("^KV");
    expect(ws.editor().doc.lines.map((l) => l.text).slice(0, 4)).toEqual(["One.", "Two.", "Three.", "Four."]);
  });

  it("^U brings back an erased block, and ^QV finds where it was", async () => {
    const ws = await editing(TEXT);
    await ws.keys("^X^KB^X^X^KK^KY");
    expect(ws.editor().doc.lines.map((l) => l.text).slice(0, 2)).toEqual(["One.", "Four."]);
    await ws.keys("^QC^QV");
    expect(ws.editor().cursor).toEqual({ line: 1, col: 0 });
    await ws.keys("^U");
    expect(ws.editor().doc.lines.map((l) => l.text).slice(0, 4)).toEqual(["One.", "Two.", "Three.", "Four."]);
  });
});
