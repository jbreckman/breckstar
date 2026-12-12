/**
 * Printing (P / M at the Opening Menu, ^KP and Ctrl-PrtSc while editing):
 * the print questions, the Printing screen, and the output "printers":
 *   SYSTEM  the operating system's print dialog
 *   PDF     a .PDF file beside the document (Electron) / the print dialog (browser)
 *   ASCII   formatted plain text to ASCII.WS (or ASCII>file)
 *   PRVIEW  formatted output to PRVIEW.WS, readable in the editor
 *   XTRACT  formatted text without headers, footers or page breaks to XTRACT.WS
 */
import type { Line } from "../core/doc";
import { unicodeToCp437 } from "../core/cp437";
import { loadDocument, loadNondocument } from "../formats/io";
import { formatDocument } from "../print/formatter";
import { parsePageSelection, startAnswerSkipsEnd } from "../print/pages";
import { pagesToHtml, pagesToText } from "../print/render";
import type { PrintEnv, PrintOptions, PPage } from "../print/types";
import { escapeRich, type App } from "./app";
import { BoxPanel, rememberAnswer, type Panel } from "./ui";

export const PRINTERS = ["SYSTEM", "PDF", "ASCII", "PRVIEW", "XTRACT"];

const PRINTER_HELP: Record<string, string> = {
  SYSTEM: "your computer's printer (print dialog)",
  PDF: "a PDF file beside the document",
  ASCII: "plain text file (ASCII.WS, or ASCII>name)",
  PRVIEW: "formatted text to PRVIEW.WS",
  XTRACT: "text without headers/footers to XTRACT.WS",
};

/** Encode text as CP437 bytes (unrepresentable characters become "?"). */
export function encodeCp437(text: string): Uint8Array {
  const out: number[] = [];
  for (const ch of text) {
    const c = unicodeToCp437(ch);
    out.push(c < 0 ? 0x3f : c);
  }
  return new Uint8Array(out);
}

/** Read and decode a file for printing (always the saved version on disk). */
export async function readForPrint(app: App, path: string): Promise<Line[]> {
  const bytes = await app.host.fs.read(path);
  return (await loadDocument(bytes, path)).lines;
}

/**
 * Ask the print questions and print. `merge` = merge printing (M / ^KP Y).
 * `fileName` pre-fills "Document to print?" (Ctrl-PrtSc). `editing` is the
 * path of the document open in the editor, if any.
 */
export async function printDialog(
  app: App,
  opts: { merge: boolean; fileName?: string; editing?: { path: string; modified: boolean } },
): Promise<void> {
  let name = opts.fileName ?? "";
  let useDefaults = false;
  if (!opts.fileName) {
    for (;;) {
      const r = await app.prompt("Document to print?", { recall: "print", file: true, allowEsc: true, maxLength: 64 });
      if (r.kind === "cancel") return;
      name = r.value.trim();
      useDefaults = r.kind === "esc";
      if (name) break;
      if (r.kind === "esc") return;
    }
  }
  rememberAnswer("print", name);
  const found = await app.findExisting(app.resolvePath(name));
  if (!found) {
    await app.message("Can't find that file. It may be misspelled or on a different disk or directory.");
    return;
  }
  if (opts.editing && opts.editing.path === found && opts.editing.modified) {
    const ok = await app.ask("You are printing the file you have been editing, but modifications have been made since you last saved it. Print it anyway (Y/N)?");
    if (ok !== true) return;
  }

  const po: PrintOptions = {
    copies: 1,
    pauseBetweenPages: false,
    formFeeds: false,
    pages: { ranges: [] },
    nondocument: false,
    merge: opts.merge,
  };
  let printer = app.settings.defaultPrinter;
  if (!useDefaults) {
    const q = async (question: string, recall: string): Promise<string | null | "esc"> => {
      const r = await app.prompt(question, { recall, allowEsc: true, maxLength: 40 });
      if (r.kind === "cancel") return null;
      if (r.kind === "esc") return r.value.trim() ? r.value.trim() : "esc";
      return r.value.trim();
    };
    const yes = (s: string) => /^y/i.test(s);
    const steps: Array<() => Promise<boolean | null>> = [];
    let start = "";
    let end = "";
    steps.push(async () => {
      const a = await q("Number of copies?", "p-copies");
      if (a === null) return null;
      if (a === "esc") return false;
      if (a) po.copies = Math.max(1, Math.min(999, Number(a) || 1));
      return true;
    });
    steps.push(async () => {
      const a = await q("Pause between pages (Y/N)?", "p-pause");
      if (a === null) return null;
      if (a === "esc") return false;
      po.pauseBetweenPages = yes(a);
      return true;
    });
    steps.push(async () => {
      const a = await q("Use form feeds (Y/N)?", "p-ff");
      if (a === null) return null;
      if (a === "esc") return false;
      po.formFeeds = yes(a);
      return true;
    });
    steps.push(async () => {
      const a = await q("Starting page?", "p-start");
      if (a === null) return null;
      if (a === "esc") return false;
      start = a;
      return true;
    });
    steps.push(async () => {
      if (startAnswerSkipsEnd(start)) return true;
      const a = await q("Ending page?", "p-end");
      if (a === null) return null;
      if (a === "esc") return false;
      end = a;
      return true;
    });
    steps.push(async () => {
      const a = await q("Nondocument (Y/N)?", "p-nondoc");
      if (a === null) return null;
      if (a === "esc") return false;
      po.nondocument = yes(a);
      return true;
    });
    steps.push(async () => {
      const list = PRINTERS.map((p) => `  {${p.padEnd(7)}} ${PRINTER_HELP[p]}`);
      for (;;) {
        const r = await app.prompt("Name of printer?", {
          recall: "p-printer",
          allowEsc: true,
          maxLength: 64,
          before: app.helpLevel >= 2 ? [`Press {◄┘} for ${app.settings.defaultPrinter}. To print to a file, type a name like ASCII>LETTER.TXT`, ...list, ""] : [],
        });
        if (r.kind === "cancel") return null;
        const v = r.value.trim();
        if (!v) return true;
        const drv = v.split(">")[0].trim().toUpperCase();
        if (!PRINTERS.includes(drv)) {
          await app.message("Can't use that printer. Incorrect name or not enough memory.");
          continue;
        }
        printer = v;
        return true;
      }
    });
    for (const s of steps) {
      const r = await s();
      if (r === null) return;
      if (r === false) break;
    }
    po.pages = parsePageSelection(start, end);
  }
  await runPrint(app, found, po, printer);
}

/** The Printing screen shown while a print job runs (messages from .DM/.CS appear under it). */
class PrintingPanel implements Panel {
  messages: string[] = [];
  status = "";
  height() {
    return 5 + Math.min(this.messages.length, 6) + 1;
  }
  draw(fb: import("../screen/framebuffer").Framebuffer, row: number) {
    const box = new BoxPanel("PRINTING", () => [
      "    {P} pause                                    {^U} cancel printing",
      "    {C} continue after pausing                    {F} print at full speed",
      "    {B} print from background",
    ]);
    box.draw(fb, row);
    let r = row + box.height();
    fb.fill(r, 0, fb.cols, 32, 0);
    fb.text(r++, 0, this.status);
    for (const m of this.messages.slice(-6)) {
      fb.fill(r, 0, fb.cols, 32, 0);
      fb.text(r++, 0, m.slice(0, fb.cols));
    }
  }
}

async function runPrint(app: App, path: string, po: PrintOptions, printerSpec: string) {
  const fs = app.host.fs;
  const [drvRaw, target] = printerSpec.split(">").map((s) => s.trim());
  const driver = drvRaw.toUpperCase();
  const panel = new PrintingPanel();
  let cancelled = false;
  const env: PrintEnv = {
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
    ask: async (prompt) => {
      const r = await app.prompt(prompt, { maxLength: 80 });
      if (r.kind === "cancel") {
        cancelled = true;
        return null;
      }
      return r.value;
    },
    message: (text, clear) => {
      if (clear) panel.messages = [];
      panel.messages.push(text);
    },
    isCancelled: () => {
      const k = app.input.peekQueued();
      if (k?.k === "^U") {
        void app.input.next();
        cancelled = true;
      }
      return cancelled;
    },
    now: () => new Date(),
  };
  await app.withPanel(panel, async () => {
    const lines = po.nondocument ? loadNondocument(await fs.read(path), path) : await readForPrint(app, path);
    panel.status = `Printing ${app.displayName(path)}`;
    await app.input.pause(1);
    let pages: PPage[];
    try {
      pages = await formatDocument(lines, po, env);
    } catch (e) {
      await app.message(`Can't print: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (cancelled) return;
    const title = fs.basename(path);
    const dir = fs.dirname(path);
    const outFile = (def: string) => fs.resolve(app.logged, target || def);
    try {
      switch (driver) {
        case "SYSTEM":
          await app.host.print({ html: pagesToHtml(pages, { title }), mode: "system" });
          break;
        case "PDF": {
          const base = title.replace(/\.[^.]*$/, "");
          const pdfPath = target ? fs.resolve(app.logged, target) : fs.join(dir, base + ".PDF");
          await app.host.print({ html: pagesToHtml(pages, { title }), mode: "pdf", pdfPath });
          break;
        }
        case "ASCII":
          await writeChecked(app, outFile("ASCII.WS"), encodeCp437(pagesToText(pages, { formFeeds: po.formFeeds })));
          break;
        case "PRVIEW": {
          const text = ".PL " + (pages[0]?.lines.length ?? 66) + "\r\n" + pagesToText(pages, { formFeeds: false });
          await writeChecked(app, outFile("PRVIEW.WS"), encodeCp437(text));
          break;
        }
        case "XTRACT": {
          const text = pagesToText(stripPages(pages), { formFeeds: false });
          await writeChecked(app, outFile("XTRACT.WS"), encodeCp437(text));
          break;
        }
      }
    } catch (e) {
      await app.message(`Can't create output file. ${e instanceof Error ? escapeRich(e.message) : ""}`);
      return;
    }
    await app.directory.load(app.logged);
  });
}

/** Body text only: drop the blank margin/header/footer lines at the top and bottom of each page. */
function stripPages(pages: PPage[]): PPage[] {
  return pages.map((p) => {
    const nonEmpty = p.lines.map((l) => l.cells.some((c) => c.ch.trim() !== ""));
    let a = 0;
    let b = p.lines.length;
    while (a < b && !nonEmpty[a]) a++;
    while (b > a && !nonEmpty[b - 1]) b--;
    return { ...p, lines: p.lines.slice(a, b) };
  });
}

/** Print-to-disk files are overwritten each time (as WordStar does). */
async function writeChecked(app: App, path: string, data: Uint8Array) {
  await app.host.fs.write(path, data);
}
