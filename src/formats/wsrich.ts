/**
 * WordStar document lines <-> RichDoc.
 *
 * wsToRich reads the physical lines of a WordStar document (soft/hard line
 * ends, soft spaces, print-control toggles, dot commands) and rebuilds logical
 * paragraphs with indentation, alignment and run styles.
 *
 * richToWs does the reverse and lays every paragraph out exactly the way
 * WordStar's paragraph alignment (^B, see core/align.ts) would: soft-space
 * margin indentation, word wrap with soft returns, justification with soft
 * spaces when .OJ is on, and blank soft lines for .LS > 1.
 */

import { justifyText } from "../core/align";
import { isRepresentable } from "../core/cp437";
import { ACTIVE_HYPHEN, type Line, type LineEnd, SOFT_HYPHEN, SOFT_SPACE } from "../core/doc";
import { applyDot, defaultFormat, dotNumber, type DotCommand, type FormatState, parseDot } from "../core/format";
import { printColumns } from "../core/measure";
import {
  asciiFold,
  defaultPageSetup,
  normalizeRuns,
  type PageSetup,
  type RichDoc,
  type RichParagraph,
  type Run,
  type RunStyle,
  type ScriptElementType,
} from "../core/rich";
import { isBlobChar } from "../core/wsfile";

/** Print-control toggles, in the order they are emitted. */
const TOGGLES: [keyof RunStyle, string][] = [
  ["bold", "\x02"],
  ["doubleStrike", "\x04"],
  ["underline", "\x13"],
  ["italic", "\x19"],
  ["strike", "\x18"],
  ["superscript", "\x14"],
  ["subscript", "\x16"],
];

const TOGGLE_BY_CODE = new Map<string, keyof RunStyle>(TOGGLES.map(([k, c]) => [c, k]));

const BINDING_SPACE = "\x0f";
const FORM_FEED = "\x0c";

function width(s: string): number {
  return printColumns(s)[s.length];
}

function softSpaces(n: number): string {
  return n > 0 ? SOFT_SPACE.repeat(n) : "";
}

function isBlank(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === SOFT_SPACE;
}

function isPrintControl(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c < 0x20 && ch !== "\t" && ch !== SOFT_HYPHEN && ch !== ACTIVE_HYPHEN;
}

// ---------------------------------------------------------------------------
// WordStar -> RichDoc
// ---------------------------------------------------------------------------

/** Header/footer text of a .HE/.FO line: the single blank after the command is dropped. */
function hfText(d: DotCommand): string {
  return d.rawArg.replace(/^[ \ue0a0]/, "").replace(/[\s\ue0a0]+$/, "").split(SOFT_SPACE).join(" ");
}

function compactLines(slots: (string | undefined)[]): string[] {
  const out = slots.map((s) => s ?? "");
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.map((s) => asciiFold(s));
}

interface ParaContext {
  fmt: FormatState;
  style: RunStyle;
  pageBreak: boolean;
}

/**
 * Convert a WordStar document (as lines) to a RichDoc.
 *
 * Decisions:
 *  - Soft spaces inside non-final lines of a paragraph are justification and
 *    are dropped; soft spaces inside the final line (where WordStar never
 *    justifies) came from tabs and are kept as spaces.
 *  - Print toggles carry across lines and paragraphs, as in WordStar.
 *  - A single hard line wider than the right margin keeps its width
 *    (rightEdge = its width), so text files survive a round trip unwrapped.
 */
export function wsToRich(lines: Line[]): RichDoc {
  const fmt = defaultFormat();
  const page: PageSetup = defaultPageSetup();
  const header: (string | undefined)[] = [];
  const footer: (string | undefined)[] = [];
  const ctx: ParaContext = { fmt, style: {}, pageBreak: false };
  const paragraphs: RichParagraph[] = [];

  // A trailing empty eof line is just the file's final line terminator.
  let n = lines.length;
  if (n > 1 && lines[n - 1].text === "" && lines[n - 1].end === "eof") n--;

  let i = 0;
  while (i < n) {
    const text = lines[i].text;
    const d = parseDot(text);
    if (d) {
      handleDot(d, text, ctx, page, header, footer);
      i++;
      continue;
    }
    let e = i;
    while (e < n - 1 && lines[e].end === "soft" && !lines[e + 1].text.startsWith(".")) e++;
    paragraphs.push(...buildParagraph(lines.slice(i, e + 1), ctx));
    i = e + 1;
  }

  page.header = compactLines(header);
  page.footer = compactLines(footer);
  if (!paragraphs.length) paragraphs.push(blankParagraph(fmt));
  return { paragraphs, page };
}

function handleDot(
  d: DotCommand,
  text: string,
  ctx: ParaContext,
  page: PageSetup,
  header: (string | undefined)[],
  footer: (string | undefined)[],
): void {
  const num = (): number | null => dotNumber(d.arg);
  const setLast = (slots: (string | undefined)[], k: number): void => {
    const t = hfText(d);
    // A non-empty definition wins over a later empty one (the "suppress on page 1" idiom).
    if (t || slots[k] === undefined) slots[k] = t;
  };
  switch (d.code) {
    case "PL":
    case "MT":
    case "MB":
      applyDot(ctx.fmt, d, text);
      page.pageLength = ctx.fmt.pageLength;
      page.marginTop = ctx.fmt.marginTop;
      page.marginBottom = ctx.fmt.marginBottom;
      break;
    case "PO": {
      const v = num();
      if (v !== null && v >= 0 && v < 255) page.pageOffset = v;
      break;
    }
    case "HE":
    case "H1":
      setLast(header, 0);
      break;
    case "H2":
      setLast(header, 1);
      break;
    case "H3":
      setLast(header, 2);
      break;
    case "FO":
    case "F1":
      setLast(footer, 0);
      break;
    case "F2":
      setLast(footer, 1);
      break;
    case "F3":
      setLast(footer, 2);
      break;
    case "OP":
      page.pageNumbers = false;
      break;
    case "PG":
      page.pageNumbers = true;
      break;
    case "PN": {
      const v = num();
      if (v !== null && v >= 0) page.startPage = v;
      break;
    }
    case "PA":
      ctx.pageBreak = true;
      break;
    default:
      // .LM .RM .PM .LS .OJ .RR .AW .LH ...; comments and others are ignored.
      applyDot(ctx.fmt, d, text);
      break;
  }
}

function blankParagraph(fmt: FormatState): RichParagraph {
  return {
    runs: [],
    align: "left",
    leftIndent: Math.max(0, fmt.left - 1),
    firstIndent: 0,
    rightEdge: fmt.right,
    lineSpacing: fmt.spacing,
  };
}

/** Width of the leading run of soft spaces. */
function leadingSoft(t: string): number {
  let k = 0;
  while (k < t.length && t[k] === SOFT_SPACE) k++;
  return k;
}

function isEmptyLine(t: string): boolean {
  for (const ch of t) if (ch !== SOFT_SPACE && ch !== " " && ch !== "\t") return false;
  return true;
}

/** Index of the last character that is not a zero-width print control. */
function lastVisibleIndex(t: string): number {
  for (let k = t.length - 1; k >= 0; k--) if (!isPrintControl(t[k])) return k;
  return -1;
}

function buildParagraph(raw: Line[], ctx: ParaContext): RichParagraph[] {
  const fmt = ctx.fmt;
  // Blank soft lines inside a paragraph are .LS spacing: layout only.
  const plines = raw.filter((l, k) => k === raw.length - 1 || l.end !== "soft" || !isEmptyLine(l.text));
  const first = plines[0].text;

  // First-line prefix: soft spaces, hard blanks and (zero-width) print controls.
  let pe = 0;
  while (pe < first.length && (isBlank(first[pe]) || isPrintControl(first[pe]))) pe++;
  const prefix = first.slice(0, pe);
  const prefixW = width(prefix);
  const prefixHasHard = /[ \t]/.test(prefix);

  // Continuation-line indentation.
  let contLeft = -1;
  for (let k = 1; k < plines.length; k++) {
    const t = plines[k].text;
    if (isEmptyLine(t)) continue;
    const lead = leadingSoft(t);
    contLeft = contLeft < 0 ? lead : Math.min(contLeft, lead);
  }
  const multiLine = contLeft >= 0;

  // Assemble the paragraph text (still containing print controls).
  let joined = "";
  let innerSoft = false;
  plines.forEach((l, k) => {
    const last = k === plines.length - 1;
    let t = k === 0 ? first.slice(pe) : l.text.slice(leadingSoft(l.text));
    if (k === 0) {
      // Keep the toggles that were inside the prefix.
      joined += [...prefix].filter(isPrintControl).join("");
    }
    t = t.replace(/\ue0a0+$/, "");
    if (!last) {
      if (t.includes(SOFT_SPACE)) innerSoft = true;
      t = t.split(SOFT_SPACE).join("");
      const lv = lastVisibleIndex(t);
      const ch = lv >= 0 ? t[lv] : "";
      if (ch === ACTIVE_HYPHEN) t = t.slice(0, lv) + t.slice(lv + 1);
      else if (ch && ch !== " " && ch !== "\t" && ch !== "-") t += " ";
    } else {
      t = t.split(SOFT_SPACE).join(" ");
    }
    joined += t;
  });

  // Convert to runs.
  const runs: Run[] = [];
  let breakAfter = false;
  let buf = "";
  const flush = (): void => {
    if (!buf) return;
    const r: Run = { text: buf };
    for (const [k] of TOGGLES) if (ctx.style[k]) r[k] = true;
    runs.push(r);
    buf = "";
  };
  for (const ch of joined) {
    const tog = TOGGLE_BY_CODE.get(ch);
    if (tog) {
      flush();
      ctx.style[tog] = !ctx.style[tog];
      continue;
    }
    if (ch === "\t") buf += "\t";
    else if (ch === BINDING_SPACE) buf += " ";
    else if (ch === FORM_FEED) breakAfter = true;
    else if (ch === SOFT_HYPHEN || ch === ACTIVE_HYPHEN || ch === SOFT_SPACE) continue;
    else if (ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f || isBlobChar(ch)) continue;
    else buf += ch;
  }
  flush();
  let norm = normalizeRuns(runs.map((r) => ({ ...r, text: asciiFold(r.text) })));
  // Trailing blanks at the end of the paragraph are not content.
  while (norm.length) {
    const lastRun = norm[norm.length - 1];
    lastRun.text = lastRun.text.replace(/[ \t]+$/, "");
    if (lastRun.text) break;
    norm.pop();
  }
  norm = normalizeRuns(norm);

  const p: RichParagraph = norm.length
    ? {
        runs: norm,
        align: "left",
        leftIndent: 0,
        firstIndent: 0,
        rightEdge: fmt.right,
        lineSpacing: fmt.spacing,
      }
    : blankParagraph(fmt);
  if (ctx.pageBreak) p.pageBreakBefore = true;
  ctx.pageBreak = breakAfter;
  if (!norm.length) return [p];

  const marginLeft = Math.max(0, fmt.left - 1);
  const left = multiLine ? contLeft : marginLeft;
  p.leftIndent = left;
  p.firstIndent = prefixW - left;

  if (!multiLine) {
    const bodyW = width(first.slice(pe).replace(/[ \t\ue0a0]+$/, ""));
    const span = fmt.right - fmt.left + 1;
    const centerPad = Math.max(0, Math.floor((span - bodyW) / 2)) + marginLeft;
    const isParaMargin = fmt.para > 0 && prefixW === fmt.para - 1;
    if (!prefixHasHard && !isParaMargin && prefixW > marginLeft && bodyW < span) {
      if (Math.abs(prefixW - centerPad) <= 1) {
        p.align = "center";
        p.leftIndent = marginLeft;
        p.firstIndent = 0;
      } else if (prefixW + bodyW === fmt.right) {
        p.align = "right";
        p.leftIndent = marginLeft;
        p.firstIndent = 0;
      }
    }
    if (p.align === "left" && prefixW + bodyW > fmt.right) p.rightEdge = Math.min(255, prefixW + bodyW);
    // A one-line paragraph under .OJ ON is a justified paragraph whose only line is its last.
    else if (p.align === "left" && fmt.justify) p.align = "justify";
  } else if (fmt.justify || innerSoft) {
    p.align = "justify";
  }
  if (p.rightEdge <= Math.max(p.leftIndent, p.leftIndent + p.firstIndent)) {
    p.rightEdge = Math.min(255, Math.max(p.leftIndent, p.leftIndent + p.firstIndent) + 1);
  }
  return [p];
}

// ---------------------------------------------------------------------------
// RichDoc -> WordStar
// ---------------------------------------------------------------------------

export interface RichToWsOptions {
  /**
   * Set to false to never justify. Otherwise paragraphs whose align is
   * "justify" are justified (.OJ ON) and others are left ragged (.OJ OFF).
   * Screenplay documents (any paragraph has a scriptType) are never justified.
   */
  justify?: boolean;
  /**
   * Whether justification is on where the lines start (WordStar's default is
   * on). With false, ragged paragraphs need no .OJ OFF: the editor turns
   * justification off for the session instead (as ^OJ would).
   */
  justifyDefault?: boolean;
}

interface Geometry {
  left: number;
  first: number;
  right: number;
  align: RichParagraph["align"];
}

/** Screenplay layout in WordStar columns; matches fdxToRich so FDX round-trips. */
const SCREENPLAY: Record<ScriptElementType, Geometry> = {
  "Scene Heading": { left: 0, first: 0, right: 60, align: "left" },
  Action: { left: 0, first: 0, right: 60, align: "left" },
  General: { left: 0, first: 0, right: 60, align: "left" },
  Shot: { left: 0, first: 0, right: 60, align: "left" },
  Character: { left: 22, first: 0, right: 60, align: "left" },
  Dialogue: { left: 10, first: 0, right: 45, align: "left" },
  Parenthetical: { left: 16, first: -1, right: 40, align: "left" },
  Transition: { left: 40, first: 0, right: 60, align: "right" },
};

/** Text converted to what a WordStar document can store. */
export function wsText(s: string): string {
  let out = "";
  for (const ch of asciiFold(s)) {
    const c = ch.charCodeAt(0);
    if (ch === "\t") out += ch;
    else if (c < 0x20 || c === 0x7f) continue;
    else if ((c >= 0xe000 && c <= 0xf8ff) || !isRepresentable(ch)) out += "?";
    else out += ch;
  }
  return out;
}

/** Number of characters that richToWs will have to replace with "?". */
export function countUnrepresentable(doc: RichDoc): number {
  let count = 0;
  const scan = (s: string): void => {
    for (const ch of asciiFold(s)) {
      const c = ch.charCodeAt(0);
      if (c < 0x20 || c === 0x7f) continue;
      if ((c >= 0xe000 && c <= 0xf8ff) || !isRepresentable(ch)) count++;
    }
  };
  for (const p of doc.paragraphs) for (const r of p.runs) scan(r.text);
  for (const l of [...doc.page.header, ...doc.page.footer]) scan(l);
  return count;
}

/** Paragraph text with print-control toggles around styled runs (all closed at the end). */
function styledText(runs: Run[]): string {
  const on: RunStyle = {};
  let out = "";
  const norm = normalizeRuns(runs.map((r) => ({ ...r, text: wsText(r.text) })));
  // Trim leading/trailing blanks of the paragraph (indentation is geometry).
  while (norm.length && !norm[norm.length - 1].text.replace(/[ \t]+$/, "")) norm.pop();
  if (norm.length) norm[norm.length - 1].text = norm[norm.length - 1].text.replace(/[ \t]+$/, "");
  for (const r of norm) {
    for (const [k, code] of TOGGLES) {
      if (!!r[k] !== !!on[k]) {
        out += code;
        on[k] = !!r[k];
      }
    }
    out += r.text;
  }
  for (const [k, code] of TOGGLES) if (on[k]) out += code;
  return out;
}

interface LayoutFormat {
  left: number; // 1-based
  right: number;
  para: number; // 0 = none
  spacing: number;
  justify: boolean;
}

/** Leading blanks (and the rest) of a paragraph's text, as alignParagraph splits them. */
function splitPrefix(t: string): [string, string] {
  let k = 0;
  while (k < t.length && isBlank(t[k])) k++;
  return [t.slice(0, k), t.slice(k)];
}

/**
 * Lay out one paragraph exactly like alignParagraph (core/align.ts) does for a
 * freshly typed paragraph: same first-line rules, same word-wrap rule (the
 * blank stays at the end of the line), justification of all but the last line
 * (parity starting from the left), and spacing lines for .LS.
 */
export function layoutParagraph(text: string, f: LayoutFormat): Line[] {
  const [prefix, body] = splitPrefix(text);
  const contLeft = f.left - 1;
  const prefixW = width(prefix);
  let firstIndent: string;
  if (/[ \t]/.test(prefix)) {
    const margin = f.para > 0 ? f.para - 1 : contLeft;
    firstIndent = prefixW >= margin ? prefix : softSpaces(margin - prefixW) + prefix;
  } else if (f.para > 0) firstIndent = softSpaces(f.para - 1);
  else firstIndent = softSpaces(contLeft);

  // Tokens: runs of hard blanks vs everything else.
  const tokens: { space: boolean; text: string }[] = [];
  let k = 0;
  while (k < body.length) {
    const blank = body[k] === " " || body[k] === "\t";
    let j = k;
    while (j < body.length && (body[j] === " " || body[j] === "\t") === blank) j++;
    tokens.push({ space: blank, text: body.slice(k, j) });
    k = j;
  }

  const out: string[] = [];
  let cur = firstIndent;
  let hasWord = false;
  let pending: string | null = null;
  for (const tok of tokens) {
    if (tok.space) {
      pending = (pending ?? "") + tok.text;
      continue;
    }
    const lineW = width(cur);
    const spaceW = pending !== null && hasWord ? width(pending) : 0;
    const wordW = width(tok.text.split(SOFT_HYPHEN).join(""));
    if (!hasWord || lineW + spaceW + wordW <= f.right) {
      cur += (pending ?? "") + tok.text;
    } else {
      out.push(cur + (pending ?? ""));
      cur = softSpaces(contLeft) + tok.text;
    }
    pending = null;
    hasWord = true;
  }
  if (pending !== null) cur += pending;
  out.push(cur);

  if (f.justify) {
    let flip = false;
    for (let li = 0; li < out.length - 1; li++) {
      out[li] = justifyText(out[li], f.right, flip).text;
      flip = !flip;
    }
  }

  const lines: Line[] = [];
  out.forEach((t, li) => {
    const last = li === out.length - 1;
    lines.push({ text: t, end: last ? "hard" : "soft" });
    if (!last) for (let s = 1; s < f.spacing; s++) lines.push({ text: "", end: "soft" });
  });
  return lines;
}

/** Insert an invisible soft hyphen before words that start with "." so no line can look like a dot command. */
function guardDots(t: string): string {
  return t.replace(/(^|[ \t])((?:[\x00-\x08\x0b-\x1f])*)\./g, `$1$2${SOFT_HYPHEN}.`);
}

/**
 * Convert a RichDoc to WordStar document lines. The result ends with a hard
 * return followed by an empty final line (as WordStar files end with CR LF).
 */
export function richToWs(doc: RichDoc, opts: RichToWsOptions = {}): Line[] {
  const out: Line[] = [];
  const dot = (s: string): void => {
    out.push({ text: s, end: "hard" });
  };
  const page = doc.page;
  const def = defaultPageSetup();
  const screenplay = doc.paragraphs.some((p) => p.scriptType);
  const allowJustify = opts.justify !== false && !screenplay;

  // Page setup.
  if (page.pageLength !== def.pageLength && page.pageLength > 0) dot(`.PL ${Math.round(page.pageLength)}`);
  if (page.marginTop !== def.marginTop && page.marginTop >= 0) dot(`.MT ${Math.round(page.marginTop)}`);
  if (page.marginBottom !== def.marginBottom && page.marginBottom >= 0) dot(`.MB ${Math.round(page.marginBottom)}`);
  if (page.pageOffset !== def.pageOffset && page.pageOffset >= 0) dot(`.PO ${Math.round(page.pageOffset)}`);
  if (page.startPage !== def.startPage && page.startPage >= 0) dot(`.PN ${Math.round(page.startPage)}`);
  const hf = (codes: string[], lines: string[]): void => {
    lines.slice(0, 3).forEach((l, k) => dot(`.${codes[k]} ${wsText(l).replace(/\t/g, " ")}`));
  };
  hf(["HE", "H2", "H3"], page.header);
  hf(["FO", "F2", "F3"], page.footer);
  if (!page.pageNumbers && !page.footer.length) dot(".OP");

  const fmt: LayoutFormat = { left: 1, right: 65, para: 0, spacing: 1, justify: opts.justifyDefault ?? true };

  for (const p of doc.paragraphs) {
    const text = styledText(p.runs);
    if (p.pageBreakBefore) dot(".PA");
    if (!text.replace(/[\x00-\x1f]/g, "").trim()) {
      // Blank paragraph: keep any toggles, no margin changes.
      out.push({ text: text.replace(/[^\x00-\x1f]/g, ""), end: "hard" });
      continue;
    }

    const g: Geometry =
      p.scriptType && SCREENPLAY[p.scriptType] && !p.exactGeometry
        ? SCREENPLAY[p.scriptType]
        : { left: p.leftIndent, first: p.firstIndent, right: p.rightEdge, align: p.align };
    const left = Math.max(0, Math.min(250, Math.round(g.left)));
    let first = Math.round(g.first);
    if (left + first < 0) first = -left;
    const right = Math.max(Math.max(left, left + first) + 1, Math.min(255, Math.round(g.right)));
    const centered = g.align === "center" || g.align === "right";

    const want: LayoutFormat = {
      left: left + 1,
      right,
      para: !centered && first < 0 ? left + first + 1 : 0,
      spacing: Math.max(1, Math.min(9, Math.round(p.lineSpacing || 1))),
      justify: allowJustify && g.align === "justify",
    };
    if (want.left !== fmt.left) dot(`.LM ${want.left}`);
    if (want.right !== fmt.right) dot(`.RM ${want.right}`);
    if (want.para !== fmt.para) dot(`.PM ${want.para}`);
    if (want.spacing !== fmt.spacing) dot(`.LS ${want.spacing}`);
    if (want.justify !== fmt.justify) dot(`.OJ ${want.justify ? "ON" : "OFF"}`);
    Object.assign(fmt, want);

    const needGuard = left === 0 || left + first <= 0;
    const body = needGuard ? guardDots(text) : text;

    if (centered) {
      // WordStar centres (^OC) or right-aligns single lines: lay out ragged, then pad each line.
      const laid = layoutParagraph(softSpaces(left) + body, { ...want, para: 0, justify: false, spacing: 1 });
      for (const l of laid) {
        const t = l.text.replace(/^\ue0a0+/, "").replace(/[ \t\ue0a0]+$/, "");
        const w = width(t);
        const span = right - left;
        const pad = g.align === "center" ? Math.max(0, Math.floor((span - w) / 2)) + left : Math.max(left, right - w);
        out.push({ text: softSpaces(pad) + t, end: "hard" });
      }
      continue;
    }

    const prefix = first > 0 ? softSpaces(left) + " ".repeat(first) : "";
    out.push(...layoutParagraph(prefix + body, want));
  }

  if (!out.length) return [{ text: "", end: "eof" }];
  out[out.length - 1].end = "hard";
  out.push({ text: "", end: "eof" as LineEnd });
  return out;
}
