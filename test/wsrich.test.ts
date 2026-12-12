import { describe, it, expect } from "vitest";
import { Doc, SOFT_SPACE, type Line } from "../src/core/doc";
import { alignParagraph, centerLine } from "../src/core/align";
import { FormatTracker, parseDot } from "../src/core/format";
import { encodeDocument } from "../src/core/wsfile";
import { defaultPageSetup, paragraphText, type RichDoc, type RichParagraph, type Run } from "../src/core/rich";
import { richToWs, wsToRich } from "../src/formats/wsrich";
import { richToRtf, rtfToRich } from "../src/formats/rtf";
import { docxToRich, richToDocx } from "../src/formats/docx";
import { fdxToRich, richToFdx } from "../src/formats/fdx";
import { htmlToRich, kindForName, loadDocument, loadNondocument, saveDocument } from "../src/formats/io";

const S = SOFT_SPACE;
const hard = (text: string): Line => ({ text, end: "hard" });

function para(text: string | Run[], extra: Partial<RichParagraph> = {}): RichParagraph {
  const runs = typeof text === "string" ? (text ? [{ text }] : []) : text;
  return { runs, align: "left", leftIndent: 0, firstIndent: 0, rightEdge: 65, lineSpacing: 1, ...extra };
}

function styled(p: RichParagraph): string {
  return p.runs
    .map((r) => {
      const f = [r.bold && "b", r.doubleStrike && "d", r.italic && "i", r.underline && "u", r.strike && "s", r.superscript && "sup", r.subscript && "sub"]
        .filter(Boolean)
        .join(",");
      return f ? `[${f}:${r.text}]` : r.text;
    })
    .join("");
}

function shape(p: RichParagraph) {
  const blank = !paragraphText(p);
  return blank
    ? { blank: true, pageBreakBefore: !!p.pageBreakBefore }
    : {
        text: styled(p),
        align: p.align,
        leftIndent: p.leftIndent,
        firstIndent: p.firstIndent,
        rightEdge: p.rightEdge,
        lineSpacing: p.lineSpacing,
        pageBreakBefore: !!p.pageBreakBefore,
      };
}

/** Re-align every paragraph with WordStar's own ^B implementation. */
async function realign(lines: Line[]): Promise<Line[]> {
  const doc = Doc.fromLines(lines);
  const tracker = new FormatTracker(doc);
  let i = 0;
  while (i < doc.lineCount) {
    if (parseDot(doc.text(i)) || !doc.text(i).replace(new RegExp(S, "g"), "").trim()) {
      i++;
      continue;
    }
    const r = await alignParagraph(doc, i, tracker.at(i), { tempIndent: 0 }, null);
    i = r.nextLine;
  }
  return doc.lines.map((l) => ({ ...l }));
}

const LONG =
  "WordStar was a word processor application for microcomputers. It was the most popular word processor of the early 1980s and remained in use for years afterwards.";

// ---------------------------------------------------------------------------

describe("wsToRich", () => {
  it("reads page setup, margins, styles, justification and centering from WordStar lines", async () => {
    const doc = Doc.fromLines([
      hard(".PL 60"),
      hard(".MT 4"),
      hard(".MB 6"),
      hard(".PO 10"),
      hard(".PN 3"),
      hard(".HE My Header      Page #"),
      hard(".FO Footer"),
      hard(".. a comment"),
      hard(".LM 6"),
      hard(".RM 50"),
      hard("This is \x02bold\x02 and \x13underlined\x13 text. " + LONG),
      hard(""),
      hard("A centered title"),
      hard(".OJ OFF"),
      hard(LONG),
      hard(".PA"),
      hard(".PM 1"),
      hard("1.\tHanging indent paragraph with enough words to wrap onto a second line of text."),
      hard(".PM 0"),
      hard("     Indented first line with hard spaces, long enough to wrap onto another line."),
      { text: "", end: "eof" },
    ]);
    const tracker = new FormatTracker(doc);
    // Align the way WordStar would.
    for (let i = 0; i < doc.lineCount; i++) {
      const t = doc.text(i);
      if (parseDot(t) || !t.trim()) continue;
      if (t === "A centered title") {
        centerLine(doc, i, tracker.at(i));
        continue;
      }
      const r = await alignParagraph(doc, i, tracker.at(i), { tempIndent: 0 }, null);
      i = r.nextLine - 1;
    }
    expect(doc.lines.some((l) => l.end === "soft")).toBe(true);

    const rich = wsToRich(doc.lines);
    expect(rich.page).toMatchObject({
      pageLength: 60,
      marginTop: 4,
      marginBottom: 6,
      pageOffset: 10,
      startPage: 3,
      header: ["My Header      Page #"],
      footer: ["Footer"],
    });
    const ps = rich.paragraphs;
    expect(ps).toHaveLength(6);
    expect(styled(ps[0])).toBe("This is [b:bold] and [u:underlined] text. " + LONG);
    expect(ps[0]).toMatchObject({ align: "justify", leftIndent: 5, firstIndent: 0, rightEdge: 50 });
    expect(paragraphText(ps[1])).toBe("");
    expect(ps[2]).toMatchObject({ align: "center", leftIndent: 5, rightEdge: 50 });
    expect(paragraphText(ps[2])).toBe("A centered title");
    expect(ps[3]).toMatchObject({ align: "left", leftIndent: 5 });
    expect(paragraphText(ps[3])).toBe(LONG);
    expect(ps[4]).toMatchObject({ pageBreakBefore: true, leftIndent: 5, firstIndent: -5, align: "left" }); // .OJ OFF in effect
    expect(paragraphText(ps[4])).toBe("1.\tHanging indent paragraph with enough words to wrap onto a second line of text.");
    expect(ps[5]).toMatchObject({ leftIndent: 5, firstIndent: 0 });
    expect(paragraphText(ps[5]).startsWith("Indented first line")).toBe(true);
  });

  it("joins soft lines, handles hyphens, line spacing, form feeds and odd characters", () => {
    const lines: Line[] = [
      hard(".LS 2"),
      { text: "Inter\x1F", end: "soft" },
      { text: "", end: "soft" },
      { text: "national " + S + S + "news,\x1Esoft-", end: "soft" },
      { text: "", end: "soft" },
      { text: "hyphen\x0Fbound\x0C", end: "hard" },
      { text: "Col1" + S + S + S + "Col2\t\x19it\x19\uE123", end: "hard" },
      { text: "Second: \x04dark\x04 \x18x\x18 H\x16" + "2\x16O x\x142\x14", end: "eof" },
    ];
    const rich = wsToRich(lines);
    expect(rich.paragraphs.map(paragraphText)).toEqual(["International news,soft-hyphen bound", "Col1   Col2\tit", "Second: dark x H2O x2"]);
    expect(rich.paragraphs[0].lineSpacing).toBe(2);
    expect(rich.paragraphs[1].pageBreakBefore).toBe(true);
    expect(styled(rich.paragraphs[2])).toBe("Second: [d:dark] [s:x] H[sub:2]O x[sup:2]");
    expect(styled(rich.paragraphs[1])).toBe("Col1   Col2\t[i:it]");
  });

  it("keeps long hard lines unwrapped (text files) and carries toggles across lines", () => {
    const long = "x".repeat(90);
    const rich = wsToRich([hard("\x02start"), hard("still bold\x02 plain"), { text: long, end: "eof" }]);
    expect(styled(rich.paragraphs[0])).toBe("[b:start]");
    expect(styled(rich.paragraphs[1])).toBe("[b:still bold] plain");
    expect(rich.paragraphs[2].rightEdge).toBe(90);
  });
});

describe("richToWs", () => {
  const sample = (): RichDoc => ({
    paragraphs: [
      para([{ text: "Chapter One", bold: true, underline: true }], { align: "center" }),
      para(""),
      para([{ text: "Justified " }, { text: "styled", italic: true }, { text: " text. " + LONG }], { align: "justify" }),
      para(""),
      para(LONG, { leftIndent: 5, firstIndent: 5, rightEdge: 60 }),
      para("1)\t" + LONG, { leftIndent: 5, firstIndent: -5, align: "justify" }),
      para(LONG, { lineSpacing: 2, align: "justify" }),
      para("...dots at the start must not become a dot command. " + LONG, { pageBreakBefore: true }),
      para("Signed", { align: "right" }),
    ],
    page: { ...defaultPageSetup(), header: ["Head #"], pageOffset: 12, marginTop: 6 },
  });

  it("emits dot commands only for non-defaults and on change", () => {
    const lines = richToWs(sample());
    const dots = lines.filter((l) => l.text.startsWith(".")).map((l) => l.text);
    expect(dots).toEqual([
      ".MT 6",
      ".PO 12",
      ".HE Head #",
      ".OJ OFF",
      ".OJ ON",
      ".LM 6",
      ".RM 60",
      ".OJ OFF",
      ".RM 65",
      ".PM 1",
      ".OJ ON",
      ".LM 1",
      ".PM 0",
      ".LS 2",
      ".PA",
      ".LS 1",
      ".OJ OFF",
    ]);
    // No body line may look like a dot command.
    const body = lines.filter((l) => !/^\.[A-Z]{2}/.test(l.text));
    expect(body.every((l) => !l.text.startsWith("."))).toBe(true);
    expect(lines[lines.length - 1]).toEqual({ text: "", end: "eof" });
    expect(lines[lines.length - 2].end).toBe("hard");
  });

  it("lays paragraphs out exactly as WordStar's ^B would", async () => {
    const doc = sample();
    // Centered/right lines are not ^B material; check the rest.
    doc.paragraphs = doc.paragraphs.filter((p) => p.align !== "center" && p.align !== "right");
    const lines = richToWs(doc);
    expect(lines.filter((l) => l.end === "soft").length).toBeGreaterThan(5);
    expect(lines.some((l) => l.text.slice(1).includes(S) && l.end === "soft")).toBe(true); // justified
    const again = await realign(lines);
    expect(again).toEqual(lines);
  });

  it("round-trips rich -> ws -> rich", () => {
    const src = sample();
    const back = wsToRich(richToWs(src));
    expect(back.paragraphs.map(shape)).toEqual(src.paragraphs.map(shape));
    expect(back.page).toMatchObject({ header: ["Head #"], pageOffset: 12, marginTop: 6, footer: [], pageNumbers: true });
  });

  it("encodes to bytes that WordStar reads back", () => {
    const lines = richToWs(sample());
    const bytes = encodeDocument(lines);
    expect(bytes.includes(0x8d)).toBe(true); // soft returns
    expect(bytes.includes(0xa0)).toBe(true); // soft spaces
  });

  it("replaces characters CP437 cannot hold", () => {
    const lines = richToWs({ paragraphs: [para("caf\u00e9 \u2603 \u201cq\u201d")], page: defaultPageSetup() });
    expect(lines.find((l) => l.text.includes("caf"))?.text).toBe('caf\u00e9 ? "q"');
  });
});

describe("round trips through WordStar", () => {
  const richSample = (): RichDoc => ({
    paragraphs: [
      para([{ text: "Title", bold: true }], { align: "center" }),
      para(""),
      para([{ text: "Body with " }, { text: "underline", underline: true }, { text: " and " }, { text: "x", superscript: true }, { text: ". " + LONG }], {
        align: "justify",
      }),
      para(LONG, { leftIndent: 10, firstIndent: -4, rightEdge: 60 }),
      para("New page paragraph " + LONG, { pageBreakBefore: true, lineSpacing: 2 }),
      para("Right", { align: "right" }),
    ],
    page: { ...defaultPageSetup(), header: ["Page #"], footer: ["Footer"], marginTop: 6, marginBottom: 6, pageOffset: 10 },
  });

  it("RTF -> WS -> RTF", () => {
    const fromRtf = rtfToRich(richToRtf(richSample()));
    const viaWs = wsToRich(richToWs(fromRtf));
    expect(viaWs.paragraphs.map(shape)).toEqual(fromRtf.paragraphs.map(shape));
    expect(viaWs.page).toMatchObject({ header: ["Page #"], footer: ["Footer"], marginTop: 6, marginBottom: 6, pageOffset: 10 });
    const again = rtfToRich(richToRtf(viaWs));
    expect(again.paragraphs.map(shape)).toEqual(fromRtf.paragraphs.map(shape));
  });

  it("DOCX -> WS -> DOCX", async () => {
    const fromDocx = await docxToRich(await richToDocx(richSample()));
    const viaWs = wsToRich(richToWs(fromDocx));
    expect(viaWs.paragraphs.map(shape)).toEqual(fromDocx.paragraphs.map(shape));
    const again = await docxToRich(await richToDocx(viaWs));
    expect(again.paragraphs.map(shape)).toEqual(fromDocx.paragraphs.map(shape));
  });

  it("FDX -> WS -> FDX keeps element types and text", () => {
    const xml = `<?xml version="1.0"?><FinalDraft DocumentType="Script" Version="5"><Content>
<Paragraph Type="Transition"><Text>FADE IN:</Text></Paragraph>
<Paragraph Type="Scene Heading"><Text>INT. KITCHEN - NIGHT</Text></Paragraph>
<Paragraph Type="Action"><Text>Rain hammers the window. MARY, 40s, stirs a pot that has been simmering for far too long, lost in thought.</Text></Paragraph>
<Paragraph Type="Character"><Text>MARY</Text></Paragraph>
<Paragraph Type="Parenthetical"><Text>(without turning)</Text></Paragraph>
<Paragraph Type="Dialogue"><Text>You're late. Again. I kept dinner warm, but it won't stay that way forever, you know.</Text></Paragraph>
<Paragraph Type="Character"><Text>BOB (O.S.)</Text></Paragraph>
<Paragraph Type="Dialogue"><Text Style="Underline">Sorry</Text><Text>!</Text></Paragraph>
<Paragraph Type="Action"><Text>The door slams.</Text></Paragraph>
<Paragraph Type="Transition"><Text>CUT TO:</Text></Paragraph>
<Paragraph Type="Scene Heading"><Text>EXT. STREET - CONTINUOUS</Text></Paragraph>
<Paragraph Type="Action"><Text>Empty.</Text></Paragraph>
</Content></FinalDraft>`;
    const first = fdxToRich(xml);
    const ws = richToWs(first);
    // Screenplays are never justified and use margins for the element columns.
    expect(ws.some((l) => l.text === ".OJ OFF")).toBe(true);
    expect(ws.some((l) => l.text === ".LM 23")).toBe(true);
    const viaWs = wsToRich(ws);
    const second = fdxToRich(richToFdx(viaWs));
    const summary = (d: RichDoc) => d.paragraphs.filter((p) => p.scriptType).map((p) => [p.scriptType, styled(p)]);
    expect(summary(second)).toEqual(summary(first));
    expect(second.page.pageOffset).toBe(15);
  });
});

// ---------------------------------------------------------------------------

describe("io", () => {
  it("maps file names to kinds", () => {
    expect(kindForName("LETTER.RTF")).toBe("rtf");
    expect(kindForName("a/b/report.docx")).toBe("docx");
    expect(kindForName("Script.FDX")).toBe("fdx");
    expect(kindForName("page.htm")).toBe("html");
    expect(kindForName("index.HTML")).toBe("html");
    for (const n of ["read.txt", "x.ASC", "data.csv", "notes.md"]) expect(kindForName(n)).toBe("text");
    for (const n of ["CHAPTER1", "LETTER.DOC", "x.WS", "x.BAK", ".profile", "C:\\WS\\MEMO.LTR"]) expect(kindForName(n)).toBe("wordstar");
  });

  it("sniffs WordStar vs plain text vs Word binaries", async () => {
    const ws = new Uint8Array([...Array.from("Soft wrapped ", (c) => c.charCodeAt(0)), 0x8d, 0x0a, ...Array.from("line\r\n", (c) => c.charCodeAt(0)), 0x1a]);
    const a = await loadDocument(ws, "CHAPTER1");
    expect(a.kind).toBe("wordstar");
    expect(a.lines.map((l) => l.end)).toEqual(["soft", "hard", "eof"]);

    const text = new TextEncoder().encode("Plain caf\u00e9 \u2603 text\n" + "with a very long line ".padEnd(120, "x") + "\n");
    const b = await loadDocument(text, "README");
    expect(b.kind).toBe("wordstar");
    expect(b.lines.map((l) => l.text)).toEqual(["Plain caf\u00e9 ? text", "with a very long line ".padEnd(120, "x"), ""]);
    expect(b.lines.map((l) => l.end)).toEqual(["hard", "hard", "eof"]);
    expect(b.warning).toMatch(/1 character/);

    const latin1 = new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x0d, 0x0a]); // not UTF-8 -> WordStar decoding
    expect((await loadDocument(latin1, "OLD.DOC")).lines[0].text).toBe("cafi");

    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
    await expect(loadDocument(ole, "LETTER.DOC")).rejects.toThrow(/Microsoft Word \.DOC/);

    const rtfAsDoc = new TextEncoder().encode("{\\rtf1\\ansi Hello {\\b world}\\par}");
    const c = await loadDocument(rtfAsDoc, "LETTER.DOC");
    expect(c.kind).toBe("rtf");
    expect(c.lines.filter((l) => !l.text.startsWith(".")).map((l) => l.text)).toEqual(["Hello \x02world\x02", ""]);
    expect(c.lines.some((l) => l.text === ".OP")).toBe(true); // the RTF has no page numbers
  });

  it("loads and saves every rich format", async () => {
    const lines = richToWs({
      paragraphs: [para([{ text: "Hello " }, { text: "bold", bold: true }, { text: " world." }]), para(""), para(LONG, { align: "justify" })],
      page: defaultPageSetup(),
    });
    const opts = { header: null, blobs: new Map<string, Uint8Array>(), highBitWordEnds: false, title: "Test" };
    for (const kind of ["rtf", "docx", "html"] as const) {
      const bytes = await saveDocument(lines, kind, opts);
      const name = `out.${kind}`;
      const loaded = await loadDocument(bytes, name);
      expect(loaded.kind).toBe(kind);
      const rich = wsToRich(loaded.lines);
      expect(rich.paragraphs.map(paragraphText), kind).toEqual(["Hello bold world.", "", LONG]);
      expect(styled(rich.paragraphs[0]), kind).toBe("Hello [b:bold] world.");
    }
    const txt = new TextDecoder().decode(await saveDocument(lines, "text", opts));
    expect(txt.startsWith("Hello bold world.\r\n\r\nWordStar was")).toBe(true);
    const ws = await saveDocument(lines, "wordstar", opts);
    expect(ws[ws.length - 1]).toBe(0x1a);
    const fdx = new TextDecoder().decode(await saveDocument(lines, "fdx", opts));
    expect(fdx).toContain('<Paragraph Type="Action">');
  });

  it("loads nondocuments as CP437 or UTF-8", () => {
    expect(loadNondocument(new Uint8Array([0x41, 0x82, 0x0d, 0x0a, 0x42]), "X.BAT").map((l) => l.text)).toEqual(["A\u00e9", "B"]);
    expect(loadNondocument(new TextEncoder().encode("caf\u00e9\nx"), "x.txt").map((l) => l.text)).toEqual(["caf\u00e9", "x"]);
  });

  it("imports simple HTML", () => {
    const d = htmlToRich(
      "<html><head><title>T &amp; T</title><style>p{}</style></head><body><h1>Head</h1><p>One <b>bold</b> &mdash; <i>it</i>.<br>Two</p><ul><li>Item</li></ul><p align=center>Mid</p></body></html>",
    );
    expect(d.title).toBe("T & T");
    expect(d.paragraphs.map(paragraphText)).toEqual(["Head", "", "One bold -- it.", "Two", "", "\u2219 Item", "", "Mid"]);
    expect(styled(d.paragraphs[2])).toBe("One [b:bold] -- [i:it].");
    expect(d.paragraphs[7].align).toBe("center");
  });
});

