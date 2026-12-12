/**
 * WordStar 5 notes (footnotes, endnotes, annotations, comments), index
 * entries (^ONI) and paragraph numbers (^OZ).
 *
 * In a file each is a "symmetrical sequence" at its reference point
 * (File Format for WordStar Release 7.0):
 *
 *   1Dh, count (2 bytes, low first), type, data..., count, 1Dh
 *
 * where count = the sequence's length - 3. Note types: 3 footnote,
 * 4 endnote, 5 annotation, 6 comment; their data is
 *
 *   word  line count of the note text
 *   word  footnote/endnote number, or 8000h + offset of an internal tag
 *         sequence (annotations: the mark printed as the reference)
 *   byte  conversion flag (.CV): low nybble = type to print as,
 *         high nybble = numbering style (0 symbols, 1 upper, 2 lower, 3 numbers)
 *   ...   the note text, in document form (soft/hard returns, print controls)
 *
 * 0Eh (index item) holds the entry's text; 0Dh is a paragraph number.
 *
 * In the editor each sequence is one placeholder character (see wsfile.ts
 * "blobs"); this module turns those bytes into notes and back.
 */
import type { Line } from "./doc";
import { decodeDocument, encodeDocument, isBlobChar } from "./wsfile";

export type NoteKind = "footnote" | "endnote" | "annotation" | "comment" | "index";

export const NOTE_TYPE: Record<NoteKind, number> = { footnote: 3, endnote: 4, annotation: 5, comment: 6, index: 0x0e };
const KIND_OF = new Map<number, NoteKind>(Object.entries(NOTE_TYPE).map(([k, v]) => [v, k as NoteKind]));

/** The Notes Menu letter for each kind. */
export const NOTE_LETTER: Record<NoteKind, string> = { footnote: "F", endnote: "E", annotation: "A", comment: "C", index: "I" };

export interface Note {
  kind: NoteKind;
  /** The note's text (document lines). Index entries have one line. */
  lines: Line[];
  /** Annotation: the mark printed as its reference. */
  mark: string;
  /** Conversion flag byte from the file (kept as found). */
  conv: number;
}

export interface ParaNumber {
  kind: "paranum";
  /** Level, 1-based. */
  level: number;
  /** The level numbers stored in the file (0-based); recomputed when printing. */
  stored: number[];
  /** Format string from the file (up to 30 characters). */
  format: string;
  forward: number;
  backward: number;
}

export type Embedded = Note | ParaNumber;

function word(b: Uint8Array, i: number): number {
  return (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8);
}

/** Wrap data as a symmetrical sequence of the given type. */
export function sequence(type: number, data: number[]): Uint8Array {
  const total = 1 + 2 + 1 + data.length + 2 + 1;
  const count = total - 3;
  return Uint8Array.from([0x1d, count & 0xff, count >> 8, type, ...data, count & 0xff, count >> 8, 0x1d]);
}

function textBytes(lines: Line[]): number[] {
  const b = Array.from(encodeDocument(lines));
  if (b[b.length - 1] === 0x1a) b.pop();
  return b;
}

function textLines(bytes: Uint8Array): Line[] {
  // Nested sequences (an internal tag) are dropped from the text.
  const d = decodeDocument(Uint8Array.from([...bytes, 0x1a]));
  const lines = d.lines.map((l) => ({ ...l, text: [...l.text].filter((c) => !isBlobChar(c)).join("") }));
  if (!lines.length) lines.push({ text: "", end: "eof" });
  lines[lines.length - 1] = { ...lines[lines.length - 1], end: "eof" };
  return lines;
}

/** The note or paragraph number held in a sequence, or null for any other kind. */
export function decodeEmbedded(seq: Uint8Array): Embedded | null {
  if (seq.length < 7 || seq[0] !== 0x1d) return null;
  const type = seq[3];
  const body = seq.slice(4, seq.length - 3);
  if (type === 0x0d) {
    const stored: number[] = [];
    for (let i = 0; i < 8; i++) stored.push(word(body, 3 + i * 2));
    let fmt = "";
    for (let i = 19; i < body.length && body[i]; i++) fmt += String.fromCharCode(body[i]);
    return { kind: "paranum", forward: body[0] ?? 0, backward: body[1] ?? 0, level: Math.max(1, body[2] ?? 1), stored, format: fmt };
  }
  const kind = KIND_OF.get(type);
  if (!kind) return null;
  if (kind === "index") return { kind, lines: textLines(body), mark: "", conv: 0 };
  const tagWord = word(body, 2);
  const conv = body[4] ?? 0;
  let text = body.slice(5);
  let mark = "";
  // An internal tag (annotations: the mark) is a nested sequence inside the text.
  if (tagWord & 0x8000) {
    const at = text.indexOf(0x1d);
    if (at >= 0) {
      const n = word(text, at + 1) + 3;
      const inner = text.slice(at, at + n);
      if (kind === "annotation" && inner.length > 11) {
        // word (unused), word (unused), the mark's text, conversion byte
        mark = String.fromCharCode(...inner.slice(8, inner.length - 4)).replace(/\0+$/, "");
      }
      text = Uint8Array.from([...text.slice(0, at), ...text.slice(at + n)]);
    }
  }
  return { kind, lines: textLines(text), mark, conv };
}

/**
 * The sequence for a note. `number` is the footnote/endnote number to store
 * (WordStar renumbers when it prints, so this is informative).
 */
export function encodeNote(note: Note, number = 0): Uint8Array {
  if (note.kind === "index") return sequence(NOTE_TYPE.index, textBytes(note.lines));
  const text = textBytes(note.lines);
  const count = note.lines.length;
  if (note.kind === "annotation" && note.mark) {
    const markBytes = [...note.mark].map((c) => c.charCodeAt(0) & 0xff);
    const inner = Array.from(sequence(NOTE_TYPE.annotation, [1, 0, 0, 0, ...markBytes, 0]));
    // The tag word points at the internal sequence (from the start of the outer one).
    const offset = 4 + 5;
    return sequence(NOTE_TYPE.annotation, [count & 0xff, count >> 8, offset & 0xff, 0x80 | (offset >> 8), 0, ...inner, ...text]);
  }
  const conv = note.conv;
  return sequence(NOTE_TYPE[note.kind], [count & 0xff, count >> 8, number & 0xff, (number >> 8) & 0x7f, conv, ...text]);
}

/** The sequence for a paragraph number. */
export function encodeParaNumber(p: ParaNumber): Uint8Array {
  const data: number[] = [p.forward & 0xff, p.backward & 0xff, p.level & 0xff];
  for (let i = 0; i < 8; i++) {
    const v = p.stored[i] ?? 0;
    data.push(v & 0xff, v >> 8);
  }
  const fmt = [...p.format.slice(0, 30)].map((c) => c.charCodeAt(0) & 0xff);
  while (fmt.length < 31) fmt.push(0);
  data.push(...fmt);
  return sequence(0x0d, data);
}

export function isNote(e: Embedded | null | undefined): e is Note {
  return !!e && e.kind !== "paranum";
}

/** The note's text as one line of plain words (for tags and searching). */
export function noteText(note: Note): string {
  return note.lines
    .map((l) => l.text)
    .join(" ")
    .replace(/[\x00-\x1f-]/g, (c) => (c === "" ? " " : ""))
    .replace(/\s+/g, " ")
    .trim();
}

// ------------------------------------------------------------- numbering

/** A numbering style from .F# / .E#: numbers, letters (A, a) or symbols (*). */
export interface NoteStyle {
  style: "numbers" | "upper" | "lower" | "symbols";
  start: number;
}

export function defaultNoteStyle(): NoteStyle {
  return { style: "numbers", start: 1 };
}

/**
 * .F# / .E# value: a number (4), a letter (A, c: lettered from that
 * letter), or asterisks (*: symbols).
 */
export function parseNoteStyle(arg: string, prev: NoteStyle): NoteStyle {
  const s = arg.trim();
  if (/^\d+$/.test(s)) return { style: "numbers", start: Math.max(1, Number(s)) };
  if (/^\*+$/.test(s)) return { style: "symbols", start: s.length };
  const m = /^([A-Za-z])\1*$/.exec(s);
  if (m) {
    const upper = m[1] === m[1].toUpperCase();
    const n = (m[1].toUpperCase().charCodeAt(0) - 64) + 26 * (s.length - 1);
    return { style: upper ? "upper" : "lower", start: n };
  }
  return prev;
}

/** The reference for the n-th note (n from 1) in a style: 3, C, cc, ***. */
export function noteLabel(style: NoteStyle["style"], n: number): string {
  switch (style) {
    case "symbols":
      return "*".repeat(Math.max(1, n));
    case "upper":
    case "lower": {
      // A..Z, then AA BB .. ZZ, then AAA: the letter doubles.
      const k = Math.max(1, n);
      const ch = String.fromCharCode(65 + ((k - 1) % 26));
      const s = ch.repeat(Math.floor((k - 1) / 26) + 1);
      return style === "lower" ? s.toLowerCase() : s;
    }
    default:
      return String(n);
  }
}

/**
 * Number the notes in a document: each footnote and endnote character gets
 * its reference, following .F# and .E# lines; an annotation's reference is
 * its mark.
 */
export function numberNotes(lines: readonly Line[], notes: ReadonlyMap<string, Embedded>): Map<string, string> {
  const out = new Map<string, string>();
  let fs = defaultNoteStyle();
  let es = defaultNoteStyle();
  let fn = 0;
  let en = 0;
  for (const l of lines) {
    const t = l.text;
    if (t.startsWith(".")) {
      const m = /^\.([fe])#\s*(.*)$/i.exec(t.replace(/[]/g, " "));
      if (m) {
        if (m[1].toLowerCase() === "f") {
          fs = parseNoteStyle(m[2], fs);
          fn = 0;
        } else {
          es = parseNoteStyle(m[2], es);
          en = 0;
        }
      }
      continue;
    }
    for (const ch of t) {
      if (!isBlobChar(ch)) continue;
      const e = notes.get(ch);
      if (!isNote(e)) continue;
      if (e.kind === "footnote") out.set(ch, noteLabel(fs.style, fs.start + fn++));
      else if (e.kind === "endnote") out.set(ch, noteLabel(es.style, es.start + en++));
      else if (e.kind === "annotation") out.set(ch, e.mark);
    }
  }
  return out;
}
