/**
 * Files opened from the operating system (a double-click, Open With, a drop
 * on the Dock icon) while BreckStar is already running.
 */
import { describe, expect, it } from "vitest";
import { run, type Running } from "./harness";

/** What the desktop app does when the system asks it to open a file. */
async function openFromSystem(ws: Running, path: string) {
  ws.app.pendingOpen = path;
  ws.app.pushKey({ k: "OpenFile" });
  await ws.settle();
}

describe("opening a file from the operating system", () => {
  it("opens it at once from the Opening Menu, without another key", async () => {
    const ws = await run();
    const path = ws.app.resolvePath("SCENE.TXT");
    await ws.write(path, "Rain on the lamp room.\n");
    await openFromSystem(ws, path);
    expect(ws.editor().path).toBe(path);
    expect(ws.screen().join("\n")).toContain("Rain on the lamp room.");
    expect(ws.app.pendingOpen).toBeNull();
  });

  it("waits for the document being edited, then opens", async () => {
    const ws = await run();
    const first = ws.app.resolvePath("FIRST.TXT");
    const second = ws.app.resolvePath("SECOND.TXT");
    await ws.write(first, "First draft.\n");
    await ws.write(second, "Second draft.\n");
    await ws.keys("D");
    await ws.type("FIRST.TXT\n");
    await openFromSystem(ws, second);
    expect(ws.screen().join("\n")).toContain("Finish with this document (^KD or ^KQ) and SECOND.TXT will open.");
    expect(ws.editor().path).toBe(first);
    await ws.keys("{Esc}^KQ");
    expect(ws.editor().path).toBe(second);
    expect(ws.screen().join("\n")).toContain("Second draft.");
  });

  it("does not interrupt a question at the Opening Menu", async () => {
    const ws = await run();
    const path = ws.app.resolvePath("LATER.TXT");
    await ws.write(path, "Later.\n");
    await ws.keys("D");
    await openFromSystem(ws, path);
    expect(ws.screen().join("\n")).toContain("Document to open?");
    await ws.keys("^U");
    expect(ws.editor().path).toBe(path);
  });
});
