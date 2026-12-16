/**
 * The Opening Menu: the screen WordStar starts on, with the file directory
 * below the menu. Single-letter commands (no Enter), upper or lower case.
 */
import { F_BRIGHT, type Framebuffer } from "../screen/framebuffer";
import type { Line } from "../core/doc";
import { loadDocument, loadNondocument, saveDocument } from "../formats/io";
import { buildIndex, buildToc } from "../print/index";
import type { PrintEnv } from "../print/types";
import { escapeRich, type App, type View } from "./app";
import { Interrupt } from "./input";
import { OPENING_MENU } from "./menus";
import { BoxPanel, drawBox, rememberAnswer, type Panel } from "./ui";
import * as files from "./files";
import { Editor } from "./editor";
import { editSession } from "./windows";
import { printDialog } from "./printing";
import { openingHelp } from "./help";
import { shorthand } from "./shorthand";

export class OpeningMenu implements View {
  constructor(private app: App) {}

  menuRows(): string[] {
    const rows = [...OPENING_MENU];
    if (!this.app.directoryOn) rows[5] = rows[5].replace("turn directory off", "turn directory on ");
    return rows;
  }

  /** The menu and a few rows of the directory. */
  minRows(): number {
    const menu = this.app.helpLevel >= 1 ? this.menuRows().length + 2 : 0;
    return 1 + menu + (this.app.directoryOn ? 1 + 1 + 3 : 0);
  }

  draw(fb: Framebuffer) {
    const app = this.app;
    app.drawTitleStatus(fb);
    let row = 1;
    if (app.panel) {
      // A prompt (with its own directory) or a message replaces the menu.
      app.panel.draw(fb, row);
      return;
    }
    if (app.helpLevel >= 1) row += drawBox(fb, row, "OPENING MENU", this.menuRows());
    fb.setCursor(0, Math.min(fb.cols - 1, 1 + app.cmd.length), true);
    if (app.directoryOn) {
      row++;
      app.directory.draw(fb, row, fb.rows - row);
    }
  }
}

/** Panel for the status of a long operation ("Indexing ..."). */
function statusPanel(text: string): Panel {
  return {
    height: () => 1,
    draw: (fb, row) => {
      fb.fill(row, 0, fb.cols, 32, 0);
      fb.text(row, 0, text, F_BRIGHT);
    },
  };
}

/**
 * The OpenFile key's action: a file opened from the operating system (a
 * double-click, Open With, a drop on the Dock icon) waits in app.pendingOpen.
 * At the Opening Menu the key goes on to the menu, which opens it at once;
 * while a document is being edited, it opens when that document is done.
 */
export function openFileAction(app: App): () => Promise<boolean> {
  return async () => {
    if (!app.pendingOpen) return false;
    if (app.view instanceof OpeningMenu) return !app.panel;
    if (app.view instanceof Editor) {
      await app.message(`Finish with this document (^KD or ^KQ) and ${app.host.fs.basename(app.pendingOpen)} will open.`, { flush: false });
    }
    return false;
  };
}

/**
 * Run the Opening Menu until the user exits (X, or the editor's ^KX).
 * `startWith` opens a document first (a file named on the command line or
 * opened from the operating system).
 */
export async function openingMenu(app: App, startWith?: () => Promise<boolean>): Promise<void> {
  const view = new OpeningMenu(app);
  const show = () => {
    app.view = view;
    app.cmd = "";
  };
  show();
  if (startWith && (await startWith())) return;
  for (;;) {
    show();
    if (app.pendingOpen) {
      const path = app.pendingOpen;
      app.pendingOpen = null;
      const ed = await files.openDocument(app, false, path);
      if (ed && (await editSession(app, ed)) === "exit") return;
      await app.directory.load(app.logged);
      continue;
    }
    const key = await app.input.next();
    if (key.k === "OpenFile" || key.k === "Tap") continue;
    if (key.k === "PickFile" && key.text) {
      // A file tapped in the directory: open it as a document.
      if (key.text.endsWith("\\")) {
        app.logged = app.host.fs.resolve(app.logged, key.text.slice(0, -1));
        await app.directory.load(app.logged);
        continue;
      }
      app.cmd = "D";
      const ed = await files.openDocument(app, false, key.text).catch(() => null);
      if (ed && (await editSession(app, ed)) === "exit") return;
      await app.directory.load(app.logged);
      continue;
    }
    // Commands are plain letters (upper or lower case). A few also work with
    // Ctrl (^F F turns the directory off and on again); ^J and F1 are help.
    // Not the cursor keys' letters: the arrows, PgUp and PgDn send ^E ^X ^S
    // ^D ^R ^C, and Down must not exit WordStar. ^W and ^Z scroll the directory.
    const ctrl = /^\^[AFJLNOP]$/.test(key.k) && !key.name ? key.k[1] : null;
    const L = ctrl ?? (key.k.length === 1 ? key.k.toUpperCase() : key.k === "F1" ? "J" : key.k);
    app.cmd = ctrl ?? (key.k.length === 1 ? key.k.toUpperCase() : "");
    try {
      switch (key.k === "Esc" ? "Esc" : L) {
        case "D":
        case "N": {
          const ed = await files.openDocument(app, L === "N");
          if (ed && (await editSession(app, ed)) === "exit") return;
          await app.directory.load(app.logged);
          break;
        }
        case "P":
          await printDialog(app, { merge: false });
          break;
        case "M":
          await printDialog(app, { merge: true });
          break;
        case "I":
          await makeIndex(app);
          break;
        case "T":
          await makeToc(app);
          break;
        case "X":
          return;
        case "J":
          await openingHelp(app);
          break;
        case "L":
          await files.changeLogged(app);
          break;
        case "C":
          await files.protectFile(app);
          break;
        case "E":
          await files.renameFile(app);
          break;
        case "O":
          await files.copyFile(app);
          break;
        case "Y":
          await files.deleteFile(app);
          break;
        case "F":
          await toggleDirectory(app);
          break;
        case "R":
          await files.runCommand(app);
          await app.directory.load(app.logged);
          break;
        case "S": {
          const ed = files.speedWrite(app);
          if ((await editSession(app, ed)) === "exit") return;
          await app.directory.load(app.logged);
          break;
        }
        case "A":
          await additional(app);
          break;
        case "W":
          // The settings screen (also F12, and S under A).
          app.cmd = "";
          await app.openSettings();
          await app.directory.load(app.logged);
          break;
        case "?":
          await status(app);
          break;
        case "Esc":
          app.cmd = "";
          await shorthand(app);
          break;
        default:
          if (key.k === "^\\" || key.k === "^U") break;
          if (key.k === "^W") {
            app.directory.scroll = Math.max(0, app.directory.scroll - 1);
            break;
          }
          if (key.k === "^Z") {
            app.directory.scroll++;
            break;
          }
          app.beep();
      }
    } catch (e) {
      if (e instanceof Interrupt) continue;
      await app.message(e instanceof Error ? e.message : String(e));
    }
  }
}

/**
 * A: the Additional menu. WordStar 5 started MailList (L) and TelMerge (T)
 * here; BreckStar has neither, and puts its settings screen (also F12) here
 * in their place.
 */
async function additional(app: App) {
  const rows = ["      {S} settings (BreckStar's WSCHANGE)", "", "      Press the letter of the program, or the {Spacebar} to return."];
  const key = await app.withPanel(new BoxPanel("ADDITIONAL", () => rows), () => app.input.next());
  if (key.k.toUpperCase() !== "S") return;
  app.cmd = "";
  await app.openSettings();
  await app.directory.load(app.logged);
}

/** F: turn the directory display off, or on (asking for a file specification). */
async function toggleDirectory(app: App) {
  if (app.directoryOn) {
    app.directoryOn = false;
    return;
  }
  const r = await app.prompt("File specification for the directory?", {
    initial: app.directory.spec === "*" ? "" : app.directory.spec,
    // The last one is shown; typing replaces it (^F F *.* shows every file again).
    replaceFirst: true,
    recall: "dirspec",
    maxLength: 64,
    before: ["Wildcards are allowed, for example X*.LTR or *.DOC.  Press Enter for all files.", ""],
  });
  if (r.kind === "cancel") return;
  app.directory.spec = r.value.trim() || "*";
  app.directoryOn = true;
  await app.directory.load(app.logged);
}

/** ?: what WordStar shows instead of memory usage and serial number. */
async function status(app: App) {
  const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  const lines = [
    "BreckStar: WordStar Professional Release 5 (reconstruction)",
    `Running ${app.host.kind === "electron" ? "as a desktop application" : "in a web browser"} on ${app.host.os}.`,
  ];
  if (mem) lines.push(`Memory in use: ${Math.round(mem.usedJSHeapSize / 1024)}K`);
  await app.message(lines);
}

function printEnv(app: App): PrintEnv {
  const fs = app.host.fs;
  return {
    readDocument: async (name) => {
      const p = await app.findExisting(app.resolvePath(name));
      if (!p) return null;
      return (await loadDocument(await fs.read(p), p)).lines;
    },
    readData: async (name) => {
      const p = await app.findExisting(app.resolvePath(name));
      if (!p) return null;
      return loadNondocument(await fs.read(p), p).map((l) => l.text);
    },
    ask: async () => null,
    message: () => {},
    isCancelled: () => {
      const k = app.input.peekQueued();
      if (k?.k === "^U") {
        void app.input.next();
        return true;
      }
      return false;
    },
    now: () => new Date(),
  };
}

/** Ask for the document; F10 after the name skips the remaining questions. */
async function askDocument(app: App, question: string): Promise<{ path: string; skip: boolean } | null> {
  for (;;) {
    const r = await app.prompt(question, { recall: "print", file: true, allowEsc: true, maxLength: 64 });
    if (r.kind === "cancel") return null;
    const name = r.value.trim();
    if (!name) {
      if (r.kind === "esc") return null;
      continue;
    }
    rememberAnswer("print", name);
    const p = await app.findExisting(app.resolvePath(name));
    if (!p) {
      await app.message("Can't find that file. It may be misspelled or on a different disk or directory.");
      continue;
    }
    return { path: p, skip: r.kind === "esc" };
  }
}

/** Starting/ending page questions. Returns null on ^U or Esc; F10 keeps the defaults for the rest. */
async function askPages(app: App): Promise<{ startPage?: number; endPage?: number } | null> {
  const out: { startPage?: number; endPage?: number } = {};
  for (const [q, key] of [
    ["Starting page (Enter for the first page)?", "startPage"],
    ["Ending page (Enter for the last page)?", "endPage"],
  ] as const) {
    for (;;) {
      const r = await app.prompt(q, { allowEsc: true, maxLength: 5 });
      if (r.kind === "cancel") return null;
      const v = r.value.trim();
      if (v && !/^\d+$/.test(v)) {
        app.beep();
        continue;
      }
      if (v) out[key] = parseInt(v, 10);
      if (r.kind === "esc") return out;
      break;
    }
  }
  return out;
}

function withExtension(app: App, path: string, ext: string): string {
  const fs = app.host.fs;
  const base = fs.basename(path);
  const dot = base.lastIndexOf(".");
  return fs.join(fs.dirname(path), (dot > 0 ? base.slice(0, dot) : base) + ext);
}

async function writeDocument(app: App, path: string, lines: Line[]) {
  const bytes = await saveDocument(lines, "wordstar", { header: null, blobs: new Map(), highBitWordEnds: app.settings.highBitWordEnds, title: app.host.fs.basename(path) });
  await app.host.fs.write(path, bytes);
}

/** Words in an exclusion file (WSINDEX.XCL or <doc>.XCL), one or more per line. */
async function readExclusions(app: App, path: string, into: Set<string>) {
  const p = await app.findExisting(path);
  if (!p) return;
  try {
    for (const l of loadNondocument(await app.host.fs.read(p), p)) for (const w of l.text.split(/\s+/)) if (w) into.add(w.toLowerCase());
  } catch {
    /* unreadable: ignore */
  }
}

/** I: index a document (writes name.IDX). */
async function makeIndex(app: App) {
  const doc = await askDocument(app, "Document to index?");
  if (!doc) return;
  let everyWord = app.settings.indexEveryWord;
  let pages: { startPage?: number; endPage?: number } = {};
  if (!doc.skip) {
    for (;;) {
      const r = await app.prompt(`Index every word (Y/N)?`, { single: true, allowEsc: true, maxLength: 1 });
      if (r.kind === "cancel") return;
      const v = r.value.trim().toUpperCase();
      if (v === "Y") everyWord = true;
      else if (v === "N") everyWord = false;
      else if (v) {
        app.beep();
        continue;
      }
      if (r.kind === "esc") break;
      const p = await askPages(app);
      if (!p) return;
      pages = p;
      break;
    }
  }
  const exclude = new Set<string>();
  await readExclusions(app, app.host.fs.join(app.logged, "WSINDEX.XCL"), exclude);
  await readExclusions(app, withExtension(app, doc.path, ".XCL"), exclude);
  const out = withExtension(app, doc.path, ".IDX");
  await app.withPanel(statusPanel(`Indexing ${app.displayName(doc.path)}   (^U cancels)`), async () => {
    app.redraw();
    await app.input.pause(1);
    const lines = (await loadDocument(await app.host.fs.read(doc.path), doc.path)).lines;
    const idx = await buildIndex(lines, { everyWord, exclude, ...pages }, printEnv(app));
    await writeDocument(app, out, idx);
  });
  await app.directory.load(app.logged);
}

/** T: table of contents (writes name.TOC, and .TO1-.TO9 for .TC1-.TC9 entries). */
async function makeToc(app: App) {
  const doc = await askDocument(app, "Document for table of contents?");
  if (!doc) return;
  let pages: { startPage?: number; endPage?: number } = {};
  if (!doc.skip) {
    const p = await askPages(app);
    if (!p) return;
    pages = p;
  }
  await app.withPanel(statusPanel(`Generating table of contents for ${escapeRich(app.displayName(doc.path))}   (^U cancels)`), async () => {
    app.redraw();
    await app.input.pause(1);
    const lines = (await loadDocument(await app.host.fs.read(doc.path), doc.path)).lines;
    const tables = await buildToc(lines, pages, printEnv(app));
    for (const [ext, tl] of tables) await writeDocument(app, withExtension(app, doc.path, ext), tl);
  });
  await app.directory.load(app.logged);
}
