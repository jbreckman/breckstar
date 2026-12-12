/**
 * Final Draft (.fdx) <-> RichDoc conversion, plus the screenplay classifier
 * that turns an untyped WordStar screenplay into Final Draft elements.
 */

import {
  asciiFold,
  defaultPageSetup,
  normalizeRuns,
  type RichDoc,
  type RichParagraph,
  type Run,
  type RunStyle,
  type ScriptElementType,
} from "../core/rich";
import template from "./fdx-template.xml?raw";
import { childElements, descendants, escapeXml, escapeXmlAttr, firstChild, getAttr, parseXml, textContent, type XmlElement } from "./xml";

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

interface Item {
  /** Source paragraph. */
  para: RichParagraph;
  /** Paragraph text without leading/trailing whitespace. */
  text: string;
  /** Effective left column: leftIndent + max(0, firstIndent) + leading whitespace. */
  col: number;
  /** A blank paragraph separates this item from the previous one. */
  blankBefore: boolean;
  /** A blank paragraph (or the end of the document) follows this item. */
  blankAfter: boolean;
  type?: ScriptElementType;
  /** Type was supplied by the input (not inferred). */
  preset: boolean;
  /** Continuation line of a multi-line parenthetical. */
  parenContinuation?: boolean;
}

const SCENE_PREFIX = /^(INT\.?\/EXT|EXT\.?\/INT|I\/E|E\/I|INT|EXT|EST)[.\s/]/i;
const TRANSITIONS = new Set(["FADE IN:", "FADE OUT.", "FADE OUT:", "FADE TO BLACK.", "FADE TO BLACK:", "THE END", "CUT TO BLACK."]);

/** Is this a WordStar dot command / comment line (".PN01", ".. comment")? */
function isDotCommand(text: string): boolean {
  return /^\.(\.|[A-Za-z]{2})/.test(text);
}

/**
 * The user's ALL-CAPS test (no lowercase letters), slightly hardened: there
 * must be at least one capital letter outside any parenthetical extension,
 * so "(V.O.)" is allowed after a name but "(beat)" / "123" are not caps lines.
 */
function isAllCaps(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  const outside = t.replace(/\([^)]*\)/g, "");
  return /[A-Z]/.test(outside) && /^[^a-z]*$/.test(outside);
}

function isSceneHeading(text: string): boolean {
  return SCENE_PREFIX.test(text.trim());
}

function isTransitionText(text: string): boolean {
  const t = text.trim();
  if (!isAllCaps(t)) return false;
  return TRANSITIONS.has(t) || /\bTO:$/.test(t);
}

function leadingCols(s: string): number {
  let col = 0;
  for (const ch of s) {
    if (ch === " " || ch === "\u00a0") col++;
    else if (ch === "\t") col = (Math.floor(col / 8) + 1) * 8;
    else break;
  }
  return col;
}

function fullText(p: RichParagraph): string {
  return p.runs.map((r) => r.text).join("");
}

/** Copy runs with leading/trailing whitespace removed from the paragraph as a whole. */
function trimRuns(runs: Run[]): Run[] {
  const out = runs.map((r) => ({ ...r }));
  while (out.length && !out[0].text.replace(/^\s+/, "")) out.shift();
  if (out.length) out[0].text = out[0].text.replace(/^\s+/, "");
  while (out.length && !out[out.length - 1].text.replace(/\s+$/, "")) out.pop();
  if (out.length) out[out.length - 1].text = out[out.length - 1].text.replace(/\s+$/, "");
  return out;
}

function styleKey(r: RunStyle): string {
  return [r.bold, r.italic, r.underline, r.strike, r.doubleStrike, r.superscript, r.subscript].map((b) => (b ? 1 : 0)).join("");
}

/** Most frequent value (ties -> larger value). */
function mode(values: number[]): number | undefined {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: number | undefined;
  let bestCount = 0;
  for (const [v, c] of counts) {
    if (c > bestCount || (c === bestCount && best !== undefined && v > best)) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

interface Layout {
  actionCol: number;
  characterCol: number;
  dialogueCol: number;
}

const NEAR = 3; // column tolerance when matching hand-indented lines

/**
 * Detect whether the document lays out its screenplay by indentation, and if
 * so which columns are used for action, character cues and dialogue.
 */
function detectLayout(items: Item[]): Layout | null {
  if (items.length < 3) return null;
  const actionCol = Math.min(...items.map((it) => it.col));
  const indented = items.filter((it) => it.col >= actionCol + 8).length;
  if (indented < Math.max(2, Math.ceil(items.length * 0.1))) return null;

  // Character cue candidates: short ALL-CAPS lines well right of the action
  // column, directly followed (no blank) by another line.
  const candidates: number[] = [];
  items.forEach((it, k) => {
    const next = items[k + 1];
    if (
      it.col >= actionCol + 10 &&
      isAllCaps(it.text) &&
      it.text.length <= 40 &&
      !isSceneHeading(it.text) &&
      !isTransitionText(it.text) &&
      it.para.align !== "right" &&
      next &&
      !next.blankBefore
    )
      candidates.push(it.col);
  });
  if (!candidates.length) return null;
  // The largest commonly used column ("commonly" = at least 2 uses and at
  // least a quarter as many as the most used column).
  const counts = new Map<number, number>();
  for (const c of candidates) counts.set(c, (counts.get(c) ?? 0) + 1);
  const maxCount = Math.max(...counts.values());
  const common = [...counts.entries()]
    .filter(([, c]) => c >= 2 && c >= maxCount / 4)
    .map(([v]) => v);
  const characterCol = common.length ? Math.max(...common) : (mode(candidates) as number);

  // Dialogue column: the first non-parenthetical line after each cue.
  const dialogueCols: number[] = [];
  items.forEach((it, k) => {
    if (Math.abs(it.col - characterCol) > NEAR || !isAllCaps(it.text)) return;
    let j = k + 1;
    let open = false;
    while (j < items.length && !items[j].blankBefore) {
      const t = items[j].text;
      if (open) {
        if (t.includes(")")) open = false;
      } else if (t.startsWith("(")) {
        open = !t.includes(")");
      } else break;
      j++;
    }
    const d = items[j];
    if (d && !d.blankBefore && d.col < characterCol - NEAR) dialogueCols.push(d.col);
  });
  const dialogueCol = mode(dialogueCols) ?? Math.round((actionCol + characterCol) / 2);
  return { actionCol, characterCol, dialogueCol };
}

function inDialogueFamily(t: ScriptElementType | undefined): boolean {
  return t === "Character" || t === "Parenthetical" || t === "Dialogue";
}

/** Classify items in place. */
function classifyItems(items: Item[]): void {
  const layout = detectLayout(items);
  let prev: Item | undefined;
  let openParen = false;

  for (let k = 0; k < items.length; k++) {
    const it = items[k];
    const next = items[k + 1];
    const followedByText = !!next && !next.blankBefore && !it.blankAfter;
    const caps = isAllCaps(it.text);
    const inBlock = !!prev && !it.blankBefore && inDialogueFamily(prev.type);

    if (it.preset) {
      openParen = it.type === "Parenthetical" && !it.text.includes(")");
      prev = it;
      continue;
    }

    let type: ScriptElementType;
    if (openParen && prev && !it.blankBefore) {
      // Continuation of a parenthetical that has not been closed yet.
      type = "Parenthetical";
      it.parenContinuation = true;
    } else if (isSceneHeading(it.text)) {
      type = "Scene Heading";
    } else if (
      caps &&
      (TRANSITIONS.has(it.text) ||
        (!inBlock && (isTransitionText(it.text) || it.para.align === "right")) ||
        (layout !== null && it.col > layout.characterCol + 2 * NEAR && /:$/.test(it.text)))
    ) {
      type = "Transition";
    } else if (inBlock) {
      if (it.text.startsWith("(")) type = "Parenthetical";
      else if (layout && layout.dialogueCol > layout.actionCol + NEAR && it.col < layout.dialogueCol - NEAR) type = "Action";
      else type = "Dialogue";
    } else if (layout) {
      const paren = it.text.startsWith("(") && it.text.endsWith(")");
      if (caps && followedByText && it.col > layout.dialogueCol + NEAR && it.col <= layout.characterCol + 10) {
        // Cue lines may be centered by hand, so allow a range around the cue column.
        type = "Character";
      } else if (caps && it.col > layout.characterCol + 2 * NEAR) {
        type = "Transition";
      } else if (caps && Math.abs(it.col - layout.characterCol) <= NEAR) {
        type = "General"; // e.g. a centered "THE END"
      } else if (paren) {
        type = "Parenthetical";
      } else if (it.col <= layout.actionCol + NEAR) {
        type = caps && !followedByText ? "Scene Heading" : "Action";
      } else if (Math.abs(it.col - layout.dialogueCol) <= NEAR) {
        type = "Dialogue";
      } else {
        type = "Action";
      }
    } else {
      // The user's original flush-left heuristics.
      if (caps) type = followedByText ? "Character" : "Scene Heading";
      else if (it.text.startsWith("(") && it.text.endsWith(")")) type = "Parenthetical";
      else type = "Action";
    }

    it.type = type;
    if (type === "Parenthetical") {
      if (!it.parenContinuation) openParen = it.text.startsWith("(") && !it.text.includes(")");
      else if (it.text.includes(")")) openParen = false;
    } else openParen = false;
    prev = it;
  }
}

const JOINABLE = new Set<ScriptElementType>(["Action", "Dialogue", "General"]);

/**
 * Classify screenplay paragraphs. Returns copies with scriptType set where it
 * was missing (paragraphs that already carry a scriptType keep it).
 *
 * The result is ready for FDX output: blank paragraphs (separators) and
 * WordStar dot-command lines are dropped, leading/trailing whitespace is
 * trimmed, and consecutive hard-wrapped lines of the same element (Action,
 * Dialogue, General, or the lines of one multi-line Parenthetical) are joined
 * with a single space. Lines are never joined across a blank paragraph, and
 * Character / Scene Heading / Transition lines are never joined.
 */
export function classifyScript(paras: RichParagraph[]): RichParagraph[] {
  const items: Item[] = [];
  let blank = false;
  for (const p of paras) {
    const raw = fullText(p);
    const text = raw.trim();
    if (!text) {
      blank = true;
      if (items.length) items[items.length - 1].blankAfter = true;
      continue;
    }
    if (isDotCommand(text) && !p.scriptType) continue;
    items.push({
      para: p,
      text,
      col: p.leftIndent + Math.max(0, p.firstIndent) + leadingCols(raw),
      blankBefore: blank || !!p.pageBreakBefore,
      blankAfter: false,
      type: p.scriptType,
      preset: !!p.scriptType,
    });
    blank = false;
  }
  if (items.length) items[items.length - 1].blankAfter = true;

  classifyItems(items);

  const out: RichParagraph[] = [];
  let last: Item | undefined;
  for (const it of items) {
    const runs = trimRuns(it.para.runs);
    const prevOut = out[out.length - 1];
    const join =
      last !== undefined &&
      prevOut !== undefined &&
      !it.preset &&
      !last.preset &&
      !it.blankBefore &&
      ((it.parenContinuation === true && last.type === "Parenthetical") ||
        (it.type === last.type && it.type !== undefined && JOINABLE.has(it.type)));
    if (join && prevOut) {
      const a = prevOut.runs[prevOut.runs.length - 1];
      const b = runs[0];
      if (a && b && styleKey(a) === styleKey(b)) a.text += " ";
      else prevOut.runs.push({ text: " " });
      prevOut.runs = normalizeRuns([...prevOut.runs, ...runs]);
    } else {
      out.push({ ...it.para, runs: normalizeRuns(runs), scriptType: it.type ?? "Action" });
    }
    last = it;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

const UPPERCASE_TYPES = new Set<ScriptElementType>(["Scene Heading", "Character", "Transition", "Shot"]);

/** Final Draft Style attribute: "+"-joined Bold, Italic, Underline, Strikeout. */
function fdStyle(r: RunStyle): string {
  const s: string[] = [];
  if (r.bold || r.doubleStrike) s.push("Bold");
  if (r.italic) s.push("Italic");
  if (r.underline) s.push("Underline");
  if (r.strike) s.push("Strikeout");
  return s.join("+");
}

export function richToFdx(doc: RichDoc): string {
  const paras = classifyScript(doc.paragraphs);
  const lines: string[] = [];
  for (const p of paras) {
    const type = p.scriptType ?? "Action";
    const upper = UPPERCASE_TYPES.has(type);
    const attrs = `Type="${escapeXmlAttr(type)}"${p.pageBreakBefore ? ' StartsNewPage="Yes"' : ""}`;
    const texts = p.runs
      .filter((r) => r.text)
      .map((r) => {
        const style = fdStyle(r);
        const text = escapeXml(upper ? r.text.toUpperCase() : r.text);
        return `      <Text${style ? ` Style="${style}"` : ""}>${text}</Text>`;
      });
    if (!texts.length) texts.push("      <Text></Text>");
    lines.push(`    <Paragraph ${attrs}>\n${texts.join("\n")}\n    </Paragraph>`);
  }
  const content = `<Content>\n${lines.join("\n")}${lines.length ? "\n" : ""}  </Content>`;
  const m = /<Content>[\s\S]*?<\/Content>|<Content\s*\/>/.exec(template);
  if (!m) return template;
  return template.slice(0, m.index) + content + template.slice(m.index + m[0].length);
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

interface ElementLayout {
  leftIndent: number;
  firstIndent: number;
  rightEdge: number;
  align: RichParagraph["align"];
}

const ACTION_WIDTH = 60;

const LAYOUTS: Record<ScriptElementType, ElementLayout> = {
  "Scene Heading": { leftIndent: 0, firstIndent: 0, rightEdge: ACTION_WIDTH, align: "left" },
  Action: { leftIndent: 0, firstIndent: 0, rightEdge: ACTION_WIDTH, align: "left" },
  General: { leftIndent: 0, firstIndent: 0, rightEdge: ACTION_WIDTH, align: "left" },
  Shot: { leftIndent: 0, firstIndent: 0, rightEdge: ACTION_WIDTH, align: "left" },
  Character: { leftIndent: 22, firstIndent: 0, rightEdge: ACTION_WIDTH, align: "left" },
  Dialogue: { leftIndent: 10, firstIndent: 0, rightEdge: 45, align: "left" },
  Parenthetical: { leftIndent: 16, firstIndent: -1, rightEdge: 40, align: "left" },
  Transition: { leftIndent: 40, firstIndent: 0, rightEdge: ACTION_WIDTH, align: "right" },
};

const KNOWN_TYPES = new Set<string>(Object.keys(LAYOUTS));

/** Types that get a blank line before them (screenplay spacing). */
const BLANK_BEFORE = new Set<ScriptElementType>(["Scene Heading", "Action", "Character", "Transition", "General", "Shot"]);

function parseFdStyle(style: string | undefined): RunStyle & { allCaps?: boolean } {
  const out: RunStyle & { allCaps?: boolean } = {};
  if (!style) return out;
  for (const part of style.split("+")) {
    switch (part.trim().toLowerCase()) {
      case "bold":
        out.bold = true;
        break;
      case "italic":
        out.italic = true;
        break;
      case "underline":
        out.underline = true;
        break;
      case "strikeout":
      case "strikethrough":
        out.strike = true;
        break;
      case "allcaps":
        out.allCaps = true;
        break;
      default:
        break;
    }
  }
  return out;
}

/** Paragraph elements of a Content element, flattening DualDialogue blocks. */
function contentParagraphs(content: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  for (const p of childElements(content, "Paragraph")) {
    const dual = firstChild(p, "DualDialogue");
    if (dual) out.push(...childElements(dual, "Paragraph"));
    else out.push(p);
  }
  return out;
}

export function fdxToRich(xml: string): RichDoc {
  const page = defaultPageSetup();
  page.pageOffset = 15;
  page.marginTop = 6;
  page.marginBottom = 6;
  page.pageNumbers = true;
  page.header = [];
  page.footer = [];

  const root = parseXml(xml);
  const blank = (): RichParagraph => ({
    runs: [],
    align: "left",
    leftIndent: 0,
    firstIndent: 0,
    rightEdge: ACTION_WIDTH,
    lineSpacing: 1,
  });
  if (!root) return { paragraphs: [blank()], page };

  const layout = firstChild(root, "PageLayout");
  const toLines = (v: string | undefined): number | undefined => {
    const x = v === undefined ? NaN : parseFloat(v);
    return Number.isFinite(x) && x >= 0 ? Math.round((x / 72) * 6) : undefined;
  };
  const top = toLines(getAttr(layout, "TopMargin"));
  const bottom = toLines(getAttr(layout, "BottomMargin"));
  if (top !== undefined) page.marginTop = top;
  if (bottom !== undefined) page.marginBottom = bottom;

  const content = firstChild(root, "Content") ?? descendants(root, "Content")[0] ?? null;
  const paragraphs: RichParagraph[] = [];
  if (content) {
    for (const p of contentParagraphs(content)) {
      const rawType = getAttr(p, "Type") ?? "Action";
      const type: ScriptElementType = KNOWN_TYPES.has(rawType) ? (rawType as ScriptElementType) : "General";
      const upper = UPPERCASE_TYPES.has(type);
      const runs: Run[] = [];
      for (const t of childElements(p, "Text")) {
        const st = parseFdStyle(getAttr(t, "Style"));
        let text = asciiFold(textContent(t)).replace(/[\r\n]+/g, " ");
        if (upper || st.allCaps) text = text.toUpperCase();
        const run: Run = { text };
        if (st.bold) run.bold = true;
        if (st.italic) run.italic = true;
        if (st.underline) run.underline = true;
        if (st.strike) run.strike = true;
        runs.push(run);
      }
      const norm = normalizeRuns(runs);
      if (!norm.some((r) => r.text.trim())) continue; // empty paragraphs are spacing only
      const lay = LAYOUTS[type];
      const startsNewPage = getAttr(p, "StartsNewPage") === "Yes";
      if (paragraphs.length && BLANK_BEFORE.has(type) && !startsNewPage) paragraphs.push(blank());
      const para: RichParagraph = {
        runs: norm,
        align: lay.align,
        leftIndent: lay.leftIndent,
        firstIndent: lay.firstIndent,
        rightEdge: lay.rightEdge,
        lineSpacing: 1,
        scriptType: type,
      };
      if (startsNewPage && paragraphs.length) para.pageBreakBefore = true;
      paragraphs.push(para);
    }
  }
  if (!paragraphs.length) paragraphs.push(blank());
  return { paragraphs, page };
}
