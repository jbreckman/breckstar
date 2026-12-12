/**
 * DOCX (Office Open XML WordprocessingML) <-> RichDoc conversion.
 *
 * Writer produces a minimal but complete package (content types, rels,
 * document, styles, settings, optional header/footer, core/app properties).
 * Reader parses word/document.xml with the portable parser in xml.ts, resolves
 * paragraph/character style inheritance (basedOn chains + docDefaults), and
 * flattens tables, content controls, hyperlinks and tracked insertions.
 */

import JSZip from "jszip";
import {
  asciiFold,
  defaultPageSetup,
  normalizeRuns,
  type RichDoc,
  type RichParagraph,
  type Run,
} from "../core/rich";
import {
  DEFAULT_PAGE_NUMBER_INDENT,
  headerFooterLine,
  isDefaultPageFooter,
  pageGeometry,
  rightIndentTwips,
  trimHeaderFooter,
  TWIPS_PER_COL,
  TWIPS_PER_LINE,
} from "./rtf";
import {
  childElements,
  escapeXml,
  firstChild,
  getAttr,
  parseXml,
  textContent,
  type XmlElement,
} from "./xml";

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const REL_BASE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const DEFAULT_RIGHT_EDGE = 65;

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Run text -> <w:t>/<w:tab/> sequence. */
function runContent(text: string): string {
  return text
    .split("\t")
    .map((part) => (part ? `<w:t xml:space="preserve">${escapeXml(part)}</w:t>` : ""))
    .join("<w:tab/>");
}

/**
 * Run properties. doubleStrike is rendered as bold (same choice as RTF):
 * Word's w:dstrike is a double strikethrough, which is a different thing.
 */
function runProps(r: Run): string {
  let s = "";
  if (r.bold || r.doubleStrike) s += "<w:b/><w:bCs/>";
  if (r.italic) s += "<w:i/><w:iCs/>";
  if (r.strike) s += "<w:strike/>";
  if (r.underline) s += '<w:u w:val="single"/>';
  if (r.superscript) s += '<w:vertAlign w:val="superscript"/>';
  else if (r.subscript) s += '<w:vertAlign w:val="subscript"/>';
  return s ? `<w:rPr>${s}</w:rPr>` : "";
}

const PAGE_FIELD_RUNS =
  '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
  '<w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>' +
  '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
  '<w:r><w:t>1</w:t></w:r>' +
  '<w:r><w:fldChar w:fldCharType="end"/></w:r>';

function hfParagraph(line: string, indentCols = 0): string {
  const ppr = indentCols ? `<w:pPr><w:ind w:left="${indentCols * TWIPS_PER_COL}"/></w:pPr>` : "";
  const body = line
    .split("#")
    .map((part) => (part ? `<w:r>${runContent(part)}</w:r>` : ""))
    .join(PAGE_FIELD_RUNS);
  return `<w:p>${ppr}${body}</w:p>`;
}

function hfPart(kind: "hdr" | "ftr", lines: string[], indentCols = 0): string {
  return (
    XML_DECL +
    `<w:${kind} xmlns:w="${W_NS}" xmlns:r="${R_NS}">` +
    lines.map((l) => hfParagraph(l, indentCols)).join("") +
    `</w:${kind}>`
  );
}

export async function richToDocx(doc: RichDoc): Promise<Uint8Array> {
  const g = pageGeometry(doc);
  const page = doc.page;

  let headerXml: string | null = null;
  let footerXml: string | null = null;
  if (page.header.length) headerXml = hfPart("hdr", page.header);
  if (page.footer.length) footerXml = hfPart("ftr", page.footer);
  else if (page.pageNumbers) footerXml = hfPart("ftr", ["#"], DEFAULT_PAGE_NUMBER_INDENT);

  // ---- document.xml ----
  const body: string[] = [];
  for (const p of doc.paragraphs) {
    let ppr = "";
    if (p.pageBreakBefore) ppr += "<w:pageBreakBefore/>";
    if (p.lineSpacing && p.lineSpacing !== 1)
      ppr += `<w:spacing w:line="${Math.round(TWIPS_PER_LINE * p.lineSpacing)}" w:lineRule="auto"/>`;
    const left = Math.round(p.leftIndent * TWIPS_PER_COL);
    const first = Math.round(p.firstIndent * TWIPS_PER_COL);
    const right = rightIndentTwips(p, g);
    if (left || first || right) {
      let ind = `<w:ind w:left="${left}" w:right="${right}"`;
      if (first > 0) ind += ` w:firstLine="${first}"`;
      else if (first < 0) ind += ` w:hanging="${-first}"`;
      ppr += ind + "/>";
    }
    const jc = { left: "", center: "center", right: "right", justify: "both" }[p.align];
    if (jc) ppr += `<w:jc w:val="${jc}"/>`;
    let runs = "";
    for (const r of p.runs) if (r.text) runs += `<w:r>${runProps(r)}${runContent(r.text)}</w:r>`;
    body.push(`<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ""}${runs}</w:p>`);
  }

  let sect = "<w:sectPr>";
  if (headerXml) sect += '<w:headerReference w:type="default" r:id="rIdHeader1"/>';
  if (footerXml) sect += '<w:footerReference w:type="default" r:id="rIdFooter1"/>';
  sect += `<w:pgSz w:w="${g.paperW}" w:h="${g.paperH}"/>`;
  sect +=
    `<w:pgMar w:top="${g.top}" w:right="${g.right}" w:bottom="${g.bottom}" w:left="${g.left}" ` +
    `w:header="${g.headerDist}" w:footer="${g.footerDist}" w:gutter="0"/>`;
  const start = Math.max(0, Math.round(page.startPage || 1));
  sect += `<w:pgNumType w:start="${start}"/>`;
  sect += "<w:cols w:space=\"720\"/></w:sectPr>";

  const documentXml =
    XML_DECL +
    `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}"><w:body>` +
    body.join("") +
    sect +
    "</w:body></w:document>";

  const stylesXml =
    XML_DECL +
    `<w:styles xmlns:w="${W_NS}">` +
    "<w:docDefaults><w:rPrDefault><w:rPr>" +
    '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:eastAsia="Courier New" w:cs="Courier New"/>' +
    '<w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US"/>' +
    "</w:rPr></w:rPrDefault>" +
    '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault>' +
    "</w:docDefaults>" +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>' +
    "</w:styles>";

  const settingsXml =
    XML_DECL +
    `<w:settings xmlns:w="${W_NS}"><w:defaultTabStop w:val="720"/>` +
    '<w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>' +
    "</w:settings>";

  let docRels =
    XML_DECL +
    `<Relationships xmlns="${PKG_REL_NS}">` +
    `<Relationship Id="rIdStyles" Type="${REL_BASE}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rIdSettings" Type="${REL_BASE}/settings" Target="settings.xml"/>`;
  if (headerXml) docRels += `<Relationship Id="rIdHeader1" Type="${REL_BASE}/header" Target="header1.xml"/>`;
  if (footerXml) docRels += `<Relationship Id="rIdFooter1" Type="${REL_BASE}/footer" Target="footer1.xml"/>`;
  docRels += "</Relationships>";

  const WML = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  let contentTypes =
    XML_DECL +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    `<Override PartName="/word/document.xml" ContentType="${WML}.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="${WML}.styles+xml"/>` +
    `<Override PartName="/word/settings.xml" ContentType="${WML}.settings+xml"/>`;
  if (headerXml) contentTypes += `<Override PartName="/word/header1.xml" ContentType="${WML}.header+xml"/>`;
  if (footerXml) contentTypes += `<Override PartName="/word/footer1.xml" ContentType="${WML}.footer+xml"/>`;
  contentTypes +=
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    "</Types>";

  const rootRels =
    XML_DECL +
    `<Relationships xmlns="${PKG_REL_NS}">` +
    `<Relationship Id="rId1" Type="${REL_BASE}/officeDocument" Target="word/document.xml"/>` +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    `<Relationship Id="rId3" Type="${REL_BASE}/extended-properties" Target="docProps/app.xml"/>` +
    "</Relationships>";

  const coreXml =
    XML_DECL +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    (doc.title ? `<dc:title>${escapeXml(doc.title)}</dc:title>` : "") +
    "</cp:coreProperties>";

  const appXml =
    XML_DECL +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
    'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
    "<Application>WordStar 4</Application></Properties>";

  const zip = new JSZip();
  zip.file("[Content_Types].xml", contentTypes);
  zip.file("_rels/.rels", rootRels);
  zip.file("word/document.xml", documentXml);
  zip.file("word/styles.xml", stylesXml);
  zip.file("word/settings.xml", settingsXml);
  zip.file("word/_rels/document.xml.rels", docRels);
  if (headerXml) zip.file("word/header1.xml", headerXml);
  if (footerXml) zip.file("word/footer1.xml", footerXml);
  zip.file("docProps/core.xml", coreXml);
  zip.file("docProps/app.xml", appXml);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", mimeType: `${WML}.document` });
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

type Align = RichParagraph["align"];

interface PProps {
  align?: Align;
  left?: number;
  right?: number;
  /** First-line offset in twips (negative = hanging). */
  first?: number;
  line?: number;
  pageBreakBefore?: boolean;
}

interface RProps {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  vert?: "superscript" | "subscript" | "baseline";
  caps?: boolean;
  vanish?: boolean;
}

interface StyleDef {
  type: string;
  basedOn?: string;
  ppr: PProps;
  rpr: RProps;
}

interface Styles {
  defs: Map<string, StyleDef>;
  defaultPPr: PProps;
  defaultRPr: RProps;
  defaultParaStyle?: string;
  cache: Map<string, { ppr: PProps; rpr: RProps }>;
}

function num(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const x = parseFloat(v);
  return Number.isFinite(x) ? x : undefined;
}

/** OOXML on/off value: absent val => true. */
function onOff(el: XmlElement): boolean {
  const v = getAttr(el, "val");
  if (v === undefined) return true;
  return !(v === "0" || v === "false" || v === "off" || v === "none");
}

function parsePPr(el: XmlElement | null): PProps {
  const out: PProps = {};
  if (!el) return out;
  for (const c of childElements(el)) {
    switch (c.local) {
      case "jc": {
        const v = getAttr(c, "val");
        if (v === "center") out.align = "center";
        else if (v === "right" || v === "end") out.align = "right";
        else if (v === "both" || v === "distribute" || v === "thaiDistribute") out.align = "justify";
        else if (v === "left" || v === "start") out.align = "left";
        break;
      }
      case "ind": {
        const left = num(getAttr(c, "left") ?? getAttr(c, "start"));
        const right = num(getAttr(c, "right") ?? getAttr(c, "end"));
        const firstLine = num(getAttr(c, "firstLine"));
        const hanging = num(getAttr(c, "hanging"));
        if (left !== undefined) out.left = left;
        if (right !== undefined) out.right = right;
        if (hanging !== undefined) out.first = -hanging;
        else if (firstLine !== undefined) out.first = firstLine;
        break;
      }
      case "spacing": {
        const line = num(getAttr(c, "line"));
        if (line !== undefined) out.line = line;
        break;
      }
      case "pageBreakBefore":
        out.pageBreakBefore = onOff(c);
        break;
      default:
        break;
    }
  }
  return out;
}

function parseRPr(el: XmlElement | null): RProps {
  const out: RProps = {};
  if (!el) return out;
  for (const c of childElements(el)) {
    switch (c.local) {
      case "b":
        out.bold = onOff(c);
        break;
      case "i":
        out.italic = onOff(c);
        break;
      case "u":
        out.underline = onOff(c);
        break;
      case "strike":
      case "dstrike":
        if (onOff(c)) out.strike = true;
        else if (out.strike === undefined) out.strike = false;
        break;
      case "caps":
        out.caps = onOff(c);
        break;
      case "vanish":
        out.vanish = onOff(c);
        break;
      case "vertAlign": {
        const v = getAttr(c, "val");
        if (v === "superscript" || v === "subscript" || v === "baseline") out.vert = v;
        break;
      }
      default:
        break;
    }
  }
  return out;
}

function mergeP(...parts: PProps[]): PProps {
  return Object.assign({}, ...parts) as PProps;
}

function mergeR(...parts: RProps[]): RProps {
  return Object.assign({}, ...parts) as RProps;
}

function parseStyles(xml: string | null): Styles {
  const styles: Styles = { defs: new Map(), defaultPPr: {}, defaultRPr: {}, cache: new Map() };
  const root = xml ? parseXml(xml) : null;
  if (!root) return styles;
  const dd = firstChild(root, "docDefaults");
  if (dd) {
    styles.defaultRPr = parseRPr(firstChild(firstChild(dd, "rPrDefault"), "rPr"));
    styles.defaultPPr = parsePPr(firstChild(firstChild(dd, "pPrDefault"), "pPr"));
  }
  for (const s of childElements(root, "style")) {
    const id = getAttr(s, "styleId");
    if (!id) continue;
    const type = getAttr(s, "type") ?? "paragraph";
    const basedOn = getAttr(firstChild(s, "basedOn"), "val");
    styles.defs.set(id, {
      type,
      basedOn,
      ppr: parsePPr(firstChild(s, "pPr")),
      rpr: parseRPr(firstChild(s, "rPr")),
    });
    const def = getAttr(s, "default");
    if (type === "paragraph" && (def === "1" || def === "true")) styles.defaultParaStyle = id;
  }
  return styles;
}

function resolveStyle(styles: Styles, id: string | undefined): { ppr: PProps; rpr: RProps } {
  if (!id) return { ppr: {}, rpr: {} };
  const cached = styles.cache.get(id);
  if (cached) return cached;
  const chain: StyleDef[] = [];
  const seen = new Set<string>();
  let cur: string | undefined = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const d = styles.defs.get(cur);
    if (!d) break;
    chain.unshift(d);
    cur = d.basedOn;
  }
  const res = { ppr: mergeP(...chain.map((d) => d.ppr)), rpr: mergeR(...chain.map((d) => d.rpr)) };
  styles.cache.set(id, res);
  return res;
}

/** Resolve a relationship target relative to the directory of the source part. */
function resolvePath(baseDir: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (baseDir ? baseDir.split("/") : []).filter(Boolean);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

function parseRels(xml: string | null): Map<string, { type: string; target: string }> {
  const m = new Map<string, { type: string; target: string }>();
  const root = xml ? parseXml(xml) : null;
  for (const r of childElements(root, "Relationship")) {
    const id = getAttr(r, "Id");
    const target = getAttr(r, "Target");
    if (id && target) m.set(id, { type: getAttr(r, "Type") ?? "", target });
  }
  return m;
}

async function readText(zip: JSZip, path: string): Promise<string | null> {
  const f = zip.file(path) ?? zip.file(new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"))[0];
  if (!f) return null;
  try {
    return await f.async("string");
  } catch {
    return null;
  }
}

interface Field {
  instr: string;
  phase: "instr" | "result";
}

interface RawPara {
  runs: Run[];
  ppr: PProps;
  pageBreakBefore: boolean;
}

/** Walks WordprocessingML block/inline content and produces raw paragraphs. */
class Walker {
  readonly out: RawPara[] = [];
  private pendingPage = false;
  private fields: Field[] = [];
  private runs: Run[] = [];
  private ppr: PProps = {};
  private paraRpr: RProps = {};
  /** True when the current segment was started by a page break inside the paragraph. */
  private segmentAfterPageBreak = false;
  private firstSegment = true;
  private sectionIndex = 0;

  constructor(
    private readonly styles: Styles,
    private readonly hfMode: boolean,
    /** Section types ("nextPage", "continuous" ...) in document order. */
    private readonly sectionTypes: string[] = [],
  ) {}

  block(el: XmlElement | null): void {
    for (const c of childElements(el)) {
      switch (c.local) {
        case "p":
          this.paragraph(c);
          break;
        case "tbl":
          this.table(c);
          break;
        case "sdt":
          this.block(firstChild(c, "sdtContent"));
          break;
        case "customXml":
        case "ins":
        case "moveTo":
        case "txbxContent":
          this.block(c);
          break;
        default:
          break; // sectPr, del, bookmarks, etc.
      }
    }
  }

  private table(tbl: XmlElement): void {
    for (const tr of childElements(tbl, "tr")) {
      const rowRuns: Run[] = [];
      const cells = childElements(tr, "tc");
      cells.forEach((tc, ci) => {
        const sub = new Walker(this.styles, this.hfMode);
        sub.block(tc);
        const paras = sub.out.filter((p) => p.runs.some((r) => r.text));
        paras.forEach((p, pi) => {
          if (pi > 0) rowRuns.push({ text: " " });
          rowRuns.push(...p.runs);
        });
        if (ci < cells.length - 1) rowRuns.push({ text: "\t" });
      });
      // One paragraph per row, cells separated by tabs, left-aligned.
      this.out.push({ runs: rowRuns, ppr: {}, pageBreakBefore: this.takePending() });
    }
  }

  private takePending(): boolean {
    const p = this.pendingPage;
    this.pendingPage = false;
    return p;
  }

  private paragraph(p: XmlElement): void {
    const pPrEl = firstChild(p, "pPr");
    const styleId = getAttr(firstChild(pPrEl, "pStyle"), "val") ?? this.styles.defaultParaStyle;
    const base = resolveStyle(this.styles, styleId);
    this.ppr = mergeP(this.styles.defaultPPr, base.ppr, parsePPr(pPrEl));
    this.paraRpr = mergeR(this.styles.defaultRPr, base.rpr);
    this.runs = [];
    this.segmentAfterPageBreak = false;
    this.firstSegment = true;
    this.inline(p);
    if (!(this.segmentAfterPageBreak && !this.runs.length)) this.flush();
    if (firstChild(pPrEl, "sectPr")) {
      this.sectionIndex++;
      const nextType = this.sectionTypes[this.sectionIndex];
      if (nextType !== "continuous") this.pendingPage = true;
    }
  }

  private flush(): void {
    const pageBreakBefore = this.takePending() || (this.firstSegment && !!this.ppr.pageBreakBefore);
    this.out.push({ runs: this.runs, ppr: this.ppr, pageBreakBefore });
    this.runs = [];
    this.firstSegment = false;
  }

  private breakParagraph(page: boolean): void {
    if (page) {
      // A page break at the start of a paragraph just marks the next segment.
      if (this.runs.length) this.flush();
      this.pendingPage = true;
      this.segmentAfterPageBreak = true;
    } else {
      this.flush();
      this.segmentAfterPageBreak = false;
    }
  }

  private suppressed(): boolean {
    for (const f of this.fields) if (f.phase === "instr" || (this.hfMode && isPageField(f.instr))) return true;
    return false;
  }

  private emit(text: string, rpr: RProps): void {
    if (!text || rpr.vanish || this.suppressed()) return;
    const run: Run = { text: rpr.caps ? text.toUpperCase() : text };
    if (rpr.bold) run.bold = true;
    if (rpr.italic) run.italic = true;
    if (rpr.underline) run.underline = true;
    if (rpr.strike) run.strike = true;
    if (rpr.vert === "superscript") run.superscript = true;
    else if (rpr.vert === "subscript") run.subscript = true;
    this.runs.push(run);
  }

  private inline(el: XmlElement): void {
    for (const c of childElements(el)) {
      switch (c.local) {
        case "r":
          this.run(c);
          break;
        case "hyperlink":
        case "ins":
        case "smartTag":
        case "customXml":
        case "moveTo":
        case "dir":
        case "bdo":
          this.inline(c);
          break;
        case "sdt":
          this.inline(firstChild(c, "sdtContent") ?? c);
          break;
        case "sdtContent":
          this.inline(c);
          break;
        case "fldSimple": {
          const instr = getAttr(c, "instr") ?? "";
          if (this.hfMode && isPageField(instr)) {
            const firstRun = firstChild(c, "r");
            this.emit("#", this.runProps(firstRun));
          } else this.inline(c);
          break;
        }
        default:
          break; // pPr, del, moveFrom, proofErr, bookmarks, comments, math...
      }
    }
  }

  private runProps(r: XmlElement | null): RProps {
    const rPrEl = firstChild(r, "rPr");
    const charStyle = getAttr(firstChild(rPrEl, "rStyle"), "val");
    return mergeR(this.paraRpr, resolveStyle(this.styles, charStyle).rpr, parseRPr(rPrEl));
  }

  private run(r: XmlElement): void {
    const rpr = this.runProps(r);
    for (const c of childElements(r)) {
      switch (c.local) {
        case "t":
          this.emit(textContent(c), rpr);
          break;
        case "tab":
        case "ptab":
          this.emit("\t", rpr);
          break;
        case "br": {
          const type = getAttr(c, "type");
          this.breakParagraph(type === "page");
          break;
        }
        case "cr":
          this.breakParagraph(false);
          break;
        case "noBreakHyphen":
          this.emit("-", rpr);
          break;
        case "fldChar": {
          const t = getAttr(c, "fldCharType");
          if (t === "begin") this.fields.push({ instr: "", phase: "instr" });
          else if (t === "separate") {
            const f = this.fields[this.fields.length - 1];
            if (f) {
              f.phase = "result";
              if (this.hfMode && isPageField(f.instr)) {
                this.fields.pop();
                this.emit("#", rpr);
                this.fields.push(f);
              }
            }
          } else if (t === "end") this.fields.pop();
          break;
        }
        case "instrText": {
          const f = this.fields[this.fields.length - 1];
          if (f && f.phase === "instr") f.instr += textContent(c);
          break;
        }
        default:
          break; // softHyphen, sym, delText, drawing, pict, object, AlternateContent, ...
      }
    }
  }
}

function isPageField(instr: string): boolean {
  return /^\s*PAGE\b/i.test(instr);
}

function toRichParagraph(rp: RawPara, textCols: number): RichParagraph {
  const pp = rp.ppr;
  let left = Math.round((pp.left ?? 0) / TWIPS_PER_COL);
  let first = Math.round((pp.first ?? 0) / TWIPS_PER_COL);
  if (left < 0) left = 0;
  if (left + first < 0) first = -left;
  let rightEdge = textCols - Math.round((pp.right ?? 0) / TWIPS_PER_COL);
  const minRight = Math.max(left, left + first) + 1;
  if (rightEdge < minRight) rightEdge = minRight;
  if (rightEdge > 255) rightEdge = 255;
  const lineSpacing = pp.line ? Math.max(1, Math.round(Math.abs(pp.line) / TWIPS_PER_LINE)) : 1;
  const p: RichParagraph = {
    runs: normalizeRuns(rp.runs.map((r) => ({ ...r, text: asciiFold(r.text) }))),
    align: pp.align ?? "left",
    leftIndent: left,
    firstIndent: first,
    rightEdge,
    lineSpacing,
  };
  if (rp.pageBreakBefore) p.pageBreakBefore = true;
  return p;
}

/** Collect w:sectPr elements in document order (not descending into revisions). */
function collectSections(body: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (e: XmlElement): void => {
    for (const c of childElements(e)) {
      if (c.local === "sectPr") out.push(c);
      else if (c.local !== "sectPrChange" && c.local !== "tbl" && c.local !== "r") walk(c);
    }
  };
  walk(body);
  return out;
}

export async function docxToRich(data: Uint8Array): Promise<RichDoc> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new Error("Not a valid DOCX file (could not open the ZIP container).");
  }

  // Locate the main document part via the package relationships.
  let mainPath = "word/document.xml";
  const rootRels = parseRels(await readText(zip, "_rels/.rels"));
  for (const r of rootRels.values()) {
    if (r.type.endsWith("/officeDocument")) {
      mainPath = resolvePath("", r.target);
      break;
    }
  }
  const mainXml = (await readText(zip, mainPath)) ?? (await readText(zip, "word/document.xml"));
  if (mainXml === null) throw new Error("Not a valid DOCX file (word/document.xml is missing).");
  const mainDir = mainPath.includes("/") ? mainPath.slice(0, mainPath.lastIndexOf("/")) : "";
  const relsPath = `${mainDir ? mainDir + "/" : ""}_rels/${mainPath.slice(mainPath.lastIndexOf("/") + 1)}.rels`;
  const docRels = parseRels(await readText(zip, relsPath));

  let stylesPath = `${mainDir ? mainDir + "/" : ""}styles.xml`;
  for (const r of docRels.values()) {
    if (r.type.endsWith("/styles")) stylesPath = resolvePath(mainDir, r.target);
  }
  const styles = parseStyles(await readText(zip, stylesPath));

  const root = parseXml(mainXml);
  const body = firstChild(root, "body");
  const page = defaultPageSetup();
  if (!body) {
    return { paragraphs: [emptyPara(DEFAULT_RIGHT_EDGE)], page };
  }

  const sections = collectSections(body);
  const sectionTypes = sections.map((s) => getAttr(firstChild(s, "type"), "val") ?? "nextPage");
  const lastSect = sections[sections.length - 1] ?? null;

  let textCols = DEFAULT_RIGHT_EDGE;
  if (lastSect) {
    const pgSz = firstChild(lastSect, "pgSz");
    const pgMar = firstChild(lastSect, "pgMar");
    const w = num(getAttr(pgSz, "w")) ?? 12240;
    const h = num(getAttr(pgSz, "h"));
    const left = num(getAttr(pgMar, "left") ?? getAttr(pgMar, "start")) ?? 1440;
    const right = num(getAttr(pgMar, "right") ?? getAttr(pgMar, "end")) ?? 1440;
    const top = num(getAttr(pgMar, "top"));
    const bottom = num(getAttr(pgMar, "bottom"));
    if (pgSz || pgMar) {
      const cols = Math.round((w - left - right) / TWIPS_PER_COL);
      if (cols >= 10) textCols = cols;
      page.pageOffset = Math.max(0, Math.round(left / TWIPS_PER_COL));
      page.paperWidth = Math.max(10, Math.round(w / TWIPS_PER_COL));
    }
    if (h) page.pageLength = Math.max(10, Math.round(h / TWIPS_PER_LINE));
    if (top !== undefined) page.marginTop = Math.round(Math.abs(top) / TWIPS_PER_LINE);
    if (bottom !== undefined) page.marginBottom = Math.round(Math.abs(bottom) / TWIPS_PER_LINE);
    const start = num(getAttr(firstChild(lastSect, "pgNumType"), "start"));
    if (start !== undefined) page.startPage = start;
  }

  const walker = new Walker(styles, false, sectionTypes);
  walker.block(body);
  const paragraphs = walker.out.map((rp) => toRichParagraph(rp, textCols));
  if (!paragraphs.length) paragraphs.push(emptyPara(textCols));

  // Headers / footers (default type of the last section).
  const readHf = async (kind: "headerReference" | "footerReference"): Promise<string[]> => {
    if (!lastSect) return [];
    const refs = childElements(lastSect, kind);
    const ref = refs.find((r) => (getAttr(r, "type") ?? "default") === "default") ?? null;
    const id = ref ? ref.attrs["r:id"] ?? getAttr(ref, "id") : undefined;
    const rel = id ? docRels.get(id) : undefined;
    if (!rel) return [];
    const xml = await readText(zip, resolvePath(mainDir, rel.target));
    const hroot = xml ? parseXml(xml) : null;
    if (!hroot) return [];
    const w = new Walker(styles, true);
    w.block(hroot);
    return trimHeaderFooter(
      w.out.map((rp) => {
        const p = toRichParagraph(rp, textCols);
        const text = p.runs.map((r) => r.text).join("");
        return headerFooterLine(text, p.leftIndent, p.align, textCols);
      }),
    );
  };
  page.header = await readHf("headerReference");
  const footer = await readHf("footerReference");
  if (isDefaultPageFooter(footer)) {
    page.footer = [];
    page.pageNumbers = true;
  } else {
    page.footer = footer;
    page.pageNumbers = footer.length > 0;
  }

  const title = textContent(firstChild(parseXml((await readText(zip, "docProps/core.xml")) ?? ""), "title")).trim();
  const doc: RichDoc = { paragraphs, page };
  if (title) doc.title = asciiFold(title);
  return doc;
}

function emptyPara(rightEdge: number): RichParagraph {
  return { runs: [], align: "left", leftIndent: 0, firstIndent: 0, rightEdge, lineSpacing: 1 };
}
