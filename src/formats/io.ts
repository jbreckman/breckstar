/**
 * File-format dispatcher used by the editor: decides how to read a file into
 * WordStar document lines, and how to write lines back out in a given format.
 */

import { isRepresentable } from "../core/cp437";
import type { Line } from "../core/doc";
import { asciiFold, defaultPageSetup, type RichDoc, type RichParagraph, type Run, type RunStyle } from "../core/rich";
import {
  decodeDocument,
  decodeNondocument,
  encodeDocument,
  encodeNondocument,
  isValidUtf8,
  looksLikeWordStar,
} from "../core/wsfile";
import { docxToRich, richToDocx } from "./docx";
import { fdxToRich, richToFdx } from "./fdx";
import { type FdxSource, loadFdx, mergeFdx, sourceToView } from "./fdx-source";
import { richToHtml } from "./html";
import { richToRtf, rtfToRich } from "./rtf";
import { richToText } from "./text";
import { countUnrepresentable, richToWs, wsToRich } from "./wsrich";

export type FileKind = "wordstar" | "nondoc" | "rtf" | "docx" | "fdx" | "html" | "text";

export interface Loaded {
  lines: Line[];
  kind: FileKind;
  /** WordStar 5+ file header, preserved for saving. */
  header: Uint8Array | null;
  /** WordStar 5+ opaque sequences, preserved for saving. */
  blobs: Map<string, Uint8Array>;
  /** Something the user should know about the conversion. */
  warning?: string;
  /** The original Final Draft file, kept so saving changes only what was edited. */
  fdx?: FdxSource | null;
}

export interface SaveOptions {
  header: Uint8Array | null;
  blobs: Map<string, Uint8Array>;
  highBitWordEnds: boolean;
  title: string;
  /** For .FDX: the file as opened (see fdx-source.ts). */
  fdx?: FdxSource | null;
}

/** File kind from a file name's extension. Unknown/no extension => WordStar. */
export function kindForName(name: string): FileKind {
  const base = name.replace(/^.*[\\/]/, "");
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
  switch (ext) {
    case "rtf":
      return "rtf";
    case "docx":
      return "docx";
    case "fdx":
      return "fdx";
    case "htm":
    case "html":
      return "html";
    case "txt":
    case "asc":
    case "csv":
    case "md":
      return "text";
    default:
      return "wordstar";
  }
}

const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0];
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

function startsWith(bytes: Uint8Array, magic: number[]): boolean {
  return bytes.length >= magic.length && magic.every((b, k) => bytes[k] === b);
}

function hasHighBytes(bytes: Uint8Array): boolean {
  for (const b of bytes) if (b >= 0x80) return true;
  return false;
}

/** Decode text bytes: UTF-8 when valid, otherwise Windows-1252. */
function decodeString(bytes: Uint8Array): string {
  const utf8 = isValidUtf8(bytes);
  const s = new TextDecoder(utf8 ? "utf-8" : "windows-1252").decode(bytes);
  return s.replace(/^\ufeff/, "");
}

function looksLikeRtf(bytes: Uint8Array): boolean {
  const head = String.fromCharCode(...bytes.subarray(0, 16)).replace(/^\ufeff|^\xef\xbb\xbf/, "").trimStart();
  return head.startsWith("{\\rtf");
}

/** Map a Unicode string to characters a WordStar line can hold. Returns the count of "?" substitutions. */
function toWsChars(s: string, keepControls: (ch: string) => boolean): { text: string; bad: number } {
  let text = "";
  let bad = 0;
  for (const ch of asciiFold(s)) {
    const c = ch.charCodeAt(0);
    if (c < 0x20 || c === 0x7f) {
      if (keepControls(ch)) text += ch;
      continue;
    }
    if ((c >= 0xe000 && c <= 0xf8ff) || !isRepresentable(ch)) {
      text += "?";
      bad++;
    } else text += ch;
  }
  return { text, bad };
}

/** Plain text -> document lines with hard returns (no wrapping, as WordStar shows them). */
function textToLines(bytes: Uint8Array): { lines: Line[]; bad: number } {
  let raw: string[];
  if (isValidUtf8(bytes) && hasHighBytes(bytes)) {
    let s = new TextDecoder("utf-8").decode(bytes).replace(/^\ufeff/, "");
    const eof = s.indexOf("\x1a");
    if (eof >= 0) s = s.slice(0, eof);
    raw = s.split(/\r\n|\r|\n/);
  } else {
    raw = decodeNondocument(bytes).map((l) => l.text);
  }
  let bad = 0;
  const keep = (ch: string): boolean => ch === "\t" || ch === "\x0c";
  const lines: Line[] = raw.map((t, k) => {
    const r = toWsChars(t, keep);
    bad += r.bad;
    return { text: r.text, end: k === raw.length - 1 ? "eof" : "hard" };
  });
  if (!lines.length) lines.push({ text: "", end: "eof" });
  return { lines, bad };
}

function replacedWarning(count: number): string | undefined {
  if (!count) return undefined;
  return `${count} character${count === 1 ? "" : "s"} could not be represented and ${count === 1 ? "was" : "were"} replaced with "?".`;
}

function fromRich(doc: RichDoc, kind: FileKind): Loaded {
  const bad = countUnrepresentable(doc);
  const loaded: Loaded = { lines: richToWs(doc), kind, header: null, blobs: new Map() };
  const w = replacedWarning(bad);
  if (w) loaded.warning = w;
  return loaded;
}

/** Load a file for editing in document (D) mode. */
export async function loadDocument(bytes: Uint8Array, name: string): Promise<Loaded> {
  let kind = kindForName(name);

  if (kind === "wordstar") {
    if (startsWith(bytes, OLE_MAGIC)) {
      throw new Error("That file is a Microsoft Word .DOC file; save it as .DOCX or RTF first.");
    }
    // Files with a WordStar-style name that are really something else.
    if (looksLikeRtf(bytes)) kind = "rtf";
    else if (startsWith(bytes, ZIP_MAGIC) && /\.doc[xm]?$/i.test(name)) kind = "docx";
  }

  switch (kind) {
    case "wordstar": {
      if (looksLikeWordStar(bytes) || !isValidUtf8(bytes)) {
        const d = decodeDocument(bytes);
        return { lines: d.lines, kind, header: d.header, blobs: d.blobs };
      }
      const { lines, bad } = textToLines(bytes);
      const loaded: Loaded = { lines, kind, header: null, blobs: new Map() };
      const w = replacedWarning(bad);
      if (w) loaded.warning = w;
      return loaded;
    }
    case "text":
    case "nondoc": {
      const { lines, bad } = textToLines(bytes);
      const loaded: Loaded = { lines, kind, header: null, blobs: new Map() };
      const w = replacedWarning(bad);
      if (w) loaded.warning = w;
      return loaded;
    }
    case "rtf":
      return fromRich(rtfToRich(decodeString(bytes)), kind);
    case "docx":
      if (startsWith(bytes, OLE_MAGIC)) {
        throw new Error("That file is a Microsoft Word .DOC file; save it as .DOCX or RTF first.");
      }
      return fromRich(await docxToRich(bytes), kind);
    case "fdx": {
      const xml = decodeString(bytes);
      const { lines, source } = loadFdx(xml);
      if (!source) return fromRich(fdxToRich(xml), kind);
      const loaded: Loaded = { lines, kind, header: null, blobs: new Map(), fdx: source };
      const w = replacedWarning(countUnrepresentable(sourceToView(source)));
      if (w) loaded.warning = w;
      return loaded;
    }
    case "html":
      return fromRich(htmlToRich(decodeString(bytes)), kind);
  }
}

/** Load a file for editing in nondocument (N) mode. */
export function loadNondocument(bytes: Uint8Array, name: string): Line[] {
  void name;
  if (isValidUtf8(bytes) && hasHighBytes(bytes)) {
    let s = new TextDecoder("utf-8").decode(bytes).replace(/^\ufeff/, "");
    const eof = s.indexOf("\x1a");
    if (eof >= 0) s = s.slice(0, eof);
    const raw = s.split(/\r\n|\r|\n/);
    return raw.map((t, k) => ({
      text: toWsChars(t, () => true).text,
      end: k === raw.length - 1 ? "eof" : "hard",
    }));
  }
  return decodeNondocument(bytes);
}

/** Save document lines in the given format. */
export async function saveDocument(lines: Line[], kind: FileKind, opts: SaveOptions): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const rich = (): RichDoc => {
    const d = wsToRich(lines);
    if (opts.title) d.title = opts.title;
    return d;
  };
  switch (kind) {
    case "wordstar":
      return encodeDocument(lines, { highBitWordEnds: opts.highBitWordEnds, header: opts.header, blobs: opts.blobs });
    case "nondoc":
      return encodeNondocument(lines);
    case "text":
      return enc.encode(richToText(rich()));
    case "rtf":
      return enc.encode(richToRtf(rich()));
    case "docx":
      return richToDocx(rich());
    case "fdx":
      return enc.encode(opts.fdx ? mergeFdx(opts.fdx, lines) : richToFdx(rich()));
    case "html":
      return enc.encode(richToHtml(rich(), opts.title));
  }
}

/** Save nondocument lines (plain CP437 text, CR LF). */
export function saveNondocument(lines: Line[]): Uint8Array {
  return encodeNondocument(lines);
}

// ---------------------------------------------------------------------------
// Minimal HTML import
// ---------------------------------------------------------------------------

const HTML_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "\u00a9", reg: "\u00ae",
  trade: "\u2122", mdash: "\u2014", ndash: "\u2013", hellip: "\u2026", lsquo: "\u2018", rsquo: "\u2019",
  ldquo: "\u201c", rdquo: "\u201d", bull: "\u2022", middot: "\u00b7", laquo: "\u00ab", raquo: "\u00bb",
  deg: "\u00b0", frac12: "\u00bd", frac14: "\u00bc", plusmn: "\u00b1", times: "\u00d7", divide: "\u00f7",
  eacute: "\u00e9", egrave: "\u00e8", aacute: "\u00e1", agrave: "\u00e0", ccedil: "\u00e7", ntilde: "\u00f1",
  ouml: "\u00f6", uuml: "\u00fc", auml: "\u00e4", szlig: "\u00df", pound: "\u00a3", cent: "\u00a2",
  yen: "\u00a5", sect: "\u00a7", para: "\u00b6",
};

function decodeHtmlEntities(s: string): string {
  return s.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]*);?/g, (whole, ref: string) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    return HTML_ENTITIES[ref] ?? HTML_ENTITIES[ref.toLowerCase()] ?? whole;
  });
}

const BLOCK_TAGS = new Set([
  "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "tr", "blockquote", "pre", "ul", "ol", "table",
  "section", "article", "header", "footer", "dl", "dt", "dd", "hr", "address", "figure", "main", "nav",
]);
const SPACED_BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "ul", "ol", "table", "hr"]);
const STYLE_TAGS: Record<string, keyof RunStyle> = {
  b: "bold", strong: "bold", i: "italic", em: "italic", cite: "italic", u: "underline", ins: "underline",
  s: "strike", strike: "strike", del: "strike", sup: "superscript", sub: "subscript",
  h1: "bold", h2: "bold", h3: "bold", th: "bold",
};

/** A small, forgiving HTML-to-RichDoc converter (structure and basic emphasis only). */
export function htmlToRich(html: string): RichDoc {
  let src = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<![^>]*>|<\?[\s\S]*?\?>/g, "");
  src = src.replace(/<(script|style|head|title|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, "");
  const paragraphs: RichParagraph[] = [];
  const counts: Partial<Record<keyof RunStyle, number>> = {};
  let runs: Run[] = [];
  let pre = 0;
  let align: RichParagraph["align"] = "left";
  let pendingBlank = false;

  const endParagraph = (spaced: boolean): void => {
    const text = runs.map((r) => r.text).join("");
    if (text.trim()) {
      if (pendingBlank && paragraphs.length) paragraphs.push(para([], "left"));
      // Trim the paragraph's outer whitespace.
      const first = runs[0];
      first.text = first.text.replace(/^\s+/, "");
      const last = runs[runs.length - 1];
      last.text = last.text.replace(/\s+$/, "");
      paragraphs.push(para(runs.filter((r) => r.text), align));
      pendingBlank = spaced;
    } else if (spaced && paragraphs.length) pendingBlank = true;
    runs = [];
  };

  const addText = (raw: string): void => {
    let t = decodeHtmlEntities(raw);
    if (!pre) t = t.replace(/\s+/g, " ");
    if (!t) return;
    const prevText = runs.length ? runs[runs.length - 1].text : "";
    if (!pre && t.startsWith(" ") && (!prevText || prevText.endsWith(" "))) t = t.slice(1);
    if (!t) return;
    if (pre && t.includes("\n")) {
      const parts = t.split(/\r?\n/);
      parts.forEach((part, k) => {
        if (k > 0) endParagraph(false);
        if (part) pushRun(part);
      });
      return;
    }
    pushRun(t);
  };

  const pushRun = (t: string): void => {
    const r: Run = { text: t };
    for (const k of Object.keys(counts) as (keyof RunStyle)[]) if ((counts[k] ?? 0) > 0) r[k] = true;
    runs.push(r);
  };

  const re = /<\/?([A-Za-z][A-Za-z0-9]*)\b[^>]*>|[^<]+|</g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const tok = m[0];
    if (!m[1]) {
      addText(tok);
      continue;
    }
    const tag = m[1].toLowerCase();
    const closing = tok.startsWith("</");
    if (tag === "br") {
      endParagraph(false);
      continue;
    }
    const style = STYLE_TAGS[tag];
    if (style) counts[style] = Math.max(0, (counts[style] ?? 0) + (closing ? -1 : 1));
    if (tag === "td" || tag === "th") {
      if (!closing && runs.length) pushRun("\t");
      continue;
    }
    if (BLOCK_TAGS.has(tag)) {
      endParagraph(SPACED_BLOCKS.has(tag) && closing);
      if (tag === "pre") pre = Math.max(0, pre + (closing ? -1 : 1));
      if (!closing) {
        const am = /\balign\s*=\s*["']?(center|right|justify)/i.exec(tok) ?? /text-align\s*:\s*(center|right|justify)/i.exec(tok);
        align = am ? (am[1].toLowerCase() as RichParagraph["align"]) : "left";
        if (tag === "li") pushRun("\u2022 ");
      } else align = "left";
    }
  }
  endParagraph(false);
  if (!paragraphs.length) paragraphs.push(para([], "left"));
  const doc: RichDoc = {
    paragraphs: paragraphs.map((p) => ({ ...p, runs: p.runs.map((r) => ({ ...r, text: asciiFold(r.text) })) })),
    page: defaultPageSetup(),
  };
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (title) doc.title = asciiFold(decodeHtmlEntities(title[1]).trim());
  return doc;
}

function para(runs: Run[], align: RichParagraph["align"]): RichParagraph {
  return { runs, align, leftIndent: 0, firstIndent: 0, rightEdge: 65, lineSpacing: 1 };
}
