/**
 * WordStar 5 windows: two documents (or two copies of one) on a split
 * screen. ^OK opens a window on a second file or moves to the other window,
 * ^OM sizes the current window (its ruler counts as a line; 0 gives each
 * window the whole screen in turn), ^KA and ^KG copy and move a block from
 * the other window, and the save and abandon commands close one window.
 */
import type { App } from "./app";
import type { Editor, SessionEnd } from "./editor";

export interface WindowArea {
  top: number;
  rows: number;
}

export class Windows {
  eds: Editor[];
  active = 0;
  /** ^OM: the size asked for and the window it was asked for; null = halves. */
  size: { which: number; n: number } | null = null;

  constructor(
    public app: App,
    ed: Editor,
  ) {
    this.eds = [ed];
  }

  get current(): Editor {
    return this.eds[this.active];
  }

  get split(): boolean {
    return this.eds.length === 2;
  }

  other(ed: Editor): Editor | null {
    if (!this.split) return null;
    const i = this.eds.indexOf(ed);
    return i < 0 ? null : this.eds[1 - i];
  }

  /** Window number for the status line: 1 = upper, 2 = lower; "" with one window. */
  numberOf(ed: Editor): string {
    if (!this.split) return "";
    return String(this.eds.indexOf(ed) + 1);
  }

  /**
   * The rows each window gets between `top` and `bottom`. A window that
   * gets no rows (^OM 0, the other window has the screen) is null.
   */
  areas(top: number, bottom: number): (WindowArea | null)[] {
    const total = Math.max(2, bottom - top);
    if (!this.split) return [{ top, rows: total }];
    if (this.size && this.size.n === 0) {
      return this.eds.map((_, i) => (i === this.active ? { top, rows: total } : null));
    }
    // The lower window needs its ruler and a line; the upper one a line.
    let upper = Math.floor(total / 2);
    if (this.size) upper = this.size.which === 0 ? this.size.n : total - this.size.n;
    upper = Math.max(1, Math.min(total - 2, upper));
    return [
      { top, rows: upper },
      { top: top + upper, rows: total - upper },
    ];
  }
}

/**
 * Edit `ed` until it is put away. With a second window open, saving or
 * abandoning closes only the window the cursor is in; the session ends
 * when the last window is closed.
 */
export async function editSession(app: App, ed: Editor): Promise<SessionEnd> {
  const w = new Windows(app, ed);
  const prev = app.windows;
  app.windows = w;
  try {
    for (;;) {
      const cur = w.current;
      const end = await cur.run();
      cur.ended = null;
      if (end === "switch") {
        if (w.split) w.active = 1 - w.active;
        continue;
      }
      if (w.split) {
        cur.onClose?.(end);
        w.eds.splice(w.active, 1);
        w.active = 0;
        w.size = null;
        continue;
      }
      return end;
    }
  } finally {
    app.windows = prev;
  }
}
