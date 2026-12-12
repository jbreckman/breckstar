/**
 * Final Draft files edited in place.
 *
 * A Final Draft file holds far more than WordStar can show: the title page,
 * element settings, header and footer, SmartType lists, scene properties,
 * revision marks, fonts, tags, notes and window state. When an .FDX is
 * opened, its XML is kept (an FdxSource) and, on saving, only what was
 * edited changes:
 *
 * - everything outside the script's <Content> is written back untouched;
 * - each script paragraph is matched with the original (a diff of the
 *   paragraphs' text and print styles); unchanged paragraphs are written
 *   back byte for byte, hidden ones (empty paragraphs) with them;
 * - an edited paragraph keeps its type, attributes, scene properties and
 *   every <Text> run's attributes (font, revision, AllCaps ...). Its text is
 *   matched character by character, so untouched characters keep their
 *   original form (curly quotes, case under AllCaps), and new ones take the
 *   attributes of the run they were typed into. Bold, italic, underline and
 *   strikeout come from WordStar's print controls;
 * - a new paragraph's type comes from its margins (the types the original
 *   used at those margins), then from its text (INT./EXT., cues ...).
 */
import { asciiFold, defaultPageSetup, normalizeRuns, type RichDoc, type RichParagraph, type Run, type ScriptElementType } from "../core/rich";
import type { Line } from "../core/doc";
import { classifyScript, isSceneHeading } from "./fdx";
import { richToWs, wsText, wsToRich } from "./wsrich";
import { childElements, escapeXml, firstChild, getAttr, parseXml } from "./xml";
import { diff, matchParagraphs } from "./merge";

export { diff };

// ---------------------------------------------------------------------------
// A small XML scanner that keeps source positions
// ---------------------------------------------------------------------------

interface Span {
  name: string;
  start: number;
  /** Just after the opening tag's ">". */
  openEnd: number;
  /** Start of the closing tag (= openEnd for <x/>). */
  closeStart: number;
  end: number;
}

function tagEnd(xml: string, lt: number): number {
  let q = "";
  for (let i = lt + 1; i < xml.length; i++) {
    const c = xml[i];
    if (q) {
      if (c === q) q = "";
    } else if (c === '"' || c === "'") q = c;
    else if (c === ">") return i;
  }
  return xml.length - 1;
}

/** The elements directly inside xml[from, to). */
function scanChildren(xml: string, from: number, to: number): Span[] {
  const out: Span[] = [];
  let depth = 0;
  let cur: { name: string; start: number; openEnd: number } | null = null;
  let i = from;
  while (i < to) {
    const lt = xml.indexOf("<", i);
    if (lt < 0 || lt >= to) break;
    if (xml.startsWith("<!--", lt)) {
      const e = xml.indexOf("-->", lt);
      i = e < 0 ? to : e + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const e = xml.indexOf("]]>", lt);
      i = e < 0 ? to : e + 3;
      continue;
    }
    const gt = tagEnd(xml, lt);
    if (xml[lt + 1] === "?" || xml[lt + 1] === "!") {
      i = gt + 1;
      continue;
    }
    if (xml[lt + 1] === "/") {
      depth--;
      if (depth === 0 && cur) {
        out.push({ ...cur, closeStart: lt, end: gt + 1 });
        cur = null;
      }
    } else {
      const name = /^<([^\s/>]+)/.exec(xml.slice(lt, gt + 1))?.[1] ?? "";
      const self = xml[gt - 1] === "/";
      if (depth === 0) {
        if (self) out.push({ name, start: lt, openEnd: gt + 1, closeStart: gt + 1, end: gt + 1 });
        else {
          cur = { name, start: lt, openEnd: gt + 1 };
          depth++;
        }
      } else if (!self) depth++;
    }
    i = gt + 1;
  }
  return out;
}

const ENTITY = /^&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Characters of XML text with the source each came from (so kept characters are written back as they were). */
function decodeChars(raw: string): { ch: string; raw: string }[] {
  const out: { ch: string; raw: string }[] = [];
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === "&") {
      const m = ENTITY.exec(raw.slice(i, i + 12));
      if (m) {
        const r = m[1];
        const ch = r[0] === "#" ? String.fromCodePoint(r[1] === "x" ? parseInt(r.slice(2), 16) : parseInt(r.slice(1), 10)) : NAMED[r];
        out.push({ ch, raw: m[0] });
        i += m[0].length;
        continue;
      }
    }
    const cp = raw.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    out.push({ ch, raw: ch });
    i += ch.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// The source model
// ---------------------------------------------------------------------------

interface TextRun {
  /** The opening tag as written, e.g. <Text Style="Bold">. */
  open: string;
  selfClosing: boolean;
  chars: { ch: string; raw: string }[];
  tokens: string[];
}

interface Child {
  lead: string;
  raw: string;
  name: string;
  text?: TextRun;
}

/** One script paragraph (a DualDialogue's paragraphs are leaves of their container). */
export interface FdxLeaf {
  raw: string;
  open: string;
  type: string;
  children: Child[];
  /** Whitespace before </Paragraph>. */
  tail: string;
  /** Index of its top-level item. */
  item: number;
  /** Position inside a DualDialogue container, if any. */
  dual?: { index: number; count: number };
  /** What WordStar shows. */
  runs: Run[];
  capsRuns: boolean[];
  startsNewPage: boolean;
  /** WordStar showed a page break before it (never before the first paragraph). */
  shownBreak: boolean;
  visible: boolean;
  /** Matching key and margins, as the paragraph comes back from WordStar unedited. */
  key: string;
  geom: string;
}

interface Item {
  lead: string;
  raw: string;
  leaves: number[];
}

interface ElementSpec {
  allCaps: boolean;
  align: RichParagraph["align"];
  startsNewPage: boolean;
}

export interface FdxSource {
  xml: string;
  /** Inside <Content>: from openEnd to closeStart. */
  contentStart: number;
  contentEnd: number;
  /** Whitespace before </Content>. */
  contentTail: string;
  items: Item[];
  leaves: FdxLeaf[];
  elements: Map<string, ElementSpec>;
  /** Indentation used for new paragraphs and runs. */
  paraLead: string;
  runLead: string;
  tailLead: string;
  page: RichDoc["page"];
}

const KNOWN = new Set<string>(["Scene Heading", "Action", "Character", "Parenthetical", "Dialogue", "Transition", "Shot", "General"]);
const DEFAULT_CAPS = new Set(["Scene Heading", "Character", "Transition", "Shot", "New Act", "End of Act", "Cast List"]);
const DEFAULT_CENTER = new Set(["New Act", "End of Act"]);
const BIUS = new Set(["Bold", "Italic", "Underline", "Strikeout", "Strikethrough"]);

function styleTokens(open: string): string[] {
  const m = /\sStyle="([^"]*)"/.exec(open);
  return m && m[1] ? m[1].split("+").map((t) => t.trim()).filter(Boolean) : [];
}

function attr(open: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(open)?.[1];
}

/** What WordStar shows for one character of a run. */
function displayPiece(ch: string, caps: boolean): string {
  let p = asciiFold(ch).replace(/[\r\n]/g, " ");
  if (caps) p = p.toUpperCase();
  return wsText(p);
}

function parseLeaf(xml: string, span: Span, item: number, elements: Map<string, ElementSpec>): FdxLeaf {
  const raw = xml.slice(span.start, span.end);
  const open = xml.slice(span.start, span.openEnd);
  const type = attr(open, "Type") ?? "Action";
  const children: Child[] = [];
  let pos = span.openEnd;
  for (const c of scanChildren(xml, span.openEnd, span.closeStart)) {
    const child: Child = { lead: xml.slice(pos, c.start), raw: xml.slice(c.start, c.end), name: c.name };
    if (c.name === "Text") {
      const o = xml.slice(c.start, c.openEnd);
      child.text = { open: o, selfClosing: c.closeStart === c.openEnd, chars: decodeChars(xml.slice(c.openEnd, c.closeStart)), tokens: styleTokens(o) };
    }
    children.push(child);
    pos = c.end;
  }
  const tail = span.closeStart > span.openEnd ? xml.slice(pos, span.closeStart) : "";
  const spec = elements.get(type);
  const elemCaps = spec ? spec.allCaps : DEFAULT_CAPS.has(type);
  const runs: Run[] = [];
  const capsRuns: boolean[] = [];
  for (const c of children) {
    if (!c.text) continue;
    const t = c.text;
    const caps = elemCaps || t.tokens.includes("AllCaps");
    const run: Run = { text: t.chars.map((x) => displayPiece(x.ch, caps)).join("") };
    if (t.tokens.includes("Bold")) run.bold = true;
    if (t.tokens.includes("Italic")) run.italic = true;
    if (t.tokens.includes("Underline")) run.underline = true;
    if (t.tokens.includes("Strikeout") || t.tokens.includes("Strikethrough")) run.strike = true;
    runs.push(run);
    capsRuns.push(caps);
  }
  const sn = attr(open, "StartsNewPage");
  return {
    raw,
    open,
    type,
    children,
    tail,
    item,
    runs,
    capsRuns,
    startsNewPage: sn ? sn === "Yes" : !!spec?.startsNewPage,
    shownBreak: false,
    visible: normalizeRuns(runs).some((r) => r.text.trim()),
    key: "",
    geom: "",
  };
}

/** Parse an .FDX for editing; null if it is not a Final Draft file. */
export function parseFdxSource(xml: string): FdxSource | null {
  const top = scanChildren(xml, 0, xml.length);
  const root = top.find((s) => s.name === "FinalDraft");
  if (!root) return null;
  const content = scanChildren(xml, root.openEnd, root.closeStart).find((s) => s.name === "Content");
  if (!content) return null;

  // Element settings and page layout, through the ordinary parser.
  const elements = new Map<string, ElementSpec>();
  const page = defaultPageSetup();
  page.pageOffset = 15;
  page.marginTop = 6;
  page.marginBottom = 6;
  page.pageNumbers = true;
  page.header = [];
  page.footer = [];
  const doc = parseXml(xml);
  for (const es of childElements(doc, "ElementSettings")) {
    const type = getAttr(es, "Type");
    if (!type) continue;
    const font = firstChild(es, "FontSpec");
    const para = firstChild(es, "ParagraphSpec");
    const a = (getAttr(para, "Alignment") ?? "Left").toLowerCase();
    elements.set(type, {
      allCaps: (getAttr(font, "Style") ?? "").split("+").includes("AllCaps"),
      align: a === "center" ? "center" : a === "right" ? "right" : a === "full" ? "justify" : "left",
      startsNewPage: getAttr(para, "StartsNewPage") === "Yes",
    });
  }
  const layout = firstChild(doc, "PageLayout");
  const toLines = (v: string | undefined) => {
    const x = v === undefined ? NaN : parseFloat(v);
    return Number.isFinite(x) && x >= 0 ? Math.round((x / 72) * 6) : undefined;
  };
  const top6 = toLines(getAttr(layout, "TopMargin"));
  const bottom6 = toLines(getAttr(layout, "BottomMargin"));
  if (top6 !== undefined) page.marginTop = top6;
  if (bottom6 !== undefined) page.marginBottom = bottom6;

  const items: Item[] = [];
  const leaves: FdxLeaf[] = [];
  let pos = content.openEnd;
  for (const s of scanChildren(xml, content.openEnd, content.closeStart)) {
    const item: Item = { lead: xml.slice(pos, s.start), raw: xml.slice(s.start, s.end), leaves: [] };
    const k = items.length;
    items.push(item);
    pos = s.end;
    if (s.name !== "Paragraph") continue;
    const dual = scanChildren(xml, s.openEnd, s.closeStart).find((c) => c.name === "DualDialogue");
    if (dual) {
      const inner = scanChildren(xml, dual.openEnd, dual.closeStart).filter((c) => c.name === "Paragraph");
      inner.forEach((p, i) => {
        const leaf = parseLeaf(xml, p, k, elements);
        leaf.dual = { index: i, count: inner.length };
        item.leaves.push(leaves.length);
        leaves.push(leaf);
      });
    } else {
      item.leaves.push(leaves.length);
      leaves.push(parseLeaf(xml, s, k, elements));
    }
  }
  const firstLeaf = leaves.find((l) => !l.dual && l.children.some((c) => c.text));
  return {
    xml,
    contentStart: content.openEnd,
    contentEnd: content.closeStart,
    contentTail: xml.slice(pos, content.closeStart),
    items,
    leaves,
    elements,
    paraLead: items[0]?.lead || "\n    ",
    runLead: firstLeaf?.children.find((c) => c.text)?.lead || "\n      ",
    tailLead: firstLeaf?.tail || "\n    ",
    page,
  };
}

// ---------------------------------------------------------------------------
// FDX -> what WordStar shows
// ---------------------------------------------------------------------------

/** Screenplay geometry in WordStar columns (the same as richToWs uses for each type). */
const LAYOUTS: Record<ScriptElementType, Pick<RichParagraph, "leftIndent" | "firstIndent" | "rightEdge" | "align">> = {
  "Scene Heading": { leftIndent: 0, firstIndent: 0, rightEdge: 60, align: "left" },
  Action: { leftIndent: 0, firstIndent: 0, rightEdge: 60, align: "left" },
  General: { leftIndent: 0, firstIndent: 0, rightEdge: 60, align: "left" },
  Shot: { leftIndent: 0, firstIndent: 0, rightEdge: 60, align: "left" },
  Character: { leftIndent: 22, firstIndent: 0, rightEdge: 60, align: "left" },
  Dialogue: { leftIndent: 10, firstIndent: 0, rightEdge: 45, align: "left" },
  Parenthetical: { leftIndent: 16, firstIndent: -1, rightEdge: 40, align: "left" },
  Transition: { leftIndent: 40, firstIndent: 0, rightEdge: 60, align: "right" },
};

/** Types with a blank line before them (screenplay spacing). */
const BLANK_BEFORE = new Set(["Scene Heading", "Action", "Character", "Transition", "General", "Shot"]);

/**
 * The script as the WordStar files the converter (../worstar) reads were
 * typed: no dot commands, every element flush left at WordStar's standard
 * margins, one paragraph per element, a blank line between blocks, cue lines
 * and scene headings in capitals, dialogue straight under its cue. (Loaded
 * with justification off for the session, as ^OJ would; see loadFdx.)
 */
export function sourceToView(src: FdxSource | null): RichDoc {
  const para = (runs: Run[] = []): RichParagraph => ({ runs, align: "left", leftIndent: 0, firstIndent: 0, rightEdge: 65, lineSpacing: 1 });
  const paragraphs: RichParagraph[] = [];
  for (const leaf of src?.leaves ?? []) {
    if (!leaf.visible) continue;
    if (paragraphs.length && (!KNOWN.has(leaf.type) || BLANK_BEFORE.has(leaf.type))) paragraphs.push(para());
    paragraphs.push(para(normalizeRuns(leaf.runs)));
  }
  if (!paragraphs.length) paragraphs.push(para());
  return { paragraphs, page: defaultPageSetup() };
}

export function sourceToRich(src: FdxSource | null): RichDoc {
  const page = src?.page ?? { ...defaultPageSetup(), pageOffset: 15, marginTop: 6, marginBottom: 6, pageNumbers: true, header: [], footer: [] };
  const blank = (): RichParagraph => ({ runs: [], align: "left", leftIndent: 0, firstIndent: 0, rightEdge: 60, lineSpacing: 1 });
  const paragraphs: RichParagraph[] = [];
  for (const leaf of src?.leaves ?? []) {
    if (!leaf.visible) continue;
    const known = KNOWN.has(leaf.type);
    const st: ScriptElementType = known ? (leaf.type as ScriptElementType) : "General";
    const pb = leaf.startsNewPage && paragraphs.length > 0;
    if (paragraphs.length && (known ? BLANK_BEFORE.has(st) : true) && !pb) paragraphs.push(blank());
    const para: RichParagraph = { runs: normalizeRuns(leaf.runs), ...LAYOUTS[st], lineSpacing: 1, scriptType: st };
    if (!known) {
      // Other Final Draft elements (New Act, End of Act, Cast List ...) keep their alignment.
      const align = src?.elements.get(leaf.type)?.align ?? (DEFAULT_CENTER.has(leaf.type) ? "center" : "left");
      if (align !== "left") {
        para.align = align === "justify" ? "left" : align;
        para.exactGeometry = true;
      }
    }
    if (pb) para.pageBreakBefore = true;
    paragraphs.push(para);
  }
  if (!paragraphs.length) paragraphs.push(blank());
  return { paragraphs, page };
}

// ---------------------------------------------------------------------------
// Matching paragraphs
// ---------------------------------------------------------------------------

/** Script paragraphs as WordStar's lines give them, one per element. */
function scriptParagraphs(lines: Line[]): RichParagraph[] {
  return classifyScript(wsToRich(lines).paragraphs, { join: false }).map((p) => ({
    ...p,
    runs: normalizeRuns(p.runs.map((r) => ({ ...r, text: r.text.replace(/[\x00-\x08\x0a-\x1f\x7f]/g, "") }))),
  }));
}

const flagBits = (r: Run) => (r.bold || r.doubleStrike ? 1 : 0) | (r.italic ? 2 : 0) | (r.underline ? 4 : 0) | (r.strike ? 8 : 0);

function keyOf(p: RichParagraph): string {
  return (p.pageBreakBefore ? "\f" : "") + p.runs.map((r) => `${flagBits(r)}\u0001${r.text}`).join("\u0002");
}

/** A paragraph's place in the script's structure, by the converter's conventions. */
function roleOf(type: string | undefined): string {
  return type === "Character" ? "cue" : type === "Dialogue" || type === "Parenthetical" ? "speech" : "block";
}

/** Margins and role: what besides the text tells whether a paragraph changed. */
function geomOf(p: RichParagraph): string {
  return `${p.align}|${p.leftIndent}|${p.firstIndent}|${p.rightEdge}|${roleOf(p.scriptType)}`;
}

/**
 * Record how each paragraph comes back from WordStar while unedited (its key
 * and margins), so a later save can tell what changed.
 */
export function attachKeys(src: FdxSource, lines: Line[]) {
  const visible = src.leaves.filter((l) => l.visible);
  const paras = scriptParagraphs(lines);
  if (paras.length === visible.length) {
    visible.forEach((l, k) => {
      l.key = keyOf(paras[k]);
      l.geom = geomOf(paras[k]);
    });
    return;
  }
  // Should not happen; fall back to what was shown.
  const shown = sourceToView(src).paragraphs.filter((p) => p.runs.some((r) => r.text.trim()));
  visible.forEach((l, k) => {
    if (shown[k]) l.key = keyOf(shown[k]);
    if (shown[k]) l.geom = geomOf({ ...shown[k], scriptType: l.type as ScriptElementType });
  });
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** The Style attribute for a run: WordStar's bold/italic/underline/strikeout, plus the run's other styles. */
function runTokens(orig: string[], bits: number): string[] {
  const out: string[] = [];
  if (bits & 1) out.push("Bold");
  if (bits & 2) out.push("Italic");
  if (bits & 4) out.push("Underline");
  if (bits & 8) out.push("Strikeout");
  return [...out, ...orig.filter((t) => !BIUS.has(t))];
}

function withStyle(open: string, tokens: string[], orig: string[]): string {
  const same = tokens.length === orig.length && tokens.every((t, k) => t === orig[k]) && !(orig.includes("Strikethrough") !== tokens.includes("Strikethrough"));
  let o = open.endsWith("/>") ? open.slice(0, -2).trimEnd() + ">" : open;
  if (same) return o;
  const v = tokens.join("+");
  if (/\sStyle="[^"]*"/.test(o)) return o.replace(/(\sStyle=")[^"]*(")/, `$1${v}$2`);
  return v ? o.replace(/>$/, ` Style="${v}">`) : o;
}

function setAttr(open: string, name: string, value: string | null): string {
  const re = new RegExp(`\\s${name}="[^"]*"`);
  if (value === null) return open.replace(re, "");
  if (re.test(open)) return open.replace(re, ` ${name}="${value}"`);
  return open.replace(/\s*>$/, ` ${name}="${value}">`);
}

interface OutChar {
  raw: string;
  run: number;
  bits: number;
}

/** Is the last letter written so far lower case? */
function lowerBefore(out: OutChar[]): boolean {
  for (let k = out.length - 1; k >= 0; k--) {
    const c = out[k].raw;
    if (/^[A-Za-z]$/.test(c)) return c === c.toLowerCase();
  }
  return false;
}

/** An edited paragraph: the original's markup with the new text merged in character by character. */
function rebuildLeaf(src: FdxSource, leaf: FdxLeaf, p: RichParagraph, type: string): string {
  // The original's characters as WordStar showed them.
  const texts = leaf.children.filter((c) => c.text).map((c) => c.text!);
  // Capitals as the paragraph's (new) type shows them; where that changes, the stored case shows (or stops showing).
  const spec = src.elements.get(type);
  const typeCaps = spec ? spec.allCaps : DEFAULT_CAPS.has(type);
  const capsNow = texts.map((t) => typeCaps || t.tokens.includes("AllCaps"));
  const disp: { ch: string; orig: number; run: number; caps: boolean }[] = [];
  const origChars: { raw: string; run: number; bits: number; first: number; len: number }[] = [];
  texts.forEach((t, ri) => {
    const caps = leaf.capsRuns[ri] && capsNow[ri];
    const bits = flagBits({ text: "", bold: t.tokens.includes("Bold"), italic: t.tokens.includes("Italic"), underline: t.tokens.includes("Underline"), strike: t.tokens.includes("Strikeout") || t.tokens.includes("Strikethrough") });
    for (const c of t.chars) {
      const piece = displayPiece(c.ch, caps);
      const o = origChars.length;
      origChars.push({ raw: c.raw, run: ri, bits, first: disp.length, len: piece.length });
      for (const ch of piece) disp.push({ ch, orig: o, run: ri, caps });
    }
  });
  // WordStar trims the paragraph; leading and trailing blanks stay as they were.
  let lo = 0;
  while (lo < disp.length && /\s/.test(disp[lo].ch)) lo++;
  let hi = disp.length;
  while (hi > lo && /\s/.test(disp[hi - 1].ch)) hi--;
  const D = disp.slice(lo, hi);
  const N: { ch: string; bits: number }[] = [];
  for (const r of p.runs) for (const ch of r.text) N.push({ ch, bits: flagBits(r) });

  const eq = (i: number, j: number) => D[i].ch === N[j].ch || (D[i].caps && D[i].ch.toUpperCase() === N[j].ch.toUpperCase());
  const ops = diff(D.length, N.length, eq);

  const out: OutChar[] = [];
  // Leading original blanks.
  for (const oc of origChars) if (oc.len > 0 && oc.first + oc.len <= lo) out.push({ raw: oc.raw, run: oc.run, bits: oc.bits });
  // Which display positions survived.
  const kept = new Map<number, number>(); // D index -> N index
  for (const op of ops) if (op[0] === "=") kept.set(op[1], op[2]);
  const runAt = () => (out.length ? out[out.length - 1].run : D.length ? D[0].run : 0);
  let lastOrig = -1;
  for (const op of ops) {
    if (op[0] === "+") {
      const n = N[op[1]];
      const run = runAt();
      // Under AllCaps the stored case is invisible: follow the case of the letter before.
      const ch = capsNow[run] && /[A-Za-z]/.test(n.ch) && lowerBefore(out) ? n.ch.toLowerCase() : n.ch;
      out.push({ raw: escapeXml(ch), run, bits: n.bits });
      continue;
    }
    if (op[0] === "-") continue;
    const di = op[1];
    const d = D[di];
    const oc = origChars[d.orig];
    // Every display character of the original character survived: write the original.
    let whole = true;
    for (let k = oc.first; k < oc.first + oc.len; k++) if (k < lo || k >= hi || !kept.has(k - lo)) whole = false;
    if (whole && leaf.capsRuns[oc.run] !== capsNow[oc.run]) out.push({ raw: escapeXml(N[op[2]].ch), run: d.run, bits: N[op[2]].bits });
    else if (whole) {
      if (d.orig !== lastOrig) out.push({ raw: oc.raw, run: oc.run, bits: N[op[2]].bits });
      lastOrig = d.orig;
    } else out.push({ raw: escapeXml(N[op[2]].ch), run: d.run, bits: N[op[2]].bits });
  }
  // Trailing original blanks.
  if (hi > lo) for (const oc of origChars) if (oc.len > 0 && oc.first >= hi) out.push({ raw: oc.raw, run: oc.run, bits: out.length ? out[out.length - 1].bits : oc.bits });

  // Group into <Text> runs.
  const runs: string[] = [];
  let k = 0;
  while (k < out.length) {
    let e = k;
    while (e < out.length && out[e].run === out[k].run && out[e].bits === out[k].bits) e++;
    const t = texts[out[k].run];
    const open = t ? withStyle(t.open, runTokens(t.tokens, out[k].bits), t.tokens) : `<Text${out[k].bits ? ` Style="${runTokens([], out[k].bits).join("+")}"` : ""}>`;
    runs.push(open + out.slice(k, e).map((c) => c.raw).join("") + "</Text>");
    k = e;
  }
  if (!runs.length) runs.push(texts[0] ? withStyle(texts[0].open, texts[0].tokens, texts[0].tokens) + "</Text>" : "<Text></Text>");

  // The paragraph: its own tag and non-text children, with the new runs where the first run was.
  let open = leaf.open;
  if (type !== leaf.type) {
    open = setAttr(open, "Type", escapeXml(type));
    if (leaf.type === "Scene Heading") open = setAttr(open, "Number", null);
  }
  open = pageBreakAttr(src, open, type, leaf.shownBreak, !!p.pageBreakBefore);
  let body = "";
  let placed = false;
  for (const c of leaf.children) {
    if (c.text) {
      if (!placed) body += runs.map((r) => c.lead + r).join("");
      placed = true;
      continue;
    }
    if (c.name === "SceneProperties" && type !== "Scene Heading") continue;
    body += c.lead + c.raw;
  }
  if (!placed) body += runs.map((r) => src.runLead + r).join("");
  return `${open}${body}${leaf.tail || src.tailLead}</Paragraph>`;
}

/**
 * The StartsNewPage attribute, so that a page break (.PA) before the
 * paragraph in WordStar means a new page in Final Draft and vice versa.
 * `shown` is whether WordStar showed a break there when the file was opened.
 */
function pageBreakAttr(src: FdxSource, open: string, type: string, shown: boolean, wants: boolean): string {
  if (wants === shown) return open;
  const def = !!src.elements.get(type)?.startsNewPage;
  if (wants === def) return attr(open, "StartsNewPage") !== undefined ? setAttr(open, "StartsNewPage", null) : open;
  return setAttr(open, "StartsNewPage", wants ? "Yes" : "No");
}

/**
 * What a paragraph of each type usually looks like in this script: the most
 * common <Paragraph> tag (without its scene number or page break) and the
 * most common <Text> tag (without bold, italic, underline or strikeout).
 * New paragraphs copy them, so they match the rest of the script.
 */
export function typeDefaults(src: FdxSource): Map<string, { para: string; text: string; tokens: string[] }> {
  const counts = new Map<string, { para: Map<string, number>; text: Map<string, number> }>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const l of src.leaves) {
    if (!l.visible) continue;
    const c = counts.get(l.type) ?? { para: new Map(), text: new Map() };
    counts.set(l.type, c);
    bump(c.para, setAttr(setAttr(l.open, "Number", null), "StartsNewPage", null));
    for (const ch of l.children) {
      if (!ch.text) continue;
      const base = ch.text.tokens.filter((t) => !BIUS.has(t));
      bump(c.text, withStyle(ch.text.open, base, ch.text.tokens));
    }
  }
  const top = (m: Map<string, number>) => [...m.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const out = new Map<string, { para: string; text: string; tokens: string[] }>();
  for (const [type, c] of counts) {
    const text = c.text.size ? top(c.text) : "<Text>";
    out.set(type, { para: top(c.para), text, tokens: styleTokens(text) });
  }
  return out;
}

function newLeaf(src: FdxSource, p: RichParagraph, type: string, defaults: ReturnType<typeof typeDefaults>): string {
  const d = defaults.get(type);
  const textOpen = d?.text ?? "<Text>";
  const tokens = d?.tokens ?? [];
  const runs = p.runs.filter((r) => r.text).map((r) => `${src.runLead}${withStyle(textOpen, runTokens(tokens, flagBits(r)), tokens)}${escapeXml(r.text)}</Text>`);
  if (!runs.length) runs.push(`${src.runLead}${textOpen}</Text>`);
  const open = pageBreakAttr(src, d?.para ?? `<Paragraph Type="${escapeXml(type)}">`, type, false, !!p.pageBreakBefore);
  return `${open}${runs.join("")}${src.tailLead}</Paragraph>`;
}

/**
 * Identical paragraphs (cues above all) can match the "wrong" original when
 * a block is moved. When the paragraphs of a dual dialogue are all kept but
 * no longer together, and the same text appears together elsewhere, swap the
 * originals, so the dual dialogue is written back whole.
 */
function regroupDuals(src: FdxSource, entries: { kind: string; leaf?: FdxLeaf }[]): void {
  const sig = (l: FdxLeaf) => l.key + "\u0003" + l.geom;
  for (const item of src.items) {
    const vl = item.leaves.map((i) => src.leaves[i]).filter((l) => l.visible && l.dual);
    if (vl.length < 2) continue;
    const pos = vl.map((l) => entries.findIndex((e) => e.kind !== "new" && e.leaf === l));
    if (pos.some((p) => p < 0) || pos.every((p, t) => p === pos[0] + t && entries[p].kind === "same")) continue;
    let best = -1;
    for (let w = 0; w + vl.length <= entries.length; w++) {
      if (!vl.every((l, t) => entries[w + t].kind === "same" && sig(entries[w + t].leaf!) === sig(l))) continue;
      if (best < 0 || Math.abs(w - pos[0]) < Math.abs(best - pos[0])) best = w;
    }
    if (best < 0) continue;
    vl.forEach((l, t) => {
      const here = entries[best + t].leaf!;
      const there = entries.findIndex((e) => e.kind !== "new" && e.leaf === l);
      entries[there].leaf = here;
      entries[best + t].leaf = l;
    });
  }
}

/** Save WordStar's lines into the original Final Draft file. */
export function mergeFdx(src: FdxSource, lines: Line[]): string {
  const paras = scriptParagraphs(lines);
  const A = src.leaves.filter((l) => l.visible);

  // Element types follow the converter's conventions (classifyScript): a cue is a capitals line with
  // text right under it, the lines under a cue are its dialogue ("(...)" a parenthetical), others
  // stand alone (a scene heading: INT./EXT. or capitals followed by a blank line; action ...).
  const typeForNew = (p: RichParagraph) => p.scriptType ?? "Action";
  const typeForEdit = (l: FdxLeaf, p: RichParagraph) => {
    const guess = p.scriptType ?? "Action";
    // A line whose role changed since the file was opened (now under a cue, now on its own ...) is
    // what the conventions make it. Otherwise it keeps its type, but for these:
    const was = l.geom.slice(l.geom.lastIndexOf("|") + 1);
    if (roleOf(guess) !== was) return guess;
    if (roleOf(l.type) === "speech" && was === "speech") return guess; // dialogue, or "(...)" a parenthetical
    const text = p.runs.map((r) => r.text).join("");
    // On its own, it keeps its type; except that a heading rewritten as prose is action, and action rewritten INT./EXT. a heading.
    if (l.type === "Scene Heading" && /[a-z]/.test(text) && !isSceneHeading(text.trim().toUpperCase())) return "Action";
    if (l.type === "Action" && isSceneHeading(text.trim())) return "Scene Heading";
    return l.type;
  };

  // Same text, print styles, page break and margins: unchanged (or moved); see merge.ts.
  type Entry = { kind: "same"; leaf: FdxLeaf } | { kind: "edit"; leaf: FdxLeaf; p: RichParagraph } | { kind: "new"; p: RichParagraph };
  const entries: Entry[] = matchParagraphs(A, paras, { mask: 15, geom: geomOf }).entries.map((e) =>
    e.kind === "new" ? e : e.kind === "same" ? { kind: "same", leaf: A[e.orig] } : { kind: "edit", leaf: A[e.orig], p: e.p },
  );

  regroupDuals(src, entries);
  const defaults = typeDefaults(src);

  // Hidden items (empty paragraphs, other elements) go out just before the next visible paragraph.
  const hiddenBefore = new Map<FdxLeaf, Item[]>();
  let pending: Item[] = [];
  for (const it of src.items) {
    const vis = it.leaves.map((i) => src.leaves[i]).filter((l) => l.visible);
    if (!vis.length) {
      pending.push(it);
      continue;
    }
    hiddenBefore.set(vis[0], pending);
    pending = [];
  }
  const trailing = pending;

  let out = "";
  const emitted = new Set<number>();
  for (let e = 0; e < entries.length; e++) {
    const en = entries[e];
    if (en.kind === "new") {
      out += src.paraLead + newLeaf(src, en.p, typeForNew(en.p), defaults);
      continue;
    }
    const leaf = en.leaf;
    for (const h of hiddenBefore.get(leaf) ?? []) out += h.lead + h.raw;
    const item = src.items[leaf.item];
    if (en.kind === "same" && !leaf.dual) {
      out += item.lead + item.raw;
      continue;
    }
    if (en.kind === "same" && leaf.dual && !emitted.has(leaf.item)) {
      // A DualDialogue block written whole when all its paragraphs are unchanged and together.
      const visLeaves = item.leaves.map((i) => src.leaves[i]).filter((l) => l.visible);
      const run = entries.slice(e, e + visLeaves.length);
      if (run.length === visLeaves.length && run.every((r, t) => r.kind === "same" && r.leaf === visLeaves[t])) {
        out += item.lead + item.raw;
        emitted.add(leaf.item);
        e += visLeaves.length - 1;
        continue;
      }
    }
    if (en.kind === "same") out += src.paraLead + leaf.raw;
    else out += (leaf.dual ? src.paraLead : item.lead) + rebuildLeaf(src, leaf, en.p, typeForEdit(leaf, en.p));
  }
  for (const h of trailing) out += h.lead + h.raw;
  out += src.contentTail;
  return src.xml.slice(0, src.contentStart) + out + src.xml.slice(src.contentEnd);
}

/** Load an .FDX: WordStar lines plus the source kept for saving. */
export function loadFdx(xml: string): { lines: Line[]; source: FdxSource | null } {
  const source = parseFdxSource(xml);
  const lines = richToWs(sourceToView(source), { justifyDefault: false });
  if (source) attachKeys(source, lines);
  return { lines, source };
}

/** The source for a file just saved from these lines (for the next save). */
export function reloadFdx(bytes: Uint8Array, lines: Line[]): FdxSource | null {
  const source = parseFdxSource(new TextDecoder().decode(bytes));
  if (source) attachKeys(source, lines);
  return source;
}
