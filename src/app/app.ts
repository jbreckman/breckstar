/**
 * The program: owns the screen, keyboard queue, settings and host, and runs
 * the Opening Menu / editor loop. Provides the shared interactions
 * (messages, yes/no questions, prompts) used by every command.
 */
import { Framebuffer, F_BRIGHT, F_REVERSE } from "../screen/framebuffer";
import { MIN_ROWS, Renderer } from "../screen/renderer";
import { fontById } from "../screen/fonts";
import { themeById } from "../screen/themes";
import type { Host } from "../platform/types";
import type { Windows } from "./windows";
import { Input } from "./input";
import { KeyMapper, type Key } from "./keys";
import { mergeSettings, type Settings } from "./settings";
import { SmartKey } from "./smartkey";
import {
  Directory,
  editField,
  Field,
  FILE_PROMPT_HELP,
  PROMPT_HELP,
  PromptPanel,
  StackPanel,
  TextPanel,
  type Panel,
  type PromptOptions,
  type PromptResult,
} from "./ui";


/** Something that draws the whole screen (the Opening Menu or the editor). */
export interface View {
  draw(fb: Framebuffer): void;
  /** Fewest screen rows this view needs (the screen shrinks to fit them); 25 if not given. */
  minRows?(cols: number): number;
}

export class App {
  fb: Framebuffer;
  renderer: Renderer;
  input = new Input();
  settings!: Settings;
  keyMapper!: KeyMapper;
  view: View | null = null;
  /** The editing session's windows (^OK), while a document is open. */
  windows: Windows | null = null;
  /** Panel shown under the status line (prompt, message, menu), if any. */
  panel: Panel | null = null;
  /** Command letters shown at the left of the status line ("QA", "K"). */
  cmd = "";
  /** Current help level (0-3). */
  helpLevel = 3;
  /** Logged drive/directory. */
  logged = "";
  directory: Directory;
  directoryOn = true;
  /** Last result of the calculator (^QM), also used by shorthand = and $. */
  lastMath = 0;
  lastEquation = "";
  /** A file the operating system asked us to open, waiting for the Opening Menu. */
  pendingOpen: string | null = null;
  /** CSS pixels per font pixel currently in use (for the zoom keys). */
  currentZoom = 1;
  /** Settings screen opener (set by main). */
  openSettings: () => Promise<void> = async () => {};
  /** SmartKey, between the keyboard and WordStar. */
  smartKey = ((app: App) =>
    new SmartKey({
      get settings() {
        return app.settings;
      },
      pushKey: (k) => app.pushKey(k),
      redraw: () => app.redraw(),
      beep: () => app.beep(),
      saveSettings: () => app.saveSettings(),
      cursorRow: () => app.fb.cursor.row,
      rows: () => app.fb.rows,
    }))(this);
  private audio: AudioContext | null = null;
  private lastBeep = 0;

  constructor(
    public host: Host,
    public canvas: HTMLCanvasElement,
  ) {
    this.fb = new Framebuffer(80, 25);
    this.renderer = new Renderer(canvas, this.fb, fontById("vga9x16"), themeById("mono"));
    this.directory = new Directory(host, () => this.settings);
    this.input.onIdle = () => this.redraw();
  }

  async init() {
    this.settings = mergeSettings(await this.host.loadSettings().catch(() => null), this.host.os);
    this.helpLevel = this.settings.helpLevel;
    this.keyMapper = new KeyMapper({ ctrlKey: this.settings.ctrlKey, clipboardKeys: this.settings.clipboardKeys, os: this.host.os });
    this.applyDisplaySettings();
    let home = "";
    try {
      home = this.settings.startDirectory || (await this.host.fs.home());
      const st = await this.host.fs.stat(home);
      if (!st || !st.isDir) home = await this.host.fs.home();
    } catch {
      home = await this.host.fs.home();
    }
    this.logged = home;
    await this.directory.load(this.logged);
  }

  async saveSettings() {
    await this.host.saveSettings(this.settings).catch(() => {});
  }

  applyDisplaySettings() {
    this.renderer.setFont(fontById(this.settings.font));
    this.renderer.setTheme(themeById(this.settings.theme));
    this.renderer.cursorBlink = this.settings.cursorBlink;
    this.renderer.cursorShape = this.settings.cursorShape === "underline" ? "underline" : "block";
    this.keyMapper.opts = { ctrlKey: this.settings.ctrlKey, clipboardKeys: this.settings.clipboardKeys, os: this.host.os };
    this.layout();
    document.body.style.background = themeById(this.settings.theme).border;
    this.onDisplaySettings();
  }

  /** Called after display settings change (main uses it for the touch toolbar). */
  onDisplaySettings: () => void = () => {};

  /** The minimum rows the last layout was made for. */
  private layoutRows = 0;
  private inLayout = false;

  /**
   * Rows what is on the screen needs: the view's own minimum (plain editing
   * needs few), or enough for an open menu, prompt or dialog. The screen keeps
   * its size (and so stays readable) when the window is short, and shrinks
   * only while something taller is open.
   */
  neededRows(): number {
    const cols = this.fb.cols;
    const view = this.view?.minRows ? this.view.minRows(cols) : MIN_ROWS;
    const p = this.panel;
    const panel = p ? 2 + (p.minHeight ? p.minHeight(cols) : p.height(cols)) : 0;
    return Math.max(view, panel);
  }

  /** Fit the screen to the window (called on resize and settings changes). */
  layout() {
    const host = this.canvas.parentElement!;
    this.layoutRows = this.neededRows();
    const opts = {
      zoom: this.settings.zoom,
      fill: this.settings.fillWindow,
      classicRows: this.settings.classicRows,
      crtAspect: this.settings.crtAspect,
      minRows: this.layoutRows,
    };
    let r = this.renderer.layout(host.clientWidth, host.clientHeight, opts);
    if (r.cols !== this.fb.cols || r.rows !== this.fb.rows) {
      this.fb.resize(r.cols, r.rows);
      this.renderer.resizeCanvas();
      r = this.renderer.layout(host.clientWidth, host.clientHeight, opts);
    }
    this.currentZoom = r.zoom;
    this.inLayout = true;
    try {
      this.redraw();
    } finally {
      this.inLayout = false;
    }
  }

  redraw() {
    // A menu opened or closed: fit the screen to what is showing now.
    if (!this.inLayout && this.settings?.fillWindow && this.canvas.parentElement && this.neededRows() !== this.layoutRows) {
      this.layout();
      return;
    }
    this.fb.clear();
    this.fb.setCursor(0, 0, true);
    this.view?.draw(this.fb);
    this.smartKey.drawOverlay(this.fb);
    this.renderer.resetBlink();
    this.renderer.schedule();
  }

  /**
   * Change the help level (4 = pull-down menus). WordStar kept a ^JH change for the session
   * only (WSCHANGE made it permanent); with no WSCHANGE here, it is saved for the next start.
   */
  setHelpLevel(n: number) {
    this.helpLevel = Math.max(0, Math.min(4, Math.round(n)));
    this.settings.helpLevel = this.helpLevel;
    void this.saveSettings();
    this.redraw();
  }

  /** Feed a key into WordStar's input queue. */
  pushKey(k: Key) {
    this.input.push(k);
  }

  /** A key typed on the keyboard: it goes through SmartKey on its way to WordStar. */
  typeKey(k: Key) {
    this.smartKey.feed(k);
  }

  beep() {
    if (!this.settings?.beep) return;
    const now = performance.now();
    if (now - this.lastBeep < 120) return;
    this.lastBeep = now;
    try {
      this.audio ??= new AudioContext();
      const ctx = this.audio;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "square";
      o.frequency.value = 880;
      g.gain.value = 0.04;
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.09);
    } catch {
      /* no audio */
    }
  }

  /** Draw the reverse-video status line used outside the editor. */
  drawTitleStatus(fb: Framebuffer, right = "") {
    fb.fill(0, 0, fb.cols, 32, F_REVERSE);
    // WordStar 5's classic Opening screen has an empty bar here (manual p. 63).
    fb.text(0, 0, this.cmd.slice(0, 2), F_REVERSE);
    if (right) fb.text(0, fb.cols - right.length - 1, right, F_REVERSE);
  }

  /** Show panels temporarily while running fn. */
  async withPanel<T>(panel: Panel | null, fn: () => Promise<T>): Promise<T> {
    const prev = this.panel;
    this.panel = panel;
    try {
      return await fn();
    } finally {
      this.panel = prev;
    }
  }

  /**
   * Show a message and wait for Esc ("Press Esc to continue."). Typeahead is
   * discarded, as WordStar does when it reports an error.
   */
  async message(text: string | string[], opts: { flush?: boolean } = {}) {
    const lines = Array.isArray(text) ? text : wrapText(text, this.fb.cols - 1);
    if (opts.flush !== false) this.input.flush();
    this.beep();
    await this.withPanel(new TextPanel(() => [...lines.map((l) => "{" + escapeRich(l) + "}"), "", "Press {Esc} to continue."]), async () => {
      for (;;) {
        const k = (await this.input.next()).k;
        if (k === "Esc" || k === "^U") return;
        if (k === "Tap" || k === "PickFile") continue;
        this.beep();
      }
    });
  }

  /** Ask a Y/N question. Returns true/false, or null for ^U. */
  async ask(question: string | string[], opts: { flush?: boolean } = {}): Promise<boolean | null> {
    const lines = Array.isArray(question) ? question : wrapText(question, this.fb.cols - 2);
    if (opts.flush) this.input.flush();
    const panel: Panel = {
      height: () => lines.length,
      draw: (fb, row) => {
        lines.forEach((l, i) => {
          fb.fill(row + i, 0, fb.cols, 32, 0);
          fb.text(row + i, 0, l, F_BRIGHT);
        });
        fb.setCursor(row + lines.length - 1, Math.min(fb.cols - 1, lines[lines.length - 1].length + 1));
        // (Y/N) can be tapped.
        const last = lines[lines.length - 1];
        const yn = last.lastIndexOf("(Y/N)");
        if (yn >= 0) {
          fb.setHot(row + lines.length - 1, yn + 1, 1, "Y");
          fb.setHot(row + lines.length - 1, yn + 3, 1, "N");
        }
      },
    };
    return this.withPanel(panel, async () => {
      for (;;) {
        const k = (await this.input.next()).k;
        const u = k.toUpperCase();
        if (u === "Y" || k === "^Y") return true;
        if (u === "N" || k === "^N") return false;
        if (k === "^U" || k === "Esc") return null;
        if (k === "Tap" || k === "PickFile") continue;
        this.beep();
      }
    });
  }

  /**
   * Ask for a line of text. `before` lines explain the question (help level
   * 2-3); file prompts show the directory under the help lines.
   */
  async prompt(question: string, opts: PromptOptions & { before?: string[]; file?: boolean; above?: Panel; after?: Panel; field?: Field } = {}): Promise<PromptResult> {
    const field = opts.field ?? new Field(opts.initial ?? "");
    const showHelp = this.helpLevel >= 2;
    const help = showHelp ? (opts.file && this.directoryOn ? FILE_PROMPT_HELP : PROMPT_HELP) : [];
    const before = showHelp ? (opts.before ?? []) : [];
    const pp = new PromptPanel(question, field, help, before);
    const dir = opts.file && this.directoryOn ? this.directory : null;
    let panel: Panel = pp;
    if (dir) {
      const app = this;
      const initial = field.value;
      // Typeahead: once something is typed, the directory shows only what matches it.
      const filter = () => (field.value !== initial ? field.value : "");
      const dirPanel: Panel = {
        // As many rows as there are files for, down to the bottom of the screen.
        height(cols: number) {
          dir.filter = filter();
          const avail = app.fb.rows - 1 - (opts.above?.height(cols) ?? 0) - pp.height() - 1 - (opts.after?.height(cols) ?? 0);
          return 1 + dir.wantedRows(cols, Math.max(4, avail));
        },
        minHeight: () => 1 + 1 + 3,
        draw(fb: Framebuffer, row: number) {
          fb.fill(row, 0, fb.cols, 32, 0);
          dir.filter = filter();
          dir.draw(fb, row + 1, this.height(fb.cols) - 1);
        },
      };
      panel = new StackPanel([pp, ...(opts.after ? [opts.after] : []), dirPanel]);
    } else if (opts.after) panel = new StackPanel([pp, opts.after]);
    if (opts.above) panel = new StackPanel([opts.above, panel]);
    try {
      return await this.withPanel(panel, () => editField(this.input, field, { ...opts, directory: dir }, this));
    } finally {
      if (dir) dir.filter = "";
    }
  }

  /** Resolve a name typed at a prompt against the logged directory. */
  resolvePath(name: string): string {
    return this.host.fs.resolve(this.logged, name.trim());
  }

  /** Find an existing file case-insensitively (for case-sensitive file systems). */
  async findExisting(path: string): Promise<string | null> {
    const st = await this.host.fs.stat(path).catch(() => null);
    if (st) return path;
    if (!this.host.fs.caseSensitive) return null;
    try {
      const dir = this.host.fs.dirname(path);
      const base = this.host.fs.basename(path).toLowerCase();
      const hit = (await this.host.fs.list(dir)).find((e) => e.name.toLowerCase() === base);
      return hit ? this.host.fs.join(dir, hit.name) : null;
    } catch {
      return null;
    }
  }

  /** Display name for a path: relative to the logged directory when inside it. */
  displayName(path: string): string {
    const dir = this.host.fs.dirname(path);
    let name = dir === this.logged ? this.host.fs.basename(path) : path;
    if (this.settings.uppercaseNames) name = name.toUpperCase();
    return name;
  }
}

export function escapeRich(s: string): string {
  return s.replace(/[{}]/g, (c) => c + c);
}

/** Wrap text at word boundaries to a width. */
export function wrapText(text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const w of para.split(" ")) {
      if (line && line.length + 1 + w.length > width) {
        out.push(line);
        line = w;
      } else line = line ? line + " " + w : w;
    }
    out.push(line);
  }
  return out;
}
