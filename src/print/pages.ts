/**
 * Page selection from the print-options prompts "Starting page?" and
 * "Ending page?" (manual p.60-61, p.222).
 *
 *  - ""            → from page 1
 *  - "5"           → from page 5 (to the Ending page answer)
 *  - "1-3,5"       → a list of pages and ranges (Ending page? is skipped)
 *  - "2E" / "1O"   → from that page, even / odd pages only
 *  - "E" / "O"     → all even / odd pages
 */
import type { PageSelection } from "./types";

/** True if the Starting page answer makes WordStar skip the Ending page? prompt. */
export function startAnswerSkipsEnd(start: string): boolean {
  const s = start.trim().toUpperCase();
  return /[,\-]/.test(s) || /[EO]$/.test(s);
}

/** Parse the answers to Starting page? and Ending page? into a selection. */
export function parsePageSelection(start: string, end: string): PageSelection {
  let s = start.trim().toUpperCase().replace(/\s+/g, "");
  const sel: PageSelection = { ranges: [] };
  const par = /([EO])$/.exec(s);
  if (par) {
    sel.parity = par[1] === "E" ? "even" : "odd";
    s = s.slice(0, -1);
  }
  if (/[,\-]/.test(s)) {
    for (const item of s.split(",")) {
      if (!item) continue;
      const m = /^(\d*)-(\d*)$/.exec(item);
      if (m) {
        const a = m[1] ? Number(m[1]) : 1;
        const b = m[2] ? Number(m[2]) : Infinity;
        sel.ranges.push([Math.min(a, b), Math.max(a, b)]);
      } else if (/^\d+$/.test(item)) {
        const n = Number(item);
        sel.ranges.push([n, n]);
      }
    }
    return sel;
  }
  const from = /^\d+$/.test(s) ? Number(s) : 1;
  const e = startAnswerSkipsEnd(start) ? "" : end.trim().toUpperCase();
  const to = /^\d+$/.test(e) ? Number(e) : Infinity;
  if (from <= 1 && to === Infinity) return sel; // all pages
  sel.ranges.push([from, Math.max(from, to)]);
  return sel;
}

/** True if the page with this printed number is selected. */
export function pageSelected(sel: PageSelection, n: number): boolean {
  if (sel.parity === "even" && n % 2 !== 0) return false;
  if (sel.parity === "odd" && n % 2 === 0) return false;
  if (!sel.ranges.length) return true;
  return sel.ranges.some(([a, b]) => n >= a && n <= b);
}
