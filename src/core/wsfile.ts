/**
 * Reading and writing WordStar document and nondocument files.
 *
 * Reference: "File Format for WordStar Release 7.0" (WordStar International,
 * 1992), which documents the formats of all releases including 3.x/4.0.
 */
import { cp437ToUnicode, CP437_GLYPH, unicodeToCp437 } from "./cp437";
import { ACTIVE_HYPHEN, Line, LineEnd, SOFT_HYPHEN, SOFT_SPACE } from "./doc";

/** First code point used for opaque WordStar 5+ "symmetrical sequences". */
export const BLOB_BASE = 0xe100;
export const BLOB_LAST = 0xf8ff;

export interface WsFileData {
  lines: Line[];
  /** Header symmetrical sequence (WordStar 5.0+ files), preserved verbatim. */
  header: Uint8Array | null;
  /** Opaque symmetrical sequences referenced by placeholder characters. */
  blobs: Map<string, Uint8Array>;
  /** Best guess of the producing version. */
  flavor: "ws4" | "ws5+" | "ascii";
}

export function isBlobChar(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c >= BLOB_BASE && c <= BLOB_LAST;
}

/**
 * Decode a WordStar document file (document mode: the high bit of each byte
 * carries formatting information and is stripped).
 */
export function decodeDocument(bytes: Uint8Array): WsFileData {
  const lines: Line[] = [];
  const blobs = new Map<string, Uint8Array>();
  let header: Uint8Array | null = null;
  let flavor: WsFileData["flavor"] = "ws4";
  let nextBlob = BLOB_BASE;
  let cur = "";
  const n = bytes.length;
  let i = 0;

  const pushLine = (end: LineEnd) => {
    lines.push({ text: cur, end });
    cur = "";
  };

  // WordStar 5.0+ header: 1Dh 7Dh 00h ... (128 bytes)
  if (n >= 3 && bytes[0] === 0x1d) {
    const len = symmetricalLength(bytes, 0);
    if (len > 0) {
      header = bytes.slice(0, len);
      flavor = "ws5+";
      i = len;
    }
  }

  while (i < n) {
    const b = bytes[i];
    if (b === 0x1a) break; // ^Z end of file
    if (b === 0x1d) {
      const len = symmetricalLength(bytes, i);
      if (len > 0 && bytes[i + 3] === 0x0b) {
        // A page-break marker WordStar 5 leaves where a page ended when the
        // file was saved (followed by CR and a high-bit LF). WordStar works the
        // pages out afresh, so it is dropped rather than kept at a stale place.
        flavor = "ws5+";
        i += len;
        continue;
      }
      if (len > 0) {
        if (nextBlob <= BLOB_LAST) {
          const ch = String.fromCharCode(nextBlob++);
          blobs.set(ch, bytes.slice(i, i + len));
          cur += ch;
        }
        flavor = "ws5+";
        i += len;
        continue;
      }
      // Malformed: skip to the next 1Dh (behaviour of the classic converter).
      let j = i + 1;
      while (j < n && bytes[j] !== 0x1d) j++;
      i = j + 1;
      continue;
    }
    if (b === 0x1b) {
      // Extended character: 1Bh xx 1Ch
      if (i + 2 < n && bytes[i + 2] === 0x1c) {
        const x = bytes[i + 1];
        cur += x < 32 ? CP437_GLYPH[x] : cp437ToUnicode(x);
        i += 3;
        continue;
      }
      i++;
      continue;
    }
    if (b === 0x1c) {
      i++;
      continue;
    }
    const low = b & 0x7f;
    if (low === 0x0d) {
      const nx = i + 1 < n ? bytes[i + 1] : -1;
      if (nx === 0x0a || nx === 0x8a) {
        // CR with a high-bit LF is still a hard return: WordStar 5 sets the
        // LF's high bit where a page ended.
        const soft = b === 0x8d;
        pushLine(soft ? "soft" : "hard");
        i += 2;
      } else {
        pushLine(b === 0x8d ? "soft" : "cr");
        i += 1;
      }
      continue;
    }
    if (low === 0x0a) {
      pushLine("lf");
      i++;
      continue;
    }
    if (b === 0xa0) {
      cur += SOFT_SPACE;
      i++;
      continue;
    }
    if (low === 0x1e) {
      cur += SOFT_HYPHEN;
      i++;
      continue;
    }
    if (low === 0x1f) {
      cur += ACTIVE_HYPHEN;
      i++;
      continue;
    }
    if (low === 0x7f) {
      i++;
      continue;
    }
    if (low < 0x20) {
      cur += String.fromCharCode(low);
      i++;
      continue;
    }
    cur += String.fromCharCode(low);
    i++;
  }
  lines.push({ text: cur, end: "eof" });
  // A file that ends with a line terminator has an empty last line; keep it,
  // exactly as WordStar shows it.
  return { lines, header, blobs, flavor };
}

/** Length of the symmetrical sequence starting at i, or 0 if malformed. */
function symmetricalLength(bytes: Uint8Array, i: number): number {
  if (i + 6 > bytes.length || bytes[i] !== 0x1d) return 0;
  const count = bytes[i + 1] | (bytes[i + 2] << 8);
  const total = count + 3;
  const endIdx = i + total - 1;
  if (endIdx >= bytes.length || bytes[endIdx] !== 0x1d) return 0;
  // Trailing count must match.
  const tail = bytes[endIdx - 2] | (bytes[endIdx - 1] << 8);
  if (tail !== count) {
    // Some writers (and the header) are lenient; accept if the end byte matches.
    return total;
  }
  return total;
}

/**
 * Decode a nondocument (ASCII) file. Bytes are taken as CP437; CR LF, bare
 * LF and bare CR all end lines.
 */
export function decodeNondocument(bytes: Uint8Array): Line[] {
  const lines: Line[] = [];
  let cur = "";
  let i = 0;
  const n = bytes.length;
  while (i < n) {
    const b = bytes[i];
    if (b === 0x1a) break;
    if (b === 0x0d) {
      lines.push({ text: cur, end: "hard" });
      cur = "";
      i += bytes[i + 1] === 0x0a ? 2 : 1;
      continue;
    }
    if (b === 0x0a) {
      lines.push({ text: cur, end: "hard" });
      cur = "";
      i++;
      continue;
    }
    if (b === 0x09) cur += "\t";
    else if (b < 0x20) cur += String.fromCharCode(b);
    else cur += cp437ToUnicode(b);
    i++;
  }
  lines.push({ text: cur, end: "eof" });
  return lines;
}

export interface EncodeOptions {
  /** Set the high bit on the last character of each word (WordStar 3.x/4.0 microjustification marks). */
  highBitWordEnds?: boolean;
  /** Pad the file to a 128-byte boundary with ^Z characters. */
  padRecords?: boolean;
  header?: Uint8Array | null;
  blobs?: Map<string, Uint8Array>;
}

/** Encode lines as a WordStar document file. */
export function encodeDocument(lines: Line[], opts: EncodeOptions = {}): Uint8Array {
  const out: number[] = [];
  if (opts.header) for (const b of opts.header) out.push(b);
  for (const line of lines) {
    const start = out.length;
    const isDot = line.text.startsWith(".");
    for (const ch of line.text) {
      if (ch === SOFT_SPACE) {
        out.push(0xa0);
        continue;
      }
      const c = ch.charCodeAt(0);
      if (c >= BLOB_BASE && c <= BLOB_LAST) {
        const blob = opts.blobs?.get(ch);
        if (blob) for (const b of blob) out.push(b);
        continue;
      }
      if (c < 0x20) {
        out.push(c);
        continue;
      }
      if (c >= 0x20 && c < 0x7f) {
        out.push(c);
        continue;
      }
      const cp = unicodeToCp437(ch);
      if (cp < 0) {
        out.push(0x3f);
        continue;
      }
      out.push(0x1b, cp, 0x1c);
    }
    if (opts.highBitWordEnds && !isDot) markWordEnds(out, start);
    switch (line.end) {
      case "hard":
        out.push(0x0d, 0x0a);
        break;
      case "soft":
        out.push(0x8d, 0x0a);
        break;
      case "cr":
        out.push(0x0d);
        break;
      case "lf":
        out.push(0x0a);
        break;
      default:
        break;
    }
  }
  out.push(0x1a);
  if (opts.padRecords) while (out.length % 128 !== 0) out.push(0x1a);
  return Uint8Array.from(out);
}

/** Sets bit 7 on the final byte of each run of printable non-blank ASCII. */
function markWordEnds(out: number[], start: number) {
  let i = start;
  while (i < out.length) {
    const b = out[i];
    if (b === 0x1b && out[i + 2] === 0x1c) {
      i += 3;
      continue;
    }
    if (b > 0x20 && b < 0x7f) {
      let j = i;
      while (j + 1 < out.length && out[j + 1] > 0x20 && out[j + 1] < 0x7f) j++;
      out[j] |= 0x80;
      i = j + 1;
      continue;
    }
    i++;
  }
}

/** Encode lines as a nondocument (plain CP437 text, CR LF line ends). */
export function encodeNondocument(lines: Line[], eofMark = false): Uint8Array {
  const out: number[] = [];
  for (const line of lines) {
    for (const ch of line.text) {
      if (ch === SOFT_SPACE) {
        out.push(0x20);
        continue;
      }
      const c = ch.charCodeAt(0);
      if (c >= BLOB_BASE && c <= BLOB_LAST) continue;
      if (c < 0x20) {
        out.push(c);
        continue;
      }
      if (c < 0x7f) {
        out.push(c);
        continue;
      }
      const cp = unicodeToCp437(ch);
      out.push(cp < 0 ? 0x3f : cp);
    }
    if (line.end === "cr") out.push(0x0d);
    else if (line.end === "lf") out.push(0x0a);
    else if (line.end !== "eof") out.push(0x0d, 0x0a);
  }
  if (eofMark) out.push(0x1a);
  return Uint8Array.from(out);
}

/**
 * Heuristically decide whether bytes are a WordStar document (vs plain
 * text). Used for files with no or unknown extension.
 */
export function looksLikeWordStar(bytes: Uint8Array): boolean {
  if (bytes.length >= 3 && bytes[0] === 0x1d && bytes[1] === 0x7d && bytes[2] === 0x00) return true;
  let soft = 0,
    high = 0,
    ctl = 0,
    printable = 0;
  const n = Math.min(bytes.length, 65536);
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (b === 0x8d && bytes[i + 1] === 0x0a) soft++;
    else if (b === 0x1b && bytes[i + 2] === 0x1c) soft++;
    else if (b === 0xa0) soft++;
    else if (b === 0x1d && symmetricalLength(bytes, i) > 0) soft++; // a WordStar 5 sequence (note, font...)
    else if (b >= 0xa1 && b <= 0xfe) high++;
    else if (b === 0x02 || b === 0x13 || b === 0x19 || b === 0x14 || b === 0x16 || b === 0x18 || b === 0x0f) ctl++;
    else if (b >= 0x20 && b < 0x7f) printable++;
  }
  if (soft > 0 || ctl > 0) return true;
  // WordStar 3/4 sets the high bit on the last letter of words: lots of
  // isolated high-bit bytes that are not valid UTF-8 sequences.
  if (high > 0 && !isValidUtf8(bytes.subarray(0, n))) return high > printable / 50;
  return false;
}

export function isValidUtf8(bytes: Uint8Array): boolean {
  let i = 0;
  let multibyte = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b < 0x80) {
      i++;
      continue;
    }
    let need = 0;
    if (b >= 0xc2 && b <= 0xdf) need = 1;
    else if (b >= 0xe0 && b <= 0xef) need = 2;
    else if (b >= 0xf0 && b <= 0xf4) need = 3;
    else return false;
    if (i + need > bytes.length - 1) return true; // sequence truncated by the sample window
    for (let k = 1; k <= need; k++) if ((bytes[i + k] & 0xc0) !== 0x80) return false;
    multibyte++;
    i += need + 1;
  }
  return true;
}
