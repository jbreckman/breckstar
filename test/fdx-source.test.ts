/**
 * Final Draft files opened, edited in WordStar and saved: the file must come
 * back unchanged except for what was edited. The fixture is a made-up script
 * shaped like a real Final Draft 10+ file (acts, scene properties, run
 * attributes, AllCaps, smart quotes, a dual dialogue, title page, element
 * settings, revisions).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Line } from "../src/core/doc";
import { type FdxSource, parseFdxSource, reloadFdx } from "../src/formats/fdx-source";
import { loadDocument, saveDocument } from "../src/formats/io";
import { wsParagraphs } from "../src/formats/merge";
import { parseXml } from "../src/formats/xml";

const XML = readFileSync(new URL("./fixtures/sample.fdx", import.meta.url), "utf8");
const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

async function open(xml = XML) {
  const L = await loadDocument(enc(xml), "SAMPLE.FDX");
  return { lines: L.lines, fdx: L.fdx ?? null };
}

async function save(lines: Line[], fdx: FdxSource | null) {
  return dec(await saveDocument(lines, "fdx", { header: null, blobs: new Map(), highBitWordEnds: false, title: "SAMPLE", fdx }));
}

/** Change the first line containing `find`. */
function edit(lines: Line[], find: string, f: (t: string) => string): Line[] {
  const i = lines.findIndex((l) => l.text.includes(find));
  expect(i, `line with ${find}`).toBeGreaterThanOrEqual(0);
  return lines.map((l, k) => (k === i ? { ...l, text: f(l.text) } : { ...l }));
}

function insertAfter(lines: Line[], find: string, add: Line[]): Line[] {
  const i = lines.findIndex((l) => l.text.includes(find));
  expect(i).toBeGreaterThanOrEqual(0);
  return [...lines.slice(0, i + 1), ...add, ...lines.slice(i + 1)];
}

/** The lines that differ between two files (common start and end removed). */
function changes(a: string, b: string) {
  const x = a.split("\n");
  const y = b.split("\n");
  let p = 0;
  while (p < x.length && p < y.length && x[p] === y[p]) p++;
  let s = 0;
  while (s < x.length - p && s < y.length - p && x[x.length - 1 - s] === y[y.length - 1 - s]) s++;
  return { removed: x.slice(p, x.length - s), added: y.slice(p, y.length - s) };
}

const visible = (t: string) => t.replace(/\ue0a0/g, " ");

describe("Final Draft files edited in place", () => {
  it("parses the file's structure", () => {
    const src = parseFdxSource(XML)!;
    expect(src).not.toBeNull();
    expect(src.leaves.map((l) => l.type)).toEqual([
      "New Act", "Scene Heading", "Action", "Action", "Action", "Character", "Parenthetical", "Dialogue", "Character", "Dialogue",
      "Character", "Dialogue", "Character", "Dialogue", "Transition", "End of Act", "New Act", "Scene Heading", "Action",
    ]);
    expect(src.leaves.filter((l) => l.dual).length).toBe(4);
    expect(src.leaves.filter((l) => !l.visible).length).toBe(1);
    expect(src.elements.get("New Act")).toEqual({ allCaps: true, align: "center", startsNewPage: true });
  });

  it("shows the script as the converter's WordStar files were typed: flush left, no dot commands", async () => {
    const { lines } = await open();
    expect(lines.map((l) => l.text.replace(/[\x02\x13]/g, ""))).toEqual([
      "COLD OPEN",
      "",
      "EXT. LIGHTHOUSE ON THE BLUFF - NIGHT",
      "",
      "Rain lashes the lamp room. A gull shelters under the rail & ",
      "refuses to move.",
      "",
      "The beam goes dark. Somewhere below, a door bangs.",
      "",
      "VERA QUILL",
      "(to the gull)",
      '"Don\'t look at me like that--I didn\'t break it."',
      "",
      "OTTO BRANE",
      "Then who did?",
      "",
      "VERA QUILL",
      "Not me.",
      "",
      "OTTO BRANE",
      "Not me either.",
      "",
      "CUT TO:",
      "",
      "END OF COLD OPEN",
      "",
      "ACT ONE",
      "",
      "INT. LAMP ROOM - CONTINUOUS",
      "",
      "Vera climbs the last step, lantern raised.",
      "",
    ]);
    // One paragraph per element: wrapped with soft returns, ragged (no soft spaces), at WordStar's margins.
    expect(lines.filter((l) => l.end === "soft")).toHaveLength(1);
    expect(lines.every((l) => !//.test(l.text) && l.text.length <= 65)).toBe(true);
    expect(lines.find((l) => l.text.includes("OTTO BRANE"))?.text).toBe("\x02OTTO BRANE\x02"); // the run's Bold+AllCaps
    expect(lines.find((l) => l.text.includes("The beam"))?.text).toContain("\x02The beam goes dark.\x02");
  });

  it("saves an unedited file byte for byte", async () => {
    const { lines, fdx } = await open();
    expect(await save(lines, fdx)).toBe(XML);
  });

  it("changes only the edited text, keeping smart quotes and dashes around it", async () => {
    const { lines, fdx } = await open();
    const out = await save(edit(lines, "didn't break", (t) => t.replace("break", "fix")), fdx);
    expect(changes(XML, out)).toEqual({
      removed: ["      <Text>“Don’t look at me like that—I didn’t break it.”</Text>"],
      added: ["      <Text>“Don’t look at me like that—I didn’t fix it.”</Text>"],
    });
  });

  it("splits runs for new bold text and keeps every other attribute", async () => {
    const { lines, fdx } = await open();
    const out = await save(edit(lines, "A gull", (t) => t.replace("gull", "\x02gull\x02")), fdx);
    expect(changes(XML, out).added).toEqual([
      "      <Text>Rain lashes the lamp room. A </Text>",
      '      <Text Style="Bold">gull</Text>',
      "      <Text> shelters under the rail &amp; refuses to move.</Text>",
    ]);
  });

  it("removes bold from a run without touching its font, size or revision", async () => {
    const { lines, fdx } = await open();
    const out = await save(edit(lines, "The beam", (t) => t.replace(/\x02/g, "")), fdx);
    expect(changes(XML, out)).toEqual({
      removed: ['      <Text AdornmentStyle="0" Background="#FFFFFFFFFFFF" Color="#000000000000" Font="Courier Final Draft" RevisionID="0" Size="12" Style="Bold">The beam goes dark.</Text>'],
      added: ['      <Text AdornmentStyle="0" Background="#FFFFFFFFFFFF" Color="#000000000000" Font="Courier Final Draft" RevisionID="0" Size="12" Style="">The beam goes dark.</Text>'],
    });
  });

  it("keeps the stored case of AllCaps text and follows it for new letters", async () => {
    const { lines, fdx } = await open();
    const out = await save(edit(lines, "OTTO BRANE", (t) => t.replace("OTTO BRANE", "OTTO BRANES")), fdx);
    expect(changes(XML, out).added).toEqual([
      '      <Text AdornmentStyle="0" Background="#FFFFFFFFFFFF" Color="#000000000000" Font="Courier Final Draft" RevisionID="2" Size="12" Style="Bold+AllCaps">otto branes</Text>',
    ]);
  });

  it("keeps an act's type when its text changes", async () => {
    const { lines, fdx } = await open();
    const out = await save(edit(lines, "COLD OPEN", (t) => t.replace("COLD OPEN", "COLD OPENING")), fdx);
    expect(changes(XML, out)).toEqual({ removed: ["      <Text>Cold open</Text>"], added: ["      <Text>Cold opening</Text>"] });
  });

  it("gives new paragraphs the type of their margins or their text", async () => {
    const { lines, fdx } = await open();
    const said = lines.find((l) => l.text.includes("Then who did?"))!;
    let l2 = insertAfter(lines, "Then who did?", [{ text: said.text.replace("Then who did?", "And why now?"), end: "hard" }]);
    l2 = insertAfter(l2, "INT. LAMP ROOM", [{ text: "", end: "hard" }, { text: "Thunder. The stairs creak.", end: "hard" }]);
    l2 = insertAfter(l2, "lantern raised.", [{ text: "", end: "hard" }, { text: "INT. CELLAR - LATER", end: "hard" }]);
    const out = await save(l2, fdx);
    expect(out).toContain('<Text>Then who did?</Text>\n    </Paragraph>\n    <Paragraph Type="Dialogue">\n      <Text>And why now?</Text>\n    </Paragraph>');
    expect(out).toContain('<Paragraph Type="Action">\n      <Text>Thunder. The stairs creak.</Text>');
    expect(out).toContain('<Paragraph Type="Scene Heading">\n      <Text>INT. CELLAR - LATER</Text>');
    // Nothing else moved.
    expect(out.replace(/\n    <Paragraph Type="[^"]+">\n      <Text>(And why now\?|Thunder\. The stairs creak\.|INT\. CELLAR - LATER)<\/Text>\n    <\/Paragraph>/g, "")).toBe(XML);
  });

  it("gives new paragraphs the attributes their type usually has in the script", async () => {
    const xml = XML.replace(/<Text>/g, '<Text Font="Courier Prime" Size="12">').replace('<Paragraph Number="2" Type="Scene Heading">', '<Paragraph Number="2" Type="Scene Heading" Color="#FF0000">');
    const { lines, fdx } = await open(xml);
    let l2 = insertAfter(lines, "INT. LAMP ROOM", [{ text: "", end: "hard" }, { text: "Thunder. The \x02stairs\x02 creak.", end: "hard" }]);
    l2 = insertAfter(l2, "lantern raised.", [{ text: "", end: "hard" }, { text: "INT. CELLAR - LATER", end: "hard" }]);
    const out = await save(l2, fdx);
    expect(out).toContain(
      '<Paragraph Type="Action">\n      <Text Font="Courier Prime" Size="12">Thunder. The </Text>\n      <Text Font="Courier Prime" Size="12" Style="Bold">stairs</Text>\n      <Text Font="Courier Prime" Size="12"> creak.</Text>',
    );
    // The most common heading tag, without a scene number (Final Draft numbers scenes itself).
    expect(out).toMatch(/<Paragraph Type="Scene Heading"( Color="#FF0000")?>\n      <Text Font="Courier Prime" Size="12">INT\. CELLAR - LATER<\/Text>/);
  });

  it("deletes paragraphs and nothing else", async () => {
    const { lines, fdx } = await open();
    const i = lines.findIndex((l) => l.text.startsWith("Rain lashes"));
    const out = await save([...lines.slice(0, i), ...lines.slice(i + 3)], fdx);
    expect(out).toBe(XML.replace('\n    <Paragraph Type="Action">\n      <Text>Rain lashes the lamp room. A gull shelters under the rail &amp; refuses to move.</Text>\n    </Paragraph>', ""));
  });

  it("writes a dual dialogue back whole, or as separate paragraphs once edited", async () => {
    const { lines, fdx } = await open();
    expect(await save(edit(lines, "Then who", (t) => t.replace("who", "who on earth")), fdx)).toContain("<DualDialogue>");
    const i = lines.findIndex((l) => visible(l.text).trim() === "Not me.");
    const out = await save(lines.map((l, k) => (k === i ? { ...l, text: l.text.replace("Not me.", "Not I.") } : l)), fdx);
    expect(out).not.toContain("<DualDialogue>");
    expect(out).toContain("<Text>Not I.</Text>");
    expect(out).toContain("<Text>Not me either.</Text>");
    expect(out.match(/<Text>VERA QUILL<\/Text>/g)).toHaveLength(2);
  });

  it("keeps Final Draft's page breaks, and turns a WordStar .PA into one", async () => {
    const { lines, fdx } = await open();
    const v = lines.findIndex((l) => l.text.startsWith("Vera climbs"));
    const out = await save([...lines.slice(0, v), { text: ".PA", end: "hard" }, ...lines.slice(v)], fdx);
    expect(changes(XML, out)).toEqual({
      removed: ['    <Paragraph Type="Action">'],
      added: ['    <Paragraph Type="Action" StartsNewPage="Yes">'],
    });
  });

  it("follows the converter's conventions when the structure changes", async () => {
    const { lines, fdx } = await open();
    // A blank line between a cue and its line: the line stands alone (action), the cue is a capitals line before a blank (a heading).
    const i = lines.findIndex((l) => l.text.startsWith("Then who did?"));
    let out = await save([...lines.slice(0, i), { text: "", end: "hard" }, ...lines.slice(i)], fdx);
    expect(out).toMatch(/<Paragraph Type="Action">\s*<Text>Then who did\?<\/Text>/);
    expect(out).toMatch(/<Paragraph Type="Scene Heading">\s*<Text[^>]*>otto brane<\/Text>/);
    // An action line put right under a cue becomes dialogue.
    const v = lines.findIndex((l) => l.text.startsWith("Vera climbs"));
    out = await save([...lines.slice(0, v), { text: "VERA QUILL", end: "hard" }, ...lines.slice(v)], fdx);
    expect(out).toMatch(/<Paragraph Type="Character">\s*<Text>VERA QUILL<\/Text>\s*<\/Paragraph>\s*<Paragraph Type="Dialogue">\s*<Text>Vera climbs the last step, lantern raised\.<\/Text>/);
  });

  it("keeps the title page, settings, SmartType, revisions and window state", async () => {
    const { lines, fdx } = await open();
    const out = await save(edit(lines, "Then who", (t) => t.toUpperCase()), fdx);
    const tail = XML.slice(XML.indexOf("</Content>"));
    expect(out.slice(out.indexOf("</Content>"))).toBe(tail);
    expect(out.startsWith(XML.slice(0, XML.indexOf("<Paragraph")))).toBe(true);
  });

  it("can save again after saving (the saved file becomes the original)", async () => {
    const { lines, fdx } = await open();
    const l1 = edit(lines, "Then who", (t) => t.replace("Then", "So"));
    const out1 = await save(l1, fdx);
    const src2 = reloadFdx(enc(out1), l1);
    const l2 = edit(l1, "lantern", (t) => t.replace("lantern", "torch"));
    const out2 = await save(l2, src2);
    expect(changes(out1, out2)).toEqual({
      removed: ["      <Text>Vera climbs the last step, lantern raised.</Text>"],
      added: ["      <Text>Vera climbs the last step, torch raised.</Text>"],
    });
    expect(out2).toContain("<Text>So who did?</Text>");
  });

  it("opens a saved file to the same WordStar text", async () => {
    const { lines, fdx } = await open();
    const l1 = edit(lines, "lantern", (t) => t.replace("lantern", "\x13lantern\x13"));
    const again = await open(await save(l1, fdx));
    expect(again.lines.map((l) => l.text)).toEqual(l1.map((l) => l.text));
  });

  it("without the original (a WordStar file saved as .FDX) uses the standard template", async () => {
    const lines: Line[] = [
      { text: "INT. ATTIC - DAY", end: "hard" },
      { text: "", end: "hard" },
      { text: "Dust everywhere.", end: "hard" },
      { text: "", end: "eof" },
    ];
    const out = await save(lines, null);
    expect(out).toContain('<Paragraph Type="Scene Heading">');
    expect(out).toContain("<ElementSettings");
  });

  it("does not choke on files that are not Final Draft", async () => {
    expect(parseFdxSource("not xml at all")).toBeNull();
    const { lines, fdx } = await open("<NotFinalDraft/>");
    expect(fdx).toBeNull();
    expect(lines.length).toBeGreaterThan(0);
  });

  describe("moving a block (^KB ^KK ^KV)", () => {
    /** Move lines [from, to) to just before line `at` (an index in the original lines), as ^KV does. */
    function move(lines: Line[], from: number, to: number, at: number): Line[] {
      const block = lines.slice(from, to);
      const rest = [...lines.slice(0, from), ...lines.slice(to)];
      const k = at > from ? at - block.length : at;
      return [...rest.slice(0, k), ...block, ...rest.slice(k)];
    }
    const find = (lines: Line[], s: string) => lines.findIndex((l) => visible(l.text).includes(s));
    /** The script's top-level elements, as raw XML, in order. */
    const paragraphsOf = (xml: string) => parseFdxSource(xml)!.items.map((i) => i.raw);

    it("moves a whole scene, keeping its paragraphs byte for byte", async () => {
      const { lines, fdx } = await open();
      // The first scene (heading and two actions, with the blank line after it) to the end of the script.
      const from = find(lines, "EXT. LIGHTHOUSE");
      const to = find(lines, "The beam") + 2;
      const moved = move(lines, from, to, lines.length - 1);
      const out = await save([...moved.slice(0, -1), { text: "", end: "hard" }, ...moved.slice(-1)], fdx);
      expect(parseFdxSource(out)).not.toBeNull();
      // Every original paragraph is still there exactly once, unchanged; only the order differs.
      expect(paragraphsOf(out).sort()).toEqual(paragraphsOf(XML).sort());
      // The scene heading kept its number and scene properties, and now follows the last action.
      const heading = paragraphsOf(XML).find((p) => p.includes("EXT. LIGHTHOUSE"))!;
      expect(heading).toContain("<SceneProperties");
      expect(out.indexOf(heading)).toBeGreaterThan(out.indexOf("Vera climbs the last step"));
      // Reopened, it reads as the moved text.
      const again = await open(out);
      const text = (ls: Line[]) => ls.map((l) => visible(l.text).trim()).filter((t) => t && !t.startsWith("."));
      expect(text(again.lines)).toEqual(text(moved));
    });

    it("moves an exchange to another place", async () => {
      const { lines, fdx } = await open();
      // The blank line, OTTO's cue and "Then who did?", to just after the transition.
      const from = find(lines, "OTTO BRANE") - 1;
      const to = find(lines, "Then who did?") + 1;
      const at = find(lines, "CUT TO:") + 1;
      const out = await save(move(lines, from, to, at), fdx);
      expect(parseFdxSource(out)).not.toBeNull();
      expect(paragraphsOf(out).sort()).toEqual(paragraphsOf(XML).sort());
      const types = parseFdxSource(out)!.leaves.filter((l) => l.visible).map((l) => l.type);
      const cut = types.indexOf("Transition");
      expect(types.slice(cut, cut + 3)).toEqual(["Transition", "Character", "Dialogue"]);
      expect(out.indexOf("Then who did?")).toBeGreaterThan(out.indexOf("CUT TO:"));
    });

    it("keeps a moved dual dialogue together", async () => {
      const { lines, fdx } = await open();
      // Both sides of the dual dialogue (with the blank line before it), to just after the first scene.
      const from = find(lines, "Not me.") - 2;
      const to = find(lines, "Not me either.") + 1;
      const at = find(lines, "The beam") + 1;
      const out = await save(move(lines, from, to, at), fdx);
      expect(out.match(/<DualDialogue>/g)).toHaveLength(1);
      expect(paragraphsOf(out).sort()).toEqual(paragraphsOf(XML).sort());
      expect(out.indexOf("<DualDialogue>")).toBeLessThan(out.indexOf("VERA QUILL"));
    });

    it("any block moved anywhere saves a valid file that reopens to the same text", async () => {
      const { lines, fdx } = await open();
      let seed = 7;
      const rnd = (n: number) => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed % n;
      };
      const texts = (ls: Line[]) =>
        wsParagraphs(ls).paragraphs.map((p) => p.runs.map((r) => r.text).join("").toUpperCase()).filter((t) => t.trim());
      const last = lines.length - 1; // the end-of-file line stays last
      for (let n = 0; n < 300; n++) {
        const from = rnd(last);
        const to = from + 1 + rnd(Math.min(20, last - from));
        let at = rnd(last + 1);
        if (at > from && at < to) at = to;
        const moved = move(lines, from, to, at);
        const out = await save(moved, fdx);
        expect(parseFdxSource(out), `move ${from}-${to} to ${at}`).not.toBeNull();
        expect(parseXml(out)?.name).toBe("FinalDraft");
        const again = await open(out);
        expect(texts(again.lines), `move ${from}-${to} to ${at}`).toEqual(texts(moved));
        // The tail of the file (title page, settings ...) is untouched.
        expect(out.slice(out.indexOf("</Content>"))).toBe(XML.slice(XML.indexOf("</Content>")));
      }
    });

    it("moves a block and edits it: edited paragraphs are new there, the rest unchanged", async () => {
      const { lines, fdx } = await open();
      const from = find(lines, "EXT. LIGHTHOUSE");
      const to = find(lines, "The beam") + 2;
      let moved = move(lines, from, to, find(lines, "INT. LAMP ROOM"));
      moved = edit(moved, "EXT. LIGHTHOUSE", (t) => t.replace("BLUFF", "CLIFF"));
      moved = edit(moved, "A gull", (t) => t.replace("A gull", "A heron"));
      const out = await save(moved, fdx);
      expect(parseFdxSource(out)).not.toBeNull();
      // Edited: a new paragraph of the type its margins and text give (no scene properties carried over).
      expect(out).toContain('<Paragraph Type="Scene Heading">\n      <Text>EXT. LIGHTHOUSE ON THE CLIFF - NIGHT</Text>\n    </Paragraph>');
      expect(out).toContain('<Paragraph Type="Action">\n      <Text>Rain lashes the lamp room. A heron shelters under the rail &amp; refuses to move.</Text>');
      expect(out).not.toContain("BLUFF");
      expect(out).not.toContain("CharacterArcBeat"); // it went with the old heading
      // Unedited: the same bytes.
      const beam = paragraphsOf(XML).find((p) => p.includes("The beam"))!;
      expect(out).toContain(beam);
      expect(out.indexOf(beam)).toBeGreaterThan(out.indexOf("CLIFF"));
      const again = await open(out);
      expect(again.lines.map((l) => visible(l.text)).join("\n")).toContain("A heron");
    });

    it("an edit in place keeps the paragraph's attributes", async () => {
      const { lines, fdx } = await open();
      const out = await save(edit(lines, "EXT. LIGHTHOUSE", (t) => t.replace("BLUFF", "CLIFF")), fdx);
      expect(changes(XML, out)).toEqual({
        removed: ["      <Text>EXT. LIGHTHOUSE ON THE BLUFF - NIGHT</Text>"],
        added: ["      <Text>EXT. LIGHTHOUSE ON THE CLIFF - NIGHT</Text>"],
      });
    });

    it("rewriting a heading as action in place makes it action (the text decides)", async () => {
      const { lines, fdx } = await open();
      const out = await save(edit(lines, "EXT. LIGHTHOUSE", () => "Fog rolls in."), fdx);
      expect(out).toMatch(/<Paragraph Type="Action">\s*<Text>Fog rolls in\.<\/Text>/);
      expect(out).not.toContain("CharacterArcBeat");
    });

    it("blocks moved and edited anywhere save a valid file with the same text", async () => {
      const { lines, fdx } = await open();
      let seed = 11;
      const rnd = (n: number) => {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        return seed % n;
      };
      const texts = (ls: Line[]) =>
        wsParagraphs(ls).paragraphs.map((p) => p.runs.map((r) => r.text).join("").toUpperCase()).filter((t) => t.trim());
      const last = lines.length - 1;
      for (let n = 0; n < 300; n++) {
        const from = rnd(last);
        const to = from + 1 + rnd(Math.min(20, last - from));
        let at = rnd(last + 1);
        if (at > from && at < to) at = to;
        const moved = move(lines, from, to, at);
        // Edit some text lines of the moved block.
        const start = at > from ? at - (to - from) : at;
        for (let k = start; k < start + (to - from); k++) {
          const t = moved[k].text;
          if (t.startsWith(".") || !/[a-z]{3}/i.test(t) || rnd(2)) continue;
          moved[k] = { ...moved[k], text: t.replace(/[A-Za-z]{3,}/, (w) => w.split("").reverse().join("") + "x") };
        }
        const out = await save(moved, fdx);
        const where = `move ${from}-${to} to ${at}`;
        expect(parseFdxSource(out), where).not.toBeNull();
        expect(parseXml(out)?.name).toBe("FinalDraft");
        const again = await open(out);
        expect(texts(again.lines), where).toEqual(texts(moved));
        expect(out.slice(out.indexOf("</Content>"))).toBe(XML.slice(XML.indexOf("</Content>")));
      }
    });
  });
});
