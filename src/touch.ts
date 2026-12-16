/**
 * Touch screens (phones and tablets): a toolbar with the keys a phone
 * keyboard lacks (a one-shot Ctrl, Esc, Tab, arrows, Del, ^K ^Q), a hidden
 * text field that brings up the on-screen keyboard, tapping (a highlighted
 * menu item runs it; a tap in the text moves the cursor; a file in the
 * directory opens it) and vertical swipes to scroll.
 */
import type { App } from "./app/app";
import { parseKeys } from "./app/keys";

const BUTTONS: { label: string; key: string; title: string }[] = [
  { label: "Ctrl", key: "CTRL", title: "Ctrl: the next key typed is a control key" },
  { label: "Esc", key: "Esc", title: "Esc (shorthand)" },
  { label: "Tab", key: "^I", title: "Tab" },
  { label: "←", key: "^S", title: "Left (^S)" },
  { label: "↑", key: "^E", title: "Up (^E)" },
  { label: "↓", key: "^X", title: "Down (^X)" },
  { label: "→", key: "^D", title: "Right (^D)" },
  { label: "Del", key: "Del", title: "Delete the character at the cursor" },
  { label: "^K", key: "^K", title: "Block & save menu" },
  { label: "^Q", key: "^Q", title: "Quick menu" },
  { label: "⚙\uFE0E", key: "Settings", title: "Settings (F12)" },
  { label: "⌨", key: "KBD", title: "Show or hide the keyboard" },
];

/** Turn a hot-spot label from the screen into keys. */
export function hotKeys(hot: string): { k: string; text?: string }[] {
  if (hot.startsWith("file:")) return [{ k: "PickFile", text: hot.slice(5) }];
  // A choice on screen that stands for a key of its own (the file types under "save as").
  if (hot.startsWith("key:")) return [{ k: hot.slice(4) }];
  if (hot === "◄┘") return [{ k: "^M" }]; // ◄┘
  if (hot === "Del" || hot === "Esc") return [{ k: hot }];
  if (hot === "Backspace") return [{ k: "^H" }];
  if (/^(S-|C-|A-)?F\d{1,2}$/.test(hot)) return [{ k: hot }];
  if (/^\^[A-Z@\\\]6-]$/.test(hot)) return [{ k: hot }];
  if (/^\^[A-Z][A-Z0-9?]$/.test(hot)) return parseKeys(hot).map((k) => ({ k }));
  if (hot.length === 1) return [{ k: hot }];
  return [];
}

export class TouchControls {
  private ctrlArmed = false;
  private toolbar: HTMLElement;
  private kbd: HTMLTextAreaElement;
  private ctrlButton: HTMLButtonElement | null = null;
  private wantKeyboard = true;
  enabled = false;
  private static readonly SENTINEL = "  ";

  constructor(
    private app: App,
    private canvas: HTMLCanvasElement,
  ) {
    this.toolbar = document.getElementById("toolbar")!;
    this.kbd = document.getElementById("kbd") as HTMLTextAreaElement;
    this.buildToolbar();
    this.listenKeyboard();
    this.listenPointer();
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener("resize", () => this.fit());
      vv.addEventListener("scroll", () => this.fit());
    }
    window.addEventListener("orientationchange", () => setTimeout(() => this.fit(), 300));
    this.update();
  }

  /** Show or hide the touch controls according to the setting. */
  update() {
    const mode = this.app.settings.touchControls;
    // "Auto": phones and tablets, whose main pointer is a finger (not touchscreen laptops).
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    this.enabled = mode === "on" || (mode === "auto" && coarse);
    document.body.classList.toggle("touch", this.enabled);
    this.toolbar.hidden = !this.enabled;
    if (!this.enabled) this.kbd.blur();
    this.fit();
  }

  /**
   * Keep the screen in the part of the window the on-screen keyboard leaves
   * visible, with the toolbar under it.
   */
  private fit() {
    const frame = document.getElementById("frame")!;
    if (!this.enabled) {
      frame.style.cssText = "";
      return;
    }
    const vv = window.visualViewport;
    const top = vv ? vv.offsetTop : 0;
    const height = vv ? vv.height : window.innerHeight;
    // With the on-screen keyboard up the toolbar sits on it, clear of the system bar.
    this.toolbar.classList.toggle("over-keyboard", height < window.innerHeight - 80);
    const tb = this.toolbar.offsetHeight || 44;
    frame.style.top = `${top}px`;
    frame.style.height = `${Math.max(100, height - tb)}px`;
    frame.style.bottom = "auto";
    this.toolbar.style.top = `${top + height - tb}px`;
  }

  /** Apply a pending one-shot Ctrl to a typed character. */
  filter(k: string): string {
    if (!this.ctrlArmed || k.length !== 1) return k;
    this.setCtrl(false);
    const c = k.toUpperCase();
    if (/^[A-Z@\]\\6-]$/.test(c)) return "^" + c;
    if (c === "[") return "Esc";
    return k;
  }

  private emit(k: string, extra: { text?: string; at?: { row: number; col: number } } = {}) {
    this.app.typeKey({ k: this.filter(k), ...extra });
  }

  private setCtrl(on: boolean) {
    this.ctrlArmed = on;
    this.ctrlButton?.classList.toggle("armed", on);
  }

  private buildToolbar() {
    for (const b of BUTTONS) {
      const el = document.createElement("button");
      el.type = "button";
      el.textContent = b.label;
      el.title = b.title;
      // Act on finger-up. Touches are handled as touch events and cancelled, so the
      // tap never moves the focus: on iOS a button that takes the focus from the
      // hidden text field closes the on-screen keyboard.
      el.addEventListener(
        "touchstart",
        (e) => {
          // While the keyboard is up, cancel the touch so the focus stays in the
          // hidden field. When it is down, leave the touch alone: iOS only opens
          // the keyboard from an ordinary tap.
          if (this.keyboardUp()) e.preventDefault();
          el.classList.add("down");
        },
        { passive: false },
      );
      el.addEventListener(
        "touchend",
        (e) => {
          e.preventDefault();
          if (!el.classList.contains("down")) return;
          el.classList.remove("down");
          this.press(b.key);
        },
        { passive: false },
      );
      el.addEventListener("touchcancel", () => el.classList.remove("down"));
      // Mouse and pen.
      el.addEventListener("mousedown", (e) => e.preventDefault());
      el.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "touch") return;
        e.preventDefault();
        el.classList.add("down");
      });
      el.addEventListener("pointerleave", (e) => {
        if (e.pointerType !== "touch") el.classList.remove("down");
      });
      el.addEventListener("pointerup", (e) => {
        if (e.pointerType === "touch") return;
        e.preventDefault();
        if (!el.classList.contains("down")) return;
        el.classList.remove("down");
        this.press(b.key);
      });
      // Keyboard activation (e.g. a hardware keyboard's Enter on a focused button) still works.
      el.addEventListener("click", (e) => {
        if (e.detail === 0) this.press(b.key);
      });
      if (b.key === "CTRL") this.ctrlButton = el;
      this.toolbar.appendChild(el);
    }
  }

  private press(key: string) {
    if (key === "KBD") {
      this.wantKeyboard = document.activeElement !== this.kbd;
      if (this.wantKeyboard) this.focusKeyboard();
      else this.kbd.blur();
      return;
    }
    if (key === "CTRL") {
      this.setCtrl(!this.ctrlArmed);
      // A control key is always followed by a typed key: bring the keyboard up.
      if (this.ctrlArmed) this.wantKeyboard = true;
    } else {
      this.setCtrl(false);
      // Toolbar keys are keyboard keys: they go through SmartKey; "Settings" passes straight on.
      this.app.typeKey({ k: key });
    }
    if (this.wantKeyboard && this.enabled) this.focusKeyboard();
  }

  private keyboardUp() {
    return document.activeElement === this.kbd;
  }

  private focusKeyboard() {
    if (document.activeElement === this.kbd) return;
    this.reset();
    this.kbd.focus({ preventScroll: true });
  }

  /** What the hidden field held after the last input we processed. */
  private seen = TouchControls.SENTINEL;
  private composing = false;
  /** Text a keydown event already delivered (some browsers also insert it into the field). */
  private keydownText = "";
  private keydownAt = 0;

  private reset() {
    const S = TouchControls.SENTINEL;
    this.kbd.value = S;
    this.seen = S;
    this.kbd.setSelectionRange(S.length, S.length);
  }

  /** Called for every keydown that produced keys (to avoid taking the same text twice). */
  noteKeydown(keys: string[]) {
    const t = keys.filter((k) => k.length === 1).join("");
    if (!t) return;
    this.keydownText = t;
    this.keydownAt = performance.now();
  }

  /**
   * Text from the on-screen keyboard arrives as input events on the hidden
   * field. Changes are taken as they happen, even while a predictive keyboard
   * is still composing a word, so each letter reaches WordStar at once.
   */
  private listenKeyboard() {
    const take = () => {
      const v = this.kbd.value;
      const old = this.seen;
      if (v === old) return;
      let p = 0;
      while (p < v.length && p < old.length && v[p] === old[p]) p++;
      const removed = old.length - p;
      let added = v.slice(p);
      this.seen = v;
      if (added && added === this.keydownText && performance.now() - this.keydownAt < 100) added = "";
      this.keydownText = "";
      for (let i = 0; i < removed; i++) this.emit("^H");
      for (const ch of added) this.emit(ch === "\n" ? "^M" : ch === "\t" ? "^I" : ch);
      // Start afresh when no word is being composed (keeps backspace working at "the start").
      if (!this.composing) this.reset();
      else if (v.length > 40) {
        // A very long composition: end it (blur resets the field) and carry on.
        this.kbd.blur();
        this.kbd.focus({ preventScroll: true });
      }
    };
    this.kbd.addEventListener("compositionstart", () => (this.composing = true));
    this.kbd.addEventListener("compositionend", () => {
      this.composing = false;
      setTimeout(take, 0);
    });
    this.kbd.addEventListener("input", () => take());
    this.kbd.addEventListener("blur", () => {
      this.composing = false;
      this.reset();
    });
  }

  /**
   * Taps and swipes on the screen. A mouse click works like a tap (on any
   * machine, toolbar or not), but dragging the mouse does not scroll.
   */
  private listenPointer() {
    let start: { x: number; y: number; id: number; moved: number; mouse: boolean } | null = null;
    const cell = (x: number, y: number) => {
      const r = this.canvas.getBoundingClientRect();
      const fb = this.app.fb;
      return {
        col: Math.floor(((x - r.left) / r.width) * fb.cols),
        row: Math.floor(((y - r.top) / r.height) * fb.rows),
        h: r.height / fb.rows,
      };
    };
    this.canvas.addEventListener("pointerdown", (e) => {
      const mouse = e.pointerType === "mouse";
      if (mouse && e.button !== 0) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: 0, mouse };
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (!start || e.pointerId !== start.id || start.mouse) return;
      const { h } = cell(e.clientX, e.clientY);
      const rows = Math.trunc((e.clientY - start.y) / h);
      // Finger up = text up = scroll down (^Z); finger down = ^W.
      while (start.moved < Math.abs(rows) && rows !== 0) {
        this.app.pushKey({ k: rows < 0 ? "^Z" : "^W" });
        start.moved++;
      }
      if (rows === 0 && start.moved) {
        start.y = e.clientY;
        start.moved = 0;
      }
    });
    this.canvas.addEventListener("pointerup", (e) => {
      if (!start || e.pointerId !== start.id) return;
      const s = start;
      start = null;
      if (s.moved || Math.hypot(e.clientX - s.x, e.clientY - s.y) > 12) return;
      // A mouse means a real keyboard: never bring up the on-screen one.
      if (!s.mouse && this.wantKeyboard && this.enabled) this.focusKeyboard();
      const { row, col } = cell(e.clientX, e.clientY);
      const hot = this.app.fb.hotAt(row, col);
      if (hot) {
        this.setCtrl(false);
        for (const k of hotKeys(hot)) this.app.pushKey(k);
      } else this.app.pushKey({ k: "Tap", at: { row, col } });
    });
    this.canvas.addEventListener("pointercancel", () => (start = null));
    // While the keyboard is up, cancelling the touch keeps the focus in the hidden
    // field (pointer events still arrive). touchend is where iOS lets a page bring
    // the keyboard up.
    this.canvas.addEventListener(
      "touchstart",
      (e) => {
        if (this.keyboardUp()) e.preventDefault();
      },
      { passive: false },
    );
    this.canvas.addEventListener("touchend", () => {
      if (this.wantKeyboard && this.enabled) this.focusKeyboard();
    });
  }
}
