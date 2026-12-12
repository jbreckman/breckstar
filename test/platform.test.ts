import { describe, expect, it } from "vitest";
import { BrowserFileSystem, MemoryStore, VirtualDisk } from "../src/platform/browser";
import type { DiskRecord, Drive } from "../src/platform/browser";
import { errorCode } from "../src/platform/errors";
import {
  basenamePosix,
  basenameWin,
  dirnamePosix,
  dirnameWin,
  elideLabel,
  joinPosix,
  joinWin,
  labelPosix,
  labelWin,
  makeOsPathOps,
  resolvePosix,
  resolveWin,
} from "../src/platform/electron";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

function makeFs() {
  const store = new MemoryStore<DiskRecord>();
  const disk = new VirtualDisk(store, "A");
  const fs = new BrowserFileSystem(disk, { freeSpace: async () => 12345 });
  return { store, disk, fs };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return errorCode(err) || "THROWN";
  }
  return "OK";
}

describe("browser virtual disk", () => {
  it("starts empty with a root directory", async () => {
    const { fs } = makeFs();
    expect(await fs.home()).toBe("A:\\");
    expect(await fs.list("A:\\")).toEqual([]);
    expect(await fs.stat("A:\\")).toEqual({ size: 0, isDir: true, readonly: false });
    expect(await fs.drives()).toEqual(["A:\\"]);
    expect(await fs.freeSpace("A:\\")).toBe(12345);
  });

  it("writes, reads and lists files", async () => {
    const { fs } = makeFs();
    await fs.write("A:\\Letter.doc", enc("Dear Mom"));
    expect(dec(await fs.read("A:\\Letter.doc"))).toBe("Dear Mom");
    expect(await fs.list("A:\\")).toEqual([{ name: "Letter.doc", isDir: false, size: 8, readonly: false }]);
    expect(await fs.stat("A:\\Letter.doc")).toEqual({ size: 8, isDir: false, readonly: false });
    expect(await fs.stat("A:\\NOPE.DOC")).toBeNull();
    expect(await codeOf(fs.read("A:\\NOPE.DOC"))).toBe("ENOENT");
  });

  it("is case-insensitive but keeps the original case", async () => {
    const { fs } = makeFs();
    await fs.write("A:\\Letter.doc", enc("one"));
    await fs.write("A:\\LETTER.DOC", enc("two"));
    expect(dec(await fs.read("a:\\letter.DOC"))).toBe("two");
    const list = await fs.list("a:\\");
    expect(list.map((e) => e.name)).toEqual(["Letter.doc"]);
    expect(fs.caseSensitive).toBe(false);
  });

  it("does not share data buffers with callers", async () => {
    const { fs } = makeFs();
    const data = enc("abc");
    await fs.write("A:\\X", data);
    data[0] = 0x7a;
    const back = await fs.read("A:\\X");
    expect(dec(back)).toBe("abc");
    back[0] = 0x7a;
    expect(dec(await fs.read("A:\\X"))).toBe("abc");
  });

  it("handles directories", async () => {
    const { fs } = makeFs();
    expect(await codeOf(fs.write("A:\\DOCS\\X.TXT", enc("x")))).toBe("ENOENT");
    await fs.mkdir("A:\\Docs");
    expect(await codeOf(fs.mkdir("A:\\DOCS"))).toBe("EEXIST");
    await fs.write("A:\\DOCS\\x.txt", enc("x"));
    await fs.mkdir("A:\\docs\\Sub");
    expect((await fs.list("A:\\")).map((e) => [e.name, e.isDir])).toEqual([["Docs", true]]);
    const inDocs = (await fs.list("A:\\DOCS")).map((e) => e.name).sort();
    expect(inDocs).toEqual(["Sub", "x.txt"]);
    expect(await fs.list("A:\\DOCS\\SUB")).toEqual([]);
    expect(await fs.stat("A:\\DOCS")).toEqual({ size: 0, isDir: true, readonly: false });
    expect(await codeOf(fs.list("A:\\MISSING"))).toBe("ENOENT");
    expect(await codeOf(fs.list("A:\\DOCS\\X.TXT"))).toBe("ENOTDIR");
    expect(await codeOf(fs.write("A:\\DOCS", enc("")))).toBe("EISDIR");
    expect(await codeOf(fs.read("A:\\DOCS"))).toBe("EISDIR");
    expect(await codeOf(fs.remove("A:\\DOCS"))).toBe("ENOTEMPTY");
    await fs.remove("A:\\DOCS\\SUB");
    await fs.remove("A:\\DOCS\\X.TXT");
    await fs.remove("A:\\DOCS");
    expect(await fs.list("A:\\")).toEqual([]);
  });

  it("renames files and directories", async () => {
    const { fs } = makeFs();
    await fs.write("A:\\A.TXT", enc("a"));
    await fs.rename("A:\\A.TXT", "A:\\B.TXT");
    expect(await fs.stat("A:\\A.TXT")).toBeNull();
    expect(dec(await fs.read("A:\\B.TXT"))).toBe("a");

    // case-only rename
    await fs.rename("A:\\B.TXT", "A:\\b.txt");
    expect((await fs.list("A:\\")).map((e) => e.name)).toEqual(["b.txt"]);

    // replaces an existing file
    await fs.write("A:\\C.TXT", enc("c"));
    await fs.rename("A:\\C.TXT", "A:\\B.TXT");
    expect(dec(await fs.read("A:\\B.TXT"))).toBe("c");
    expect((await fs.list("A:\\")).length).toBe(1);

    // directories move with their contents
    await fs.mkdir("A:\\OLD");
    await fs.mkdir("A:\\OLD\\IN");
    await fs.write("A:\\OLD\\IN\\F.TXT", enc("f"));
    await fs.rename("A:\\OLD", "A:\\New");
    expect(await fs.stat("A:\\OLD")).toBeNull();
    expect(dec(await fs.read("A:\\NEW\\IN\\F.TXT"))).toBe("f");
    expect((await fs.list("A:\\NEW\\IN"))[0].name).toBe("F.TXT");
    expect(await codeOf(fs.rename("A:\\NEW", "A:\\NEW\\IN\\X"))).toBe("EINVAL");
    expect(await codeOf(fs.rename("A:\\MISSING", "A:\\X"))).toBe("ENOENT");
    expect(await codeOf(fs.rename("A:\\B.TXT", "A:\\NODIR\\B.TXT"))).toBe("ENOENT");
  });

  it("copies files", async () => {
    const { fs } = makeFs();
    await fs.write("A:\\SRC.TXT", enc("data"));
    await fs.copy("A:\\SRC.TXT", "A:\\DST.TXT");
    expect(dec(await fs.read("A:\\DST.TXT"))).toBe("data");
    expect(dec(await fs.read("A:\\SRC.TXT"))).toBe("data");
    await fs.write("A:\\DST.TXT", enc("changed"));
    expect(dec(await fs.read("A:\\SRC.TXT"))).toBe("data");
    expect(await codeOf(fs.copy("A:\\SRC.TXT", "a:\\src.txt"))).toBe("EINVAL");
    expect(await codeOf(fs.copy("A:\\NONE", "A:\\X"))).toBe("ENOENT");
  });

  it("honours the read-only attribute", async () => {
    const { fs } = makeFs();
    await fs.write("A:\\RO.TXT", enc("keep"));
    await fs.setReadonly("A:\\RO.TXT", true);
    expect((await fs.stat("A:\\RO.TXT"))?.readonly).toBe(true);
    expect((await fs.list("A:\\"))[0].readonly).toBe(true);
    expect(await codeOf(fs.write("A:\\RO.TXT", enc("x")))).toBe("EACCES");
    expect(await codeOf(fs.remove("A:\\RO.TXT"))).toBe("EACCES");
    await fs.write("A:\\OTHER.TXT", enc("o"));
    expect(await codeOf(fs.copy("A:\\OTHER.TXT", "A:\\RO.TXT"))).toBe("EACCES");
    expect(await codeOf(fs.rename("A:\\OTHER.TXT", "A:\\RO.TXT"))).toBe("EACCES");
    // a copy of a read-only file is writable
    await fs.copy("A:\\RO.TXT", "A:\\COPY.TXT");
    expect((await fs.stat("A:\\COPY.TXT"))?.readonly).toBe(false);
    await fs.setReadonly("A:\\RO.TXT", false);
    await fs.write("A:\\RO.TXT", enc("now"));
    expect(dec(await fs.read("A:\\RO.TXT"))).toBe("now");
    await fs.remove("A:\\RO.TXT");
  });

  it("persists through the store (reload)", async () => {
    const { store, fs } = makeFs();
    await fs.mkdir("A:\\Dir");
    await fs.write("A:\\Dir\\File.Txt", enc("persist"));
    await fs.setReadonly("A:\\DIR\\FILE.TXT", true);
    expect((await store.keys()).sort()).toEqual(["A:\\DIR", "A:\\DIR\\FILE.TXT"]);
    const fs2 = new BrowserFileSystem(new VirtualDisk(store, "A"));
    expect(await fs2.list("A:\\DIR")).toEqual([{ name: "File.Txt", isDir: false, size: 7, readonly: true }]);
    expect(await fs2.freeSpace("A:\\")).toBeNull();
  });

  it("reports drive B: as not ready until mounted, and copies across drives", async () => {
    const { fs } = makeFs();
    expect(await fs.stat("B:\\")).toBeNull();
    expect(await codeOf(fs.list("B:\\"))).toBe("ENOTREADY");
    const b: Drive = new VirtualDisk(new MemoryStore<DiskRecord>(), "B");
    fs.mount("B", b);
    expect(await fs.drives()).toEqual(["A:\\", "B:\\"]);
    await fs.write("A:\\X.TXT", enc("x"));
    await fs.copy("A:\\X.TXT", "B:\\Y.TXT");
    expect(dec(await fs.read("B:\\Y.TXT"))).toBe("x");
    await fs.rename("B:\\Y.TXT", "A:\\Z.TXT");
    expect(await fs.stat("B:\\Y.TXT")).toBeNull();
    expect(dec(await fs.read("A:\\Z.TXT"))).toBe("x");
    fs.unmount("B");
    expect(await fs.drives()).toEqual(["A:\\"]);
  });

  it("resolves WordStar-style input", () => {
    const { fs } = makeFs();
    expect(fs.resolve("A:\\DOCS", "\\")).toBe("A:\\");
    expect(fs.resolve("A:\\DOCS", "/")).toBe("A:\\");
    expect(fs.resolve("A:\\DOCS\\SUB", "..")).toBe("A:\\DOCS");
    expect(fs.resolve("A:\\", "..")).toBe("A:\\");
    expect(fs.resolve("A:\\DOCS", "B:")).toBe("B:\\");
    expect(fs.resolve("A:\\DOCS", "b:x.doc")).toBe("B:\\x.doc");
    expect(fs.resolve("A:\\DOCS", "A:")).toBe("A:\\DOCS");
    expect(fs.resolve("A:\\DOCS", "letter.doc")).toBe("A:\\DOCS\\letter.doc");
    expect(fs.resolve("A:\\DOCS", "sub/letter.doc")).toBe("A:\\DOCS\\sub\\letter.doc");
    expect(fs.resolve("A:\\DOCS", "\\LETTERS\\MOM.DOC")).toBe("A:\\LETTERS\\MOM.DOC");
    expect(fs.resolve("A:\\", "A:\\DOCS\\..\\X")).toBe("A:\\X");
    expect(fs.resolve("A:\\DOCS", "  .\\X.DOC  ")).toBe("A:\\DOCS\\X.DOC");
    expect(fs.resolve("A:\\DOCS", "")).toBe("A:\\DOCS");
  });

  it("splits, joins and labels DOS paths", () => {
    const { fs } = makeFs();
    expect(fs.sep).toBe("\\");
    expect(fs.dirname("A:\\DOCS\\X.DOC")).toBe("A:\\DOCS");
    expect(fs.dirname("A:\\X.DOC")).toBe("A:\\");
    expect(fs.dirname("A:\\")).toBe("A:\\");
    expect(fs.basename("A:\\DOCS\\X.DOC")).toBe("X.DOC");
    expect(fs.basename("A:\\")).toBe("");
    expect(fs.join("A:\\", "X.DOC")).toBe("A:\\X.DOC");
    expect(fs.join("A:\\DOCS", "X.DOC")).toBe("A:\\DOCS\\X.DOC");
    expect(fs.label("A:\\")).toBe("Drive A");
    expect(fs.label("A:\\LETTERS")).toBe("A:\\LETTERS");
  });
});

describe("Windows path helpers", () => {
  const home = "C:\\Users\\Josh";
  it("resolves", () => {
    expect(resolveWin("C:\\Users\\Josh\\Documents", "\\")).toBe("C:\\");
    expect(resolveWin("C:\\Users\\Josh\\Documents", "..")).toBe("C:\\Users\\Josh");
    expect(resolveWin("C:\\Users\\Josh\\Documents", "..\\..\\..\\..")).toBe("C:\\");
    expect(resolveWin("C:\\Users\\Josh\\Documents", "D:")).toBe("D:\\");
    expect(resolveWin("C:\\Users\\Josh\\Documents", "d:\\work\\a.txt")).toBe("D:\\work\\a.txt");
    expect(resolveWin("C:\\Users\\Josh\\Documents", "letter.doc")).toBe("C:\\Users\\Josh\\Documents\\letter.doc");
    expect(resolveWin("C:\\Users\\Josh\\Documents", "/Temp/x")).toBe("C:\\Temp\\x");
    expect(resolveWin("C:\\Docs", "~", home)).toBe("C:\\Users\\Josh");
    expect(resolveWin("C:\\Docs", "~\\Desktop", home)).toBe("C:\\Users\\Josh\\Desktop");
    expect(resolveWin("C:\\Docs", '"C:\\My Files\\a.txt"')).toBe("C:\\My Files\\a.txt");
    expect(resolveWin("\\\\server\\share\\dir", "..\\..")).toBe("\\\\server\\share\\");
    expect(resolveWin("\\\\server\\share\\dir", "\\x")).toBe("\\\\server\\share\\x");
  });

  it("splits and joins", () => {
    expect(dirnameWin("C:\\a\\b.txt")).toBe("C:\\a");
    expect(dirnameWin("C:\\a")).toBe("C:\\");
    expect(dirnameWin("C:\\")).toBe("C:\\");
    expect(basenameWin("C:\\a\\b.txt")).toBe("b.txt");
    expect(joinWin("C:\\", "x")).toBe("C:\\x");
    expect(joinWin("C:\\a", "x")).toBe("C:\\a\\x");
  });

  it("labels", () => {
    expect(labelWin("C:\\", home)).toBe("Drive C");
    expect(labelWin("D:\\", home)).toBe("Drive D");
    expect(labelWin("C:\\Users\\Josh", home)).toBe("~");
    expect(labelWin("c:\\users\\josh\\Documents\\Letters", home)).toBe("~\\Documents\\Letters");
    expect(labelWin("C:\\Users\\Joshua", home)).toBe("C:\\Users\\Joshua");
    const long = labelWin("D:\\Projects\\Clients\\Acme Corporation\\Correspondence\\2024\\March", home);
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long).toBe("D:\\...\\Correspondence\\2024\\March");
  });

  it("path ops for win32", () => {
    const ops = makeOsPathOps("win32", home);
    expect(ops.sep).toBe("\\");
    expect(ops.caseSensitive).toBe(false);
    expect(ops.resolve("C:\\x", "~")).toBe(home);
  });
});

describe("POSIX path helpers", () => {
  const home = "/Users/josh";
  it("resolves", () => {
    const base = "/Users/josh/Documents";
    expect(resolvePosix(base, "\\", home)).toBe("/");
    expect(resolvePosix(base, "/", home)).toBe("/");
    expect(resolvePosix(base, "~", home)).toBe("/Users/josh");
    expect(resolvePosix(base, "~/Desktop/x.doc", home)).toBe("/Users/josh/Desktop/x.doc");
    expect(resolvePosix(base, "..", home)).toBe("/Users/josh");
    expect(resolvePosix(base, "../../../..", home)).toBe("/");
    expect(resolvePosix(base, "letters\\mom.doc", home)).toBe("/Users/josh/Documents/letters/mom.doc");
    expect(resolvePosix(base, "/tmp/./a", home)).toBe("/tmp/a");
    expect(resolvePosix(base, "", home)).toBe(base);
  });

  it("splits and joins", () => {
    expect(dirnamePosix("/a/b.txt")).toBe("/a");
    expect(dirnamePosix("/a")).toBe("/");
    expect(dirnamePosix("/")).toBe("/");
    expect(basenamePosix("/a/b.txt")).toBe("b.txt");
    expect(basenamePosix("/")).toBe("");
    expect(joinPosix("/", "x")).toBe("/x");
    expect(joinPosix("/a", "x")).toBe("/a/x");
  });

  it("labels", () => {
    expect(labelPosix("/Users/josh", home, false)).toBe("~");
    expect(labelPosix("/Users/josh/Documents/Letters", home, false)).toBe("~/Documents/Letters");
    expect(labelPosix("/users/JOSH/Documents", home, false)).toBe("~/Documents");
    expect(labelPosix("/users/JOSH/Documents", home, true)).toBe("/users/JOSH/Documents");
    expect(labelPosix("/Users/joshua", home, false)).toBe("/Users/joshua");
    expect(labelPosix("/", home, true)).toBe("/");
    const long = labelPosix("/Users/josh/Documents/Clients/Acme Corporation/Letters/2024", home, false);
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long).toBe("~/.../Acme Corporation/Letters/2024");
  });

  it("elides very long single names", () => {
    const s = elideLabel("~/" + "x".repeat(60), "/");
    expect(s.length).toBe(40);
    expect(s.startsWith("...")).toBe(true);
    expect(/^[\x20-\x7e]*$/.test(s)).toBe(true);
  });

  it("path ops for mac and linux", () => {
    expect(makeOsPathOps("darwin", home).caseSensitive).toBe(false);
    expect(makeOsPathOps("linux", "/home/josh").caseSensitive).toBe(true);
    expect(makeOsPathOps("linux", "/home/josh").sep).toBe("/");
  });
});
