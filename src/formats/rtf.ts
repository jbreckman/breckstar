/**
 * RTF <-> RichDoc conversion.
 *
 * Writer: RTF 1.x, cp1252, a single Courier New 12pt font, US Letter paper.
 * Reader: a real tokenizer/group-state parser that understands the subset of
 * RTF that matters for a character-cell word processor (paragraphs, indents,
 * alignment, line spacing, page breaks, bold/italic/underline/strike/super/sub,
 * headers/footers, fields) and skips everything else.
 *
 * Unit conversions: 1 column = 0.1 in = 144 twips; 1 line = 1/6 in = 240 twips.
 */

import {
  asciiFold,
  defaultPageSetup,
  normalizeRuns,
  type RichDoc,
  type RichParagraph,
  type Run,
  type RunStyle,
} from "../core/rich";

export const TWIPS_PER_COL = 144;
export const TWIPS_PER_LINE = 240;
const DEFAULT_RIGHT_EDGE = 65;
const MIN_MARGIN = 360; // 0.25 in

/** 0-based column where WordStar prints the default page number (column 28). */
export const DEFAULT_PAGE_NUMBER_INDENT = 27;

// ---------------------------------------------------------------------------
// Shared helpers (also used by docx.ts)
// ---------------------------------------------------------------------------

/** Page geometry in twips, derived from a RichDoc's PageSetup and paragraphs. */
export interface PageGeometry {
  paperW: number;
  paperH: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Header distance from the top edge of the paper. */
  headerDist: number;
  /** Footer distance from the bottom edge of the paper. */
  footerDist: number;
  /** Width of the text area in twips (paperW - left - right). */
  textWidth: number;
}

/**
 * Compute paper size and margins.
 *  left   = pageOffset / 10 in
 *  top    = marginTop / 6 in, bottom = marginBottom / 6 in
 *  right  = paperWidth/10 - pageOffset/10 - (max rightEdge used, default 65)/10 in, >= 0.25 in
 * Header/footer distances emulate WordStar's default header/footer margins (2 lines).
 */
export function pageGeometry(doc: RichDoc): PageGeometry {
  const p = doc.page;
  const paperW = (p.paperWidth > 0 ? p.paperWidth : 85) * TWIPS_PER_COL;
  const paperH = (p.pageLength > 0 ? p.pageLength : 66) * TWIPS_PER_LINE;
  let maxRight = 0;
  for (const q of doc.paragraphs) if (q.rightEdge > maxRight) maxRight = q.rightEdge;
  if (maxRight <= 0) maxRight = DEFAULT_RIGHT_EDGE;
  const left = Math.max(0, Math.min(Math.round(p.pageOffset * TWIPS_PER_COL), paperW - MIN_MARGIN - 1440));
  const right = Math.max(MIN_MARGIN, paperW - left - maxRight * TWIPS_PER_COL);
  const top = Math.max(0, Math.round(p.marginTop * TWIPS_PER_LINE));
  const bottom = Math.max(0, Math.round(p.marginBottom * TWIPS_PER_LINE));
  const hLines = Math.max(1, p.header.length);
  const fLines = Math.max(1, p.footer.length);
  const headerDist = Math.max(MIN_MARGIN, (p.marginTop - 2 - hLines) * TWIPS_PER_LINE);
  const footerDist = Math.max(MIN_MARGIN, (p.marginBottom - 2 - fLines) * TWIPS_PER_LINE);
  return { paperW, paperH, left, right, top, bottom, headerDist, footerDist, textWidth: paperW - left - right };
}

/** Right indent in twips for a paragraph, relative to the text area width. */
export function rightIndentTwips(p: RichParagraph, g: PageGeometry): number {
  return Math.round(g.textWidth - p.rightEdge * TWIPS_PER_COL);
}

/**
 * Turn an imported header/footer paragraph into a WordStar header line: the
 * left indent becomes leading spaces; centered/right text is padded with spaces.
 */
export function headerFooterLine(text: string, leftCols: number, align: string, textCols: number): string {
  const t = text.replace(/\s+$/, "");
  if (align === "center") {
    const body = t.trim();
    const pad = Math.max(0, Math.floor((textCols - leftCols - body.length) / 2) + leftCols);
    return " ".repeat(pad) + body;
  }
  if (align === "right") {
    const body = t.trim();
    return " ".repeat(Math.max(0, textCols - body.length)) + body;
  }
  return " ".repeat(Math.max(0, leftCols)) + t;
}

/** True if footer lines are exactly WordStar's default page number (column 28). */
export function isDefaultPageFooter(lines: string[]): boolean {
  return lines.length === 1 && lines[0] === " ".repeat(DEFAULT_PAGE_NUMBER_INDENT) + "#";
}

/** Drop leading/trailing empty lines from a header/footer. */
export function trimHeaderFooter(lines: string[]): string[] {
  let s = 0;
  let e = lines.length;
  while (s < e && !lines[s].trim()) s++;
  while (e > s && !lines[e - 1].trim()) e--;
  return lines.slice(s, e);
}

// ---------------------------------------------------------------------------
// cp1252
// ---------------------------------------------------------------------------

/** cp1252 bytes 0x80..0x9F -> Unicode (0 = undefined in cp1252). */
const CP1252_HIGH = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0,
  0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178,
];

const UNICODE_TO_CP1252 = new Map<number, number>();
CP1252_HIGH.forEach((u, k) => {
  if (u) UNICODE_TO_CP1252.set(u, 0x80 + k);
});

/** Decode a cp1252 byte to a Unicode string. */
export function cp1252Char(byte: number): string {
  if (byte >= 0x80 && byte <= 0x9f) {
    const u = CP1252_HIGH[byte - 0x80];
    return u ? String.fromCharCode(u) : "";
  }
  return String.fromCharCode(byte & 0xff);
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

function rtfEscape(s: string): string {
  let o = "";
  for (let k = 0; k < s.length; k++) {
    const c = s.charCodeAt(k);
    if (c === 0x5c) o += "\\\\";
    else if (c === 0x7b) o += "\\{";
    else if (c === 0x7d) o += "\\}";
    else if (c === 9) o += "\\tab ";
    else if (c < 0x20) continue;
    else if (c < 0x80) o += s[k];
    else if (c >= 0xa0 && c <= 0xff) o += "\\'" + c.toString(16).padStart(2, "0");
    else {
      const b = UNICODE_TO_CP1252.get(c);
      if (b !== undefined) o += "\\'" + b.toString(16);
      else o += "\\u" + (c > 0x7fff ? c - 0x10000 : c) + "?";
    }
  }
  return o;
}

/**
 * Character formatting codes for a run.
 * Choice: RTF has no equivalent of WordStar's double-strike (an overprinted,
 * darker impression), so doubleStrike is rendered as bold. It is NOT mapped to
 * \striked (double strikethrough), which would change the meaning.
 */
function runCodes(r: RunStyle): string {
  let c = "";
  if (r.bold || r.doubleStrike) c += "\\b";
  if (r.italic) c += "\\i";
  if (r.underline) c += "\\ul";
  if (r.strike) c += "\\strike";
  if (r.superscript) c += "\\super";
  else if (r.subscript) c += "\\sub";
  return c;
}

const PAGE_FIELD = "{\\field{\\*\\fldinst PAGE}{\\fldrslt 1}}";

function hfText(line: string): string {
  return line
    .split("#")
    .map((part) => rtfEscape(part))
    .join(PAGE_FIELD);
}

function hfGroup(kind: "header" | "footer", lines: string[], indentCols = 0): string {
  const li = indentCols ? `\\li${indentCols * TWIPS_PER_COL}` : "";
  const paras = lines.map((l) => `\\pard\\plain\\f0\\fs24${li} ${hfText(l)}\\par`).join("\n");
  return `{\\${kind}\n${paras}\n}`;
}

export function richToRtf(doc: RichDoc): string {
  const g = pageGeometry(doc);
  const page = doc.page;
  const out: string[] = [];
  out.push("{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1");
  out.push("{\\fonttbl{\\f0\\fmodern\\fprq1\\fcharset0 Courier New;}}");
  if (doc.title) out.push(`{\\info{\\title ${rtfEscape(doc.title)}}}`);
  out.push(
    `\\deftab720\\widowctrl\\paperw${g.paperW}\\paperh${g.paperH}` +
      `\\margl${g.left}\\margr${g.right}\\margt${g.top}\\margb${g.bottom}`,
  );
  out.push(
    `\\sectd\\headery${g.headerDist}\\footery${g.footerDist}` +
      `\\pgnstarts${Math.max(0, Math.round(page.startPage || 1))}\\pgnrestart`,
  );
  if (page.header.length) out.push(hfGroup("header", page.header));
  if (page.footer.length) out.push(hfGroup("footer", page.footer));
  else if (page.pageNumbers) out.push(hfGroup("footer", ["#"], DEFAULT_PAGE_NUMBER_INDENT));

  for (const p of doc.paragraphs) {
    let props = "\\pard\\plain\\f0\\fs24";
    if (p.pageBreakBefore) props += "\\pagebb";
    props += { left: "\\ql", center: "\\qc", right: "\\qr", justify: "\\qj" }[p.align] ?? "\\ql";
    if (p.leftIndent) props += `\\li${Math.round(p.leftIndent * TWIPS_PER_COL)}`;
    if (p.firstIndent) props += `\\fi${Math.round(p.firstIndent * TWIPS_PER_COL)}`;
    const ri = rightIndentTwips(p, g);
    if (ri) props += `\\ri${ri}`;
    if (p.lineSpacing && p.lineSpacing !== 1) props += `\\sl${Math.round(TWIPS_PER_LINE * p.lineSpacing)}\\slmult1`;
    let body = "";
    for (const r of p.runs) {
      if (!r.text) continue;
      const codes = runCodes(r);
      const t = rtfEscape(r.text);
      body += codes ? `{${codes} ${t}}` : t;
    }
    out.push(`${props} ${body}\\par`);
  }
  out.push("}");
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

interface CharState {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  superscript: boolean;
  subscript: boolean;
  caps: boolean;
  hidden: boolean;
}

interface ParaState {
  li: number;
  fi: number;
  ri: number;
  align: RichParagraph["align"];
  sl: number;
  slmult: boolean;
  pagebb: boolean;
}

type Dest = "body" | "skip" | "header" | "footer" | "fldinst";

interface FieldInfo {
  inst: string;
}

interface GroupState {
  chr: CharState;
  para: ParaState;
  dest: Dest;
  uc: number;
  field: FieldInfo | null;
}

function defaultChar(): CharState {
  return {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    superscript: false,
    subscript: false,
    caps: false,
    hidden: false,
  };
}

function defaultPara(): ParaState {
  return { li: 0, fi: 0, ri: 0, align: "left", sl: 0, slmult: false, pagebb: false };
}

/** Destinations whose content is never body text. */
const SKIP_DESTS = new Set([
  "fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "objdata", "objclass", "result",
  "listtable", "listoverridetable", "rsidtbl", "generator", "latentstyles", "themedata",
  "colorschememapping", "datastore", "xmlnsdecl", "filetbl", "revtbl", "pgdsctbl", "mmathPr",
  "footnote", "annotation", "atnid", "atnauthor", "atnicn", "atnref", "atndate", "atrfstart", "atrfend",
  "nonshppict", "shp", "shpinst", "shptxt", "sp", "sn", "sv", "xe", "tc", "tcn", "txe", "rxe", "bkmkstart", "bkmkend",
  "template", "userprops", "docvar", "private", "pn", "pntxta", "pntxtb", "ftnsep", "ftnsepc", "ftncn",
  "aftnsep", "aftnsepc", "aftncn", "comment", "author", "operator", "title", "subject", "keywords", "doccomm",
  "company", "category", "creatim", "revtim", "printim", "buptim", "passwordhash", "listpicture", "fchars",
  "lchars", "protusertbl", "wgrffmtfilter", "headerl", "headerf", "footerl", "footerf", "do", "dptxbxtext",
  "falt", "panose", "blipuid", "oldcprops", "oldpprops", "oldtprops", "oldsprops", "background",
  "mmath", "factoidname", "fldtype", "formfield", "datafield", "ffname", "ffdeftext", "ffformat",
  "ffhelptext", "ffstattext", "ffentrymcr", "ffexitmcr", "ud",
]);

const UNDERLINE_ON = new Set([
  "ul", "uld", "uldash", "uldashd", "uldashdd", "uldb", "ulhwave", "ulldash", "ulth", "ulthd", "ulthdash",
  "ulthdashd", "ulthdashdd", "ulthldash", "ululdbwave", "ulw", "ulwave",
]);

const SPECIAL_CHARS: Record<string, string> = {
  emdash: "\u2014",
  endash: "\u2013",
  bullet: "\u2022",
  lquote: "\u2018",
  rquote: "\u2019",
  ldblquote: "\u201c",
  rdblquote: "\u201d",
  emspace: " ",
  enspace: " ",
  qmspace: " ",
  zwj: "",
  zwnj: "",
  zwbo: "",
  zwnbo: "",
  ltrmark: "",
  rtlmark: "",
  tab: "\t",
};

interface RawParagraph {
  runs: Run[];
  para: ParaState;
  pageBreakBefore: boolean;
}

interface RawHfLine {
  text: string;
  li: number;
  align: string;
}

function isLetter(c: string): boolean {
  return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z");
}

function isDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}

export function rtfToRich(rtf: string): RichDoc {
  const n = rtf.length;
  const stack: GroupState[] = [];
  let st: GroupState = { chr: defaultChar(), para: defaultPara(), dest: "body", uc: 1, field: null };

  const paragraphs: RawParagraph[] = [];
  let runs: Run[] = [];
  let pendingPageBreak = false;
  let starPending = false;
  let pendingSkip = 0;

  const docInfo: Partial<Record<"paperw" | "paperh" | "margl" | "margr" | "margt" | "margb" | "pgnstart", number>> = {};

  let headerLines: RawHfLine[] | null = null;
  let footerLines: RawHfLine[] | null = null;
  let hfCurrent = "";

  const emitText = (text: string): void => {
    if (!text) return;
    starPending = false;
    if (st.chr.hidden) return;
    const t = st.chr.caps ? text.toUpperCase() : text;
    switch (st.dest) {
      case "body": {
        const c = st.chr;
        const run: Run = { text: t };
        if (c.bold) run.bold = true;
        if (c.italic) run.italic = true;
        if (c.underline) run.underline = true;
        if (c.strike) run.strike = true;
        if (c.superscript) run.superscript = true;
        else if (c.subscript) run.subscript = true;
        const last = runs[runs.length - 1];
        if (
          last &&
          !!last.bold === !!run.bold &&
          !!last.italic === !!run.italic &&
          !!last.underline === !!run.underline &&
          !!last.strike === !!run.strike &&
          !!last.superscript === !!run.superscript &&
          !!last.subscript === !!run.subscript
        )
          last.text += t;
        else runs.push(run);
        break;
      }
      case "header":
      case "footer":
        hfCurrent += t;
        break;
      case "fldinst":
        if (st.field) st.field.inst += t;
        break;
      default:
        break;
    }
  };

  const finishParagraph = (): void => {
    paragraphs.push({ runs, para: { ...st.para }, pageBreakBefore: st.para.pagebb || pendingPageBreak });
    runs = [];
    pendingPageBreak = false;
  };

  const finishHfLine = (): void => {
    const target = st.dest === "header" ? headerLines : footerLines;
    if (target) target.push({ text: hfCurrent, li: st.para.li, align: st.para.align });
    hfCurrent = "";
  };

  const paragraphBreak = (fromLine: boolean): void => {
    if (st.dest === "body") {
      finishParagraph();
      if (fromLine) st.para.pagebb = false;
    } else if (st.dest === "header" || st.dest === "footer") finishHfLine();
  };

  const handleWord = (word: string, param: number | undefined): void => {
    if (starPending) {
      starPending = false;
      if (word === "fldinst") st.dest = "fldinst";
      else st.dest = "skip";
      return;
    }
    if (st.dest === "skip") return;

    if (SKIP_DESTS.has(word)) {
      st.dest = "skip";
      return;
    }
    const on = param === undefined || param !== 0;
    const c = st.chr;
    const p = st.para;
    switch (word) {
      // --- destinations we capture ---
      case "header":
      case "headerr":
        if (headerLines === null && st.dest === "body") {
          headerLines = [];
          hfCurrent = "";
          st.dest = "header";
        } else st.dest = "skip";
        return;
      case "footer":
      case "footerr":
        if (footerLines === null && st.dest === "body") {
          footerLines = [];
          hfCurrent = "";
          st.dest = "footer";
        } else st.dest = "skip";
        return;
      case "field":
        st.field = { inst: "" };
        return;
      case "fldinst":
        st.dest = "fldinst";
        return;
      case "fldrslt":
        if (st.field && /^\s*PAGE\b/i.test(st.field.inst) && (st.dest === "header" || st.dest === "footer")) {
          emitText("#");
          st.dest = "skip";
        }
        return;

      // --- paragraphs and breaks ---
      case "par":
        paragraphBreak(false);
        return;
      case "line":
        paragraphBreak(true);
        return;
      case "page":
        if (st.dest === "body") {
          if (runs.length) finishParagraph();
          pendingPageBreak = true;
        }
        return;
      case "sect":
        if (st.dest === "body") {
          if (runs.length) finishParagraph();
          pendingPageBreak = true;
        }
        return;
      case "sbknone":
        if (st.dest === "body" && !runs.length) pendingPageBreak = false;
        return;
      case "pard":
        st.para = defaultPara();
        return;
      case "plain":
        st.chr = { ...defaultChar() };
        return;
      case "cell":
      case "nestcell":
        emitText("\t");
        return;
      case "row":
      case "nestrow": {
        if (st.dest !== "body") return;
        const last = runs[runs.length - 1];
        if (last && last.text.endsWith("\t")) {
          last.text = last.text.slice(0, -1);
          if (!last.text) runs.pop();
        }
        finishParagraph();
        return;
      }

      // --- paragraph properties ---
      case "li":
      case "lin":
        p.li = param ?? 0;
        return;
      case "fi":
        p.fi = param ?? 0;
        return;
      case "ri":
      case "rin":
        p.ri = param ?? 0;
        return;
      case "ql":
        p.align = "left";
        return;
      case "qc":
        p.align = "center";
        return;
      case "qr":
        p.align = "right";
        return;
      case "qj":
      case "qd":
        p.align = "justify";
        return;
      case "sl":
        p.sl = param ?? 0;
        return;
      case "slmult":
        p.slmult = on;
        return;
      case "pagebb":
        p.pagebb = on;
        return;

      // --- character properties ---
      case "b":
        c.bold = on;
        return;
      case "i":
        c.italic = on;
        return;
      case "ulnone":
        c.underline = false;
        return;
      case "strike":
      case "striked":
        c.strike = on;
        return;
      case "super":
        c.superscript = true;
        c.subscript = false;
        return;
      case "sub":
        c.subscript = true;
        c.superscript = false;
        return;
      case "nosupersub":
        c.superscript = false;
        c.subscript = false;
        return;
      case "up":
        c.superscript = (param ?? 6) > 0;
        if (c.superscript) c.subscript = false;
        return;
      case "dn":
        c.subscript = (param ?? 6) > 0;
        if (c.subscript) c.superscript = false;
        return;
      case "caps":
        c.caps = on;
        return;
      case "v":
      case "deleted":
        c.hidden = on;
        return;

      // --- unicode ---
      case "uc":
        st.uc = Math.max(0, param ?? 1);
        return;
      case "u": {
        const code = param === undefined ? 0x3f : param < 0 ? param + 0x10000 : param;
        emitText(String.fromCharCode(code));
        pendingSkip = st.uc;
        return;
      }

      // --- document / section properties ---
      case "paperw":
      case "paperh":
      case "margl":
      case "margr":
      case "margt":
      case "margb":
        if (param !== undefined) docInfo[word] = param;
        return;
      case "pgwsxn":
        if (param !== undefined) docInfo.paperw = param;
        return;
      case "pghsxn":
        if (param !== undefined) docInfo.paperh = param;
        return;
      case "marglsxn":
      case "margrsxn":
      case "margtsxn":
      case "margbsxn":
        if (param !== undefined) docInfo[word.slice(0, 5) as "margl" | "margr" | "margt" | "margb"] = param;
        return;
      case "pgnstart":
      case "pgnstarts":
        if (param !== undefined) docInfo.pgnstart = param;
        return;
      case "chpgn":
        emitText("#");
        return;
      default:
        if (UNDERLINE_ON.has(word)) {
          c.underline = on;
          return;
        }
        if (Object.prototype.hasOwnProperty.call(SPECIAL_CHARS, word)) emitText(SPECIAL_CHARS[word]);
        return;
    }
  };

  let i = 0;
  while (i < n) {
    const ch = rtf[i];
    if (ch === "{") {
      stack.push(st);
      st = { chr: { ...st.chr }, para: { ...st.para }, dest: st.dest, uc: st.uc, field: st.field };
      pendingSkip = 0;
      i++;
      continue;
    }
    if (ch === "}") {
      const prev = stack.pop();
      pendingSkip = 0;
      starPending = false;
      i++;
      if (!prev) break; // end of document (or unbalanced)
      if ((st.dest === "header" || st.dest === "footer") && prev.dest !== st.dest && hfCurrent) finishHfLine();
      st = prev;
      continue;
    }
    if (ch === "\\") {
      const d = rtf[i + 1];
      if (d === undefined) break;
      if (isLetter(d)) {
        let j = i + 1;
        while (j < n && j - i <= 32 && isLetter(rtf[j])) j++;
        const word = rtf.slice(i + 1, j);
        let param: number | undefined;
        if (j < n && (rtf[j] === "-" || isDigit(rtf[j]))) {
          let k = rtf[j] === "-" ? j + 1 : j;
          const ds = k;
          while (k < n && isDigit(rtf[k]) && k - ds < 10) k++;
          if (k > ds) {
            param = parseInt(rtf.slice(j, k), 10);
            j = k;
          }
        }
        if (rtf[j] === " ") j++;
        i = j;
        if (word === "bin") {
          i += Math.max(0, param ?? 0);
          continue;
        }
        if (pendingSkip > 0) {
          pendingSkip--;
          continue;
        }
        handleWord(word, param);
        continue;
      }
      if (d === "'") {
        const hex = rtf.slice(i + 2, i + 4);
        i += 4;
        if (pendingSkip > 0) {
          pendingSkip--;
          continue;
        }
        const b = parseInt(hex, 16);
        if (Number.isFinite(b) && st.dest !== "skip") emitText(cp1252Char(b));
        continue;
      }
      // Control symbol.
      i += 2;
      if (pendingSkip > 0) {
        pendingSkip--;
        continue;
      }
      if (st.dest === "skip") continue;
      switch (d) {
        case "\\":
        case "{":
        case "}":
          emitText(d);
          break;
        case "~":
          emitText(" ");
          break;
        case "_":
          emitText("-");
          break;
        case "*":
          starPending = true;
          break;
        case "\n":
        case "\r":
          paragraphBreak(false);
          break;
        case "\t":
          emitText("\t");
          break;
        default:
          break; // \- optional hyphen, \| \: etc.
      }
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    if (pendingSkip > 0) {
      pendingSkip--;
      i++;
      continue;
    }
    let j = i;
    while (j < n) {
      const c = rtf[j];
      if (c === "\\" || c === "{" || c === "}" || c === "\r" || c === "\n") break;
      j++;
    }
    if (st.dest !== "skip") {
      let text = rtf.slice(i, j);
      text = text.replace(/[\u0080-\u009f]/g, (m) => cp1252Char(m.charCodeAt(0)));
      emitText(text.replace(/[\u0000-\u0008\u000b-\u001f]/g, ""));
    }
    i = j;
  }
  if (runs.length) finishParagraph();
  if ((st.dest === "header" || st.dest === "footer") && hfCurrent) finishHfLine();

  // ---- build the RichDoc ----
  const page = defaultPageSetup();
  const hasPaper =
    docInfo.paperw !== undefined || docInfo.margl !== undefined || docInfo.margr !== undefined;
  let textCols = DEFAULT_RIGHT_EDGE;
  if (hasPaper) {
    const paperw = docInfo.paperw ?? 12240;
    const margl = docInfo.margl ?? 1800;
    const margr = docInfo.margr ?? 1800;
    textCols = Math.round((paperw - margl - margr) / TWIPS_PER_COL);
    if (textCols < 10) textCols = DEFAULT_RIGHT_EDGE;
    page.pageOffset = Math.max(0, Math.round(margl / TWIPS_PER_COL));
    page.paperWidth = Math.max(10, Math.round(paperw / TWIPS_PER_COL));
  }
  if (docInfo.paperh !== undefined) page.pageLength = Math.max(10, Math.round(docInfo.paperh / TWIPS_PER_LINE));
  if (docInfo.margt !== undefined) page.marginTop = Math.round(Math.abs(docInfo.margt) / TWIPS_PER_LINE);
  if (docInfo.margb !== undefined) page.marginBottom = Math.round(Math.abs(docInfo.margb) / TWIPS_PER_LINE);
  if (docInfo.pgnstart !== undefined) page.startPage = docInfo.pgnstart;

  const toLines = (raw: RawHfLine[] | null): string[] =>
    trimHeaderFooter(
      (raw ?? []).map((l) =>
        headerFooterLine(asciiFold(l.text), Math.round(l.li / TWIPS_PER_COL), l.align, textCols),
      ),
    );
  page.header = toLines(headerLines);
  const footer = toLines(footerLines);
  if (isDefaultPageFooter(footer)) {
    page.footer = [];
    page.pageNumbers = true;
  } else {
    page.footer = footer;
    page.pageNumbers = footer.length > 0;
  }

  const out: RichParagraph[] = paragraphs.map((rp) => convertParagraph(rp, textCols));
  if (!out.length) out.push({ runs: [], align: "left", leftIndent: 0, firstIndent: 0, rightEdge: textCols, lineSpacing: 1 });
  return { paragraphs: out, page };
}

function convertParagraph(rp: RawParagraph, textCols: number): RichParagraph {
  const pp = rp.para;
  let left = Math.round(pp.li / TWIPS_PER_COL);
  let first = Math.round(pp.fi / TWIPS_PER_COL);
  if (left < 0) left = 0;
  if (left + first < 0) first = -left;
  let rightEdge = textCols - Math.round(pp.ri / TWIPS_PER_COL);
  const minRight = Math.max(left, left + first) + 1;
  if (rightEdge < minRight) rightEdge = minRight;
  if (rightEdge > 255) rightEdge = 255;
  let lineSpacing = 1;
  if (pp.sl) lineSpacing = Math.max(1, Math.round(Math.abs(pp.sl) / TWIPS_PER_LINE));
  const runs = normalizeRuns(rp.runs.map((r) => ({ ...r, text: asciiFold(r.text) })));
  const p: RichParagraph = {
    runs,
    align: pp.align,
    leftIndent: left,
    firstIndent: first,
    rightEdge,
    lineSpacing,
  };
  if (rp.pageBreakBefore) p.pageBreakBefore = true;
  return p;
}
