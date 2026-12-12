/**
 * Bitmap fonts: the real IBM PC character ROM shapes (from "The Ultimate
 * Oldschool PC Font Pack" by VileR, CC BY-SA 4.0). Each glyph is a list of
 * row bit masks; the most significant of `w` bits is the leftmost pixel.
 */
import glyphData from "./glyphs.json";

export interface BitmapFont {
  id: string;
  name: string;
  w: number;
  h: number;
  glyphs: number[][];
}

const data = glyphData as Record<string, { w: number; h: number; glyphs: number[][] }>;

const NAMES: Record<string, string> = {
  vga9x16: "VGA 9x16",
  vga8x16: "VGA 8x16",
  mda9x14: "MDA 9x14",
  ega8x14: "EGA 8x14",
  cga8x8: "CGA 8x8",
};

export const FONTS: BitmapFont[] = Object.keys(NAMES)
  .filter((id) => data[id])
  .map((id) => ({ id, name: NAMES[id], ...data[id] }));

export function fontById(id: string): BitmapFont {
  return FONTS.find((f) => f.id === id) ?? FONTS[0];
}
