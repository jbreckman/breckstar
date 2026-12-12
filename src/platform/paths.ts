/**
 * Pure path helpers shared by the Electron and browser hosts.
 *
 * Two flavours:
 *  - "win": DOS/Windows paths with drive letters ("C:\\DOCS\\LETTER.DOC") and
 *    UNC roots ("\\\\server\\share\\x"); also used for the browser's virtual disk.
 *  - "posix": mac/linux paths ("/Users/me/Documents/x.doc").
 *
 * Everything here is synchronous and free of DOM/Node APIs so it can be unit tested.
 */

export type PathFlavor = "win" | "posix";

/** Longest directory label returned by label(). */
export const LABEL_MAX = 40;

/** Remove surrounding whitespace and a pair of surrounding double quotes (pasted paths). */
function cleanInput(input: string): string {
  let s = input.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1).trim();
  return s;
}

/** Apply ".", ".." and empty segments; never climbs above the root. */
function normalizeParts(parts: string[]): string[] {
  const out: string[] = [];
  for (const p of parts) {
    if (p === "" || p === ".") continue;
    if (p === "..") {
      out.pop();
      continue;
    }
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Windows / DOS paths
// ---------------------------------------------------------------------------

export interface WinParsed {
  /** "C:\\", "\\\\server\\share\\", or "" for a relative path. */
  root: string;
  /** Normalised components after the root. */
  parts: string[];
}

/** Split a Windows path into root and components (accepts "/" as a separator). */
export function parseWin(path: string): WinParsed {
  const s = path.replace(/\//g, "\\");
  const drive = /^([A-Za-z]):\\?/.exec(s);
  if (drive) {
    return { root: drive[1].toUpperCase() + ":\\", parts: normalizeParts(s.slice(drive[0].length).split("\\")) };
  }
  const unc = /^\\\\([^\\]+)\\([^\\]+)\\?/.exec(s);
  if (unc) {
    return { root: `\\\\${unc[1]}\\${unc[2]}\\`, parts: normalizeParts(s.slice(unc[0].length).split("\\")) };
  }
  if (s.startsWith("\\")) return { root: "\\", parts: normalizeParts(s.split("\\")) };
  return { root: "", parts: normalizeParts(s.split("\\")) };
}

function formatWin(p: WinParsed): string {
  return p.root + p.parts.join("\\");
}

/** Normalise an absolute Windows path ("c:/a/./b/.." -> "C:\\a"). */
export function normalizeWin(path: string): string {
  return formatWin(parseWin(path));
}

/** Root of the drive/share holding path ("C:\\"), or "" if path is relative. */
export function winRoot(path: string): string {
  return parseWin(path).root;
}

/**
 * Resolve user input against base, WordStar/DOS style:
 *  "\\" -> root of base's drive; "\\X" -> from that root; "B:" -> drive B's root
 *  (or base itself when base is already on B:); "B:X" -> relative to that;
 *  "B:\\X" absolute; "\\\\srv\\share\\X" UNC; ".." parent; "~" home (if given);
 *  anything else relative to base. "/" is accepted as a separator.
 */
export function resolveWin(base: string, input: string, home?: string): string {
  let s = cleanInput(input).replace(/\//g, "\\");
  const b = parseWin(base);
  if (s === "") return formatWin(b);
  if (home && (s === "~" || s.startsWith("~\\"))) s = home + s.slice(1);

  const drive = /^([A-Za-z]):(.*)$/.exec(s);
  if (drive) {
    const root = drive[1].toUpperCase() + ":\\";
    const rest = drive[2];
    if (rest.startsWith("\\")) return formatWin({ root, parts: normalizeParts(rest.split("\\")) });
    const start = b.root === root ? b.parts : [];
    return formatWin({ root, parts: normalizeParts([...start, ...rest.split("\\")]) });
  }
  if (s.startsWith("\\\\")) return normalizeWin(s);
  if (s.startsWith("\\")) return formatWin({ root: b.root, parts: normalizeParts(s.split("\\")) });
  return formatWin({ root: b.root, parts: normalizeParts([...b.parts, ...s.split("\\")]) });
}

export function dirnameWin(path: string): string {
  const p = parseWin(path);
  return formatWin({ root: p.root, parts: p.parts.slice(0, -1) });
}

export function basenameWin(path: string): string {
  const p = parseWin(path);
  return p.parts.length ? p.parts[p.parts.length - 1] : "";
}

export function joinWin(dir: string, name: string): string {
  if (dir === "") return name;
  return dir.endsWith("\\") || dir.endsWith("/") ? dir + name : dir + "\\" + name;
}

// ---------------------------------------------------------------------------
// POSIX paths
// ---------------------------------------------------------------------------

/**
 * Resolve user input against base (mac/linux): "/" or "\\" -> "/", leading "/"
 * absolute, "~" and "~/x" -> home, ".." parent, else relative. Backslashes typed
 * by the user are treated as separators.
 */
export function resolvePosix(base: string, input: string, home: string): string {
  let s = cleanInput(input).replace(/\\/g, "/");
  if (s === "") return normalizePosix(base);
  if (s === "~" || s.startsWith("~/")) s = home + s.slice(1);
  if (s.startsWith("/")) return normalizePosix(s);
  return normalizePosix(base + "/" + s);
}

export function normalizePosix(path: string): string {
  return "/" + normalizeParts(path.split("/")).join("/");
}

export function dirnamePosix(path: string): string {
  const parts = normalizeParts(path.split("/"));
  return "/" + parts.slice(0, -1).join("/");
}

export function basenamePosix(path: string): string {
  const parts = normalizeParts(path.split("/"));
  return parts.length ? parts[parts.length - 1] : "";
}

export function joinPosix(dir: string, name: string): string {
  if (dir === "") return name;
  return dir.endsWith("/") ? dir + name : dir + "/" + name;
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

/**
 * Shorten a label to at most max characters by eliding middle components with
 * "..." (ASCII only): "~/.../Letters/2024".
 */
export function elideLabel(label: string, sep: string, max = LABEL_MAX): string {
  if (label.length <= max) return label;
  const parts = label.split(sep);
  const head = parts[0] + sep;
  let tail = parts[parts.length - 1];
  const fixed = head.length + 3 + sep.length;
  if (parts.length < 2 || fixed + tail.length > max) return "..." + label.slice(label.length - (max - 3));
  for (let i = parts.length - 2; i >= 1; i--) {
    const candidate = parts[i] + sep + tail;
    if (fixed + candidate.length > max) break;
    tail = candidate;
  }
  return head + "..." + sep + tail;
}

function startsWithDir(path: string, dir: string, sep: string, caseSensitive: boolean): boolean {
  const p = caseSensitive ? path : path.toLowerCase();
  const d = caseSensitive ? dir : dir.toLowerCase();
  return p === d || p.startsWith(d.endsWith(sep) ? d : d + sep);
}

/** Directory heading for Windows: "Drive C" for a drive root, else the path with home as "~". */
export function labelWin(dir: string, home?: string, max = LABEL_MAX): string {
  const p = parseWin(dir);
  if (p.parts.length === 0) {
    const m = /^([A-Z]):\\$/.exec(p.root);
    return m ? `Drive ${m[1]}` : elideLabel(p.root.replace(/\\$/, ""), "\\", max);
  }
  const full = formatWin(p);
  if (home) {
    const h = normalizeWin(home);
    if (h !== "" && parseWin(h).parts.length > 0 && startsWithDir(full, h, "\\", false)) {
      return elideLabel("~" + full.slice(h.length), "\\", max);
    }
  }
  return elideLabel(full, "\\", max);
}

/** Directory heading for mac/linux: "~" for home, "~/Documents/Letters", "/tmp". */
export function labelPosix(dir: string, home: string, caseSensitive: boolean, max = LABEL_MAX): string {
  const full = normalizePosix(dir);
  const h = home ? normalizePosix(home) : "";
  if (h !== "" && h !== "/" && startsWithDir(full, h, "/", caseSensitive)) {
    return elideLabel("~" + full.slice(h.length), "/", max);
  }
  return elideLabel(full, "/", max);
}

// ---------------------------------------------------------------------------
// Bundles used by the hosts
// ---------------------------------------------------------------------------

export interface PathOps {
  readonly sep: "/" | "\\";
  readonly caseSensitive: boolean;
  resolve(base: string, input: string): string;
  dirname(path: string): string;
  basename(path: string): string;
  join(dir: string, name: string): string;
  label(dir: string): string;
}

/**
 * Path operations for a real OS (Electron). platform is a Node process.platform
 * value; userHome is the user's home directory (os.homedir()), used for "~".
 */
export function makeOsPathOps(platform: string, userHome: string): PathOps {
  if (platform === "win32") {
    return {
      sep: "\\",
      caseSensitive: false,
      resolve: (base, input) => resolveWin(base, input, userHome),
      dirname: dirnameWin,
      basename: basenameWin,
      join: joinWin,
      label: (dir) => labelWin(dir, userHome),
    };
  }
  const caseSensitive = platform !== "darwin";
  return {
    sep: "/",
    caseSensitive,
    resolve: (base, input) => resolvePosix(base, input, userHome),
    dirname: dirnamePosix,
    basename: basenamePosix,
    join: joinPosix,
    label: (dir) => labelPosix(dir, userHome, caseSensitive),
  };
}

/** Path operations for the browser's DOS-style virtual drives ("A:\\X.DOC"). */
export function makeDosPathOps(): PathOps {
  return {
    sep: "\\",
    caseSensitive: false,
    resolve: (base, input) => resolveWin(base, input),
    dirname: dirnameWin,
    basename: basenameWin,
    join: joinWin,
    label: (dir) => labelWin(dir),
  };
}
