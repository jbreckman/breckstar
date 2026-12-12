/**
 * Renderers for formatted pages: plain text (ASCII driver / print to file)
 * and a standalone HTML document for the system print dialog or PDF.
 */
import { A_BOLD, A_DOUBLE, A_ITALIC, A_STRIKE, A_SUB, A_SUPER, A_UNDER } from "../core/measure";
import type { PCell, PLine, PPage } from "./types";

/** The character an ASCII printer would leave in a cell: the last one struck. */
function cellChar(c: PCell): string {
  const chars = [...c.ch].filter((x) => x !== " ");
  return chars.length ? chars[chars.length - 1] : " ";
}

/** One page as text rows, overprinted lines merged (last non-blank character wins). */
function pageRows(p: PPage): string[] {
  const rows: string[] = [];
  let over: string[] | null = null;
  for (const line of p.lines) {
    const chars = line.cells.map(cellChar);
    if (over) {
      for (let i = 0; i < chars.length; i++) if (chars[i] !== " " || i >= over.length) over[i] = chars[i];
    } else over = chars;
    if (line.overprint) continue;
    rows.push(over.join("").replace(/ +$/, ""));
    over = null;
  }
  if (over) rows.push(over.join("").replace(/ +$/, ""));
  return rows;
}

/**
 * Plain text: attributes dropped, every line ended with CR LF. With form
 * feeds each page ends with "\f" after its last non-blank line; without, pages
 * are full length (blank lines to the bottom). A page ended by ^PL always ends
 * with a form feed.
 */
export function pagesToText(pages: PPage[], opts: { formFeeds: boolean }): string {
  let out = "";
  for (const p of pages) {
    const rows = pageRows(p);
    const ff = opts.formFeeds || !!p.formFeed;
    if (ff) while (rows.length && rows[rows.length - 1] === "") rows.pop();
    for (const r of rows) out += r + "\r\n";
    if (ff) out += "\f";
  }
  return out;
}

export interface HtmlOptions {
  title: string;
  fontFamily?: string;
  /** Characters per inch (default 10). */
  pitchCpi?: number;
  /** Lines per inch at the default line height of 8/48 inch (default 6). */
  linesPerInch?: number;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function classesFor(attr: number): string {
  const c: string[] = [];
  if (attr & (A_BOLD | A_DOUBLE)) c.push("b");
  if (attr & A_ITALIC) c.push("i");
  if (attr & A_UNDER && attr & A_STRIKE) c.push("us");
  else if (attr & A_UNDER) c.push("u");
  else if (attr & A_STRIKE) c.push("s");
  if (attr & A_SUPER) c.push("sup");
  else if (attr & A_SUB) c.push("sub");
  return c.join(" ");
}

function cellHtml(c: PCell): string {
  const chars = [...c.ch];
  if (chars.length <= 1) return esc(c.ch);
  // ^H overprint: later characters are drawn on top of the first.
  return `<span class="ov">${esc(chars[0])}${chars
    .slice(1)
    .map((x) => `<span>${esc(x)}</span>`)
    .join("")}</span>`;
}

function lineHtml(line: PLine): string {
  let out = "";
  let i = 0;
  const cells = line.cells;
  while (i < cells.length) {
    const attr = cells[i].attr;
    let run = "";
    while (i < cells.length && cells[i].attr === attr) run += cellHtml(cells[i++]);
    const cls = classesFor(attr);
    out += cls ? `<span class="${cls}">${run}</span>` : run;
  }
  return out;
}

/**
 * A complete HTML document for letter paper. Each page is a fixed-size
 * section; each line is absolutely positioned so columns and lines land
 * exactly at 1/cpi inch and line-height/48 inch. Overprinted lines share a
 * vertical position.
 */
export function pagesToHtml(pages: PPage[], opts: HtmlOptions): string {
  const cpi = opts.pitchCpi ?? 10;
  const lpi = opts.linesPerInch ?? 6;
  const charW = 1 / cpi;
  const font = opts.fontFamily ?? `"Courier Prime", "Courier New", Courier, monospace`;
  // Courier's advance is 0.6em; letter-spacing absorbs any difference so 1 cell = 1/cpi inch.
  const fontSize = charW / 0.6;
  const css = `
@page { size: letter; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: ${font}; font-size: ${fontSize.toFixed(4)}in; color: #000; }
.page { position: relative; width: 8.5in; height: 11in; overflow: hidden; background: #fff; }
.page:not(:last-child) { break-after: page; page-break-after: always; }
.l { position: absolute; left: 0; white-space: pre; letter-spacing: calc(${charW}in - 1ch); }
.b { font-weight: bold; }
.i { font-style: italic; }
.u { text-decoration: underline; }
.s { text-decoration: line-through; }
.us { text-decoration: underline line-through; }
.sup { position: relative; top: -0.35em; }
.sub { position: relative; top: 0.3em; }
.ov { position: relative; }
.ov > span { position: absolute; left: 0; top: 0; }
@media screen {
  body { background: #777; padding: 0.25in 0; }
  .page { margin: 0 auto 0.25in; box-shadow: 0 2px 8px rgba(0,0,0,.5); }
}`;
  const sections = pages.map((p) => {
    const lh = ((p.lineHeight ?? 8) / 8) * (1 / lpi);
    let row = 0;
    let body = "";
    for (const line of p.lines) {
      if (line.cells.length) {
        body += `<div class="l" style="top:${(row * lh).toFixed(4)}in;line-height:${lh.toFixed(4)}in">${lineHtml(line)}</div>\n`;
      }
      if (!line.overprint) row++;
    }
    return `<section class="page" data-page="${p.number}">\n${body}</section>`;
  });
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${esc(opts.title)}</title>
<style>${css}
</style>
</head>
<body>
${sections.join("\n")}
</body>
</html>
`;
}
