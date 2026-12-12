/**
 * BreckStar's own defaults for new documents: ragged right and no ruler line
 * (WordStar started with both on). The settings screen turns them back on.
 */
import { describe, expect, it } from "vitest";
import { run } from "./harness";
import { defaultSettings } from "../src/app/settings";
import { SOFT_SPACE } from "../src/core/doc";

const PARAGRAPH =
  "The keeper climbed the stairs with a lantern in one hand and a long list of chores in the other, " +
  "counting each step out loud so the gull would know she meant business this time.";

async function typed(settings: Record<string, unknown>) {
  const ws = await run(settings);
  await ws.keys("D");
  await ws.type("NOTES.TXT\n");
  await ws.keys("Y");
  await ws.type(PARAGRAPH);
  return ws;
}

describe("defaults for new documents", () => {
  it("start ragged right with no ruler line", () => {
    const s = defaultSettings("mac");
    expect(s.justify).toBe(false);
    expect(s.ruler).toBe(false);
  });

  it("wraps without justifying, and shows text where the ruler was", async () => {
    const ws = await typed({ justify: false, ruler: false });
    const lines = ws.editor().doc.lines.map((l) => l.text);
    expect(lines.length).toBeGreaterThan(1);
    // A soft space ends each wrapped line; none is added between words.
    for (const t of lines) expect(t.replace(new RegExp(SOFT_SPACE + "$"), "")).not.toContain(SOFT_SPACE);
    expect(ws.row(0)).not.toContain("RgtJust");
    expect(ws.row(1)).toMatch(/^The keeper/);
  });

  it("^OJ and ^OT turn justification and the ruler on", async () => {
    const ws = await typed({ justify: false, ruler: false });
    await ws.keys("^OJ^OT");
    expect(ws.row(0)).toContain("RgtJust");
    expect(ws.row(1)).toMatch(/^L-/);
  });

  it("the settings put WordStar's defaults back", async () => {
    const ws = await typed({ justify: true, ruler: true });
    expect(ws.row(0)).toContain("RgtJust");
    expect(ws.row(1)).toMatch(/^L-/);
    expect(ws.editor().doc.lines[0].text.slice(0, -1)).toContain(SOFT_SPACE);
  });
});
