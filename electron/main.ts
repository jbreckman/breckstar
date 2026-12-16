/**
 * Electron main process for WordStar. Bundled to dist-electron/main.cjs by
 * scripts/build-electron.mjs.
 *
 * Dev:  VITE_DEV_SERVER_URL=http://localhost:5173 electron .
 * Prod: loads dist/index.html relative to the app path (works inside asar).
 */
import { app, BrowserWindow, clipboard, ipcMain, Menu } from "electron";
import type { IpcMainEvent, IpcMainInvokeEvent, MenuItemConstructorOptions, WebContents } from "electron";
import { exec } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { IPC } from "../src/platform/electron-api";
import type { IpcResult } from "../src/platform/electron-api";
import type { DirEntry, FileStat, PrintRequest, RunResult } from "../src/platform/types";

const isMac = process.platform === "darwin";
const isWin = process.platform === "win32";
const devServerUrl = process.env.VITE_DEV_SERVER_URL || process.env.WS4_DEV_URL || "";

let mainWindow: BrowserWindow | null = null;
/** Set once the renderer agreed to close (or asked to quit): the next close goes through. */
let closeConfirmed = false;
/** The renderer has a close handler; until then a close request is not routed to it. */
let closeHandlerReady = false;
/** The renderer subscribed to open-file; until then requests are queued. */
let openFileReady = false;
const pendingOpenFiles: string[] = [];
let launchFileConsumed = false;
/** The maximizeFullScreen setting, as last loaded or saved by the renderer. */
let maximizeFullScreen = true;
/** The window is full screen because it was maximized: leaving restores its old size. */
let fullScreenFromMaximize = false;
/** Leaving full screen re-maximizes the window on Windows; that is not the user maximizing it. */
let ignoreMaximizeUntil = 0;

// ---------------------------------------------------------------------------
// Single instance & file arguments
// ---------------------------------------------------------------------------

/** First argument after the executable (and app path in dev) that names an existing file. */
function fileFromArgv(argv: string[], cwd: string): string | null {
  const self = path.resolve(__filename);
  for (const arg of argv.slice(1)) {
    if (!arg || arg.startsWith("-")) continue;
    const full = path.resolve(cwd, arg);
    if (full === self) continue;
    try {
      if (statSync(full).isFile()) return full;
    } catch {
      // not a file
    }
  }
  return null;
}

function deliverOpenFile(file: string): void {
  if (mainWindow && openFileReady) {
    mainWindow.webContents.send(IPC.openFile, file);
  } else {
    pendingOpenFiles.push(file);
  }
}

function focusWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv, workingDirectory) => {
    const file = fileFromArgv(argv, workingDirectory);
    if (file) deliverOpenFile(file);
    focusWindow();
  });

  // macOS: must be registered before "ready"; launch-time files arrive here, not in argv.
  app.on("open-file", (e, file) => {
    e.preventDefault();
    deliverOpenFile(file);
    focusWindow();
  });

  app.whenReady().then(() => {
    registerIpc();
    buildMenu();
    createWindow();
  });

  app.on("window-all-closed", () => {
    app.quit();
  });

  // Never let any web contents open windows or navigate away.
  app.on("web-contents-created", (_e, contents) => {
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (e) => e.preventDefault());
    contents.on("will-attach-webview", (e) => e.preventDefault());
  });
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function documentsDir(): string {
  try {
    const docs = app.getPath("documents");
    if (docs && existsSync(docs)) return docs;
  } catch {
    // fall through
  }
  return os.homedir();
}

function createWindow(): void {
  closeConfirmed = false;
  const win = new BrowserWindow({
    // 80 x 25 cells of 9 x 16 px at 2x.
    width: 1440,
    height: 800,
    minWidth: 720,
    minHeight: 400,
    useContentSize: true,
    backgroundColor: "#000000",
    title: "BreckStar",
    show: false,
    autoHideMenuBar: false,
    // Packaged builds carry the icon in the executable; a development run on Windows or
    // Linux takes it from here (scripts/run-electron.mjs handles macOS).
    ...(app.isPackaged ? {} : { icon: path.join(app.getAppPath(), "build", "icon.png") }),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      additionalArguments: [`--ws-user-home=${encodeURIComponent(os.homedir())}`],
    },
  });
  mainWindow = win;

  win.once("ready-to-show", () => win.show());

  // Keep our title (set via setTitle) rather than the page's <title>.
  win.on("page-title-updated", (e) => e.preventDefault());

  win.webContents.on("did-start-loading", () => {
    closeHandlerReady = false;
    openFileReady = false;
  });

  win.webContents.on("render-process-gone", () => {
    closeHandlerReady = false;
  });

  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown" || app.isPackaged) return;
    const devtools = isMac
      ? input.meta && input.alt && input.code === "KeyI"
      : input.control && input.shift && input.code === "KeyI";
    if (devtools) {
      win.webContents.toggleDevTools();
      e.preventDefault();
    }
  });

  // No pinch/ctrl-wheel zoom: the screen is a fixed character grid.
  // Pinch zoom off (WordStar has its own zoom keys); only possible once a page has loaded.
  win.webContents.on("did-finish-load", () => {
    win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  });

  win.on("close", (e) => {
    if (closeConfirmed || !closeHandlerReady || win.webContents.isCrashed()) return;
    e.preventDefault();
    win.webContents.send(IPC.closeRequested);
  });

  // Windows/Linux: maximizing goes full screen (no title bar, over the taskbar), when the setting is on.
  win.on("maximize", () => {
    if (isMac || !maximizeFullScreen || win.isFullScreen() || Date.now() < ignoreMaximizeUntil) return;
    fullScreenFromMaximize = true;
    setImmediate(() => {
      if (!win.isDestroyed()) win.setFullScreen(true);
    });
  });
  win.on("leave-full-screen", () => {
    ignoreMaximizeUntil = Date.now() + 1000;
    if (!fullScreenFromMaximize) return;
    fullScreenFromMaximize = false;
    // Back to the window as it was before it was maximized.
    setImmediate(() => {
      if (!win.isDestroyed() && win.isMaximized()) win.unmaximize();
    });
  });

  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(path.join(app.getAppPath(), "dist", "index.html"));
  }
}

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

function buildMenu(): void {
  if (!isMac) {
    // No menu at all on Windows/Linux, so Ctrl/Alt combinations reach WordStar.
    Menu.setApplicationMenu(null);
    return;
  }
  const windowItems: MenuItemConstructorOptions[] = [
    { role: "minimize" },
    { role: "zoom" },
    { type: "separator" },
    { role: "togglefullscreen", accelerator: "Ctrl+Cmd+F" },
  ];
  if (!app.isPackaged) {
    windowItems.push({ type: "separator" }, { role: "toggleDevTools", accelerator: "Cmd+Alt+I" });
  }
  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: "about", label: "About BreckStar" },
        { type: "separator" },
        {
          label: "Settings…",
          accelerator: "Cmd+,",
          click: () => mainWindow?.webContents.send(IPC.openSettings),
        },
        { type: "separator" },
        { role: "hide", label: "Hide BreckStar", accelerator: "Cmd+H" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        // app.quit() closes the window first, which goes through the close check.
        { label: "Quit BreckStar", accelerator: "Cmd+Q", click: () => app.quit() },
      ],
    },
    { label: "Window", role: "window", submenu: windowItems },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

function isOurs(sender: WebContents): boolean {
  return mainWindow !== null && !mainWindow.isDestroyed() && sender === mainWindow.webContents;
}

function errorResult(err: unknown): { ok: false; code: string; message: string } {
  const e = err as NodeJS.ErrnoException;
  const code = typeof e?.code === "string" ? e.code : "EIO";
  const raw = e?.message ?? String(err);
  // Node system errors carry `syscall` and an unfriendly message ("ENOENT: no such file..."); ours don't.
  return { ok: false, code, message: e?.syscall ? friendlyMessage(code, raw) : raw };
}

function friendlyMessage(code: string, fallback: string): string {
  switch (code) {
    case "ENOENT":
      return "File or directory not found";
    case "EEXIST":
      return "File already exists";
    case "EACCES":
    case "EPERM":
      return "Access denied";
    case "EISDIR":
      return "Is a directory";
    case "ENOTDIR":
      return "Not a directory";
    case "ENOTEMPTY":
      return "Directory not empty";
    case "ENOSPC":
      return "Disk full";
    case "EROFS":
      return "Read-only file system";
    case "EBUSY":
      return "File is in use";
    default:
      return fallback;
  }
}

function errnoError(code: string, message: string): NodeJS.ErrnoException {
  const e = new Error(message) as NodeJS.ErrnoException;
  e.code = code;
  return e;
}

/** ipcMain.handle wrapper: checks the sender and returns an IpcResult envelope. */
function handle<A extends unknown[], T>(channel: string, fn: (...args: A) => Promise<T> | T): void {
  ipcMain.handle(channel, async (e: IpcMainInvokeEvent, ...args: unknown[]): Promise<IpcResult<T>> => {
    if (!isOurs(e.sender)) return { ok: false, code: "EPERM", message: "Unknown sender" };
    try {
      return { ok: true, value: await fn(...(args as A)) };
    } catch (err) {
      return errorResult(err);
    }
  });
}

/** ipcMain.handle wrapper for calls that return a plain value. */
function handleRaw<T>(channel: string, fallback: T, fn: (...args: unknown[]) => Promise<T> | T): void {
  ipcMain.handle(channel, async (e: IpcMainInvokeEvent, ...args: unknown[]): Promise<T> => {
    if (!isOurs(e.sender)) return fallback;
    try {
      return await fn(...args);
    } catch {
      return fallback;
    }
  });
}

function on(channel: string, fn: (...args: unknown[]) => void): void {
  ipcMain.on(channel, (e: IpcMainEvent, ...args: unknown[]) => {
    if (isOurs(e.sender)) fn(...args);
  });
}

function str(v: unknown, what = "path"): string {
  if (typeof v !== "string" || v === "") throw errnoError("EINVAL", `Invalid ${what}`);
  return v;
}

function isReadonlyMode(mode: number): boolean {
  return (mode & 0o200) === 0;
}

async function statOrNull(p: string) {
  try {
    return await fsp.stat(p);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw err;
  }
}

async function retryBusy<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (!isWin || attempt >= 4 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw err;
      await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
    }
  }
}

async function fsList(dir: string): Promise<DirEntry[]> {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const out: DirEntry[] = [];
  for (const d of entries) {
    // Hidden files (dotfiles) are not shown on mac/linux, like `ls`.
    if (!isWin && d.name.startsWith(".")) continue;
    try {
      const st = await fsp.stat(path.join(dir, d.name));
      out.push({ name: d.name, isDir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, readonly: isReadonlyMode(st.mode) });
    } catch {
      // Broken link or no permission: still list it.
      out.push({ name: d.name, isDir: d.isDirectory(), size: 0, readonly: false });
    }
  }
  return out;
}

async function fsStat(p: string): Promise<FileStat | null> {
  const st = await statOrNull(p);
  if (!st) return null;
  return { size: st.isDirectory() ? 0 : st.size, isDir: st.isDirectory(), readonly: isReadonlyMode(st.mode) };
}

async function fsRead(p: string): Promise<Uint8Array> {
  const buf = await fsp.readFile(p);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/** Atomic write: temp file in the same directory, then rename over the target. */
async function writeAtomic(target: string, data: Uint8Array | string): Promise<void> {
  let dest = target;
  let mode: number | null = null;
  const st = await statOrNull(target);
  if (st) {
    if (st.isDirectory()) throw errnoError("EISDIR", "Is a directory");
    if (isReadonlyMode(st.mode)) throw errnoError("EACCES", "File is read-only");
    dest = await fsp.realpath(target); // replace the file a symlink points to, not the link
    mode = st.mode & 0o7777;
  }
  const tmp = path.join(path.dirname(dest), `.${path.basename(dest)}.ws-${process.pid}-${Date.now().toString(36)}.tmp`);
  try {
    await fsp.writeFile(tmp, data, { flag: "wx" });
    if (mode !== null && !isWin) await fsp.chmod(tmp, mode);
    await retryBusy(() => fsp.rename(tmp, dest));
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

async function fsWrite(p: string, data: unknown): Promise<void> {
  if (!(data instanceof Uint8Array)) throw errnoError("EINVAL", "Invalid data");
  await writeAtomic(p, data);
}

async function fsRemove(p: string): Promise<void> {
  const st = await fsp.lstat(p);
  if (st.isDirectory()) {
    await fsp.rmdir(p);
    return;
  }
  if (st.isFile() && isReadonlyMode(st.mode)) throw errnoError("EACCES", "File is read-only");
  await retryBusy(() => fsp.unlink(p));
}

async function checkDestination(from: string, to: string): Promise<void> {
  const st = await statOrNull(to);
  if (!st) return;
  // Renaming to a different case of the same name is fine on case-insensitive volumes.
  const src = await statOrNull(from);
  if (src && src.ino === st.ino && src.dev === st.dev) return;
  if (st.isDirectory()) throw errnoError("EISDIR", "Destination is a directory");
  if (isReadonlyMode(st.mode)) throw errnoError("EACCES", "Destination is read-only");
}

async function fsRename(from: string, to: string): Promise<void> {
  await checkDestination(from, to);
  try {
    await retryBusy(() => fsp.rename(from, to));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
    // Across volumes: copy then delete.
    const st = await fsp.stat(from);
    if (st.isDirectory()) await fsp.cp(from, to, { recursive: true, errorOnExist: true, force: false });
    else await fsp.copyFile(from, to);
    await fsp.rm(from, { recursive: true });
  }
}

async function fsCopy(from: string, to: string): Promise<void> {
  await checkDestination(from, to);
  const src = await fsp.stat(from);
  if (src.isDirectory()) throw errnoError("EISDIR", "Cannot copy a directory");
  const data = await fsp.readFile(from);
  await writeAtomic(to, data);
}

async function fsSetReadonly(p: string, readonly: boolean): Promise<void> {
  const st = await fsp.stat(p);
  let mode: number;
  if (isWin) mode = readonly ? 0o444 : 0o666; // node maps this to the read-only attribute
  else mode = readonly ? st.mode & 0o7777 & ~0o222 : (st.mode & 0o7777) | 0o200;
  await fsp.chmod(p, mode);
}

async function fsFreeSpace(dir: string): Promise<number | null> {
  try {
    const s = await fsp.statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
}

function fsDrives(): string[] {
  if (!isWin) return [];
  const out: string[] = [];
  for (let c = 65; c <= 90; c++) {
    const root = String.fromCharCode(c) + ":\\";
    try {
      if (existsSync(root)) out.push(root);
    } catch {
      // ignore
    }
  }
  return out;
}

async function settingsPath(): Promise<string> {
  const dir = app.getPath("userData");
  await fsp.mkdir(dir, { recursive: true });
  const file = path.join(dir, "settings.json");
  // The app was called "WordStar 4" before it was BreckStar: bring its settings along once.
  if (!existsSync(file)) {
    const old = path.join(app.getPath("appData"), "WordStar 4", "settings.json");
    if (existsSync(old)) await fsp.copyFile(old, file).catch(() => undefined);
  }
  return file;
}

/** Note the settings the main process acts on itself. */
function noteSettings(settings: unknown): void {
  const v = settings && typeof settings === "object" ? (settings as Record<string, unknown>).maximizeFullScreen : undefined;
  maximizeFullScreen = v !== false;
}

async function loadSettings(): Promise<unknown> {
  try {
    const text = await fsp.readFile(await settingsPath(), "utf8");
    const settings = JSON.parse(text) as unknown;
    noteSettings(settings);
    return settings;
  } catch {
    return null;
  }
}

async function saveSettings(settings: unknown): Promise<void> {
  noteSettings(settings);
  await writeAtomic(await settingsPath(), JSON.stringify(settings ?? null, null, 2));
}

function runCommand(command: string, cwd: string): Promise<RunResult> {
  return new Promise((resolve) => {
    const shellPath = isWin ? undefined : process.env.SHELL || "/bin/sh";
    exec(
      command,
      { cwd, shell: shellPath, windowsHide: true, maxBuffer: 10 * 1024 * 1024, timeout: 120000, encoding: "utf8" },
      (err, stdout, stderr) => {
        let output = String(stdout ?? "") + String(stderr ?? "");
        if (!err) {
          resolve({ output, code: 0 });
          return;
        }
        const e = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null; code?: unknown };
        if (e.killed) output += (output && !output.endsWith("\n") ? "\n" : "") + "Command timed out or was stopped.\n";
        else if (typeof e.code !== "number" && !output) output = e.message + "\n";
        resolve({ output, code: typeof e.code === "number" ? e.code : -1 });
      },
    );
  });
}

async function printHtml(req: PrintRequest): Promise<void> {
  if (!req || typeof req.html !== "string") throw errnoError("EINVAL", "Invalid print request");
  if (req.mode === "pdf" && (typeof req.pdfPath !== "string" || req.pdfPath === "")) {
    throw errnoError("EINVAL", "No PDF file name");
  }
  const tmp = path.join(app.getPath("temp"), `breckstar-print-${process.pid}-${Date.now().toString(36)}.html`);
  await fsp.writeFile(tmp, req.html, "utf8");
  const pw = new BrowserWindow({
    show: false,
    parent: mainWindow ?? undefined,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  try {
    await pw.loadFile(tmp);
    // Wait for web fonts (bounded), so the page does not print with fallback fonts.
    await Promise.race([
      pw.webContents.executeJavaScript("document.fonts ? document.fonts.ready.then(() => true) : true", true),
      new Promise((r) => setTimeout(r, 5000)),
    ]).catch(() => undefined);

    const w = req.paperWidth ?? 8.5;
    const h = req.paperHeight ?? 11;
    const isLetter = Math.abs(w - 8.5) < 0.01 && Math.abs(h - 11) < 0.01;

    if (req.mode === "pdf") {
      const pdf = await pw.webContents.printToPDF({
        pageSize: isLetter ? "Letter" : { width: w, height: h },
        printBackground: true,
        preferCSSPageSize: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      });
      await writeAtomic(req.pdfPath!, pdf);
    } else {
      await new Promise<void>((resolve, reject) => {
        pw.webContents.print(
          {
            silent: false,
            printBackground: true,
            margins: { marginType: "none" },
            ...(isLetter ? {} : { pageSize: { width: Math.round(w * 25400), height: Math.round(h * 25400) } }),
          },
          (success, failureReason) => {
            if (success || /cancel/i.test(failureReason)) resolve();
            else reject(errnoError("EIO", `Printing failed: ${failureReason}`));
          },
        );
      });
    }
  } finally {
    if (!pw.isDestroyed()) pw.destroy();
    await fsp.rm(tmp, { force: true }).catch(() => undefined);
  }
}

function registerIpc(): void {
  handle(IPC.fsList, (dir: unknown) => fsList(str(dir)));
  handle(IPC.fsStat, (p: unknown) => fsStat(str(p)));
  handle(IPC.fsRead, (p: unknown) => fsRead(str(p)));
  handle(IPC.fsWrite, (p: unknown, data: unknown) => fsWrite(str(p), data));
  handle(IPC.fsRemove, (p: unknown) => fsRemove(str(p)));
  handle(IPC.fsRename, (a: unknown, b: unknown) => fsRename(str(a), str(b)));
  handle(IPC.fsCopy, (a: unknown, b: unknown) => fsCopy(str(a), str(b)));
  handle(IPC.fsMkdir, async (p: unknown) => {
    await fsp.mkdir(str(p));
  });
  handle(IPC.fsSetReadonly, (p: unknown, ro: unknown) => fsSetReadonly(str(p), ro === true));
  handle(IPC.fsFreeSpace, (dir: unknown) => fsFreeSpace(str(dir)));
  handle(IPC.fsDrives, () => fsDrives());
  handle(IPC.fsHome, () => documentsDir());
  handle(IPC.print, (req: unknown) => printHtml(req as PrintRequest));
  handle(IPC.runCommand, (command: unknown, cwd: unknown) => runCommand(str(command, "command"), str(cwd, "directory")));
  handle(IPC.settingsSave, (settings: unknown) => saveSettings(settings));

  handleRaw(IPC.clipboardRead, "", () => clipboard.readText());
  handleRaw(IPC.clipboardWrite, undefined, (text: unknown) => {
    clipboard.writeText(String(text ?? ""));
  });
  handleRaw(IPC.settingsLoad, null as unknown, () => loadSettings());
  handleRaw(IPC.launchFile, null as string | null, () => {
    if (launchFileConsumed) return null;
    launchFileConsumed = true;
    const fromArgv = fileFromArgv(process.argv, process.cwd());
    if (fromArgv) return fromArgv;
    return pendingOpenFiles.shift() ?? null;
  });

  on(IPC.setTitle, (title) => mainWindow?.setTitle(String(title ?? "BreckStar")));
  on(IPC.toggleFullscreen, () => {
    if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen());
  });
  on(IPC.confirmClose, () => {
    closeConfirmed = true;
    mainWindow?.close();
  });
  on(IPC.appQuit, () => {
    closeConfirmed = true;
    mainWindow?.close();
    app.quit();
  });
  on(IPC.closeHandlerReady, () => {
    closeHandlerReady = true;
  });
  on(IPC.openFileReady, () => {
    openFileReady = true;
    while (pendingOpenFiles.length && mainWindow) {
      mainWindow.webContents.send(IPC.openFile, pendingOpenFiles.shift()!);
    }
  });
}
