/**
 * Runs the whole program in tests: the Opening Menu, the editor, prompts and
 * menus, on an in-memory disk, with no canvas. Keys go in through SmartKey as
 * typed keys do; the screen comes back as text.
 */
import { App } from "../src/app/app";
import { Editor } from "../src/app/editor";
import { openFileAction, openingMenu } from "../src/app/opening";
import { parseKeys } from "../src/app/keys";
import { BrowserFileSystem, MemoryStore, VirtualDisk, type DiskRecord } from "../src/platform/browser";
import type { Host } from "../src/platform/types";

const g = globalThis as unknown as Record<string, unknown>;
g.window ??= globalThis;
g.document ??= { body: { style: {} } };
g.requestAnimationFrame ??= () => 0;
g.cancelAnimationFrame ??= () => {};

const noop = () => {};

export interface Running {
  app: App;
  fs: BrowserFileSystem;
  /** Type keys in WordStar notation ("^KD", "{Esc}", "Sincerely,^M"), then let the program settle. */
  keys(seq: string): Promise<void>;
  /** Type text literally (Enter for a newline). */
  type(text: string): Promise<void>;
  /** A screen row as text, trailing blanks removed. */
  row(r: number): string;
  /** The whole screen. */
  screen(): string[];
  /** The document being edited. */
  editor(): Editor;
  /** Wait for the program to settle (every key handled). */
  settle(): Promise<void>;
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
  /** WordStar has exited (X at the Opening Menu). */
  exited(): boolean;
}

export async function run(settings: Record<string, unknown> = {}): Promise<Running> {
  const disk = new VirtualDisk(new MemoryStore<DiskRecord>(), "A");
  const fs = new BrowserFileSystem(disk, { freeSpace: async () => 1e9 });
  // WordStar's own defaults (justification and the ruler on), unless a test says otherwise.
  let saved: unknown = { beep: false, justify: true, ruler: true, spellUnderline: false, ...settings };
  const host: Host = {
    kind: "browser",
    os: "mac",
    fs,
    print: async () => {},
    runCommand: null,
    clipboardRead: async () => "",
    clipboardWrite: async () => {},
    loadSettings: async () => saved,
    saveSettings: async (s) => {
      saved = s;
    },
    setTitle: noop,
    quit: noop,
    onCloseRequest: noop,
    launchFile: async () => null,
    onOpenFile: noop,
    onOpenSettings: noop,
    toggleFullscreen: noop,
  };
  const imageData = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(1, w * h * 4)) });
  const ctx = new Proxy({}, { get: (_, prop) => (prop === "createImageData" ? imageData : noop) });
  const canvas = { getContext: () => ctx, style: {}, width: 0, height: 0, parentElement: { clientWidth: 1440, clientHeight: 800 } };
  const app = new App(host, canvas as unknown as HTMLCanvasElement);
  // No drawing: the framebuffer is the screen.
  app.renderer.destroy();
  app.renderer = {
    setFont: noop,
    setTheme: noop,
    cursorBlink: true,
    layout: () => ({ cols: 80, rows: 25, zoom: 1 }),
    resizeCanvas: noop,
    resetBlink: noop,
    schedule: noop,
    destroy: noop,
  } as unknown as App["renderer"];
  await app.init();
  app.openSettings = async () => {};
  app.input.special.OpenFile = openFileAction(app);
  let exited = false;
  void openingMenu(app).then(() => (exited = true));

  const input = app.input as unknown as { waiter: unknown; queue: unknown[]; waitMs: number };
  const settle = async () => {
    for (let i = 0; i < 2000; i++) {
      await new Promise((r) => setTimeout(r, 0));
      // A wait of a few milliseconds (printing lets the screen update) is still busy.
      const idle = () => input.waiter && input.queue.length === 0 && !(input.waitMs > 0 && input.waitMs < 100);
      if (idle()) {
        // Two quiet turns in a row: nothing left to run.
        await new Promise((r) => setTimeout(r, 0));
        if (idle()) break;
      }
    }
    app.redraw();
  };
  await settle();

  const r: Running = {
    app,
    fs,
    async keys(seq) {
      for (const k of parseKeys(seq)) app.typeKey({ k });
      await settle();
    },
    async type(text) {
      for (const c of text) app.typeKey({ k: c === "\n" ? "^M" : c });
      await settle();
    },
    row: (n) => app.fb.rowText(n).replace(/\s+$/, ""),
    screen: () => Array.from({ length: app.fb.rows }, (_, n) => r.row(n)),
    editor: () => {
      if (!(app.view instanceof Editor)) throw new Error("not editing");
      return app.view;
    },
    settle,
    read: async (path) => new TextDecoder().decode(await fs.read(path)),
    write: async (path, text) => fs.write(path, new TextEncoder().encode(text)),
    exited: () => exited,
  };
  return r;
}
