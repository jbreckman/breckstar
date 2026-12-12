/**
 * Host implementation for the Electron renderer. Everything goes through the
 * narrow `window.wsHost` API exposed by electron/preload.ts.
 */
import type { DirEntry, FileStat, FileSystem, Host, PrintRequest, RunResult } from "./types";
import type { IpcResult, WsHostApi } from "./electron-api";
import { HostFsError } from "./errors";
import { makeOsPathOps } from "./paths";

export {
  makeOsPathOps,
  resolveWin,
  resolvePosix,
  dirnameWin,
  dirnamePosix,
  basenameWin,
  basenamePosix,
  joinWin,
  joinPosix,
  labelWin,
  labelPosix,
  elideLabel,
} from "./paths";

declare global {
  interface Window {
    wsHost?: WsHostApi;
  }
}

/** FileSystem plus directory creation (not part of the fixed contract). */
export type ElectronFileSystem = FileSystem & { mkdir(path: string): Promise<void> };

function unwrap<T>(r: IpcResult<T>): T {
  if (r.ok) return r.value;
  throw new HostFsError(r.code || "EIO", r.message);
}

export function hostOs(platform: string): Host["os"] {
  switch (platform) {
    case "darwin":
      return "mac";
    case "win32":
      return "win";
    case "linux":
      return "linux";
    default:
      return "other";
  }
}

export function createElectronHost(api: WsHostApi | undefined = window.wsHost): Host {
  if (!api) throw new Error("window.wsHost is not available (not running in Electron)");
  const w = api;
  const paths = makeOsPathOps(w.platform, w.userHome);

  const fs: ElectronFileSystem = {
    sep: paths.sep,
    caseSensitive: paths.caseSensitive,
    resolve: paths.resolve,
    dirname: paths.dirname,
    basename: paths.basename,
    join: paths.join,
    label: paths.label,
    async home() {
      return unwrap(await w.fs.home());
    },
    async list(dir: string): Promise<DirEntry[]> {
      return unwrap(await w.fs.list(dir));
    },
    async stat(path: string): Promise<FileStat | null> {
      return unwrap(await w.fs.stat(path));
    },
    async read(path: string): Promise<Uint8Array> {
      return unwrap(await w.fs.read(path));
    },
    async write(path: string, data: Uint8Array) {
      unwrap(await w.fs.write(path, data));
    },
    async remove(path: string) {
      unwrap(await w.fs.remove(path));
    },
    async rename(from: string, to: string) {
      unwrap(await w.fs.rename(from, to));
    },
    async copy(from: string, to: string) {
      unwrap(await w.fs.copy(from, to));
    },
    async mkdir(path: string) {
      unwrap(await w.fs.mkdir(path));
    },
    async setReadonly(path: string, readonly: boolean) {
      unwrap(await w.fs.setReadonly(path, readonly));
    },
    async freeSpace(dir: string) {
      const r = await w.fs.freeSpace(dir);
      return r.ok ? r.value : null;
    },
    async drives() {
      const r = await w.fs.drives();
      return r.ok ? r.value : [];
    },
  };

  let closeHandler: (() => boolean) | null = null;
  w.onCloseRequested(() => {
    let allow = true;
    try {
      allow = closeHandler ? closeHandler() : true;
    } catch (err) {
      console.error(err);
      allow = true;
    }
    if (allow) w.confirmClose();
  });

  // Subscribed lazily: main queues "open-file" requests until the app registers a handler.
  let openFileHandler: ((path: string) => void) | null = null;

  let settingsHandler: (() => void) | null = null;
  w.onOpenSettings(() => settingsHandler?.());

  return {
    kind: "electron",
    os: hostOs(w.platform),
    fs,
    async print(req: PrintRequest) {
      unwrap(await w.print(req));
    },
    runCommand: async (command: string, cwd: string): Promise<RunResult> => unwrap(await w.runCommand(command, cwd)),
    clipboardRead: () => w.clipboardRead(),
    clipboardWrite: (text: string) => w.clipboardWrite(text),
    loadSettings: () => w.loadSettings(),
    async saveSettings(settings: unknown) {
      unwrap(await w.saveSettings(settings));
    },
    setTitle: (title: string) => w.setTitle(title),
    quit: () => w.quit(),
    onCloseRequest(handler: () => boolean) {
      closeHandler = handler;
    },
    launchFile: () => w.launchFile(),
    onOpenFile(handler: (path: string) => void) {
      const first = openFileHandler === null;
      openFileHandler = handler;
      if (first) w.onOpenFile((path) => openFileHandler?.(path));
    },
    onOpenSettings(handler: () => void) {
      settingsHandler = handler;
    },
    toggleFullscreen: () => w.toggleFullscreen(),
  };
}
