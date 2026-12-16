/**
 * WordStar 5 dialog boxes (Print, Margins & Tabs...): a double-line box with
 * a spaced title, each option shown as a label, its current setting in bold
 * and a reverse-video field holding the answer. Tab, Enter, ^X and the down
 * arrow move to the next field; Shift-Tab, ^E and the up arrow move back;
 * Enter on the last field, F10 or ^K accept the dialog; ^U, F2 or Esc
 * abandon it (manual: "Dialog boxes", Reference p. 120).
 */
import type { App } from "./app";
import type { Framebuffer } from "../screen/framebuffer";
import { F_BRIGHT, F_REVERSE } from "../screen/framebuffer";
import { centerPad, drawBox, editField, Field, rememberAnswer, type Panel } from "./ui";

export interface DialogItem {
  id: string;
  label: string;
  /** Label position: row inside the box (0 = first row under the top line) and screen column. */
  at: [number, number];
  /** Where the current setting is shown in bold, if anywhere. */
  show?: [number, number];
  /** The answer field: row, column, width. */
  field: [number, number, number];
  value: string;
  /** Text of the current setting (defaults to the value). */
  current?: string;
  /** Letters a one-character field accepts (upper case), e.g. "YN". */
  letters?: string;
  /** Digits only. */
  digits?: boolean;
  /** The file directory is shown under the box while this field is active; ^X moves into it. */
  directory?: boolean;
  /** Spaces in the field show as dots (Margins & Tabs). */
  dots?: boolean;
  /** Lines shown under the box while this field is active (e.g. the printer list). */
  below?: () => string[];
  recall?: string;
  /** ^P types a control character and ^N a carriage return (find text); they show as ^B, ^N ... */
  controls?: boolean;
  /** Longest answer (default: the field width, at least 64). */
  maxLength?: number;
}

/** How a find string shows: control characters as ^B, a carriage return as ^N. */
export function showControls(s: string): string {
  return s.replace(/\n/g, "^N").replace(/[\x00-\x1f]/g, (c) => "^" + String.fromCharCode(c.charCodeAt(0) + 64));
}

export class DialogBox implements Panel {
  active = 0;
  fields: Field[];
  /** Column of the title's first letter, where the manual's figure isn't centred. */
  titleCol?: number;
  /** Plain lines inside the box (rich text): [row, column, text]. */
  notes: Array<[number, number, string]> = [];

  constructor(
    public title: string,
    public rows: number,
    public items: DialogItem[],
  ) {
    this.fields = items.map((it) => new Field(it.value));
    this.fields.forEach((f, i) => {
      f.cursor = 0;
      f.active = i === 0;
    });
  }

  height() {
    return this.rows + 2;
  }

  /** Start in field i. */
  focus(i: number) {
    if (i < 0 || i >= this.items.length) return;
    this.fields.forEach((f, j) => (f.active = j === i));
    this.active = i;
  }

  value(id: string): string {
    const i = this.items.findIndex((it) => it.id === id);
    return i < 0 ? "" : this.fields[i].value;
  }

  draw(fb: Framebuffer, row: number) {
    drawBox(fb, row, this.title, Array.from({ length: this.rows }, () => ""), this.titleCol);
    // Columns are those of an 80-column screen; a wider one centres them.
    const pad = centerPad(fb.cols);
    for (const [r, c, t] of this.notes) fb.rich(row + 1 + r, c + pad, t, 0, F_BRIGHT);
    this.items.forEach((it, i) => {
      fb.text(row + 1 + it.at[0], it.at[1] + pad, it.label);
      if (it.show) {
        const cur = it.current ?? it.value;
        fb.text(row + 1 + it.show[0], it.show[1] + pad, it.controls ? showControls(cur) : cur, F_BRIGHT);
      }
      const [fr, fc0, fw] = it.field;
      const fc = fc0 + pad;
      const f = this.fields[i];
      const y = row + 1 + fr;
      fb.fill(y, fc, Math.min(fw, fb.cols - 1 - fc), 32, F_REVERSE);
      // Control characters take two columns (^B); the cursor counts them so.
      const text = it.controls ? showControls(f.value) : f.value;
      const at = it.controls ? showControls(f.value.slice(0, f.cursor)).length : f.cursor;
      const from = Math.max(0, at - fw + 1);
      const shown = text.slice(from, from + fw);
      fb.text(y, fc, it.dots ? shown.replace(/ /g, "\u00b7") : shown, F_REVERSE);
      if (f.active) fb.setCursor(y, Math.min(fc + fw - 1, fc + at - from));
    });
  }
}

export type DialogResult = Record<string, string> | null;

/**
 * Run a dialog until it is accepted (the answers by id) or abandoned (null).
 * `help` is shown by F1.
 */
export async function runDialog(app: App, box: DialogBox, help?: () => Promise<void>): Promise<DialogResult> {
  const dir = app.directoryOn ? app.directory : null;
  // Typeahead in a file field: once its answer is changed, the directory shows only names that match.
  const typed = () => {
    const i = box.active;
    const v = box.fields[i].value;
    return v !== box.items[i].value ? v : "";
  };
  const below: Panel = {
    height(cols: number) {
      const it = box.items[box.active];
      if (it.below) return 1 + it.below().length;
      if (it.directory && dir) {
        dir.filter = typed();
        return 1 + dir.wantedRows(cols, Math.max(4, app.fb.rows - 1 - box.height() - 1));
      }
      return 0;
    },
    minHeight() {
      const it = box.items[box.active];
      if (it.below) return 1 + it.below().length;
      return it.directory && dir ? 1 + 1 + 3 : 0;
    },
    draw(fb: Framebuffer, row: number) {
      const it = box.items[box.active];
      if (it.below) {
        fb.fill(row, 0, fb.cols, 32, 0);
        it.below().forEach((l, i) => {
          fb.fill(row + 1 + i, 0, fb.cols, 32, 0);
          fb.rich(row + 1 + i, 0, l, 0, F_BRIGHT);
        });
      } else if (it.directory && dir) {
        fb.fill(row, 0, fb.cols, 32, 0);
        dir.filter = typed();
        dir.draw(fb, row + 1, this.height(fb.cols) - 1);
      }
    },
  };
  const panel: Panel = {
    height: (cols) => box.height() + below.height(cols),
    minHeight: (cols) => box.height() + (below.minHeight?.(cols) ?? 0),
    draw: (fb, row) => {
      box.draw(fb, row);
      below.draw(fb, row + box.height());
    },
  };
  const answers = (): Record<string, string> => Object.fromEntries(box.items.map((it, i) => [it.id, box.fields[i].value]));
  if (dir) dir.filter = "";
  const done = () => {
    if (dir) dir.filter = "";
  };
  return app.withPanel(panel, async () => {
    const go = (i: number) => {
      box.fields[box.active].active = false;
      box.active = (i + box.items.length) % box.items.length;
      const f = box.fields[box.active];
      f.active = true;
      f.cursor = 0;
    };
    for (;;) {
      const it = box.items[box.active];
      const f = box.fields[box.active];
      const one = it.field[2] === 1;
      const exits = ["^I", "S-Tab", "^E", "F10", "^K", "F2", "F1"];
      if (!it.directory) exits.push("^X");
      const r = await editField(app.input, f, {
        maxLength: it.maxLength ?? Math.max(it.field[2], one ? 1 : 64),
        recall: it.recall,
        controls: it.controls,
        directory: it.directory ? dir : null,
        exitKeys: exits,
        filter: (s: string) => {
          if (it.digits && !/^\d$/.test(s)) return null;
          if (it.letters) {
            const u = s.toUpperCase();
            return it.letters.includes(u) ? u : null;
          }
          return s;
        },
        replaceOne: one,
        replaceFirst: true,
      }, app);
      if (r.kind === "cancel") return null;
      if (r.kind === "ok") {
        // Enter (or a file picked from the directory): the next field; on the last one, accept.
        if (box.active === box.items.length - 1) return answers();
        go(box.active + 1);
        continue;
      }
      if (r.kind !== "key") continue;
      switch (r.key) {
        case "^I":
        case "^X":
          go(box.active + 1);
          break;
        case "S-Tab":
        case "^E":
          go(box.active - 1);
          break;
        case "F10":
        case "^K":
          if (it.recall) rememberIfSet(it.recall, f.value);
          return answers();
        case "F1":
          if (help) await help();
          break;
        default:
          return null; // ^U, F2, Esc
      }
    }
  }).finally(done);
}

function rememberIfSet(key: string, v: string) {
  if (v) rememberAnswer(key, v);
}
