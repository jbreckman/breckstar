/** Development-only helpers for driving the program from the console (not in production builds). */
import type { App } from "./app/app";

export function installDevtools(app: App) {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const ws = {
    app,
    /** Push keys ("^K", "B", "Esc", ...), then wait for the program to settle. */
    async keys(...seq: (string | string[])[]) {
      for (const s of seq) for (const k of Array.isArray(s) ? s : [s]) app.pushKey({ k });
      await wait(250);
      return ws.screen();
    },
    async type(t: string) {
      for (const c of t) app.pushKey({ k: c === "\n" ? "^M" : c });
      await wait(250);
      return ws.screen();
    },
    /** Screen rows a..b as text; runs of 2+ blanks shown as ·n. */
    rows(a = 0, b = 999) {
      const fb = app.fb;
      const out: string[] = [];
      for (let r = a; r < Math.min(b, fb.rows); r++) out.push(r + ":" + fb.rowText(r).replace(/ {2,}/g, (m) => "·" + m.length));
      return out.join("\n");
    },
    screen() {
      return ws.rows();
    },
  };
  (window as unknown as { ws: typeof ws }).ws = ws;
}
