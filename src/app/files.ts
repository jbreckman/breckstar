/**
 * File commands: opening and saving documents (.BAK backups), ^KR ^KW, copy,
 * rename, delete, protect, logged drive/directory, run a command, the
 * clipboard, and printing from the editor.
 */
import { reloadFdx } from "../formats/fdx-source";
import { Line, SEP_HARD, SEP_SOFT, SOFT_SPACE, splitFlat } from "../core/doc";
import { asciiFold } from "../core/rich";
import { isRepresentable } from "../core/cp437";
import { kindForName, loadDocument, loadNondocument, saveDocument, saveNondocument, type FileKind } from "../formats/io";
import { errorCode } from "../platform/errors";
import { escapeRich, wrapText, type App } from "./app";
import { Editor } from "./editor";
import { printDialog } from "./printing";
import { commitNote } from "./notes";
import { Field, rememberAnswer, TextPanel, type Panel } from "./ui";
import { F_BRIGHT, F_REVERSE, type Framebuffer } from "../screen/framebuffer";

const OPEN_HELP = [
  "Type the name of the document to create or change.",
  "Include drive and directory if they are different from current.",
  "",
  "The directory, if on, displays the names of existing files you may",
  "change. To create a new document, type a new name and press Enter.",
  "",
];

/** Ask for a file name; returns the resolved path, or null if cancelled. */
export async function askFile(app: App, question: string, before: string[] = [], recall?: string): Promise<{ path: string; typed: string } | null> {
  for (;;) {
    const r = await app.prompt(question, { file: true, recall, before, maxLength: 64 });
    if (r.kind !== "ok") return null;
    const typed = r.value.trim();
    if (!typed) return null;
    if (/[<>|"*?]/.test(typed.replace(/^[A-Za-z]:/, ""))) {
      await app.message("That filename contains invalid characters.");
      continue;
    }
    const path = app.resolvePath(typed);
    // A directory picked or typed: log into it and ask again.
    const st = await app.host.fs.stat(path).catch(() => null);
    if (st?.isDir) {
      app.logged = path;
      await app.directory.load(path);
      continue;
    }
    return { path, typed };
  }
}

/** D / N at the Opening Menu. Returns the editor, or null. */
export async function openDocument(app: App, nondoc: boolean, presetName?: string): Promise<Editor | null> {
  const fs = app.host.fs;
  for (;;) {
    let picked: { path: string; typed: string } | null;
    if (presetName) {
      picked = { path: app.resolvePath(presetName), typed: presetName };
      presetName = undefined;
    } else picked = await askFile(app, "Document to open?", OPEN_HELP, "open");
    if (!picked) return null;
    let path = (await app.findExisting(picked.path)) ?? picked.path;
    const exists = !!(await fs.stat(path).catch(() => null));
    const base = fs.basename(path).toUpperCase();
    if (/\.\$[A-Z]\$$/.test(base)) {
      await app.message("Can't edit temporary files (files with $ in name extension).");
      continue;
    }
    rememberAnswer("open", picked.typed);
    rememberAnswer("print", picked.typed);
    if (!exists) {
      if (app.helpLevel >= 2) {
        const a = await app.ask("Can't find that file. Create a new one (Y/N)?");
        if (a === null) return null;
        if (!a) continue;
      }
      path = picked.path;
      const kind = nondoc ? "nondoc" : kindForName(path);
      return new Editor(app, path, [{ text: "", end: "eof" }], nondoc, kind, null, new Map(), false);
    }
    try {
      const st = await fs.stat(path);
      const bytes = await fs.read(path);
      const isBak = base.endsWith(".BAK");
      const prot = !!st?.readonly || isBak;
      if (nondoc) {
        return new Editor(app, path, loadNondocument(bytes, path), true, "nondoc", null, new Map(), prot);
      }
      const loaded = await loadDocument(bytes, path);
      const ed = new Editor(app, path, loaded.lines, false, loaded.kind, loaded.header, loaded.blobs, prot, loaded.fdx ?? null);
      if (loaded.warning) {
        app.view = ed;
        await app.message(loaded.warning);
      }
      return ed;
    } catch (e) {
      await app.message(e instanceof Error ? e.message : "Can't find that file. It may be misspelled or on a different disk or directory.");
    }
  }
}

/** Backup name: the extension is replaced with .BAK (a name without one gets .BAK added). */
export function backupName(app: App, path: string): string {
  const fs = app.host.fs;
  const base = fs.basename(path);
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return fs.join(fs.dirname(path), stem + ".BAK");
}

export async function encodeEditor(ed: Editor, lines: Line[] = ed.doc.lines): Promise<Uint8Array> {
  if (ed.nondoc) return saveNondocument(lines);
  ed.syncEmbedded();
  const data = await saveDocument(lines, ed.kind, {
    header: ed.header,
    blobs: ed.blobs,
    highBitWordEnds: ed.app.settings.highBitWordEnds,
    title: ed.app.host.fs.basename(ed.path),
    fdx: ed.fdx,
  });
  // The saved file becomes the original the next save is compared with.
  if (ed.kind === "fdx" && ed.fdx) ed.fdx = reloadFdx(data, lines) ?? ed.fdx;
  return data;
}

/** S at the Opening Menu: Speed Write, a new document named when it is saved. */
export function speedWrite(app: App): Editor {
  return new Editor(app, "", [{ text: "", end: "eof" }], false, "wordstar", null, new Map(), false);
}

/** The kinds of file a document can be saved as, in the order Tab steps through them. */
export const SAVE_TYPES: { kind: FileKind; name: string; ext: string }[] = [
  { kind: "wordstar", name: "WordStar", ext: "WS" },
  { kind: "text", name: "Text", ext: "TXT" },
  { kind: "docx", name: "Word", ext: "DOCX" },
  { kind: "rtf", name: "RTF", ext: "RTF" },
  { kind: "html", name: "HTML", ext: "HTML" },
  { kind: "fdx", name: "Final Draft", ext: "FDX" },
];

/** The extension of a typed name ("" if none). */
function extOf(name: string): string {
  const base = name.replace(/^.*[\\/:]/, "");
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1) : "";
}

/**
 * The name with the extension for `kind`: a known extension (or a WordStar
 * one, such as .DOC) is replaced, a name without one gets one, and the case
 * follows the name's. Choosing WordStar leaves a name with no extension alone.
 */
export function withTypeExt(name: string, kind: FileKind): string {
  const t = SAVE_TYPES.find((x) => x.kind === kind);
  const trimmed = name.trimEnd();
  if (!t || !trimmed) return name;
  const ext = extOf(trimmed);
  if (ext && kindForName(trimmed) === kind) return trimmed;
  if (!ext && kind === "wordstar") return trimmed;
  const stem = ext ? trimmed.slice(0, trimmed.length - ext.length - 1) : trimmed;
  // The case of the old extension, or else lower case if the name has any lower-case letters.
  const lower = ext ? ext === ext.toLowerCase() && /[a-z]/.test(ext) : /[a-z]/.test(stem.replace(/^.*[\\/:]/, ""));
  return stem + "." + (lower ? t.ext.toLowerCase() : t.ext);
}

/**
 * Ask for the name to save a document under, with a line of file types
 * under it: Tab (Shift-Tab back) or a tap picks the type, and the name's
 * extension changes to match; typing an extension picks its type. A name
 * given without an extension gets the chosen type's. Returns null if cancelled.
 */
async function askSaveName(app: App, kind: FileKind): Promise<{ path: string; typed: string } | null> {
  const field = new Field("");
  let chosen: FileKind = SAVE_TYPES.some((t) => t.kind === kind) ? kind : "wordstar";
  const current = () => (extOf(field.value.trim()) ? kindForName(field.value.trim()) : chosen);
  const types: Panel = {
    height: () => 1,
    draw(fb: Framebuffer, row: number) {
      fb.fill(row, 0, fb.cols, 32, 0);
      let c = fb.text(row, 0, "Type:", F_BRIGHT) + 2;
      const cur = current();
      for (const t of SAVE_TYPES) {
        const label = ` ${t.name} `;
        fb.text(row, c, label, t.kind === cur ? F_REVERSE : 0);
        fb.setHot(row, c, label.length, "key:SaveType:" + t.kind);
        c += label.length + 1;
      }
      fb.rich(row, c + 2, "({Tab} changes it)", 0, F_BRIGHT);
    },
  };
  const step = (d: number) => {
    const i = SAVE_TYPES.findIndex((t) => t.kind === current());
    return SAVE_TYPES[(i + d + SAVE_TYPES.length) % SAVE_TYPES.length].kind;
  };
  for (;;) {
    const r = await app.prompt("Name of file to save as?", {
      file: true,
      recall: "open",
      maxLength: 64,
      field,
      after: types,
      exitKeys: ["^I", "S-Tab", ...SAVE_TYPES.map((t) => "SaveType:" + t.kind)],
    });
    if (r.kind === "key") {
      chosen = r.key === "^I" ? step(1) : r.key === "S-Tab" ? step(-1) : (r.key.slice(9) as FileKind);
      field.value = withTypeExt(field.value, chosen);
      field.cursor = field.value.length;
      continue;
    }
    if (r.kind !== "ok") return null;
    let typed = r.value.trim();
    if (!typed) return null;
    if (!extOf(typed) && chosen !== "wordstar") typed = withTypeExt(typed, chosen);
    if (/[<>|"*?]/.test(typed.replace(/^[A-Za-z]:/, ""))) {
      await app.message("That filename contains invalid characters.");
      continue;
    }
    const path = app.resolvePath(typed);
    const st = await app.host.fs.stat(path).catch(() => null);
    if (st?.isDir) {
      app.logged = path;
      await app.directory.load(path);
      field.value = "";
      field.cursor = 0;
      continue;
    }
    return { path, typed };
  }
}

/**
 * Ask for the name to save the document under (a Speed Write document's
 * first save, or ^KT). The wording is a reconstruction: the Release 5 manual
 * doesn't show this prompt. Documents also get a choice of file type.
 * Returns false if cancelled.
 */
async function nameDocument(ed: Editor): Promise<boolean> {
  const app = ed.app;
  for (;;) {
    const picked = ed.nondoc ? await askFile(app, "Name of file to save as?", [], "open") : await askSaveName(app, ed.kind);
    if (!picked) return false;
    if (/\.\$[A-Z]\$$/i.test(picked.path)) {
      await app.message("Can't edit temporary files (files with $ in name extension).");
      continue;
    }
    if (picked.path !== ed.path) {
      const ok = await confirmOverwrite(app, picked.path);
      if (ok === null) return false;
      if (!ok) continue;
    }
    ed.path = picked.path;
    if (!ed.nondoc) {
      ed.kind = kindForName(picked.path);
      if (ed.kind !== "fdx") ed.fdx = null;
    }
    ed.protectedFile = false;
    rememberAnswer("open", picked.typed);
    return true;
  }
}

/** ^KT: save under a new name and return to the Opening Menu; the original file is unchanged. */
export async function saveAs(ed: Editor): Promise<boolean> {
  if (ed.noteHost) return save(ed);
  if (!(await nameDocument(ed))) return false;
  ed.doc.modified = true;
  return save(ed);
}

/** Save the document (^KS ^KD ^KX). Returns false if it could not be saved. */
export async function save(ed: Editor): Promise<boolean> {
  const app = ed.app;
  // A note's window: the note goes back into its document (saved with it).
  if (ed.noteHost) {
    commitNote(ed);
    return true;
  }
  const fs = app.host.fs;
  if (!ed.path && !(await nameDocument(ed))) return false;
  if (ed.protectedFile) {
    if (!ed.doc.modified) return true;
    await app.message("That document is protected.");
    return false;
  }
  ed.waiting = true;
  app.redraw();
  await new Promise((r) => setTimeout(r, 0));
  try {
    const data = await encodeEditor(ed);
    const st = await fs.stat(ed.path).catch(() => null);
    if (st?.readonly) {
      await app.message("That document is protected.");
      return false;
    }
    if (st && app.settings.backups) {
      const bak = backupName(app, ed.path);
      if (bak !== ed.path) {
        try {
          const bst = await fs.stat(bak).catch(() => null);
          if (bst && !bst.readonly) await fs.remove(bak);
          if (!bst || !bst.readonly) await fs.copy(ed.path, bak);
        } catch {
          /* a backup that can't be made doesn't stop the save */
        }
      }
    }
    await fs.write(ed.path, data);
    ed.doc.modified = false;
    await app.directory.load(app.logged);
    return true;
  } catch (e) {
    const code = errorCode(e);
    await app.message(
      code === "EACCES" || code === "EPERM"
        ? "That document is protected."
        : `Can't continue--disk full or disk error. If full, use ^KJ to erase files to make room. (${escapeRich(e instanceof Error ? e.message : String(e))})`,
    );
    return false;
  } finally {
    ed.waiting = false;
  }
}

/** Ask before replacing an existing file. Returns false to ask for another name. */
async function confirmOverwrite(app: App, path: string): Promise<boolean | null> {
  const st = await app.host.fs.stat(path).catch(() => null);
  if (!st) return true;
  return app.ask("That file already exists. Overwrite (Y/N)?");
}

/** Lines of the marked block (regular or column). */
function blockLines(ed: Editor): Line[] {
  if (ed.columnMode) {
    const rows: Line[] = [];
    const x0 = ed.displayColOf(ed.blockB);
    const x1 = ed.displayColOf(ed.blockK);
    for (let l = ed.blockB.line; l <= ed.blockK.line; l++) {
      if (!ed.nondoc && ed.doc.text(l).startsWith(".")) continue;
      const a = ed.colAtDisplay(l, x0);
      const b = ed.colAtDisplay(l, x1);
      rows.push({ text: ed.doc.text(l).slice(a, Math.max(a, b)), end: "hard" });
    }
    rows.push({ text: "", end: "eof" });
    return rows;
  }
  const { texts, ends } = splitFlat(ed.blockText());
  return texts.map((t, i) => ({ text: t, end: i < ends.length ? ends[i] : "eof" }));
}

/** ^KW: write the block to a file. */
export async function writeBlock(ed: Editor) {
  const app = ed.app;
  for (;;) {
    const f = await askFile(app, "Write block to which file?", ["Type the name of the file to write the marked block to.", ""], "write");
    if (!f) return;
    // Release 5: an existing file can be replaced or added to.
    let append = false;
    if (await app.host.fs.stat(f.path).catch(() => null)) {
      const r = await app.prompt("File already exists. Overwrite (Y/N) or append (A)?", { single: true, maxLength: 1 });
      if (r.kind !== "ok") return;
      const a = r.value.toUpperCase();
      if (a === "N") continue;
      if (a !== "Y" && a !== "A") return;
      append = a === "A";
    }
    try {
      let lines = blockLines(ed);
      if (append) {
        const old = await app.host.fs.read(f.path);
        const before = ed.nondoc ? loadNondocument(old, f.path) : (await loadDocument(old, f.path)).lines;
        const keep = before.filter((l, i) => !(i === before.length - 1 && l.end === "eof" && l.text === ""));
        if (keep.length) keep[keep.length - 1] = { ...keep[keep.length - 1], end: "hard" };
        lines = [...keep, ...lines];
      }
      const data = ed.nondoc
        ? saveNondocument(lines)
        : await saveDocument(lines, kindForName(f.path), { header: null, blobs: ed.blobs, highBitWordEnds: app.settings.highBitWordEnds, title: app.host.fs.basename(f.path) });
      await app.host.fs.write(f.path, data);
      await app.directory.load(app.logged);
    } catch {
      await app.message("Can't create a file. The disk may be full, or there was a disk write error.");
    }
    return;
  }
}

/** ^KR: insert a file at the cursor; it becomes the marked block. */
export async function readFile(ed: Editor) {
  const app = ed.app;
  if (await ed.refuseIfProtected()) return;
  const f = await askFile(app, "Document to insert?", ["Type the name of the file to insert at the cursor.", ""], "read");
  if (!f) return;
  const path = await app.findExisting(f.path);
  if (!path) {
    await app.message("Can't find that file. It may be misspelled or on a different disk or directory.");
    return;
  }
  let lines: Line[];
  try {
    const bytes = await app.host.fs.read(path);
    lines = ed.nondoc ? loadNondocument(bytes, path) : (await loadDocument(bytes, path)).lines;
  } catch (e) {
    await app.message(e instanceof Error ? e.message : "Can't read that file.");
    return;
  }
  // Drop the empty last line of a file that ends with a return.
  if (lines.length > 1 && lines[lines.length - 1].text === "") lines = lines.slice(0, -1).map((l, i, a) => (i === a.length - 1 ? { ...l, end: "hard" } : l));
  const flat = lines.map((l, i) => l.text + (i < lines.length - 1 || l.end !== "eof" ? (l.end === "soft" ? SEP_SOFT : SEP_HARD) : "")).join("");
  const at = { ...ed.cursor };
  const end = ed.doc.insert(at, flat);
  ed.blockB.setTo(at);
  ed.blockK.setTo(end);
  ed.blockHidden = false;
  ed.cursor = at;
}

/** O / ^KO: copy a file. */
export async function copyFile(app: App, ed?: Editor) {
  void ed;
  const from = await askFile(app, "Name of file to copy from?", [], "copy-from");
  if (!from) return;
  const src = await app.findExisting(from.path);
  if (!src) return void (await app.message("Can't find that file. It may be misspelled or on a different disk or directory."));
  for (;;) {
    const to = await askFile(app, "Name of file to copy to?", [], "copy-to");
    if (!to) return;
    const ok = await confirmOverwrite(app, to.path);
    if (ok === null) return;
    if (!ok) continue;
    try {
      const st = await app.host.fs.stat(to.path).catch(() => null);
      if (st) await app.host.fs.remove(to.path);
      await app.host.fs.copy(src, to.path);
    } catch (e) {
      await app.message(errorCode(e) === "EACCES" ? "That document is protected." : "Can't create a file. The disk may be full, or there was a disk write error.");
    }
    await app.directory.load(app.logged);
    return;
  }
}

/** E / ^KE: rename a file. */
export async function renameFile(app: App, ed?: Editor) {
  const from = await askFile(app, "Name of file to rename?", [], "rename-from");
  if (!from) return;
  const src = await app.findExisting(from.path);
  if (!src) return void (await app.message("Can't find that file. It may be misspelled or on a different disk or directory."));
  if (ed && src === ed.path) return void (await app.message("Cannot rename document being edited."));
  const to = await askFile(app, "New name?", [], "rename-to");
  if (!to) return;
  if (await app.host.fs.stat(to.path).catch(() => null)) {
    if (app.host.fs.caseSensitive || to.path.toUpperCase() !== src.toUpperCase()) {
      return void (await app.message("Can't rename that file. The name you chose is already in use."));
    }
  }
  try {
    await app.host.fs.rename(src, to.path);
  } catch (e) {
    await app.message(errorCode(e) === "EACCES" ? "That document is protected." : "File won't rename.");
  }
  await app.directory.load(app.logged);
}

/** Y / ^KJ: delete a file (wildcards allowed). */
export async function deleteFile(app: App, ed?: Editor) {
  const r = await app.prompt("Name of file to delete?", { file: true, recall: "delete", maxLength: 64 });
  if (r.kind !== "ok" || !r.value.trim()) return;
  const typed = r.value.trim();
  const fs = app.host.fs;
  let targets: string[] = [];
  if (/[*?]/.test(typed)) {
    const full = app.resolvePath(typed);
    const dir = fs.dirname(full);
    const pat = new RegExp("^" + fs.basename(full).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");
    try {
      targets = (await fs.list(dir)).filter((e) => !e.isDir && pat.test(e.name)).map((e) => fs.join(dir, e.name));
    } catch {
      return void (await app.message("Can't find that directory path. It may be misspelled, incomplete, or doesn't exist."));
    }
    if (!targets.length) return void (await app.message("Can't delete that file. It may be misspelled or on a different drive or directory."));
    const ok = await app.ask(`Delete ${targets.length} file${targets.length === 1 ? "" : "s"} matching ${typed} (Y/N)?`);
    if (ok !== true) return;
  } else {
    const p = await app.findExisting(app.resolvePath(typed));
    if (!p) return void (await app.message("Can't delete that file. It may be misspelled or on a different drive or directory."));
    targets = [p];
  }
  for (const t of targets) {
    if (ed && t === ed.path) {
      await app.message("Can't delete the file being edited.");
      continue;
    }
    const st = await fs.stat(t).catch(() => null);
    if (st?.readonly) {
      await app.message("That document is protected.");
      continue;
    }
    try {
      await fs.remove(t);
    } catch {
      await app.message("Can't delete that file. Operating system error.");
    }
  }
  await app.directory.load(app.logged);
}

/** C at the Opening Menu: protect or unprotect a file. */
export async function protectFile(app: App) {
  const f = await askFile(app, "Name of file to protect or unprotect?", [], "protect");
  if (!f) return;
  const p = await app.findExisting(f.path);
  if (!p) return void (await app.message("Can't find that file. It may be misspelled or on a different disk or directory."));
  const st = await app.host.fs.stat(p);
  const name = app.displayName(p);
  const a = await app.ask(st?.readonly ? `${name} is protected. Unprotect it (Y/N)?` : `${name} is not protected. Protect it (Y/N)?`);
  if (a !== true) return;
  try {
    await app.host.fs.setReadonly(p, !st?.readonly);
  } catch {
    await app.message("Can't change the protection of that file.");
  }
  await app.directory.load(app.logged);
}

/** L / ^KL: change the logged drive/directory. */
export async function changeLogged(app: App) {
  const fs = app.host.fs;
  const drives = await fs.drives().catch(() => [] as string[]);
  const isDos = fs.sep === "\\";
  const before = [
    "The logged disk drive is where WordStar will get a document if you",
    "do not specify a drive letter as you enter a document name.",
    "",
    `The logged ${isDos ? "disk drive" : "directory"} is currently:  {${escapeRich(app.logged)}}`,
    "",
    "You may also specify a directory path name. For example, if you",
    isDos ? "wanted to log onto the directory TESTDIR on drive C, you would" : "wanted to log onto the directory TESTDIR in your home folder, you would",
    isDos ? "type C:\\TESTDIR here." : "type ~/TESTDIR here.  (.. moves up one level; / is the top.)",
    "",
  ];
  if (drives.length) before.push(`Legal drives are:  ${drives.map((d) => d.replace(/[:\\/]+$/, "")).join(" ")}`, "");
  for (;;) {
    const r = await app.prompt(isDos ? "What would you like the new logged drive to be?" : "What would you like the new logged directory to be?", {
      file: true,
      recall: "logged",
      before,
      maxLength: 64,
    });
    if (r.kind !== "ok" || !r.value.trim()) return;
    const path = app.resolvePath(r.value.trim().replace(/[\\/]$/, "") || r.value.trim());
    const st = await fs.stat(path).catch(() => null);
    if (!st || !st.isDir) {
      await app.message("Can't find that directory path. It may be misspelled, incomplete, or doesn't exist.");
      continue;
    }
    app.logged = path;
    await app.directory.load(path);
    return;
  }
}

/** R / ^KF: run an operating system command. */
export async function runCommand(app: App) {
  const run = app.host.runCommand;
  if (!run) {
    await app.message("Running operating system commands is not available when WordStar runs in a web browser.");
    return;
  }
  const r = await app.prompt("Command?", { recall: "command", maxLength: 200, before: ["Type an operating system command to run, then press Enter.", ""] });
  if (r.kind !== "ok" || !r.value.trim()) return;
  let out: string;
  try {
    const res = await run(r.value.trim(), app.logged);
    out = res.output + (res.code ? `\n(exit code ${res.code})` : "");
  } catch (e) {
    out = "Can't execute command. " + (e instanceof Error ? e.message : "");
  }
  const lines = out
    .replace(/\r/g, "")
    .split("\n")
    .flatMap((l) => wrapText(asciiFold(l).replace(/[^\x20-\x7E]/g, (c) => (isRepresentable(c) ? c : "?")), app.fb.cols - 1));
  const height = app.fb.rows - 3;
  let top = Math.max(0, lines.length - height);
  await app.withPanel(
    new TextPanel(() => [...lines.slice(top, top + height).map(escapeRich), "", "Press any key to return to WordStar."]),
    async () => {
      for (;;) {
        const k = (await app.input.next()).k;
        if (k === "^W" || k === "^E") top = Math.max(0, top - 1);
        else if (k === "^Z" || k === "^X") top = Math.min(Math.max(0, lines.length - height), top + 1);
        else return;
      }
    },
  );
  await app.directory.load(app.logged);
}

/** ^O in a nondocument: tab width. */
export async function nondocTabWidth(ed: Editor) {
  const app = ed.app;
  const r = await app.prompt(`Tab width (1, 2, 4, 8 or 16, currently ${ed.tabWidth})?`, { maxLength: 2, recall: "tabwidth" });
  if (r.kind !== "ok" || !r.value.trim()) return;
  const n = Number(r.value.trim());
  if (![1, 2, 4, 8, 16].includes(n)) return void (await app.message("The tab width must be 1, 2, 4, 8 or 16."));
  ed.tabWidth = n;
}

/** Copy the marked block to the system clipboard as plain text. */
export async function copyToClipboard(ed: Editor) {
  if (!ed.blockValid()) return void (await ed.app.message("You have not yet defined a block. Use ^KB and ^KK."));
  const lines = blockLines(ed);
  let out = "";
  lines.forEach((l, i) => {
    let t = l.text;
    if (!ed.nondoc) t = t.replace(/[\x00-\x08\x0B-\x1D\uE100-\uF8FF]/g, "").replace(/\x1E/g, "").replace(/\x1F/g, "-");
    if (l.end === "soft") {
      t = t.replace(new RegExp(SOFT_SPACE + "+", "g"), "").replace(/\x1F$|-$/, (m) => (m === "-" ? "" : ""));
      out += t.replace(/\s*$/, " ");
    } else {
      out += t.replace(new RegExp(SOFT_SPACE, "g"), i === 0 || lines[i - 1].end !== "soft" ? " " : "") + (i < lines.length - 1 ? "\n" : "");
    }
  });
  await ed.app.host.clipboardWrite(out.replace(/[ ]+\n/g, "\n"));
}

/** Paste text from the system clipboard at the cursor (as typed text, with hard returns). */
export async function paste(ed: Editor, text?: string) {
  if (await ed.refuseIfProtected()) return;
  const raw = text ?? (await ed.app.host.clipboardRead());
  if (!raw) return;
  const clean = asciiFold(raw.replace(/\r\n?/g, "\n"))
    .split("")
    .map((c) => (c === "\n" || c === "\t" ? c : c.charCodeAt(0) < 32 ? "" : isRepresentable(c) ? c : "?"))
    .join("");
  const flat = ed.nondoc ? clean.replace(/\n/g, SEP_HARD) : clean.replace(/\t/g, "        ").replace(/\n/g, SEP_HARD);
  ed.cursor = ed.doc.insert(ed.cursor, flat);
}

/** ^KP (asks merge or regular) and Ctrl-PrtSc (save, then print this file). */
export async function printFromEditor(ed: Editor, askMerge: boolean, thisFile: boolean) {
  const app = ed.app;
  let merge = false;
  if (askMerge) {
    // Release 5: ^KP asks which; the File pull-down lists them as ^KPP and ^KPM.
    for (;;) {
      const r = await app.prompt("Print (P) or merge print (M)?", { single: true, maxLength: 1 });
      if (r.kind !== "ok") return;
      const a = r.value.toUpperCase();
      if (a === "P" || a === "M") {
        merge = a === "M";
        break;
      }
      app.beep();
    }
  }
  await printDialog(app, {
    merge,
    fileName: thisFile ? ed.displayName : undefined,
    editing: { path: ed.path, modified: ed.doc.modified },
  });
}
