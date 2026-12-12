/**
 * Preload script (sandboxed). Exposes the narrow `window.wsHost` API; the
 * renderer never sees ipcRenderer itself. Bundled to dist-electron/preload.cjs.
 */
import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import { IPC } from "../src/platform/electron-api";
import type { WsHostApi } from "../src/platform/electron-api";
import type { PrintRequest } from "../src/platform/types";

/** Value of a "--name=value" switch passed via webPreferences.additionalArguments. */
function argValue(name: string): string {
  const prefix = `--${name}=`;
  const arg = process.argv.find((a) => a.startsWith(prefix));
  return arg ? decodeURIComponent(arg.slice(prefix.length)) : "";
}

function subscribe(channel: string, notify: string | null, cb: (...args: unknown[]) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]) => cb(...args);
  ipcRenderer.on(channel, listener);
  if (notify) ipcRenderer.send(notify);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: WsHostApi = {
  platform: process.platform,
  userHome: argValue("ws-user-home"),
  fs: {
    list: (dir) => ipcRenderer.invoke(IPC.fsList, dir),
    stat: (path) => ipcRenderer.invoke(IPC.fsStat, path),
    read: (path) => ipcRenderer.invoke(IPC.fsRead, path),
    write: (path, data) => ipcRenderer.invoke(IPC.fsWrite, path, data),
    remove: (path) => ipcRenderer.invoke(IPC.fsRemove, path),
    rename: (from, to) => ipcRenderer.invoke(IPC.fsRename, from, to),
    copy: (from, to) => ipcRenderer.invoke(IPC.fsCopy, from, to),
    mkdir: (path) => ipcRenderer.invoke(IPC.fsMkdir, path),
    setReadonly: (path, readonly) => ipcRenderer.invoke(IPC.fsSetReadonly, path, readonly),
    freeSpace: (dir) => ipcRenderer.invoke(IPC.fsFreeSpace, dir),
    drives: () => ipcRenderer.invoke(IPC.fsDrives),
    home: () => ipcRenderer.invoke(IPC.fsHome),
  },
  print: (req: PrintRequest) => ipcRenderer.invoke(IPC.print, req),
  runCommand: (command, cwd) => ipcRenderer.invoke(IPC.runCommand, command, cwd),
  clipboardRead: () => ipcRenderer.invoke(IPC.clipboardRead),
  clipboardWrite: (text) => ipcRenderer.invoke(IPC.clipboardWrite, String(text)),
  loadSettings: () => ipcRenderer.invoke(IPC.settingsLoad),
  saveSettings: (settings) => ipcRenderer.invoke(IPC.settingsSave, settings),
  setTitle: (title) => ipcRenderer.send(IPC.setTitle, String(title)),
  quit: () => ipcRenderer.send(IPC.appQuit),
  confirmClose: () => ipcRenderer.send(IPC.confirmClose),
  toggleFullscreen: () => ipcRenderer.send(IPC.toggleFullscreen),
  launchFile: () => ipcRenderer.invoke(IPC.launchFile),
  onCloseRequested: (cb) => subscribe(IPC.closeRequested, IPC.closeHandlerReady, () => cb()),
  onOpenFile: (cb) => subscribe(IPC.openFile, IPC.openFileReady, (path) => cb(String(path))),
  onOpenSettings: (cb) => subscribe(IPC.openSettings, null, () => cb()),
};

contextBridge.exposeInMainWorld("wsHost", api);
