/**
 * Shape of `window.wsHost`, exposed by electron/preload.ts via contextBridge.
 * Type-only module: shared by the preload script, the main process and the
 * renderer-side Electron host (src/platform/electron.ts).
 *
 * Operations that can fail return an IpcResult envelope instead of rejecting,
 * because contextBridge drops custom properties (like `code`) from Errors.
 */
import type { DirEntry, FileStat, PrintRequest, RunResult } from "./types";

export type IpcResult<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

export interface WsHostFsApi {
  list(dir: string): Promise<IpcResult<DirEntry[]>>;
  stat(path: string): Promise<IpcResult<FileStat | null>>;
  read(path: string): Promise<IpcResult<Uint8Array>>;
  write(path: string, data: Uint8Array): Promise<IpcResult<void>>;
  remove(path: string): Promise<IpcResult<void>>;
  rename(from: string, to: string): Promise<IpcResult<void>>;
  copy(from: string, to: string): Promise<IpcResult<void>>;
  mkdir(path: string): Promise<IpcResult<void>>;
  setReadonly(path: string, readonly: boolean): Promise<IpcResult<void>>;
  freeSpace(dir: string): Promise<IpcResult<number | null>>;
  drives(): Promise<IpcResult<string[]>>;
  /** Initial logged directory (Documents if it exists, else the home directory). */
  home(): Promise<IpcResult<string>>;
}

export interface WsHostApi {
  /** Node's process.platform: "darwin" | "win32" | "linux" | ... */
  readonly platform: string;
  /** The user's home directory (os.homedir()), for "~" and labels. */
  readonly userHome: string;
  readonly fs: WsHostFsApi;
  print(req: PrintRequest): Promise<IpcResult<void>>;
  runCommand(command: string, cwd: string): Promise<IpcResult<RunResult>>;
  clipboardRead(): Promise<string>;
  clipboardWrite(text: string): Promise<void>;
  /** null if missing or unreadable. */
  loadSettings(): Promise<unknown>;
  saveSettings(settings: unknown): Promise<IpcResult<void>>;
  setTitle(title: string): void;
  /** Close the window and quit without asking again. */
  quit(): void;
  /** Answer to "close-requested": the app agreed to close. */
  confirmClose(): void;
  toggleFullscreen(): void;
  /** File named on the command line / first "open-file" at launch, or null. */
  launchFile(): Promise<string | null>;
  /** Each subscription returns an unsubscribe function. */
  onCloseRequested(cb: () => void): () => void;
  /** Subscribing also tells main to flush files queued before the app was ready. */
  onOpenFile(cb: (path: string) => void): () => void;
  onOpenSettings(cb: () => void): () => void;
}

/** IPC channel names (renderer -> main unless noted). */
export const IPC = {
  fsList: "fs:list",
  fsStat: "fs:stat",
  fsRead: "fs:read",
  fsWrite: "fs:write",
  fsRemove: "fs:remove",
  fsRename: "fs:rename",
  fsCopy: "fs:copy",
  fsMkdir: "fs:mkdir",
  fsSetReadonly: "fs:setReadonly",
  fsFreeSpace: "fs:freeSpace",
  fsDrives: "fs:drives",
  fsHome: "fs:home",
  print: "print",
  runCommand: "run-command",
  clipboardRead: "clipboard:read",
  clipboardWrite: "clipboard:write",
  settingsLoad: "settings:load",
  settingsSave: "settings:save",
  setTitle: "set-title",
  appQuit: "app-quit",
  confirmClose: "confirm-close",
  toggleFullscreen: "toggle-fullscreen",
  launchFile: "launch-file",
  closeHandlerReady: "close-handler-ready",
  openFileReady: "open-file-ready",
  /** main -> renderer */
  closeRequested: "close-requested",
  /** main -> renderer */
  openFile: "open-file",
  /** main -> renderer */
  openSettings: "open-settings",
} as const;
