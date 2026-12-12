import { describe, expect, it } from "vitest";
import { Doc, SOFT_SPACE } from "../src/core/doc";
import { decodeDocument, encodeDocument } from "../src/core/wsfile";
import { alignParagraph, justifyText, wrapAtCursor } from "../src/core/align";
import { defaultFormat, dotFlag, parseRulerLine } from "../src/core/format";
import { evaluate, formatResult, blockTotal } from "../src/core/mathexpr";

const enc = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

describe("wsfile", () => {
  it("decodes hard/soft returns, soft spaces and print controls", () => {
    const bytes = enc("Hello\xA0world \x8D\nnext \x02bold\x02\r\nend\x1A");
    const d = decodeDocument(bytes);
    expect(d.lines.map((l) => l.end)).toEqual(["soft", "hard", "eof"]);
    expect(d.lines[0].text).toBe("Hello" + SOFT_SPACE + "world ");
    expect(d.lines[1].text).toBe("next \x02bold\x02");
  });
  it("round-trips", () => {
    const bytes = enc("Para one\xA0\xA0wraps \x8D\nhere.\r\n.LM 5\r\n\x13under\x13\r\n\x1A");
    const d = decodeDocument(bytes);
    const out = encodeDocument(d.lines, { header: d.header, blobs: d.blobs });
    expect([...out]).toEqual([...bytes]);
  });
  it("keeps WS5+ symmetrical sequences", () => {
    const seq = [0x1d, 0x08, 0x00, 0x33, 1, 2, 3, 4, 0x08, 0x00, 0x1d];
    const bytes = new Uint8Array([...enc("ab"), ...seq, ...enc("cd\r\n\x1A")]);
    const d = decodeDocument(bytes);
    const out = encodeDocument(d.lines, { header: d.header, blobs: d.blobs });
    expect([...out]).toEqual([...bytes]);
  });
  it("drops WordStar 5's page-break marker and keeps the hard return after it", () => {
    // Where a page ended when the file was saved: a 0Bh sequence, then CR and a high-bit LF.
    const marker = [0x1d, 0x20, 0x00, 0x0b, 0xef, 0x00, 0x37, 0x00, 0x00, 0x00, 0x8f, 0x33, 0x01, ...Array(19).fill(0), 0x20, 0x00, 0x1d];
    const bytes = new Uint8Array([...enc("--- LAST LINE OF A PAGE"), ...marker, 0x0d, 0x8a, ...enc("FIRST LINE OF THE NEXT\r\n\x1A")]);
    const d = decodeDocument(bytes);
    expect(d.lines.map((l) => [l.text, l.end])).toEqual([
      ["--- LAST LINE OF A PAGE", "hard"],
      ["FIRST LINE OF THE NEXT", "hard"],
      ["", "eof"],
    ]);
    expect(d.blobs.size).toBe(0);
  });
});

describe("justify", () => {
  it("distributes from the outermost gaps", () => {
    // 4 gaps, 3 extras -> gaps 1, 4, 2 (starting at the left)
    const r = justifyText("a b c d e", 12, false);
    expect(r.added).toEqual([1, 1, 0, 1]);
    const r2 = justifyText("a b c d e", 12, true);
    expect(r2.added).toEqual([1, 0, 1, 1]);
  });
});

describe("align", () => {
  it("reforms a paragraph to the margins", async () => {
    const doc = Doc.fromLines([
      { text: "The quick brown fox jumps over the lazy dog and keeps on running far away.", end: "hard" },
      { text: "", end: "eof" },
    ]);
    const fmt = defaultFormat();
    fmt.right = 30;
    fmt.justify = false;
    await alignParagraph(doc, 0, fmt, { tempIndent: 0 }, null);
    const texts = doc.lines.map((l) => l.text);
    expect(texts[0]).toBe("The quick brown fox jumps over ");
    expect(doc.lines[0].end).toBe("soft");
    for (const l of doc.lines) expect(l.text.trimEnd().length).toBeLessThanOrEqual(30);
    expect(doc.lines.filter((l) => l.end === "hard").length).toBe(1);
  });
  it("justifies all but the last line", async () => {
    const doc = Doc.fromLines([{ text: "aaa bbb ccc ddd eee fff ggg hhh", end: "eof" }]);
    const fmt = defaultFormat();
    fmt.right = 13;
    await alignParagraph(doc, 0, fmt, { tempIndent: 0 }, null);
    expect(doc.text(0).split(SOFT_SPACE).join(".")).toBe("aaa .bbb .ccc ");
    expect(doc.text(doc.lineCount - 1)).toBe("ggg hhh");
  });
  it("word wraps while typing", () => {
    const doc = Doc.fromLines([{ text: "hello there world", end: "eof" }]);
    const fmt = defaultFormat();
    fmt.right = 14;
    fmt.justify = false;
    const p = wrapAtCursor(doc, { line: 0, col: 17 }, fmt, 0, false);
    expect(doc.text(0)).toBe("hello there ");
    expect(doc.text(1)).toBe("world");
    expect(p).toEqual({ line: 1, col: 5 });
  });
});

describe("format", () => {
  it("parses rulers and classifies dot commands", () => {
    const r = parseRulerLine(".RR----!---#--R", defaultFormat());
    expect(r).toMatchObject({ left: 1, right: 15, tabs: [8], decimalTabs: [12] });
    expect(dotFlag(".lm 5")).toBe(".");
    expect(dotFlag(".pl 60")).toBe("1");
    expect(dotFlag(".he Header")).toBe(":");
    expect(dotFlag(".zz")).toBe("?");
  });
});

describe("math", () => {
  it("matches the manual's worked examples", () => {
    expect(formatResult(evaluate("2^3+4-5/6*7"))).toBe("6.16666666667");
    expect(formatResult(evaluate("2^(3+4-5)/6*7"))).toBe("4.66666666667");
    expect(formatResult(evaluate("2^((3+4-5)/6*7)"))).toBe("5.03968419958");
    expect(evaluate("sin(90)")).toBeCloseTo(1);
  });
  it("totals blocks", () => {
    expect(blockTotal("10 (5) -2 $1,000.50\n.lm 99").total).toBeCloseTo(1003.5);
  });
});

describe("double spacing", () => {
  it("keeps spacer lines when aligning from a spacer line", async () => {
    const { Doc } = await import("../src/core/doc");
    const { alignParagraph } = await import("../src/core/align");
    const { defaultFormat } = await import("../src/core/format");
    const doc = Doc.fromLines([
      { text: "aaa bbb ccc", end: "soft" },
      { text: "", end: "soft" },
      { text: "ddd eee fff", end: "hard" },
      { text: "", end: "eof" },
    ]);
    const fmt = { ...defaultFormat(), right: 12, justify: false, spacing: 2 };
    await alignParagraph(doc, 1, fmt, { tempIndent: 0 }, null);
    expect(doc.lines.map((l) => [l.text, l.end])).toEqual([
      ["aaa bbb ccc", "soft"],
      ["", "soft"],
      ["ddd eee fff", "hard"],
      ["", "eof"],
    ]);
  });
});
