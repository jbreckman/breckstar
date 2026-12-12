/**
 * RichDoc <-> plain text.
 *
 * Export word-wraps each paragraph at its right edge with its indentation,
 * aligns centered/right/justified paragraphs with spaces, writes "\f" before
 * the first line of a paragraph that starts a new page, and uses CRLF.
 * Import turns every line into its own paragraph.
 */

import { asciiFold, defaultPageSetup, type RichDoc, type RichParagraph } from "../core/rich";

const TAB = 8;
const DEFAULT_RIGHT_EDGE = 65;

function expandTabs(s: string, startCol = 0): string {
  if (s.indexOf("\t") < 0) return s;
  let out = "";
  let col = startCol;
  for (const ch of s) {
    if (ch === "\t") {
      const n = TAB - (col % TAB);
      out += " ".repeat(n);
      col += n;
    } else {
      out += ch;
      col++;
    }
  }
  return out;
}

function justifyLine(line: string, width: number): string {
  const lead = /^ */.exec(line)?.[0] ?? "";
  const words = line.slice(lead.length).split(/ +/).filter(Boolean);
  if (words.length < 2) return line;
  const textLen = lead.length + words.reduce((a, w) => a + w.length, 0);
  const gaps = words.length - 1;
  const spaces = width - textLen;
  if (spaces <= gaps) return line;
  const base = Math.floor(spaces / gaps);
  const extra = spaces - base * gaps;
  let out = lead + words[0];
  for (let k = 1; k < words.length; k++) {
    // WordStar-style: extra spaces go to the rightmost gaps.
    const n = base + (gaps - k < extra ? 1 : 0);
    out += " ".repeat(n) + words[k];
  }
  return out;
}

/** Word-wrap one paragraph into display lines (including indentation). */
export function wrapParagraph(p: RichParagraph): string[] {
  const left = Math.max(0, p.leftIndent);
  const firstCol = Math.max(0, left + p.firstIndent);
  const text = expandTabs(
    p.runs
      .map((r) => r.text)
      .join("")
      .replace(/[\r\n]+/g, " "),
    firstCol,
  ).replace(/\s+$/, "");
  if (!text) return [""];

  const tokens = text.match(/\s*\S+/g) ?? [];
  const lines: { text: string; col: number }[] = [];
  let col = firstCol;
  let cur = "";
  let started = false;
  for (const tok of tokens) {
    const width = Math.max(1, p.rightEdge - col);
    if (!started) {
      cur = lines.length === 0 ? tok : tok.replace(/^\s+/, "");
      started = true;
      continue;
    }
    const candidate = cur + tok;
    if (candidate.length <= width) {
      cur = candidate;
    } else {
      lines.push({ text: cur, col });
      col = left;
      cur = tok.replace(/^\s+/, "");
    }
  }
  if (started) lines.push({ text: cur, col });

  return lines.map((l, k) => {
    const width = Math.max(1, p.rightEdge - l.col);
    let body = l.text;
    let pad = 0;
    if (p.align === "center") {
      body = body.trim();
      pad = Math.max(0, Math.floor((width - body.length) / 2));
    } else if (p.align === "right") {
      body = body.trim();
      pad = Math.max(0, width - body.length);
    } else if (p.align === "justify" && k < lines.length - 1) {
      body = justifyLine(body, width);
    }
    return " ".repeat(l.col + pad) + body;
  });
}

export function richToText(doc: RichDoc): string {
  const out: string[] = [];
  for (const p of doc.paragraphs) {
    const lines = wrapParagraph(p);
    const extra = Math.max(0, Math.round(p.lineSpacing || 1) - 1);
    lines.forEach((line, k) => {
      out.push((k === 0 && p.pageBreakBefore ? "\f" : "") + line);
      for (let e = 0; e < extra; e++) out.push("");
    });
  }
  return out.join("\r\n") + "\r\n";
}

export function textToRich(text: string): RichDoc {
  const src = text.replace(/^\ufeff/, "").replace(/\u001a/g, "");
  const rawLines = src.split(/\r\n|\r|\n/);
  if (rawLines.length > 1 && rawLines[rawLines.length - 1] === "") rawLines.pop();

  interface Line {
    indent: number;
    text: string;
    pageBreak: boolean;
  }
  const lines: Line[] = [];
  let pendingPage = false;
  for (const raw of rawLines) {
    const parts = raw.split("\f");
    parts.forEach((part, k) => {
      if (k > 0) pendingPage = true;
      const isLast = k === parts.length - 1;
      // An empty fragment next to a form feed is not a line of its own.
      if (!part && parts.length > 1 && !(isLast && k === 0)) return;
      const expanded = asciiFold(expandTabs(part))
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
        .replace(/\s+$/, "");
      const body = expanded.replace(/^ +/, "");
      lines.push({ indent: body ? expanded.length - body.length : 0, text: body, pageBreak: pendingPage });
      pendingPage = false;
    });
  }

  let longest = 0;
  for (const l of lines) longest = Math.max(longest, l.indent + l.text.length);
  // Short lines (<= 80) look like a hard-wrapped document: keep its width.
  // Longer lines are paragraph-per-line prose: let WordStar wrap at 65.
  const docRight = longest <= 80 ? Math.max(DEFAULT_RIGHT_EDGE, longest) : DEFAULT_RIGHT_EDGE;

  const paragraphs: RichParagraph[] = lines.map((l) => {
    const p: RichParagraph = {
      runs: l.text ? [{ text: l.text }] : [],
      align: "left",
      leftIndent: l.indent,
      firstIndent: 0,
      rightEdge: l.indent >= docRight ? Math.min(255, l.indent + Math.max(1, l.text.length)) : docRight,
      lineSpacing: 1,
    };
    if (l.pageBreak) p.pageBreakBefore = true;
    return p;
  });
  if (!paragraphs.length) {
    paragraphs.push({ runs: [], align: "left", leftIndent: 0, firstIndent: 0, rightEdge: DEFAULT_RIGHT_EDGE, lineSpacing: 1 });
  }
  return { paragraphs, page: defaultPageSetup() };
}
