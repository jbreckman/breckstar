import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import {
  defaultPageSetup,
  paragraphText,
  type RichDoc,
  type RichParagraph,
  type Run,
  type ScriptElementType,
} from "../src/core/rich";
import { richToRtf, rtfToRich } from "../src/formats/rtf";
import { docxToRich, richToDocx } from "../src/formats/docx";
import { classifyScript, fdxToRich, richToFdx } from "../src/formats/fdx";
import { richToHtml } from "../src/formats/html";
import { richToText, textToRich } from "../src/formats/text";
import { childElements, firstChild, getAttr, parseXml, textContent } from "../src/formats/xml";
import template from "../src/formats/fdx-template.xml?raw";

function para(text: string | Run[], extra: Partial<RichParagraph> = {}): RichParagraph {
  const runs = typeof text === "string" ? (text ? [{ text }] : []) : text;
  return { runs, align: "left", leftIndent: 0, firstIndent: 0, rightEdge: 65, lineSpacing: 1, ...extra };
}

function doc(paragraphs: RichParagraph[], page: Partial<RichDoc["page"]> = {}): RichDoc {
  return { paragraphs, page: { ...defaultPageSetup(), ...page } };
}

function sampleDoc(): RichDoc {
  return doc(
    [
      para([{ text: "Title Line", bold: true, underline: true }], { align: "center" }),
      para(""),
      para(
        [
          { text: "Plain, " },
          { text: "bold", bold: true },
          { text: ", " },
          { text: "italic", italic: true },
          { text: ", " },
          { text: "struck", strike: true },
          { text: ", H" },
          { text: "2", subscript: true },
          { text: "O and x" },
          { text: "2", superscript: true },
          { text: " {braces} \\backslash\\ & <tags>" },
        ],
        { align: "justify" },
      ),
      para("Indented with\ttab", { leftIndent: 5, firstIndent: 3, rightEdge: 60 }),
      para("Hanging indent paragraph", { leftIndent: 10, firstIndent: -5 }),
      para("Right aligned", { align: "right" }),
      para("Double spaced", { lineSpacing: 2 }),
      para("New page here", { pageBreakBefore: true }),
      para("Accented: caf\u00e9 na\u00efve \u00a9 \u00bd and box \u2502"),
    ],
    { header: ["My Header      Page #"], footer: [], pageNumbers: true, pageOffset: 10, marginTop: 6, marginBottom: 6 },
  );
}

/** Compare the parts of paragraphs that every converter must preserve. */
function shape(p: RichParagraph) {
  return {
    text: paragraphText(p),
    align: p.align,
    leftIndent: p.leftIndent,
    firstIndent: p.firstIndent,
    rightEdge: p.rightEdge,
    lineSpacing: p.lineSpacing,
    pageBreakBefore: !!p.pageBreakBefore,
  };
}

function styled(p: RichParagraph): string {
  return p.runs
    .map((r) => {
      const f = [
        r.bold && "b",
        r.italic && "i",
        r.underline && "u",
        r.strike && "s",
        r.superscript && "sup",
        r.subscript && "sub",
      ]
        .filter(Boolean)
        .join(",");
      return f ? `[${f}:${r.text}]` : r.text;
    })
    .join("");
}

// ---------------------------------------------------------------------------
// XML
// ---------------------------------------------------------------------------

describe("xml parser", () => {
  it("parses elements, attributes, entities, CDATA, comments and PIs", () => {
    const root = parseXml(
      `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY foo "bar">]><!-- c --><a x='1' y="a&amp;b &#x41;&#66;"><b>t&lt;1&gt;</b><![CDATA[<raw>&amp;]]><c/><?pi x?></a>`,
    );
    expect(root?.name).toBe("a");
    expect(getAttr(root, "y")).toBe("a&b AB");
    expect(textContent(firstChild(root, "b"))).toBe("t<1>");
    expect(textContent(root)).toBe("t<1><raw>&amp;");
    expect(childElements(root).map((e) => e.name)).toEqual(["b", "c"]);
  });

  it("is forgiving of malformed input", () => {
    const root = parseXml("<a><b>one</c><d>two");
    expect(root?.name).toBe("a");
    expect(textContent(root)).toBe("onetwo");
    expect(parseXml("no xml here")).toBeNull();
  });

  it("matches namespaced names by local name", () => {
    const root = parseXml('<w:p xmlns:w="x"><w:r w:val="1"/></w:p>');
    expect(root?.local).toBe("p");
    expect(getAttr(firstChild(root, "r"), "val")).toBe("1");
  });
});

// ---------------------------------------------------------------------------
// RTF
// ---------------------------------------------------------------------------

describe("RTF", () => {
  it("writes the expected header, page setup and formatting codes", () => {
    const rtf = richToRtf(sampleDoc());
    expect(rtf.startsWith("{\\rtf1\\ansi\\ansicpg1252")).toBe(true);
    expect(rtf).toContain("Courier New");
    expect(rtf).toContain("\\paperw12240\\paperh15840");
    expect(rtf).toContain("\\margl1440"); // pageOffset 10 => 1in
    expect(rtf).toContain("\\margt1440\\margb1440");
    expect(rtf).toContain("\\margr1440"); // 85 - 10 - 65 = 10 cols = 1in
    expect(rtf).toContain("{\\b\\ul Title Line}");
    expect(rtf).toContain("\\{braces\\} \\\\backslash\\\\");
    expect(rtf).toContain("caf\\'e9");
    expect(rtf).toContain("\\u9474?");
    expect(rtf).toContain("{\\header");
    expect(rtf).toContain("{\\field{\\*\\fldinst PAGE}{\\fldrslt 1}}");
    expect(rtf).toContain("\\pagebb");
    expect(rtf).toContain("\\sl480\\slmult1");
  });

  it("round-trips rich -> rtf -> rich", () => {
    const src = sampleDoc();
    const back = rtfToRich(richToRtf(src));
    expect(back.paragraphs.map(shape)).toEqual(src.paragraphs.map(shape));
    expect(back.paragraphs.map(styled)).toEqual(src.paragraphs.map(styled));
    expect(back.page.pageOffset).toBe(10);
    expect(back.page.marginTop).toBe(6);
    expect(back.page.marginBottom).toBe(6);
    expect(back.page.header).toEqual(["My Header      Page #"]);
    expect(back.page.footer).toEqual([]);
    expect(back.page.pageNumbers).toBe(true);
  });

  it("round-trips an explicit footer and no page numbers", () => {
    const src = doc([para("x")], { footer: ["Footer text - #"], pageNumbers: true });
    const back = rtfToRich(richToRtf(src));
    expect(back.page.footer).toEqual(["Footer text - #"]);
    const none = rtfToRich(richToRtf(doc([para("x")], { pageNumbers: false })));
    expect(none.page.footer).toEqual([]);
    expect(none.page.pageNumbers).toBe(false);
  });

  it("maps doubleStrike to bold", () => {
    const rtf = richToRtf(doc([para([{ text: "dark", doubleStrike: true }])]));
    expect(rtf).toContain("{\\b dark}");
    expect(rtfToRich(rtf).paragraphs[0].runs).toEqual([{ text: "dark", bold: true }]);
  });

  it("parses a real-world-ish RTF with tables, groups and escapes", () => {
    const rtf = String.raw`{\rtf1\ansi\ansicpg1252\deff0\nouicompat\deflang1033{\fonttbl{\f0\fnil\fcharset0 Calibri;}{\f1\fswiss Arial;}}
{\colortbl ;\red255\green0\blue0;\red0\green0\blue255;}
{\stylesheet{\s0 Normal;}{\s1\b\fs32 heading 1;}}
{\*\generator Riched20 10.0.19041}{\info{\title Secret Title}{\author Somebody}}
{\*\listtable{\list\listtemplateid1{\listlevel{\leveltext\'01\u-3913 ?;}}}}
\paperw12240\paperh15840\margl1440\margr1440\margt1440\margb1440
\viewkind4\uc1
\pard\sa200\sl276\slmult1\qc\b\f0\fs32 Heading\b0\par
\pard\li720\fi-360\ri720\ql\fs24 He said \'93hello\'94 \endash  it\rquote s \emdash  fine.\par
\pard Unicode: @U8220\'93quoted@U8221\'94 and caf@U233? and \uc2@U21512\'3f\'3f!\uc1\par
Escapes: \{ \} \\ tab\tab x\~y opt\-hyph non\_break\par
{\*\bkmkstart bm}{\*\bkmkend bm}{\field{\*\fldinst{HYPERLINK "http://x"}}{\fldrslt{\ul\cf2 link text}}}\par
\i italic \i0\ul under\ulnone  \strike st\strike0  x\super 2\nosupersub  H\sub 2\nosupersub O\par
\pard\pagebb After break\line second line\par
\page Third\par
{\pict\wmetafile8\picw10\pich10 0102030405060708}
Hidden: {\v invisible}visible\par
}`.replace(/@U/g, "\\u"); // keep \u escapes away from the TS transform
    const d = rtfToRich(rtf);
    const texts = d.paragraphs.map(paragraphText);
    expect(texts).toEqual([
      "Heading",
      'He said "hello" - it\'s -- fine.',
      'Unicode: "quoted" and caf\u00e9 and \u5408!',
      "Escapes: { } \\ tab\tx y opthyph non-break",
      "link text",
      "italic under st x2 H2O",
      "After break",
      "second line",
      "Third",
      "Hidden: visible",
    ]);
    expect(texts.join("")).not.toContain("Secret");
    expect(texts.join("")).not.toContain("Calibri");
    const [h, p1] = d.paragraphs;
    expect(h.align).toBe("center");
    expect(h.runs[0].bold).toBe(true);
    expect(p1.leftIndent).toBe(5);
    expect(p1.firstIndent).toBe(-2); // -360 twips = -2.5 cols, rounded to nearest (Math.round)
    expect(p1.rightEdge).toBe(65 - 5); // (12240-2880)/144 = 65 cols, ri 720 = 5 cols
    expect(d.page.pageOffset).toBe(10);
    expect(d.paragraphs[5].runs).toEqual([
      { text: "italic ", italic: true },
      { text: "under", underline: true },
      { text: " " },
      { text: "st", strike: true },
      { text: " x" },
      { text: "2", superscript: true },
      { text: " H" },
      { text: "2", subscript: true },
      { text: "O" },
    ]);
    expect(d.paragraphs[6].pageBreakBefore).toBe(true);
    expect(d.paragraphs[7].pageBreakBefore).toBeFalsy();
    expect(d.paragraphs[8].pageBreakBefore).toBe(true);
    expect(d.paragraphs[4].runs[0].underline).toBe(true);
  });

  it("handles \\uN with \\uc1 and \\'hh cp1252 smart quotes", () => {
    const d = rtfToRich(String.raw`{\rtf1\ansi\uc1 a@U8212\'97b \'93q\'94 @U-4064?x}`.replace(/@U/g, "\\u"));
    // U+2014 -> "--"; \u-4064 => U+F020 (private use) kept
    expect(paragraphText(d.paragraphs[0])).toBe('a--b "q" \uf020x');
  });

  it("does not throw on malformed input", () => {
    expect(() => rtfToRich("{\\rtf1 unbalanced {\\b bold")).not.toThrow();
    expect(paragraphText(rtfToRich("{\\rtf1 unbalanced {\\b bold").paragraphs[0])).toBe("unbalanced bold");
    expect(rtfToRich("").paragraphs.length).toBe(1);
    expect(paragraphText(rtfToRich("just text, not rtf").paragraphs[0])).toBe("just text, not rtf");
    expect(() => rtfToRich("{\\rtf1 \\")).not.toThrow();
  });

  it("captures header/footer text and maps \\chpgn and PAGE fields to #", () => {
    const d = rtfToRich(
      String.raw`{\rtf1{\header\pard\qc Chapter {\field{\*\fldinst PAGE}{\fldrslt 7}}\par}{\footer\pard Page \chpgn\par}\pard Body\par}`,
    );
    expect(d.page.header).toEqual([" ".repeat(Math.floor((65 - 9) / 2)) + "Chapter #"]);
    expect(d.page.footer).toEqual(["Page #"]);
    expect(d.paragraphs.map(paragraphText)).toEqual(["Body"]);
  });
});

// ---------------------------------------------------------------------------
// DOCX
// ---------------------------------------------------------------------------

describe("DOCX", () => {
  it("produces a well-formed package", async () => {
    const bytes = await richToDocx(sampleDoc());
    const zip = await JSZip.loadAsync(bytes);
    for (const f of [
      "[Content_Types].xml",
      "_rels/.rels",
      "word/document.xml",
      "word/styles.xml",
      "word/settings.xml",
      "word/_rels/document.xml.rels",
      "word/header1.xml",
      "word/footer1.xml",
      "docProps/core.xml",
      "docProps/app.xml",
    ]) {
      expect(zip.file(f), f).not.toBeNull();
    }
    const docXml = await zip.file("word/document.xml")!.async("string");
    expect(parseXml(docXml)?.local).toBe("document");
    expect(docXml).toContain('<w:pgSz w:w="12240" w:h="15840"/>');
    expect(docXml).toContain('w:left="1440"');
    expect(docXml).toContain("<w:pageBreakBefore/>");
    expect(docXml).toContain('<w:jc w:val="both"/>');
    expect(docXml).toContain("&lt;tags&gt;");
    const styles = await zip.file("word/styles.xml")!.async("string");
    expect(styles).toContain("Courier New");
    expect(styles).toContain('<w:sz w:val="24"/>');
    const hdr = await zip.file("word/header1.xml")!.async("string");
    expect(hdr).toContain(" PAGE ");
  });

  it("round-trips rich -> docx -> rich", async () => {
    const src = sampleDoc();
    src.title = "My Doc";
    const back = await docxToRich(await richToDocx(src));
    expect(back.paragraphs.map(shape)).toEqual(src.paragraphs.map(shape));
    expect(back.paragraphs.map(styled)).toEqual(src.paragraphs.map(styled));
    expect(back.page.pageOffset).toBe(10);
    expect(back.page.marginTop).toBe(6);
    expect(back.page.header).toEqual(["My Header      Page #"]);
    expect(back.page.footer).toEqual([]);
    expect(back.page.pageNumbers).toBe(true);
    expect(back.title).toBe("My Doc");
  });

  it("reads styles, tables, fields, breaks and revisions from a hand-built DOCX", async () => {
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const documentXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document ${W}><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Heading</w:t></w:r></w:p>
<w:p><w:pPr><w:ind w:left="1440" w:hanging="720"/><w:jc w:val="right"/></w:pPr>
  <w:r><w:rPr><w:rStyle w:val="Emph"/></w:rPr><w:t>emph</w:t></w:r>
  <w:r><w:t xml:space="preserve"> and </w:t></w:r>
  <w:r><w:rPr><w:b w:val="0"/><w:caps/></w:rPr><w:t>caps</w:t></w:r>
  <w:ins><w:r><w:t xml:space="preserve"> inserted</w:t></w:r></w:ins>
  <w:del><w:r><w:delText>deleted</w:delText></w:r></w:del>
  <w:hyperlink r:id="x"><w:r><w:t xml:space="preserve"> link</w:t></w:r></w:hyperlink>
  <w:r><w:t>\u201cquotes\u201d</w:t><w:noBreakHyphen/><w:softHyphen/><w:t>x</w:t></w:r>
</w:p>
<w:p><w:r><w:t>before</w:t><w:br/><w:t>after</w:t><w:br w:type="page"/><w:t>next page</w:t></w:r></w:p>
<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>DATE</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1/1/2020</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B1</w:t></w:r></w:p><w:p><w:r><w:t>more</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>A2</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B2</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:sdt><w:sdtContent><w:p><w:r><w:rPr><w:vertAlign w:val="superscript"/><w:u w:val="none"/><w:strike/></w:rPr><w:t>sdt</w:t></w:r></w:p></w:sdtContent></w:sdt>
<w:p><w:pPr><w:spacing w:line="480" w:lineRule="auto"/><w:sectPr><w:type w:val="nextPage"/></w:sectPr></w:pPr><w:r><w:t>end of section 1</w:t></w:r></w:p>
<w:p><w:r><w:t>section 2</w:t></w:r></w:p>
<w:sectPr><w:footerReference w:type="default" r:id="rIdF"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800"/><w:type w:val="nextPage"/></w:sectPr>
</w:body></w:document>`;
    const stylesXml = `<?xml version="1.0"?><w:styles ${W}>
<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:rPr><w:b/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Emph"><w:rPr><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`;
    const footerXml = `<?xml version="1.0"?><w:ftr ${W}><w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:t xml:space="preserve">Page </w:t></w:r><w:fldSimple w:instr=" PAGE "><w:r><w:t>3</w:t></w:r></w:fldSimple></w:p></w:ftr>`;
    const zip = new JSZip();
    zip.file(
      "_rels/.rels",
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    );
    zip.file("word/document.xml", documentXml);
    zip.file("word/styles.xml", stylesXml);
    zip.file("word/footer1.xml", footerXml);
    zip.file(
      "word/_rels/document.xml.rels",
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdF" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/></Relationships>',
    );
    const d = await docxToRich(await zip.generateAsync({ type: "uint8array" }));
    const texts = d.paragraphs.map(paragraphText);
    expect(texts).toEqual([
      "Heading",
      'emph and CAPS inserted link"quotes"-x',
      "before",
      "after",
      "next page",
      "1/1/2020",
      "A1\tB1 more",
      "A2\tB2",
      "sdt",
      "end of section 1",
      "section 2",
    ]);
    const [h, p] = d.paragraphs;
    expect(h.align).toBe("center");
    expect(h.runs[0]).toMatchObject({ bold: true, italic: true });
    expect(p.leftIndent).toBe(10);
    expect(p.firstIndent).toBe(-5);
    expect(p.align).toBe("right");
    expect(p.rightEdge).toBe(60); // (12240 - 3600) / 144
    expect(p.runs[0]).toMatchObject({ text: "emph", underline: true, bold: true });
    expect(styled(p)).toContain("CAPS");
    expect(p.runs.find((r) => r.text.includes("CAPS"))?.bold).toBeFalsy();
    expect(d.paragraphs[4].pageBreakBefore).toBe(true);
    expect(d.paragraphs[3].pageBreakBefore).toBeFalsy();
    expect(d.paragraphs[8].runs[0]).toMatchObject({ superscript: true, strike: true });
    expect(d.paragraphs[8].runs[0].underline).toBeFalsy();
    expect(d.paragraphs[9].lineSpacing).toBe(2);
    expect(d.paragraphs[10].pageBreakBefore).toBe(true);
    expect(d.page.pageOffset).toBe(13); // 1800/144 = 12.5 -> 13
    expect(d.page.footer).toEqual([" ".repeat(60 - 6) + "Page #"]);
  });

  it("rejects non-zip input with a clear error", async () => {
    await expect(docxToRich(new Uint8Array([1, 2, 3]))).rejects.toThrow(/DOCX/);
  });
});

// ---------------------------------------------------------------------------
// Final Draft
// ---------------------------------------------------------------------------

function types(ps: RichParagraph[]): [ScriptElementType | undefined, string][] {
  return ps.map((p) => [p.scriptType, paragraphText(p)]);
}

describe("screenplay classification", () => {
  it("classifies a flush-left WordStar screenplay (user's heuristics)", () => {
    const lines = [
      ".PN01",
      "FADE IN:",
      "",
      "INT. HOUSE - DAY",
      "",
      "Bob enters the room. He looks around, then sits",
      "down heavily on the couch.",
      "",
      "BOB",
      "(quietly)",
      "Hello there.",
      "How are you",
      "today?",
      "",
      "MARY (V.O.)",
      "(from the",
      "kitchen)",
      "I'm fine!",
      "",
      "THE KITCHEN",
      "",
      "(Mary is cooking.)",
      "",
      "CUT TO:",
      "",
      "EXT. GARDEN - NIGHT",
      "Crickets chirp.",
    ];
    const out = classifyScript(lines.map((l) => para(l)));
    expect(types(out)).toEqual([
      ["Transition", "FADE IN:"],
      ["Scene Heading", "INT. HOUSE - DAY"],
      ["Action", "Bob enters the room. He looks around, then sits down heavily on the couch."],
      ["Character", "BOB"],
      ["Parenthetical", "(quietly)"],
      ["Dialogue", "Hello there. How are you today?"],
      ["Character", "MARY (V.O.)"],
      ["Parenthetical", "(from the kitchen)"],
      ["Dialogue", "I'm fine!"],
      ["Scene Heading", "THE KITCHEN"],
      ["Parenthetical", "(Mary is cooking.)"],
      ["Transition", "CUT TO:"],
      ["Scene Heading", "EXT. GARDEN - NIGHT"],
      ["Action", "Crickets chirp."],
    ]);
  });

  it("classifies an indentation-formatted screenplay (spaces and margins)", () => {
    const sp = (n: number, s: string) => para(" ".repeat(n) + s);
    const ps = [
      sp(0, "INT. OFFICE - NIGHT"),
      para(""),
      sp(0, "A DESK LAMP flickers. JANE types."),
      para(""),
      sp(22, "JANE"),
      sp(15, "(muttering)"),
      sp(10, "Come on, come on."),
      sp(10, "WORK!"),
      para(""),
      para("Her screen goes dark."),
      para(""),
      para("TOM", { leftIndent: 22 }),
      para("Jane? You still here?", { leftIndent: 10, rightEdge: 45 }),
      para(""),
      sp(20, "JANE"),
      sp(10, "Always."),
      para(""),
      sp(45, "DISSOLVE TO:"),
      para(""),
      sp(45, "SMASH CUT"),
      para(""),
      sp(0, "LATER"),
      para(""),
    ];
    const out = classifyScript(ps);
    expect(types(out)).toEqual([
      ["Scene Heading", "INT. OFFICE - NIGHT"],
      ["Action", "A DESK LAMP flickers. JANE types."],
      ["Character", "JANE"],
      ["Parenthetical", "(muttering)"],
      ["Dialogue", "Come on, come on. WORK!"],
      ["Action", "Her screen goes dark."],
      ["Character", "TOM"],
      ["Dialogue", "Jane? You still here?"],
      ["Character", "JANE"],
      ["Dialogue", "Always."],
      ["Transition", "DISSOLVE TO:"],
      ["Transition", "SMASH CUT"],
      ["Scene Heading", "LATER"],
    ]);
    // Leading-space indentation is stripped from the output text.
    expect(paragraphText(out[2])).toBe("JANE");
  });

  it("keeps existing scriptType and preserves run styles when joining", () => {
    const ps = [
      para("ACTION LINE", { scriptType: "Action" }),
      para([{ text: "Some " }, { text: "underlined", underline: true }]),
      para([{ text: "words", underline: true }, { text: " here." }]),
    ];
    const out = classifyScript(ps);
    expect(out[0].scriptType).toBe("Action");
    expect(out[0]).not.toBe(ps[0]);
    expect(out).toHaveLength(2);
    expect(out[1].runs).toEqual([
      { text: "Some " },
      { text: "underlined words", underline: true },
      { text: " here." },
    ]);
  });

  it("does not join across blank paragraphs or join cues", () => {
    const out = classifyScript([para("One line."), para(""), para("Another line."), para("BOB"), para("Hi.")]);
    expect(types(out)).toEqual([
      ["Action", "One line."],
      ["Action", "Another line."],
      ["Character", "BOB"],
      ["Dialogue", "Hi."],
    ]);
  });
});

describe("FDX", () => {
  const script = (): RichDoc =>
    doc(
      [
        para("int. house - day"),
        para(""),
        para([{ text: "Bob " }, { text: "runs", bold: true, underline: true }, { text: " in & out <fast>." }]),
        para(""),
        para("BOB"),
        para("(beat)"),
        para([{ text: "It's ", italic: true }, { text: "over", strike: true }, { text: "." }]),
        para(""),
        para("CUT TO:"),
      ],
      {},
    );

  it("writes paragraphs into the template and keeps the template's other sections", () => {
    const xml = richToFdx(script());
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"')).toBe(true);
    const root = parseXml(xml);
    expect(root?.name).toBe("FinalDraft");
    const content = firstChild(root, "Content");
    const paras = childElements(content, "Paragraph");
    expect(paras.map((p) => getAttr(p, "Type"))).toEqual([
      "Scene Heading",
      "Action",
      "Character",
      "Parenthetical",
      "Dialogue",
      "Transition",
    ]);
    expect(textContent(firstChild(paras[0], "Text"))).toBe("INT. HOUSE - DAY");
    const actionTexts = childElements(paras[1], "Text");
    expect(actionTexts.map((t) => [getAttr(t, "Style"), textContent(t)])).toEqual([
      [undefined, "Bob "],
      ["Bold+Underline", "runs"],
      [undefined, " in & out <fast>."],
    ]);
    expect(childElements(paras[4], "Text").map((t) => getAttr(t, "Style"))).toEqual(["Italic", "Strikeout", undefined]);
    // Template sections intact.
    const settings = childElements(root, "ElementSettings").map((e) => getAttr(e, "Type"));
    expect(settings).toEqual(["General", "Scene Heading", "Action", "Character", "Parenthetical", "Dialogue", "Transition", "Shot", "Cast List"]);
    expect(firstChild(root, "TitlePage")).not.toBeNull();
    expect(firstChild(root, "SmartType")).not.toBeNull();
    expect(xml).toContain("Script Title");
    const tplTail = template.slice(template.indexOf("<HeaderAndFooter"));
    expect(xml.endsWith(tplTail)).toBe(true);
  });

  it("round-trips rich -> fdx -> rich with screenplay layout", () => {
    const back = fdxToRich(richToFdx(script()));
    expect(types(back.paragraphs)).toEqual([
      ["Scene Heading", "INT. HOUSE - DAY"],
      [undefined, ""],
      ["Action", "Bob runs in & out <fast>."],
      [undefined, ""],
      ["Character", "BOB"],
      ["Parenthetical", "(beat)"],
      ["Dialogue", "It's over."],
      [undefined, ""],
      ["Transition", "CUT TO:"],
    ]);
    const byType = (t: ScriptElementType) => back.paragraphs.find((p) => p.scriptType === t)!;
    expect(byType("Character")).toMatchObject({ leftIndent: 22, rightEdge: 60 });
    expect(byType("Dialogue")).toMatchObject({ leftIndent: 10, rightEdge: 45 });
    expect(byType("Parenthetical")).toMatchObject({ leftIndent: 16, firstIndent: -1, rightEdge: 40 });
    expect(byType("Transition")).toMatchObject({ align: "right", leftIndent: 40, rightEdge: 60 });
    expect(byType("Action").runs[1]).toEqual({ text: "runs", bold: true, underline: true });
    expect(back.page.pageOffset).toBe(15);
    expect(back.page.marginTop).toBe(6); // template TopMargin=72pt
    expect(back.page.pageNumbers).toBe(true);

    // And a second trip is stable (types are preset now).
    const again = fdxToRich(richToFdx(back));
    expect(types(again.paragraphs)).toEqual(types(back.paragraphs));
  });

  it("reads Final Draft files with DualDialogue, AllCaps style and odd types", () => {
    const xml = `<?xml version="1.0"?><FinalDraft DocumentType="Script" Version="5">
<Content>
<Paragraph Type="Scene Heading"><SceneProperties Length="1"/><Text>ext. park - day</Text></Paragraph>
<Paragraph Type="Action"><Text>Birds\u2014sing.</Text></Paragraph>
<Paragraph Type="Action"><Text></Text></Paragraph>
<Paragraph><DualDialogue>
<Paragraph Type="Character"><Text>ann</Text></Paragraph><Paragraph Type="Dialogue"><Text>Hi!</Text></Paragraph>
<Paragraph Type="Character"><Text>ben</Text></Paragraph><Paragraph Type="Dialogue"><Text Style="AllCaps+Italic">hey</Text></Paragraph>
</DualDialogue></Paragraph>
<Paragraph Type="New Act" StartsNewPage="Yes"><Text>ACT TWO</Text></Paragraph>
</Content>
<PageLayout TopMargin="54" BottomMargin="36"/>
<TitlePage><Content><Paragraph><Text>Title page text</Text></Paragraph></Content></TitlePage>
</FinalDraft>`;
    const d = fdxToRich(xml);
    expect(types(d.paragraphs).filter(([t]) => t)).toEqual([
      ["Scene Heading", "EXT. PARK - DAY"],
      ["Action", "Birds--sing."],
      ["Character", "ANN"],
      ["Dialogue", "Hi!"],
      ["Character", "BEN"],
      ["Dialogue", "HEY"],
      ["General", "ACT TWO"],
    ]);
    expect(d.paragraphs[d.paragraphs.length - 1].pageBreakBefore).toBe(true);
    expect(d.page.marginTop).toBe(5); // 54pt = 0.75in = 4.5 lines -> 5
    expect(d.page.marginBottom).toBe(3);
    expect(() => fdxToRich("garbage")).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// HTML and text
// ---------------------------------------------------------------------------

describe("HTML", () => {
  it("writes a standalone document with formatting", () => {
    const html = richToHtml(sampleDoc(), "A <Title>");
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain("<title>A &lt;Title&gt;</title>");
    expect(html).toContain("Courier New");
    expect(html).toContain("<b><u>Title Line</u></b>");
    expect(html).toContain("<sub>2</sub>");
    expect(html).toContain("<sup>2</sup>");
    expect(html).toContain("<s>struck</s>");
    expect(html).toContain("&lt;tags&gt;");
    expect(html).toContain("margin-left:5ch");
    expect(html).toContain("text-indent:3ch");
    expect(html).toContain("break-before:page");
    expect(html).toContain("<p style=\"width:65ch\"><br></p>");
  });
});

describe("plain text", () => {
  it("wraps, indents, aligns and marks page breaks", () => {
    const d = doc([
      para("The quick brown fox jumps over the lazy dog.", { rightEdge: 20 }),
      para("Indented paragraph text here", { leftIndent: 4, firstIndent: 2, rightEdge: 20 }),
      para("center", { align: "center", rightEdge: 20 }),
      para("right", { align: "right", rightEdge: 20 }),
      para("aa bb cc dd ee ff", { align: "justify", rightEdge: 10 }),
      para(""),
      para("Page two", { pageBreakBefore: true }),
      para("dbl", { lineSpacing: 2 }),
    ]);
    const t = richToText(d);
    expect(t.split("\r\n")).toEqual([
      "The quick brown fox",
      "jumps over the lazy",
      "dog.",
      "      Indented",
      "    paragraph text",
      "    here",
      "       center",
      "               right",
      "aa  bb  cc",
      "dd ee ff",
      "",
      "\fPage two",
      "dbl",
      "",
      "",
    ]);
  });

  it("imports lines as paragraphs with indentation, tabs and form feeds", () => {
    const d = textToRich("Hello \u201cworld\u201d\r\n    indented\n\tTabbed\n\n\fNew page\r\nlast\n");
    expect(d.paragraphs.map((p) => [paragraphText(p), p.leftIndent, !!p.pageBreakBefore])).toEqual([
      ['Hello "world"', 0, false],
      ["indented", 4, false],
      ["Tabbed", 8, false],
      ["", 0, false],
      ["New page", 0, true],
      ["last", 0, false],
    ]);
    expect(d.paragraphs[0].rightEdge).toBe(65);
    expect(textToRich("").paragraphs).toHaveLength(1);
  });

  it("round-trips text -> rich -> text for a hard-wrapped document", () => {
    const src = "Line one\r\n   Line two indented\r\n\r\n\fPage two\r\n";
    expect(richToText(textToRich(src))).toBe(src);
  });
});
