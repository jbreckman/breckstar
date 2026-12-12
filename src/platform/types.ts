/**
 * Everything the WordStar program needs from its host (Electron or a web
 * browser). The app never touches Node, Electron or browser storage APIs
 * directly; it only talks to a Host.
 *
 * Paths are host-native strings. Electron uses real OS paths ("/Users/me/x.doc"
 * or "C:\\Docs\\X.DOC"); the browser uses DOS-like virtual paths ("A:\\X.DOC").
 */

export interface DirEntry {
  name: string;
  isDir: boolean;
  /** Size in bytes (0 for directories). */
  size: number;
  readonly: boolean;
}

export interface FileStat {
  size: number;
  isDir: boolean;
  readonly: boolean;
}

export interface FileSystem {
  /** Path separator for display and joining. */
  readonly sep: "/" | "\\";
  /** True if names that differ only in case are different files. */
  readonly caseSensitive: boolean;
  /** Initial logged directory. */
  home(): Promise<string>;
  /**
   * Resolve user input against the logged directory, WordStar style:
   * "\\" or "/" alone = root of the current drive, a leading "\\" = from the root,
   * ".." = parent, "B:" = drive B (Windows/browser), "~" = home (Electron, mac/linux),
   * anything else relative. Both "/" and "\\" are accepted as separators.
   */
  resolve(base: string, input: string): string;
  dirname(path: string): string;
  basename(path: string): string;
  join(dir: string, name: string): string;
  /** Directory entries, unsorted; "." and ".." excluded. Throws if the directory does not exist. */
  list(dir: string): Promise<DirEntry[]>;
  /** null if it does not exist. */
  stat(path: string): Promise<FileStat | null>;
  read(path: string): Promise<Uint8Array>;
  /** Creates or replaces the file. */
  write(path: string, data: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  copy(from: string, to: string): Promise<void>;
  setReadonly(path: string, readonly: boolean): Promise<void>;
  /** Free bytes on the volume holding dir, or null if unknown. */
  freeSpace(dir: string): Promise<number | null>;
  /** Drive/volume roots to list at ^KL / L ("A:\\", "C:\\", "/"), may be empty. */
  drives(): Promise<string[]>;
  /** Short label for the directory heading: "Drive C", "A:\\LETTERS", "~/Documents". */
  label(dir: string): string;
}

export interface PrintRequest {
  /** A complete HTML document laid out for paper (one <section class="page"> per page). */
  html: string;
  /** "system" = print dialog; "pdf" = save as PDF to pdfPath (Electron) or open the print dialog (browser). */
  mode: "system" | "pdf";
  pdfPath?: string;
  /** Paper width/height in inches (8.5 x 11 default). */
  paperWidth?: number;
  paperHeight?: number;
}

export interface RunResult {
  output: string;
  code: number;
}

export interface Host {
  readonly kind: "electron" | "browser";
  readonly os: "mac" | "win" | "linux" | "other";
  readonly fs: FileSystem;
  /** Print or export to PDF. Resolves when the job has been handed off (or rejected with a message). */
  print(req: PrintRequest): Promise<void>;
  /** Run an operating system command (R / ^KF). null if not supported (browser). */
  runCommand: ((command: string, cwd: string) => Promise<RunResult>) | null;
  clipboardRead(): Promise<string>;
  clipboardWrite(text: string): Promise<void>;
  /** Persisted settings (JSON-serialisable). */
  loadSettings(): Promise<unknown>;
  saveSettings(settings: unknown): Promise<void>;
  setTitle(title: string): void;
  /** Leave the program (Electron: close the window/app; browser: show a "WordStar has ended" screen). */
  quit(): void;
  /**
   * Register a check run when the user tries to close the window/app by
   * other means. Return true to allow closing.
   */
  onCloseRequest(handler: () => boolean): void;
  /** Browser only: let the user pick real files to import into the virtual disk, or a folder to mount. */
  importFiles?(): Promise<string[]>;
  /** Browser only: download a file from the virtual disk to the user's computer. */
  exportFile?(path: string): Promise<void>;
  /** Browser only: mount a real folder (File System Access API) as a drive; returns its root, or null. */
  mountFolder?(): Promise<string | null>;
  /** A file named on the command line or via "Open With" at launch (Electron), or null. */
  launchFile(): Promise<string | null>;
  /** Called when the OS asks the running app to open a file (macOS open-file, second instance). */
  onOpenFile(handler: (path: string) => void): void;
  /** Called when the host menu asks for the settings screen (macOS app menu "Settings…"). */
  onOpenSettings(handler: () => void): void;
  /** Toggle full screen (also used to request keyboard lock in browsers). */
  toggleFullscreen(): void;
}
