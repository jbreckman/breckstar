/**
 * Code page 437 <-> Unicode mapping.
 *
 * WordStar documents store printable characters as 7-bit ASCII, and the IBM
 * PC "extended" characters (80h-FFh) as the 3-byte sequence 1Bh xx 1Ch.
 * The screen renderer draws glyphs by CP437 code.
 */

const LOW_GLYPHS = "\u0000☺☻♥♦♣♠•◘○◙♂♀♪♫☼►◄↕‼¶§▬↨↑↓→←∟↔▲▼";
const HIGH =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»" +
  "░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀" +
  "αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ";

/** Unicode character for a CP437 code used as a *glyph* (0-31 are pictures). */
export const CP437_GLYPH: string[] = [];
for (let i = 0; i < 256; i++) {
  if (i < 32) CP437_GLYPH.push(LOW_GLYPHS[i] ?? " ");
  else if (i < 127) CP437_GLYPH.push(String.fromCharCode(i));
  else if (i === 127) CP437_GLYPH.push("⌂");
  else CP437_GLYPH.push(HIGH[i - 128]);
}

const UNI_TO_CP = new Map<string, number>();
for (let i = 255; i >= 1; i--) UNI_TO_CP.set(CP437_GLYPH[i], i);
// Prefer the real ASCII codes for ASCII.
for (let i = 32; i < 127; i++) UNI_TO_CP.set(String.fromCharCode(i), i);
// Some equivalents that appear in imported text.
UNI_TO_CP.set("µ", 0xe6); // micro sign
UNI_TO_CP.set("β", 0xe1); // beta -> sharp s glyph
UNI_TO_CP.set("∑", 0xe4);
UNI_TO_CP.set("Ω", 0xea);
UNI_TO_CP.set("ø", 0xed);
UNI_TO_CP.set("∅", 0xed);
UNI_TO_CP.set("ε", 0xee);
UNI_TO_CP.set("∈", 0xee);
UNI_TO_CP.set(" ", 0xff);

/**
 * CP437 code for a Unicode character, or -1 if it has no representation.
 * Control characters (< 32) map to themselves.
 */
export function unicodeToCp437(ch: string): number {
  const c = ch.charCodeAt(0);
  if (c < 32) return c;
  const v = UNI_TO_CP.get(ch);
  return v === undefined ? -1 : v;
}

/** Unicode for a printable CP437 code (32..255). */
export function cp437ToUnicode(code: number): string {
  if (code < 32) return String.fromCharCode(code);
  return CP437_GLYPH[code & 0xff];
}

/** True if the character can be stored in a WordStar document. */
export function isRepresentable(ch: string): boolean {
  return unicodeToCp437(ch) >= 0;
}

/** Glyph index used by the renderer for a Unicode character ("?" if unknown). */
export function glyphIndex(ch: string): number {
  const c = ch.charCodeAt(0);
  if (c >= 32 && c < 127) return c;
  const v = UNI_TO_CP.get(ch);
  return v === undefined ? 0x3f : v;
}
