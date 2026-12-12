/**
 * A small, forgiving XML parser and helpers.
 *
 * Used by the DOCX and FDX converters so that they behave identically in the
 * browser, the Electron renderer and Node (tests) without depending on a
 * global DOMParser. Handles elements, attributes (single/double/unquoted),
 * text, CDATA, comments, processing instructions, DOCTYPE (including an
 * internal subset) and entity decoding (predefined + numeric).
 *
 * Malformed input never throws: unclosed elements are closed at end of input,
 * stray end tags are ignored, and mismatched end tags close up to the nearest
 * matching open element.
 */

export interface XmlElement {
  kind: "element";
  /** Qualified name as written, e.g. "w:p". */
  name: string;
  /** Local part of the name, e.g. "p". */
  local: string;
  /** Attributes keyed by qualified name, values entity-decoded. */
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Source offsets: the "<" of the start tag, just after its ">", and just after the end tag. */
  start?: number;
  openEnd?: number;
  end?: number;
}

export interface XmlText {
  kind: "text";
  text: string;
}

export type XmlNode = XmlElement | XmlText;

const PREDEFINED: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

/** Decode XML character and entity references. Unknown entities are left untouched. */
export function decodeEntities(s: string): string {
  if (s.indexOf("&") < 0) return s;
  return s.replace(/&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, (whole, ref: string) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole;
      return String.fromCodePoint(code);
    }
    const v = PREDEFINED[ref];
    return v === undefined ? whole : v;
  });
}

function localOf(name: string): string {
  const c = name.indexOf(":");
  return c >= 0 ? name.slice(c + 1) : name;
}

function makeElement(name: string): XmlElement {
  return { kind: "element", name, local: localOf(name), attrs: {}, children: [] };
}

function isNameBreak(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r" || c === ">" || c === "/" || c === "=";
}

function isSpace(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r";
}

/**
 * Parse an XML document. Returns the document (root) element, or null if the
 * input contains no element at all.
 */
export function parseXml(src: string): XmlElement | null {
  const doc = makeElement("#document");
  const stack: XmlElement[] = [doc];
  const n = src.length;
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0;

  const addText = (raw: string, decode: boolean): void => {
    if (!raw || stack.length === 1) return; // ignore text outside the root
    const text = decode ? decodeEntities(raw) : raw;
    const top = stack[stack.length - 1];
    const last = top.children[top.children.length - 1];
    if (last && last.kind === "text") last.text += text;
    else top.children.push({ kind: "text", text });
  };

  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      addText(src.slice(i), true);
      break;
    }
    if (lt > i) addText(src.slice(i, lt), true);

    if (src.startsWith("<!--", lt)) {
      const e = src.indexOf("-->", lt + 4);
      i = e < 0 ? n : e + 3;
      continue;
    }
    if (src.startsWith("<![CDATA[", lt)) {
      const e = src.indexOf("]]>", lt + 9);
      addText(src.slice(lt + 9, e < 0 ? n : e), false);
      i = e < 0 ? n : e + 3;
      continue;
    }
    if (src.startsWith("<?", lt)) {
      const e = src.indexOf("?>", lt + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (src.startsWith("<!", lt)) {
      // DOCTYPE or other declaration; honor an internal subset in [ ... ].
      let j = lt + 2;
      let depth = 0;
      while (j < n) {
        const c = src[j];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
        j++;
      }
      i = j + 1;
      continue;
    }
    if (src[lt + 1] === "/") {
      const e = src.indexOf(">", lt);
      const name = src.slice(lt + 2, e < 0 ? n : e).trim();
      i = e < 0 ? n : e + 1;
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) {
          for (let m = stack.length - 1; m > k; m--) stack[m].end = lt;
          stack[k].end = i;
          stack.length = k;
          break;
        }
      }
      continue;
    }

    // Start tag.
    let j = lt + 1;
    while (j < n && !isNameBreak(src[j])) j++;
    const name = src.slice(lt + 1, j);
    if (!name) {
      // A lone "<" -- treat as text.
      addText("<", false);
      i = lt + 1;
      continue;
    }
    const el = makeElement(name);
    let selfClosing = false;
    for (;;) {
      while (j < n && isSpace(src[j])) j++;
      if (j >= n) break;
      const c = src[j];
      if (c === ">") {
        j++;
        break;
      }
      if (c === "/") {
        if (src[j + 1] === ">") {
          selfClosing = true;
          j += 2;
          break;
        }
        j++;
        continue;
      }
      const as = j;
      while (j < n && !isNameBreak(src[j])) j++;
      const aname = src.slice(as, j);
      if (!aname) {
        j++; // stray "=" or similar
        continue;
      }
      while (j < n && isSpace(src[j])) j++;
      let value = "";
      if (src[j] === "=") {
        j++;
        while (j < n && isSpace(src[j])) j++;
        const q = src[j];
        if (q === '"' || q === "'") {
          const e = src.indexOf(q, j + 1);
          value = src.slice(j + 1, e < 0 ? n : e);
          j = e < 0 ? n : e + 1;
        } else {
          const vs = j;
          while (j < n && !isSpace(src[j]) && src[j] !== ">") j++;
          value = src.slice(vs, j);
        }
      }
      el.attrs[aname] = decodeEntities(value);
    }
    i = j;
    el.start = lt;
    el.openEnd = j;
    if (selfClosing) el.end = j;
    stack[stack.length - 1].children.push(el);
    if (!selfClosing) stack.push(el);
  }
  for (let m = stack.length - 1; m > 0; m--) stack[m].end = n;

  for (const c of doc.children) if (c.kind === "element") return c;
  return null;
}

/** Child elements, optionally filtered by local name. */
export function childElements(el: XmlElement | null | undefined, local?: string): XmlElement[] {
  if (!el) return [];
  const out: XmlElement[] = [];
  for (const c of el.children) if (c.kind === "element" && (local === undefined || c.local === local)) out.push(c);
  return out;
}

/** First child element with the given local name. */
export function firstChild(el: XmlElement | null | undefined, local: string): XmlElement | null {
  if (!el) return null;
  for (const c of el.children) if (c.kind === "element" && c.local === local) return c;
  return null;
}

/** All descendant elements (document order) with the given local name. */
export function descendants(el: XmlElement | null | undefined, local: string): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (e: XmlElement): void => {
    for (const c of e.children) {
      if (c.kind !== "element") continue;
      if (c.local === local) out.push(c);
      walk(c);
    }
  };
  if (el) walk(el);
  return out;
}

/** Concatenated text of all descendant text nodes. */
export function textContent(el: XmlElement | null | undefined): string {
  if (!el) return "";
  let s = "";
  for (const c of el.children) s += c.kind === "text" ? c.text : textContent(c);
  return s;
}

/**
 * Attribute value by local name (namespace prefix ignored), e.g. getAttr(el, "val")
 * finds "w:val". An exact qualified-name match is preferred.
 */
export function getAttr(el: XmlElement | null | undefined, name: string): string | undefined {
  if (!el) return undefined;
  if (Object.prototype.hasOwnProperty.call(el.attrs, name)) return el.attrs[name];
  for (const k of Object.keys(el.attrs)) if (localOf(k) === name) return el.attrs[k];
  return undefined;
}

// eslint-disable-next-line no-control-regex
const INVALID_XML_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

/** Escape text content for XML (also strips characters that are illegal in XML 1.0). */
export function escapeXml(s: string): string {
  return s
    .replace(INVALID_XML_CHARS, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Escape an attribute value for XML (double-quoted). */
export function escapeXmlAttr(s: string): string {
  return escapeXml(s).replace(/"/g, "&quot;").replace(/\t/g, "&#9;").replace(/\n/g, "&#10;").replace(/\r/g, "&#13;");
}
