import { describe, expect, it } from "vitest";
import { defaultSettings, mergeSettings } from "../src/app/settings";
import { CAPACITY, SmartKey, defsFromCodes, defsToCodes, readDefFile, showDefinition, writeDefFile } from "../src/app/smartkey";
import type { Key } from "../src/app/keys";
import { cp437ToUnicode } from "../src/core/cp437";

/** A screen to draw SmartKey's window on. */
function screen(rows = 25, cols = 80) {
  const cells = Array.from({ length: rows }, () => new Array<string>(cols).fill(" "));
  const attrs = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  const fb = {
    rows,
    cols,
    cursor: { row: 0, col: 0 },
    fill(r: number, c: number, n: number, ch: number, f: number) {
      for (let i = 0; i < n; i++) {
        cells[r][c + i] = cp437ToUnicode(ch);
        attrs[r][c + i] = f;
      }
    },
    text(r: number, c: number, s: string, f: number) {
      [...s].forEach((ch, i) => {
        if (c + i < cols) {
          cells[r][c + i] = ch;
          attrs[r][c + i] = f;
        }
      });
      return c + s.length;
    },
    setCursor(r: number, c: number) {
      fb.cursor = { row: r, col: c };
    },
    line: (r: number) => cells[r].join("").trimEnd(),
    attr: (r: number, c: number) => attrs[r][c],
  };
  return fb;
}

function setup() {
  const settings = defaultSettings("mac");
  const out: Key[] = [];
  let saves = 0;
  const sk = new SmartKey({
    settings,
    pushKey: (k) => out.push(k),
    redraw: () => {},
    beep: () => {},
    saveSettings: async () => void saves++,
    cursorRow: () => 5,
    rows: () => 25,
  });
  /**
   * Type keys: characters, or tokens in angle brackets: <^K>, <F5>, <S-F3>,
   * <Del>, <Esc>, and PC keys by name as the keyboard sends them: <Enter> (^M),
   * <BkSp> (^H), <Home> (^Q E) ...
   */
  const PC: Record<string, string[]> = { Enter: ["^M"], BkSp: ["^H"], Tab: ["^I"], Up: ["^E"], Home: ["^Q", "E"], End: ["^Q", "X"] };
  const type = (s: string) => {
    for (const m of s.matchAll(/<([^>]+)>|(.)/gs)) {
      const t = m[1] ?? m[2];
      if (m[1] && PC[t]) PC[t].forEach((k, i) => sk.feed({ k, name: i === 0 ? t : "" }));
      else sk.feed({ k: t });
    }
  };
  const take = () => out.splice(0).map((k) => k.k).join(" ");
  return { sk, settings, type, take, saves: () => saves };
}

describe("SmartKey II Plus", () => {
  it("is on by default: ` defines keys, ~ is the supershift key", () => {
    const s = defaultSettings("mac");
    expect(s.smartKey).toBe(true);
    expect(s.smartKeyEscape).toBe("`".charCodeAt(0));
    expect(s.smartKeyLeadIn).toBe("~".charCodeAt(0));
  });

  it("passes keys through until something is defined", () => {
    const { type, take } = setup();
    type("ab<^K><Esc><Del><F1><Enter>");
    expect(take()).toBe("a b ^K Esc Del F1 ^M");
  });

  it("defines a key with ` key definition ` (the photo: / types andy, two Enters, F5, two Dels)", () => {
    const { type, take, settings, saves, sk } = setup();
    type("`/andy<Enter><Enter><F5><Del><Del>");
    expect(take()).toBe(""); // nothing reaches WordStar while defining
    expect(sk.promptText()).toBe("Define </> to <andy[Enter][Enter][F5][Del][Del]");
    type("`");
    expect(sk.defining).toBe(false);
    expect(saves()).toBe(1);
    expect(settings.smartKeyDefs["/"]).toEqual([
      { k: "a" }, { k: "n" }, { k: "d" }, { k: "y" },
      { k: "^M", n: "Enter" }, { k: "^M", n: "Enter" }, { k: "F5" }, { k: "Del" }, { k: "Del" },
    ]);
    // Played back: the keys go to WordStar (F5 then does what F5 does there).
    type("x/y");
    expect(take()).toBe("x a n d y ^M ^M F5 Del Del y");
  });

  it("puts control keys and named PC keys in definitions, and shows them", () => {
    const { type, take, sk } = setup();
    type("`<F9><^K>d<Home>end<BkSp><S-F3><A-F2><C-F10>");
    expect(sk.promptText()).toBe("Define <[F9]> to <[^K]d[Home]end[BkSp][Shift-F3][Alt-F2][^F10]");
    type("`<F9>");
    expect(take()).toBe("^K d ^Q E e n d ^H S-F3 A-F2 C-F10");
  });

  it("defines function keys, control keys and PC keys themselves", () => {
    const { type, take, settings } = setup();
    type("`<F5>hello`");
    type("`<^R>world`");
    type("`<Home>top`");
    expect(Object.keys(settings.smartKeyDefs).sort()).toEqual(["F5", "^R", "{Home}"]);
    type("<F5><^R><Home>");
    expect(take()).toBe("h e l l o w o r l d t o p");
    // Enter (^M from the Enter key) and Ctrl-M are different keys to SmartKey.
    type("`<Enter>E`<^M><Enter>");
    expect(take()).toBe("^M E");
  });

  it("shows its window at the bottom of the screen while defining", () => {
    const { type, sk } = setup();
    const fb = screen();
    sk.drawOverlay(fb);
    expect(fb.line(20)).toBe(""); // nothing while idle
    type("`");
    sk.drawOverlay(fb);
    expect(fb.line(20)).toMatch(/^ SmartKey II Plus IBM-PC v2\.1A +\. +SMART=` +SS=~ +30000$/);
    expect(fb.line(20).indexOf("SMART=")).toBe(42);
    expect(fb.line(20).indexOf("SS=~")).toBe(57);
    expect(fb.line(21)).toBe("═".repeat(80)); // a double rule under the banner
    expect(fb.attr(20, 0)).not.toBe(0); // reverse video
    expect(fb.attr(23, 40)).not.toBe(0); // the panel too
    expect(fb.cursor).toEqual({ row: 22, col: 0 });
    type("/ab<Enter>");
    sk.drawOverlay(fb);
    expect(fb.line(22)).toBe("Define </> to <ab[Enter]");
    expect(fb.cursor).toEqual({ row: 22, col: "Define </> to <ab[Enter]".length });
  });

  it("wraps a long definition over the panel's rows", () => {
    const { type, sk } = setup();
    const fb = screen();
    type("`q" + "x".repeat(150));
    sk.drawOverlay(fb);
    expect(fb.line(22).length).toBe(79);
    expect(fb.line(24)).toMatch(/^x+$/);
  });

  it("returns a key to its own meaning with ` key `", () => {
    const { type, take, settings } = setup();
    type("`/<^I>`/");
    expect(take()).toBe("^I");
    type("`/`/");
    expect(take()).toBe("/");
    expect(settings.smartKeyDefs["/"]).toBeUndefined();
    // Defining a key as itself does the same.
    type("`qhello``qq`q");
    expect(take()).toBe("q");
  });

  it("is not recursive", () => {
    const { type, take } = setup();
    type("`@Englebert``#@@`#");
    expect(take()).toBe("@ @");
  });

  it("redefining a key replaces the old definition", () => {
    const { type, take } = setup();
    type("`aone``atwo`a");
    expect(take()).toBe("t w o");
  });

  it("`` types a backtick", () => {
    const { type, take, sk } = setup();
    type("a``b");
    expect(take()).toBe("a ` b");
    expect(sk.defining).toBe(false);
  });

  it("supershift: ~a is a different key from a, and ~~ types ~", () => {
    const { type, take, settings, sk } = setup();
    type("`~apqr`");
    expect(settings.smartKeyDefs["~a"]).toEqual([{ k: "p" }, { k: "q" }, { k: "r" }]);
    type("a~ab~~");
    expect(take()).toBe("a p q r b ~");
    // Supershifted function keys too.
    type("`~<F5>zap`");
    expect(sk.promptText()).toBe("");
    type("<F5>~<F5>");
    expect(take()).toBe("F5 z a p");
    // A supershifted key with no definition is the key.
    type("~x");
    expect(take()).toBe("x");
  });

  it("shows a supershifted key being defined", () => {
    const { type, sk } = setup();
    type("`~");
    expect(sk.promptText()).toBe("Define <~");
    type("<F2>u");
    expect(sk.promptText()).toBe("Define <~[F2]> to <u");
  });

  it("does not take the SMART key while SmartKey is off, nor program keys", () => {
    const { type, take, settings, sk } = setup();
    settings.smartKey = false;
    type("`a`");
    expect(take()).toBe("` a `");
    settings.smartKey = true;
    sk.feed({ k: "z", synthetic: true });
    sk.feed({ k: "Paste", text: "hi" });
    expect(take()).toBe("z Paste");
  });

  it("refuses definitions past its space", () => {
    const { type, settings } = setup();
    type("`a" + "x".repeat(CAPACITY + 10) + "`");
    expect(settings.smartKeyDefs["a"]).toHaveLength(CAPACITY);
  });

  it("drops the rest of a several-key PC key it has a definition for", () => {
    const { type, take } = setup();
    type("`<End>bye`<End>x");
    expect(take()).toBe("b y e x");
  });
});

describe("SmartKey settings", () => {
  it("turns SmartKey 3.2's saved definitions (key codes) into keys", () => {
    const s = mergeSettings({ smartKeyEscape: 0x7e, smartKeyLeadIn: -1, smartKeyDefs: { "64": [0x31, 0x0d], "225": [0x70] } }, "mac");
    expect(s.smartKeyEscape).toBe(0x60);
    expect(s.smartKeyLeadIn).toBe(0x7e);
    expect(s.smartKeyDefs).toEqual({ "@": [{ k: "1" }, { k: "^M" }], "~a": [{ k: "p" }] });
  });

  it("keeps a SMART key the user chose", () => {
    const s = mergeSettings({ smartKeyEscape: 0x5c, smartKeyLeadIn: -1 }, "mac");
    expect(s.smartKeyEscape).toBe(0x5c);
    expect(s.smartKeyLeadIn).toBe(-1);
  });

  it("keeps definitions with function keys and PC keys", () => {
    const defs = { "{Home}": [{ k: "^Q", n: "Home" }, { k: "E", n: "" }], F5: [{ k: "x" }] };
    expect(mergeSettings({ smartKeyDefs: defs }, "mac").smartKeyDefs).toEqual(defs);
  });

  it("lists definitions as SmartKey shows them", () => {
    expect(showDefinition("{Home}", [{ k: "^Q", n: "Home" }, { k: "E", n: "" }, { k: "^K" }, { k: "S-F1" }])).toBe("[Home] [Home][^K][Shift-F1]");
    expect(showDefinition("~a", [{ k: "b" }])).toBe("~a b");
  });
});

describe("CP/M definition files (.DEF)", () => {
  it("round-trip in the 1K format", () => {
    const defs = { "64": [...Buffer.from("15T15L\r")], "47": [9], "225": [...Buffer.from("pqrst")] };
    const bytes = writeDefFile(0x7e, defs);
    expect(bytes.length).toBe(1024);
    expect(bytes[512]).toBe(0x7e);
    // Key table: word pointers relative to the heap; the last byte of each string has bit 7 set.
    const p = bytes[47 * 2] | (bytes[47 * 2 + 1] << 8);
    expect(p).toBe(1);
    expect(bytes[512 + p]).toBe(0x89);
    // Next free pointer in the last two bytes.
    expect(bytes[512 + 510] | (bytes[512 + 511] << 8)).toBe(1 + 1 + 7 + 5);
    expect(readDefFile(bytes)).toEqual({ escape: 0x7e, defs });
  });

  it("hold the definitions made of characters and control keys; others are counted", () => {
    const defs = { "@": [{ k: "1" }, { k: "^M", n: "Enter" }], "~a": [{ k: "p" }], F5: [{ k: "x" }], b: [{ k: "F2" }] };
    const { codes, skipped } = defsToCodes(defs);
    expect(codes).toEqual({ "64": [0x31, 0x0d], "225": [0x70] });
    expect(skipped).toBe(2);
    expect(defsFromCodes(codes)).toEqual({ "@": [{ k: "1" }, { k: "^M" }], "~a": [{ k: "p" }] });
  });

  it("rejects files that are not definition files", () => {
    expect(readDefFile(new Uint8Array(10))).toBeNull();
    const bad = new Uint8Array(1024);
    bad[0] = 0xff;
    bad[1] = 0x01;
    expect(readDefFile(bad)).toBeNull();
  });
});
