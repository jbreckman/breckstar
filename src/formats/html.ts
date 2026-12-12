/**
 * RichDoc -> standalone HTML document ("export as HTML").
 *
 * Courier New 12pt is a 10-pitch font, so 1ch == 1 WordStar column (0.1 in)
 * and a 12pt line height == 1 WordStar line (1/6 in). Paragraph geometry is
 * expressed in `ch`; page margins in inches.
 */

import type { RichDoc, RichParagraph, Run } from "../core/rich";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function runHtml(r: Run): string {
  // Strip C0 control characters other than tab; they are not valid in HTML text.
  let h = escapeHtml(r.text.replace(/[\u0000-\u0008\u000a-\u001f\u007f]/g, ""));
  if (!h) return "";
  if (r.superscript) h = `<sup>${h}</sup>`;
  else if (r.subscript) h = `<sub>${h}</sub>`;
  if (r.strike) h = `<s>${h}</s>`;
  if (r.underline) h = `<u>${h}</u>`;
  if (r.italic) h = `<i>${h}</i>`;
  // WordStar double-strike prints darker; render it as bold.
  if (r.bold || r.doubleStrike) h = `<b>${h}</b>`;
  return h;
}

function paragraphHtml(p: RichParagraph): string {
  const styles: string[] = [];
  if (p.leftIndent) styles.push(`margin-left:${p.leftIndent}ch`);
  const width = Math.max(1, p.rightEdge - p.leftIndent);
  styles.push(`width:${width}ch`);
  if (p.firstIndent) styles.push(`text-indent:${p.firstIndent}ch`);
  if (p.align !== "left") styles.push(`text-align:${p.align}`);
  if (p.lineSpacing && p.lineSpacing !== 1) styles.push(`line-height:${12 * p.lineSpacing}pt`);
  if (p.pageBreakBefore) styles.push("break-before:page");
  const body = p.runs.map(runHtml).join("");
  return `<p style="${styles.join(";")}">${body || "<br>"}</p>`;
}

export function richToHtml(doc: RichDoc, title: string): string {
  const pg = doc.page;
  const left = Math.max(0, pg.pageOffset) / 10;
  const top = Math.max(0, pg.marginTop) / 6;
  const bottom = Math.max(0, pg.marginBottom) / 6;
  const paras = doc.paragraphs.map(paragraphHtml).join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="generator" content="WordStar 4">
<title>${escapeHtml(title)}</title>
<style>
@page { size: 8.5in 11in; margin: ${top}in 0.25in ${bottom}in ${left}in; }
body { font-family: "Courier New", Courier, monospace; font-size: 12pt; line-height: 12pt; margin: 0; padding: 0.5in 0.5in 0.5in ${left}in; color: #000; background: #fff; }
p { margin-top: 0; margin-bottom: 0; white-space: pre-wrap; tab-size: 8; -moz-tab-size: 8; }
@media print { body { padding: 0; } }
</style>
</head>
<body>
${paras}
</body>
</html>
`;
}
