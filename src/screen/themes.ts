/**
 * Colour themes. Each theme maps the display flags of a cell to foreground
 * and background colours (and whether to draw an underline), the way a PC
 * text-mode attribute byte would.
 */
import {
  F_ALT,
  F_BLOCK,
  F_BORDER,
  F_BRIGHT,
  F_CONTROL,
  F_DIM,
  F_FLAG,
  F_MARKER,
  F_REVERSE,
  F_TITLE,
  F_UNDER,
} from "./framebuffer";

export interface CellStyle {
  fg: string;
  bg: string;
  underline: boolean;
}

export interface Theme {
  id: string;
  name: string;
  /** Screen border / page background around the text area. */
  border: string;
  cursor: string;
  style(flags: number): CellStyle;
}

interface MonoPalette {
  bg: string;
  normal: string;
  bright: string;
  dim: string;
}

/** Monochrome display: intensity, reverse video and underline only (IBM MDA style). */
function mono(id: string, name: string, p: MonoPalette): Theme {
  return {
    id,
    name,
    border: p.bg,
    cursor: p.bright,
    style(f) {
      let fg = p.normal;
      let bg = p.bg;
      let underline = false;
      if (f & (F_BRIGHT | F_ALT | F_MARKER | F_TITLE)) fg = p.bright;
      if (f & F_UNDER) underline = true;
      if (f & F_DIM) fg = p.dim;
      if (f & F_CONTROL) fg = p.bright;
      if (f & F_REVERSE) {
        bg = p.normal;
        fg = p.bg;
        underline = false;
      }
      if (f & F_BLOCK) {
        // Marked block: reverse video (bright text stays distinguishable by underline only).
        bg = f & F_BRIGHT ? p.bright : p.normal;
        fg = p.bg;
      }
      if (f & F_MARKER && !(f & F_BLOCK)) {
        bg = p.normal;
        fg = p.bg;
      }
      return { fg, bg, underline };
    },
  };
}

interface ColorPalette {
  bg: string;
  text: string;
  bright: string;
  under: string;
  alt: string;
  control: string;
  blockFg: string;
  blockBg: string;
  statusFg: string;
  statusBg: string;
  border: string;
  menuKey: string;
  title: string;
  dim: string;
  flag: string;
  marker: string;
  markerBg: string;
}

/** Colour display: attributes become colours, as WordStar does on a colour monitor. */
function color(id: string, name: string, p: ColorPalette, underlineToo = false): Theme {
  return {
    id,
    name,
    border: p.bg,
    cursor: p.bright,
    style(f) {
      let fg = p.text;
      let bg = p.bg;
      let underline = false;
      if (f & F_ALT) fg = p.alt;
      if (f & F_UNDER) {
        fg = p.under;
        underline = underlineToo;
      }
      if (f & F_BRIGHT) fg = f & F_UNDER ? p.bright : p.bright;
      if (f & F_BORDER) fg = p.border;
      if (f & F_TITLE) fg = p.title;
      if (f & F_DIM) fg = p.dim;
      if (f & F_FLAG) fg = p.flag;
      if (f & F_CONTROL) fg = p.control;
      if (f & F_REVERSE) {
        fg = p.statusFg;
        bg = p.statusBg;
        underline = false;
      }
      if (f & F_BLOCK) {
        fg = p.blockFg;
        bg = p.blockBg;
      }
      if (f & F_MARKER) {
        fg = p.marker;
        bg = p.markerBg;
      }
      return { fg, bg, underline };
    },
  };
}

// The 16 CGA colours.
const C = {
  black: "#000000",
  blue: "#0000AA",
  green: "#00AA00",
  cyan: "#00AAAA",
  red: "#AA0000",
  magenta: "#AA00AA",
  brown: "#AA5500",
  gray: "#AAAAAA",
  dgray: "#555555",
  lblue: "#5555FF",
  lgreen: "#55FF55",
  lcyan: "#55FFFF",
  lred: "#FF5555",
  lmagenta: "#FF55FF",
  yellow: "#FFFF55",
  white: "#FFFFFF",
};

export const THEMES: Theme[] = [
  mono("mono", "Monochrome (white)", { bg: "#000000", normal: "#AAAAAA", bright: "#FFFFFF", dim: "#6E6E6E" }),
  mono("green", "Green phosphor", { bg: "#020F05", normal: "#2DBA57", bright: "#8CFFAE", dim: "#1D7A39" }),
  mono("amber", "Amber phosphor", { bg: "#120900", normal: "#D98E04", bright: "#FFC94A", dim: "#8A5A02" }),
  color("cga", "Color (black)", {
    bg: C.black,
    text: C.gray,
    bright: C.white,
    under: C.lblue,
    alt: C.lcyan,
    control: C.lred,
    blockFg: C.black,
    blockBg: C.cyan,
    statusFg: C.black,
    statusBg: C.gray,
    border: C.gray,
    menuKey: C.white,
    title: C.white,
    dim: C.dgray,
    flag: C.gray,
    marker: C.black,
    markerBg: C.brown,
  }),
  color("blue", "Color (blue)", {
    bg: C.blue,
    text: C.gray,
    bright: C.white,
    under: C.lcyan,
    alt: C.lgreen,
    control: C.yellow,
    blockFg: C.blue,
    blockBg: C.gray,
    statusFg: C.blue,
    statusBg: C.cyan,
    border: C.lcyan,
    menuKey: C.white,
    title: C.yellow,
    dim: C.lblue,
    flag: C.lcyan,
    marker: C.black,
    markerBg: C.cyan,
  }),
  color(
    "paper",
    "Paper (white)",
    {
      bg: "#F4F1E8",
      text: "#1C1C1C",
      bright: "#000000",
      under: "#1C1C1C",
      alt: "#3A3AA0",
      control: "#A02020",
      blockFg: "#F4F1E8",
      blockBg: "#3A3A3A",
      statusFg: "#F4F1E8",
      statusBg: "#1C1C1C",
      border: "#1C1C1C",
      menuKey: "#000000",
      title: "#000000",
      dim: "#9A968C",
      flag: "#5A5A5A",
      marker: "#F4F1E8",
      markerBg: "#A05A00",
    },
    true,
  ),
];

export function themeById(id: string): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}
