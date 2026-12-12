/**
 * RichDoc: a format-neutral representation of a document that sits between
 * WordStar's line-oriented model and the "modern" formats (RTF, DOCX, FDX,
 * HTML, plain text).
 *
 * Units: all horizontal measurements are in WordStar columns (1 column =
 * 1/10 inch at the default 10 characters-per-inch pitch). All vertical
 * measurements are in lines (1 line = 1/6 inch at the default 6 lines/inch).
 */

export interface RunStyle {
  bold?: boolean;
  underline?: boolean;
  italic?: boolean;
  strike?: boolean;
  doubleStrike?: boolean;
  superscript?: boolean;
  subscript?: boolean;
}

export interface Run extends RunStyle {
  /** Plain Unicode text. May contain "\t" (tab). Never contains newlines. */
  text: string;
}

/** Screenplay element types (Final Draft paragraph types). */
export type ScriptElementType =
  | "Scene Heading"
  | "Action"
  | "Character"
  | "Parenthetical"
  | "Dialogue"
  | "Transition"
  | "Shot"
  | "General";

export interface RichParagraph {
  runs: Run[];
  align: "left" | "center" | "right" | "justify";
  /** Left edge of the paragraph body, in columns from the left text margin (0 = flush). */
  leftIndent: number;
  /** First-line indent relative to leftIndent, in columns (may be negative for hanging). */
  firstIndent: number;
  /** Right edge of the paragraph, in columns from the left text margin (e.g. 65). */
  rightEdge: number;
  /** Line spacing (1 = single, 2 = double ...). */
  lineSpacing: number;
  /** Force a page break before this paragraph. */
  pageBreakBefore?: boolean;
  /** Hard line breaks inside the paragraph are represented as separate paragraphs, never here. */
  /** Optional screenplay element type (used by FDX import/export). */
  scriptType?: ScriptElementType;
  /** Lay out with this paragraph's own geometry, not the standard one for its scriptType. */
  exactGeometry?: boolean;
}

export interface PageSetup {
  /** Page length in lines (default 66 = 11 inches). */
  pageLength: number;
  /** Top margin in lines (default 3). */
  marginTop: number;
  /** Bottom margin in lines (default 8). */
  marginBottom: number;
  /** Page offset (left paper margin) in columns (default 8 = 0.8in). */
  pageOffset: number;
  /** Paper width in columns (default 85 = 8.5in). */
  paperWidth: number;
  /** Header lines (text may contain "#" for the page number). */
  header: string[];
  /** Footer lines (text may contain "#" for the page number). Empty => none. */
  footer: string[];
  /** Starting page number. */
  startPage: number;
  /** Whether page numbers print at all (when no footer). */
  pageNumbers: boolean;
}

export interface RichDoc {
  paragraphs: RichParagraph[];
  page: PageSetup;
  /** Optional title / metadata. */
  title?: string;
}

export function defaultPageSetup(): PageSetup {
  return {
    pageLength: 66,
    marginTop: 3,
    marginBottom: 8,
    pageOffset: 8,
    paperWidth: 85,
    header: [],
    footer: [],
    startPage: 1,
    pageNumbers: true,
  };
}

export function emptyParagraph(rightEdge = 65): RichParagraph {
  return { runs: [], align: "left", leftIndent: 0, firstIndent: 0, rightEdge, lineSpacing: 1 };
}

export function paragraphText(p: RichParagraph): string {
  return p.runs.map((r) => r.text).join("");
}

export function sameStyle(a: RunStyle, b: RunStyle): boolean {
  return (
    !!a.bold === !!b.bold &&
    !!a.underline === !!b.underline &&
    !!a.italic === !!b.italic &&
    !!a.strike === !!b.strike &&
    !!a.doubleStrike === !!b.doubleStrike &&
    !!a.superscript === !!b.superscript &&
    !!a.subscript === !!b.subscript
  );
}

/** Merge adjacent runs with identical styles and drop empty runs. */
export function normalizeRuns(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out[out.length - 1];
    if (last && sameStyle(last, r)) last.text += r.text;
    else out.push({ ...r });
  }
  return out;
}

/**
 * Replace characters WordStar (CP437) cannot represent with close ASCII
 * equivalents. Converters should call this on imported text.
 */
export function asciiFold(s: string): string {
  return s
    .replace(/[‘’‚′ʼ]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/—/g, "--")
    .replace(/[–‒‐‑]/g, "-")
    .replace(/…/g, "...")
    .replace(/[       ]/g, " ")
    .replace(/[​‌‍﻿]/g, "")
    .replace(/•/g, "∙") // bullet: CP437 0x07 is a control code in WordStar files; use 0xF9
    .replace(/­/g, "");
}
