/**
 * WordStar's document model: a list of physical lines. Each line ends with a
 * hard return (user pressed Enter), a soft return (inserted by word wrap /
 * paragraph alignment), a bare carriage return (overprint line, ^P Enter) or a
 * bare line feed (^PJ). The final line of a file has no terminator.
 *
 * Line text is a JS string. Printable characters are Unicode (restricted to
 * what CP437 can represent). Print controls are stored as their control codes
 * (^B = "\x02" ...). Two WordStar-specific characters use private code points:
 * SOFT_SPACE (WordStar A0h) and the soft hyphens 1Eh / 1Fh.
 */

export type LineEnd = "hard" | "soft" | "cr" | "lf" | "eof";

export interface Line {
  text: string;
  end: LineEnd;
}

export interface Pos {
  line: number;
  col: number;
}

/** Soft space: inserted by justification, margins and tabs; removed by realignment. */
export const SOFT_SPACE = "\uE0A0";
/** Inactive soft hyphen (a place where a word may be hyphenated). */
export const SOFT_HYPHEN = "\x1E";
/** Active soft hyphen (word broken here at the end of a soft line). */
export const ACTIVE_HYPHEN = "\x1F";

/** Separators used when lines are flattened into a single string. */
export const SEP_HARD = "\n";
export const SEP_SOFT = "\uE001";
export const SEP_CR = "\uE002";
export const SEP_LF = "\uE003";

export function sepFor(end: LineEnd): string {
  switch (end) {
    case "hard":
      return SEP_HARD;
    case "soft":
      return SEP_SOFT;
    case "cr":
      return SEP_CR;
    case "lf":
      return SEP_LF;
    default:
      return "";
  }
}

export function endForSep(ch: string): LineEnd {
  switch (ch) {
    case SEP_SOFT:
      return "soft";
    case SEP_CR:
      return "cr";
    case SEP_LF:
      return "lf";
    default:
      return "hard";
  }
}

export function isSep(ch: string): boolean {
  return ch === SEP_HARD || ch === SEP_SOFT || ch === SEP_CR || ch === SEP_LF;
}

/** Split a flat string into line fragments: texts.length = seps.length + 1. */
export function splitFlat(flat: string): { texts: string[]; ends: LineEnd[] } {
  const texts: string[] = [];
  const ends: LineEnd[] = [];
  let cur = "";
  for (const ch of flat) {
    if (isSep(ch)) {
      texts.push(cur);
      ends.push(endForSep(ch));
      cur = "";
    } else cur += ch;
  }
  texts.push(cur);
  return { texts, ends };
}

export function comparePos(a: Pos, b: Pos): number {
  return a.line !== b.line ? a.line - b.line : a.col - b.col;
}

export function posEq(a: Pos, b: Pos): boolean {
  return a.line === b.line && a.col === b.col;
}

export function minPos(a: Pos, b: Pos): Pos {
  return comparePos(a, b) <= 0 ? a : b;
}

export function maxPos(a: Pos, b: Pos): Pos {
  return comparePos(a, b) >= 0 ? a : b;
}

/** A position that the document keeps up to date as text is inserted and deleted. */
export class Anchor implements Pos {
  line = 0;
  col = 0;
  set = false;
  constructor(public readonly name: string) {}
  setTo(p: Pos | null) {
    if (!p) {
      this.set = false;
      return;
    }
    this.line = p.line;
    this.col = p.col;
    this.set = true;
  }
  get pos(): Pos | null {
    return this.set ? { line: this.line, col: this.col } : null;
  }
}

export type EditKind = "insert" | "delete" | "replace-all";

export class Doc {
  lines: Line[] = [{ text: "", end: "eof" }];
  /** Incremented on every change; used to invalidate layout caches. */
  version = 0;
  modified = false;
  private anchors = new Set<Anchor>();

  static fromLines(lines: Line[]): Doc {
    const d = new Doc();
    d.lines = lines.length ? lines.map((l) => ({ ...l })) : [{ text: "", end: "eof" }];
    d.normalizeEof();
    return d;
  }

  static fromFlat(flat: string): Doc {
    const { texts, ends } = splitFlat(flat);
    const lines: Line[] = texts.map((t, i) => ({ text: t, end: i < ends.length ? ends[i] : "eof" }));
    return Doc.fromLines(lines);
  }

  private normalizeEof() {
    for (let i = 0; i < this.lines.length - 1; i++) if (this.lines[i].end === "eof") this.lines[i].end = "hard";
    this.lines[this.lines.length - 1].end = "eof";
  }

  get lineCount() {
    return this.lines.length;
  }

  private sized = { version: -1, size: 0 };
  /** Characters in the document, counting a line end as two (CR LF), as on disk. */
  size(): number {
    if (this.sized.version !== this.version) {
      let n = 0;
      for (const l of this.lines) n += l.text.length + (l.end === "eof" ? 0 : 2);
      this.sized = { version: this.version, size: n };
    }
    return this.sized.size;
  }

  line(i: number): Line {
    return this.lines[i];
  }

  text(i: number): string {
    return this.lines[i]?.text ?? "";
  }

  registerAnchor(a: Anchor) {
    this.anchors.add(a);
  }

  unregisterAnchor(a: Anchor) {
    this.anchors.delete(a);
  }

  clampPos(p: Pos): Pos {
    const line = Math.max(0, Math.min(this.lines.length - 1, p.line));
    const col = Math.max(0, Math.min(this.lines[line].text.length, p.col));
    return { line, col };
  }

  endPos(): Pos {
    const l = this.lines.length - 1;
    return { line: l, col: this.lines[l].text.length };
  }

  /** Flatten the range [a, b) into a string with separator characters. */
  slice(a: Pos, b: Pos): string {
    if (comparePos(a, b) >= 0) return "";
    if (a.line === b.line) return this.lines[a.line].text.slice(a.col, b.col);
    let out = this.lines[a.line].text.slice(a.col) + sepFor(this.lines[a.line].end);
    for (let i = a.line + 1; i < b.line; i++) out += this.lines[i].text + sepFor(this.lines[i].end);
    out += this.lines[b.line].text.slice(0, b.col);
    return out;
  }

  toFlat(): string {
    return this.slice({ line: 0, col: 0 }, this.endPos());
  }

  /** Insert flat text at p. Returns the position just after the inserted text. */
  insert(p: Pos, flat: string): Pos {
    if (!flat) return { ...p };
    p = this.clampPos(p);
    const { texts, ends } = splitFlat(flat);
    const line = this.lines[p.line];
    const before = line.text.slice(0, p.col);
    const after = line.text.slice(p.col);
    let endPos: Pos;
    if (texts.length === 1) {
      line.text = before + texts[0] + after;
      endPos = { line: p.line, col: p.col + texts[0].length };
    } else {
      const origEnd = line.end;
      const newLines: Line[] = [];
      newLines.push({ text: before + texts[0], end: ends[0] });
      for (let i = 1; i < texts.length - 1; i++) newLines.push({ text: texts[i], end: ends[i] });
      const last = texts[texts.length - 1];
      newLines.push({ text: last + after, end: origEnd });
      this.lines.splice(p.line, 1, ...newLines);
      endPos = { line: p.line + texts.length - 1, col: last.length };
    }
    // Adjust anchors.
    const dLines = texts.length - 1;
    for (const a of this.anchors) {
      if (!a.set) continue;
      if (a.line === p.line && a.col >= p.col) {
        if (a.col === p.col && a.name.startsWith("!stick")) continue; // anchors that stay before inserted text
        a.col = endPos.col + (a.col - p.col);
        a.line = endPos.line;
      } else if (a.line > p.line) {
        a.line += dLines;
      }
    }
    this.normalizeEof();
    this.touch();
    return endPos;
  }

  /** Delete [a, b). Returns the deleted flat text. */
  delete(a: Pos, b: Pos): string {
    a = this.clampPos(a);
    b = this.clampPos(b);
    if (comparePos(a, b) > 0) [a, b] = [b, a];
    if (comparePos(a, b) === 0) return "";
    const removed = this.slice(a, b);
    const first = this.lines[a.line];
    const last = this.lines[b.line];
    first.text = first.text.slice(0, a.col) + last.text.slice(b.col);
    if (b.line !== a.line) first.end = last.end;
    this.lines.splice(a.line + 1, b.line - a.line);
    const dLines = b.line - a.line;
    for (const an of this.anchors) {
      if (!an.set) continue;
      if (comparePos(an, a) <= 0) continue;
      if (comparePos(an, b) <= 0) {
        an.line = a.line;
        an.col = a.col;
      } else if (an.line === b.line) {
        an.line = a.line;
        an.col = a.col + (an.col - b.col);
      } else {
        an.line -= dLines;
      }
    }
    this.normalizeEof();
    this.touch();
    return removed;
  }

  /** Replace the text of a single line (no line-end change); anchors are clamped. */
  setLineText(i: number, text: string) {
    this.lines[i].text = text;
    for (const an of this.anchors) if (an.set && an.line === i && an.col > text.length) an.col = text.length;
    this.touch();
  }

  setLineEnd(i: number, end: LineEnd) {
    if (i === this.lines.length - 1) return;
    this.lines[i].end = end === "eof" ? "hard" : end;
    this.touch();
  }

  /**
   * Replace lines [from, to] (inclusive) with new lines. Anchors inside the
   * replaced region are mapped by the supplied function (or clamped).
   */
  replaceLines(from: number, to: number, newLines: Line[], mapPos?: (p: Pos) => Pos) {
    const removedCount = to - from + 1;
    const delta = newLines.length - removedCount;
    const keepEofOnLast = to === this.lines.length - 1;
    this.lines.splice(from, removedCount, ...newLines.map((l) => ({ ...l })));
    if (this.lines.length === 0) this.lines.push({ text: "", end: "eof" });
    if (keepEofOnLast) this.lines[this.lines.length - 1].end = "eof";
    for (const an of this.anchors) {
      if (!an.set) continue;
      if (an.line < from) continue;
      if (an.line > to) {
        an.line += delta;
        continue;
      }
      const m = mapPos ? mapPos({ line: an.line, col: an.col }) : { line: Math.min(an.line, from + newLines.length - 1), col: an.col };
      const c = this.clampPos(m);
      an.line = c.line;
      an.col = c.col;
    }
    this.normalizeEof();
    this.touch();
  }

  touch() {
    this.version++;
    this.modified = true;
  }
}
