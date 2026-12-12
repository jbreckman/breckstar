/**
 * Shared types for the print formatter (print, merge print, index, table of
 * contents). The formatter turns document lines into physical printed pages;
 * renderers turn pages into HTML (for the system print dialog / PDF) or plain
 * text (ASCII driver, print to file).
 */
import type { Line } from "../core/doc";

/** One printed character cell. attr uses the A_* bits from core/measure.ts (bold, underline, ...). */
export interface PCell {
  ch: string;
  attr: number;
}

export interface PLine {
  cells: PCell[];
  /**
   * True if this line ends with a carriage return but no line feed (^P Enter):
   * the next line prints over it.
   */
  overprint?: boolean;
}

export interface PPage {
  /** Page number as printed (.PN etc.). */
  number: number;
  /** Physical lines from the top edge of the paper (length = page length, e.g. 66), unless ended by a form feed. */
  lines: PLine[];
  /** Ended early by ^PL (form feed). */
  formFeed?: boolean;
  /** Line height (1/48 inch) per physical line, if not the default 8. */
  lineHeight?: number;
}

/** Which pages to print, from the "Starting page?" / "Ending page?" answers. */
export interface PageSelection {
  /** Inclusive ranges; an empty list means all pages. */
  ranges: Array<[number, number]>;
  /** Only even or only odd pages. */
  parity?: "even" | "odd";
}

export interface PrintOptions {
  copies: number;
  pauseBetweenPages: boolean;
  formFeeds: boolean;
  pages: PageSelection;
  /** Print as a nondocument: dot commands print as text, no pagination formatting. */
  nondocument: boolean;
  /** Merge print (M): process .DF/.RV/.AV/.SV/.MA/.IF... and &variables&. */
  merge: boolean;
}

/** Services the formatter needs from the program while printing. */
export interface PrintEnv {
  /** Read a file for .FI / .DF, decoded as a document (dot commands active). null if missing. */
  readDocument(name: string): Promise<Line[] | null>;
  /** Read a merge data file (nondocument text lines). null if missing. */
  readData(name: string): Promise<string[] | null>;
  /** .AV: ask the user for a value. Resolve null if the user cancels printing. */
  ask(prompt: string): Promise<string | null>;
  /** .DM shows a message; .CS clears the Printing screen first (clear = true). */
  message(text: string, clear: boolean): void;
  /** Printing is cancelled (^U at the Printing screen). */
  isCancelled(): boolean;
  /** Current date/time (for &@& and &!&). */
  now(): Date;
}
