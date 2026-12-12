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
import { decodeEmbedded, type Embedded } from "../core/notes";
import { unicodeToCp437 } from "../core/cp437";
import { loadDocument, loadNondocument } from "../formats/io";
import { formatDocument } from "../print/formatter";

import { pagesToHtml, pagesToText } from "../print/render";
import type { PageSelection, PrintEnv, PrintOptions, PPage } from "../print/types";
import { escapeRich, type App } from "./app";
import { BoxPanel, recalled, rememberAnswer, type Panel } from "./ui";
import { DialogBox, runDialog, type DialogItem } from "./dialog";
import { showHelp } from "./help";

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
  return (await readForPrintWithNotes(app, path)).lines;
}

/** The saved document and its WordStar 5 notes and paragraph numbers. */
export async function readForPrintWithNotes(app: App, path: string): Promise<{ lines: Line[]; embedded: Map<string, Embedded> }> {
  const bytes = await app.host.fs.read(path);
  const loaded = await loadDocument(bytes, path);
  const embedded = new Map<string, Embedded>();
  for (const [ch, b] of loaded.blobs) {
    const e = decodeEmbedded(b);
    if (e) embedded.set(ch, e);
  }
  return { lines: loaded.lines, embedded };
}

/**
 * The Print dialog box of Release 5 (Training Guide p. 15; Reference
 * p. 194-198), then print. `merge` = merge printing (M / ^KPM).
 * `fileName` fills in the file (Ctrl-PrtSc). `editing` is the document open
 * in the editor, if any.
 */
export async function printDialog(
  app: App,
  opts: { merge: boolean; fileName?: string; editing?: { path: string; modified: boolean } },
): Promise<void> {
  const box = printBox(app, opts.merge, opts.fileName ?? recalled("print") ?? "");
  let answers: Record<string, string> | null;
  let found: string | null = null;
  for (;;) {
    answers = await runDialog(app, box, () => printHelp(app));
    if (!answers) return;
    const name = answers.file.trim();
    if (!name) {
      app.beep();
      box.fields.forEach((f) => (f.active = false));
      box.active = 0;
      box.fields[0].active = true;
      continue;
    }
    rememberAnswer("print", name);
    found = await app.findExisting(app.resolvePath(name));
    if (found) break;
    await app.message("Can't find that file. It may be misspelled or on a different disk or directory.");
  }
  const printer = answers.printer.trim().toUpperCase() || app.settings.defaultPrinter;
  if (!PRINTERS.includes(printer)) {
    await app.message("Incorrect printer name or not enough memory.");
    return;
  }
  if (opts.editing && opts.editing.path === found && opts.editing.modified) {
    const ok = await app.ask("You are printing the file you have been editing, but modifications have been made since you last saved it. Print it anyway (Y/N)?");
    if (ok !== true) return;
  }
  const sel = parsePageList(answers.pages);
  if (!sel) {
    await app.message("Invalid expression.");
    return;
  }
  const aeo = answers.aeo.toUpperCase();
  if (aeo === "E") sel.parity = "even";
  else if (aeo === "O") sel.parity = "odd";
  const po: PrintOptions = {
    copies: Math.max(1, Math.min(999, Number(answers.copies) || 1)),
    pauseBetweenPages: answers.pause.toUpperCase() === "Y",
    formFeeds: answers.formfeeds.toUpperCase() === "Y",
    pages: sel,
    nondocument: answers.nondoc.toUpperCase() === "Y",
    merge: opts.merge,
  };
  const redirect = answers.redirect.trim();
  for (const [k, v] of Object.entries(answers)) if (k !== "file") rememberAnswer("p-" + k, v);
  await runPrint(app, found, po, redirect ? `${printer}>${redirect}` : printer);
}

/** The Print dialog's fields, at the columns measured on the manual's figure. */
export function printBox(app: App, merge: boolean, file: string): DialogBox {
  // Each print starts from the defaults; ^R in a field repeats the answer given last time.
  const pages = "A";
  const aeo = "A";
  const printer = app.settings.defaultPrinter;
  const redirect = "";
  const items: DialogItem[] = [
    { id: "file", label: "File", at: [0, 2], show: [0, 8], current: file, field: [1, 8, 70], value: file, directory: true, recall: "print" },
    { id: "pages", label: "Page numbers", at: [3, 2], show: [3, 16], current: /^a/i.test(pages) || !pages ? "All" : pages, field: [3, 23, 26], value: pages, recall: "p-pages" },
    { id: "aeo", label: "All/even/odd pages", at: [4, 2], show: [4, 23], current: { A: "All", E: "Even", O: "Odd" }[aeo] ?? "All", field: [4, 30, 1], value: aeo, letters: "AEO", recall: "p-aeo" },
    {
      id: "printer",
      label: "Printer name",
      at: [5, 2],
      show: [5, 23],
      field: [5, 30, 8],
      value: printer,
      recall: "p-printer",
      below: () => [
        "{PRINTERS}  Type a printer name.",
        ...PRINTERS.map((p) => `  {${p.padEnd(8)}} ${PRINTER_HELP[p]}`),
      ],
    },
    { id: "redirect", label: "Redirect output to", at: [7, 2], show: [7, 23], current: redirect || "(none)", field: [8, 23, 55], value: redirect, recall: "p-redirect" },
    { id: "pause", label: "Pause between pages", at: [3, 51], show: [3, 71], field: [3, 75, 1], value: "N", letters: "YN", recall: "p-pause" },
    { id: "formfeeds", label: "Use form feeds", at: [4, 51], show: [4, 71], field: [4, 75, 1], value: "N", letters: "YN", recall: "p-formfeeds" },
    { id: "nondoc", label: "Nondocument", at: [5, 51], show: [5, 71], field: [5, 75, 1], value: "N", letters: "YN", recall: "p-nondoc" },
    { id: "copies", label: "Number of copies", at: [6, 51], show: [6, 71], field: [6, 75, 3], value: "1", digits: true, recall: "p-copies" },
  ];
  const box = new DialogBox(merge ? "MERGE PRINT" : "PRINT", 10, items);
  box.notes.push([9, 2, "Press {F1} for help."]);
  return box;
}

/**
 * "All", or pages and ranges: 1-3,5,7 (a range may be open: 4- is page 4
 * to the end). Null if it can't be read.
 */
export function parsePageList(text: string): PageSelection | null {
  const s = text.trim().toUpperCase().replace(/\s+/g, "");
  const sel: PageSelection = { ranges: [] };
  if (!s || /^A(LL)?$/.test(s)) return sel;
  for (const item of s.split(",")) {
    if (!item) continue;
    const m = /^(\d*)-(\d*)$/.exec(item);
    if (m && (m[1] || m[2])) {
      const a = m[1] ? Number(m[1]) : 1;
      const b = m[2] ? Number(m[2]) : Infinity;
      sel.ranges.push([Math.min(a, b), Math.max(a, b)]);
    } else if (/^\d+$/.test(item)) sel.ranges.push([Number(item), Number(item)]);
    else return null;
  }
  return sel;
}

async function printHelp(app: App) {
  await showHelp(app, [
    "{PRINT}",
    "",
    "Move from one answer to the next with {Tab} or {Enter} (back with",
    "{Shift-Tab} or {^E}), type the answers you want to change, then press",
    "{F10} or {^K} to print. {Enter} on the last answer prints too.",
    "Press {^U}, {F2} or {Esc} to cancel.",
    "",
    "{File}                the document to print. Press {^X} to choose one",
    "                    from the directory.",
    "{Page numbers}        {A} for all pages, or pages and ranges: {1-3,5,7}",
    "{All/even/odd pages}  {A}, {E} or {O}",
    "{Printer name}        SYSTEM, PDF, ASCII, PRVIEW or XTRACT",
    "{Redirect output to}  a file name for the printout (the PDF file, or",
    "                    the text for ASCII, PRVIEW and XTRACT; these go to",
    "                    ASCII.WS, PRVIEW.WS or XTRACT.WS if you give none)",
    "{Nondocument}         {Y} prints dot commands as text",
  ]);
}

/** The Printing screen shown while a print job runs (messages from .DM/.CS appear under it). */
class PrintingPanel implements Panel {
  messages: string[] = [];
  status = "";
  height() {
    return 5 + Math.min(this.messages.length, 6) + 1;
  }
  draw(fb: import("../screen/framebuffer").Framebuffer, row: number) {
    // Key letters at columns 7 and 48/49, as on the manual's figure (p. 196).
    const at = (...parts: Array<[number, string, string]>) => {
      let out = "";
      let col = 1;
      for (const [c, k, t] of parts) {
        out += " ".repeat(Math.max(0, c - col)) + `{${k}} ${t}`;
        col = c + k.length + 1 + t.length;
      }
      return out;
    };
    const box = new BoxPanel("PRINTING", () => [
      at([7, "P", "pause"], [48, "^U", "cancel printing"]),
      at([7, "C", "continue after pausing"], [49, "F", "print at full speed"]),
      at([7, "B", "print from background"]),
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
    const doc = po.nondocument ? { lines: loadNondocument(await fs.read(path), path), embedded: new Map<string, Embedded>() } : await readForPrintWithNotes(app, path);
    const lines = doc.lines;
    panel.status = `Printing ${app.displayName(path)}`;
    await app.input.pause(1);
    let pages: PPage[];
    try {
      pages = await formatDocument(lines, po, env, doc.embedded);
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
