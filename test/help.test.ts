import { describe, expect, it } from "vitest";
import { HELP, richWidth } from "../src/app/helptext";
import { paginate } from "../src/app/help";
import { isRepresentable } from "../src/core/cp437";

const digits = "0123456789".split("");
const REQUIRED = [
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((c) => "^" + c),
  "Del",
  "^\\",
  "^6",
  "Esc",
  "^O:N",
  ...[...digits, ..."BCDEFHIJKLMNOPQRSVWXY".split(""), '"', "'"].map((c) => "^K" + c),
  ..."BCDEFGHIJLNOPRSTWX".split("").map((c) => "^O" + c),
  ..."BSVTXDYKHMFGOCI@NALJQWER".split("").map((c) => "^P" + c),
  "^POTHER",
  ...[...digits, ..."ABCDEFGHIKLMNOPQRSTUVWXYZ?".split(""), "Del"].map((c) => "^Q" + c),
  "STATUS",
  "DOT",
  "FKEYS",
  ..."DNPMITXJLCEOYFR?".split("").map((c) => "OPEN:" + c),
  "OPEN:Esc",
];

describe("help text", () => {
  it("has an entry for every command", () => {
    const missing = REQUIRED.filter((k) => !HELP[k]);
    expect(missing).toEqual([]);
  });

  it("fits 78 columns and uses only CP437 characters", () => {
    for (const [key, lines] of Object.entries(HELP)) {
      for (const l of lines) {
        if (richWidth(l) > 78) throw new Error(`${key}: line too long (${richWidth(l)}): ${l}`);
        for (const ch of l) {
          if (ch !== "\f" && !isRepresentable(ch)) throw new Error(`${key}: character ${JSON.stringify(ch)} not in CP437`);
        }
        // Braces must pair up (highlighting).
        const opens = l.replace(/\{\{|\}\}/g, "").split("{").length - 1;
        const closes = l.replace(/\{\{|\}\}/g, "").split("}").length - 1;
        if (opens !== closes) throw new Error(`${key}: unbalanced braces: ${l}`);
      }
    }
  });

  it("keeps the menu explanations short enough to show under the menu box", () => {
    for (const k of ["^K", "^O", "^P", "^Q"]) expect(HELP[k].length).toBeLessThanOrEqual(8);
  });

  it("paginates within the screen height", () => {
    for (const rows of [19, 12, 6]) {
      for (const [key, lines] of Object.entries(HELP)) {
        const pages = paginate(lines, rows);
        for (const p of pages) if (p.length > rows) throw new Error(`${key}: page of ${p.length} > ${rows}`);
        const kept = pages.flat().filter((l) => l.trim()).length;
        expect(kept, key).toBe(lines.filter((l) => l.trim() && l !== "\f").length);
      }
    }
  });

  it("forces a new screen at \\f", () => {
    expect(paginate(["a", "\f", "b"], 10)).toEqual([["a"], ["b"]]);
  });
});
