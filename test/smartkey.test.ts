import { describe, expect, it } from "vitest";
import { defaultSettings } from "../src/app/settings";
import { SmartKey, readDefFile, showDefinition, writeDefFile } from "../src/app/smartkey";

function setup(opts: { leadIn?: string } = {}) {
  const settings = defaultSettings("mac");
  if (opts.leadIn) settings.smartKeyLeadIn = opts.leadIn.charCodeAt(0);
  const out: string[] = [];
  let saves = 0;
  const sk = new SmartKey({
    settings,
    pushKey: (k) => out.push(k.k),
    redraw: () => {},
    beep: () => {},
    saveSettings: async () => void saves++,
    cursorRow: () => 5,
    rows: () => 25,
  });
  /** Type keys: single characters, or tokens in angle brackets (<^M>, <Esc>, <F1>). */
  const type = (s: string) => {
    for (const m of s.matchAll(/<([^>]+)>|(.)/gs)) sk.feed({ k: m[1] ?? m[2] });
  };
  const take = () => out.splice(0).join("");
  return { sk, settings, type, take, saves: () => saves };
}

describe("SmartKey", () => {
  it("is on by default with ~ as the escape character", () => {
    const s = defaultSettings("mac");
    expect(s.smartKey).toBe(true);
    expect(s.smartKeyEscape).toBe(0x7e);
    expect(s.smartKeyLeadIn).toBe(-1);
  });

  it("passes keys through until something is defined", () => {
    const { type, take } = setup();
    type("abc<^K><Esc><Del><F1>");
    expect(take()).toBe("abc^KEscDelF1");
  });

  it("defines a key (the manual's ED 'Page' macro) and sends nothing while defining", () => {
    const { type, take, settings, saves } = setup();
    type("~@15T15L<^M>~");
    expect(take()).toBe("");
    expect(showDefinition(0x40, settings.smartKeyDefs["64"])).toBe("@ 15T15L^M");
    expect(saves()).toBe(1);
    type("x@y");
    expect(take()).toBe("x15T15L^My");
  });

  it("defines / as a tab and removes a definition with <esc><key><esc>", () => {
    const { type, take } = setup();
    type("~/<^I>~/");
    expect(take()).toBe("^I");
    type("~/~/");
    expect(take()).toBe("/");
    type("~*~*");
    expect(take()).toBe("*");
  });

  it("<esc><key><key><esc> also returns a key to its own code", () => {
    const { type, take, settings } = setup();
    type("~qhello~~qq~q");
    expect(take()).toBe("q");
    expect(settings.smartKeyDefs["113"]).toBeUndefined();
  });

  it("is not recursive", () => {
    const { type, take } = setup();
    type("~@Englebert~~#@@~#");
    expect(take()).toBe("@@");
  });

  it("redefining a key replaces the old definition", () => {
    const { type, take } = setup();
    type("~aone~~atwo~a");
    expect(take()).toBe("two");
  });

  it("toggles hex mode with <esc><esc> and reads hex definitions (\\ = DC2)", () => {
    const { sk, type, take, settings } = setup();
    type("~~");
    expect(sk.hex).toBe(true);
    type("~\\12h~");
    expect(settings.smartKeyDefs["92"]).toEqual([0x12]);
    // Only the last two hex digits before the delimiter count; values over 7F are ignored.
    type("~!1234 FF 41.~");
    expect(settings.smartKeyDefs["33"]).toEqual([0x34, 0x41]);
    type("~~");
    expect(sk.hex).toBe(false);
    type("\\!");
    expect(take()).toBe("^R4A");
  });

  it("the escape character itself cannot be typed while SmartKey is on", () => {
    const { type, take, settings } = setup();
    type("a~");
    expect(take()).toBe("a");
    settings.smartKey = false;
    type("~");
    expect(take()).toBe("~");
  });

  it("uses a lead-in character to tag keys (application note 02/82)", () => {
    const { type, take, settings } = setup({ leadIn: "`" });
    // With ` as the lead-in: `a passes a, `` passes `.
    type("`abcd`ef``");
    expect(take()).toBe("abcdef`");
    // Define tagged a; inside the definition `s is just s.
    type("~`apqr`st~");
    expect(settings.smartKeyDefs[String(0x80 | 0x61)]).toEqual([...Buffer.from("pqrst")]);
    expect(showDefinition(0xe1, settings.smartKeyDefs["225"])).toBe(".a pqrst");
    type("`abcd`ef``");
    expect(take()).toBe("pqrstbcdef`");
    type("a");
    expect(take()).toBe("a");
  });

  it("ignores keys with no code while defining and passes synthetic keys", () => {
    const { sk, type, take, settings } = setup();
    type("~zA<F1>B~");
    expect(settings.smartKeyDefs["122"]).toEqual([0x41, 0x42]);
    sk.feed({ k: "z", synthetic: true });
    expect(take()).toBe("z");
  });

  it("refuses definitions past the 509-byte heap", () => {
    const { type, settings } = setup();
    type("~a" + "x".repeat(300) + "~");
    type("~b" + "y".repeat(300) + "~");
    expect(settings.smartKeyDefs["97"]).toHaveLength(300);
    expect(settings.smartKeyDefs["98"]).toBeUndefined();
  });
});

describe("SmartKey definition files", () => {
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

  it("rejects files that are not definition files", () => {
    expect(readDefFile(new Uint8Array(10))).toBeNull();
    const bad = new Uint8Array(1024);
    bad[0] = 0xff;
    bad[1] = 0x01;
    expect(readDefFile(bad)).toBeNull();
  });
});
