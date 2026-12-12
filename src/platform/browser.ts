/**
 * Host implementation for a plain web browser.
 *
 * Drive A: is a virtual disk stored in IndexedDB (database "wordstar", object
 * store "files", keyed by the upper-cased path). Drive B: is an optional real
 * folder mounted through the File System Access API (Chromium only).
 *
 * Nothing here touches window/document at import time, so the virtual file
 * system can be unit tested in Node with MemoryStore.
 */
import type { DirEntry, FileStat, FileSystem, Host, PrintRequest } from "./types";
import { fsError, HostFsError } from "./errors";
import { basenameWin, dirnameWin, joinWin, makeDosPathOps, normalizeWin, parseWin } from "./paths";

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

/** Minimal async key/value storage behind the virtual disk. */
export interface KVStore<T> {
  get(key: string): Promise<T | undefined>;
  put(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

/** In-memory KVStore (tests, or when IndexedDB is unavailable). */
export class MemoryStore<T> implements KVStore<T> {
  private map = new Map<string, T>();
  async get(key: string) {
    return this.map.get(key);
  }
  async put(key: string, value: T) {
    this.map.set(key, value);
  }
  async delete(key: string) {
    this.map.delete(key);
  }
  async keys() {
    return [...this.map.keys()];
  }
}

export const DB_NAME = "wordstar";
const DB_VERSION = 1;
export const FILES_STORE = "files";
export const HANDLES_STORE = "handles";

let dbPromise: Promise<IDBDatabase | null> | null = null;

/** Open (or create) the "wordstar" database; null if IndexedDB is unavailable. */
export function openWordstarDb(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        if (typeof indexedDB === "undefined") {
          resolve(null);
          return;
        }
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(FILES_STORE)) db.createObjectStore(FILES_STORE);
          if (!db.objectStoreNames.contains(HANDLES_STORE)) db.createObjectStore(HANDLES_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

/** KVStore over an IndexedDB object store; falls back to memory if IndexedDB cannot be opened. */
export class IdbStore<T> implements KVStore<T> {
  private fallback: MemoryStore<T> | null = null;
  private warned = false;

  constructor(
    private readonly storeName: string,
    private readonly db: Promise<IDBDatabase | null> = openWordstarDb(),
  ) {}

  private async run<R>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest, mem: (m: MemoryStore<T>) => Promise<R>): Promise<R> {
    const db = await this.db;
    if (!db) {
      if (!this.fallback) this.fallback = new MemoryStore<T>();
      if (!this.warned) {
        this.warned = true;
        console.warn("BreckStar: IndexedDB is unavailable; files will not be kept after this page closes.");
      }
      return mem(this.fallback);
    }
    return new Promise<R>((resolve, reject) => {
      const tx = db.transaction(this.storeName, mode);
      const req = op(tx.objectStore(this.storeName));
      tx.oncomplete = () => resolve(req.result as R);
      tx.onerror = () => reject(storageError(tx.error ?? req.error));
      tx.onabort = () => reject(storageError(tx.error ?? req.error));
    });
  }

  get(key: string): Promise<T | undefined> {
    return this.run("readonly", (s) => s.get(key), (m) => m.get(key));
  }
  async put(key: string, value: T): Promise<void> {
    await this.run("readwrite", (s) => s.put(value, key), (m) => m.put(key, value));
  }
  async delete(key: string): Promise<void> {
    await this.run("readwrite", (s) => s.delete(key), (m) => m.delete(key));
  }
  async keys(): Promise<string[]> {
    const keys = await this.run<IDBValidKey[]>("readonly", (s) => s.getAllKeys(), (m) => m.keys());
    return keys.map((k) => String(k));
  }
}

function storageError(err: DOMException | null): HostFsError {
  if (err?.name === "QuotaExceededError") return fsError("ENOSPC", "Disk full");
  return fsError("EIO", err?.message || "Storage error");
}

// ---------------------------------------------------------------------------
// Drives
// ---------------------------------------------------------------------------

/** Operations every drive supports; paths are full DOS paths ("A:\\DIR\\FILE"). */
export interface Drive {
  list(dir: string): Promise<DirEntry[]>;
  stat(path: string): Promise<FileStat | null>;
  read(path: string): Promise<Uint8Array>;
  write(path: string, data: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
  /** Both paths on this drive. Replaces an existing (writable) file at `to`. */
  rename(from: string, to: string): Promise<void>;
  copy(from: string, to: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  setReadonly(path: string, readonly: boolean): Promise<void>;
}

/** One record of the virtual disk. Directories are explicit records with dir: true. */
export interface DiskRecord {
  /** Full path in display case ("A:\\Letters\\Mom.doc"). */
  path: string;
  dir: boolean;
  data?: Uint8Array;
  readonly: boolean;
  /** Last modified, ms since epoch. */
  mtime: number;
}

interface Meta {
  path: string;
  dir: boolean;
  size: number;
  readonly: boolean;
}

/** Serialises async operations so read-modify-write sequences don't interleave. */
class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<R>(fn: () => Promise<R>): Promise<R> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

/**
 * A virtual DOS disk ("A:") kept in a KVStore. Case-insensitive; names keep the
 * case they were created with. Metadata is cached in memory after first use.
 */
export class VirtualDisk implements Drive {
  readonly root: string;
  private meta: Map<string, Meta> | null = null;
  private loading: Promise<Map<string, Meta>> | null = null;
  private mutex = new Mutex();

  constructor(
    private readonly store: KVStore<DiskRecord>,
    readonly letter = "A",
  ) {
    this.root = letter.toUpperCase() + ":\\";
  }

  /** Storage key of a path (upper-cased, normalised). Throws for paths on other drives. */
  key(path: string): string {
    const p = parseWin(path);
    if (p.root !== this.root) throw fsError("ENOENT", `Not on drive ${this.letter}: ${path}`);
    return (p.root + p.parts.join("\\")).toUpperCase();
  }

  private async index(): Promise<Map<string, Meta>> {
    if (this.meta) return this.meta;
    if (!this.loading) {
      this.loading = (async () => {
        const map = new Map<string, Meta>();
        for (const k of await this.store.keys()) {
          const r = await this.store.get(k);
          if (r) map.set(k, toMeta(r));
        }
        this.meta = map;
        return map;
      })();
    }
    return this.loading;
  }

  private parentOk(meta: Map<string, Meta>, key: string): Meta | null {
    const parent = dirnameWin(key);
    if (parent === this.root) return { path: this.root, dir: true, size: 0, readonly: false };
    const m = meta.get(parent);
    if (!m) throw fsError("ENOENT", "Path not found");
    if (!m.dir) throw fsError("ENOTDIR", "Not a directory");
    return m;
  }

  private displayPath(meta: Map<string, Meta>, key: string, input: string): string {
    const parent = this.parentOk(meta, key)!;
    return joinWin(parent.path, basenameWin(normalizeWin(input)));
  }

  list(dir: string): Promise<DirEntry[]> {
    return this.mutex.run(async () => {
      const meta = await this.index();
      const k = this.key(dir);
      if (k !== this.root) {
        const m = meta.get(k);
        if (!m) throw fsError("ENOENT", "Directory not found");
        if (!m.dir) throw fsError("ENOTDIR", "Not a directory");
      }
      const out: DirEntry[] = [];
      for (const [key, m] of meta) {
        if (dirnameWin(key) === k && key !== k) {
          out.push({ name: basenameWin(m.path), isDir: m.dir, size: m.dir ? 0 : m.size, readonly: m.readonly });
        }
      }
      return out;
    });
  }

  stat(path: string): Promise<FileStat | null> {
    return this.mutex.run(async () => {
      const meta = await this.index();
      const k = this.key(path);
      if (k === this.root) return { size: 0, isDir: true, readonly: false };
      const m = meta.get(k);
      return m ? { size: m.dir ? 0 : m.size, isDir: m.dir, readonly: m.readonly } : null;
    });
  }

  read(path: string): Promise<Uint8Array> {
    return this.mutex.run(async () => {
      const meta = await this.index();
      const k = this.key(path);
      const m = k === this.root ? { dir: true } : meta.get(k);
      if (!m) throw fsError("ENOENT", "File not found");
      if (m.dir) throw fsError("EISDIR", "Is a directory");
      const r = await this.store.get(k);
      if (!r) throw fsError("ENOENT", "File not found");
      return new Uint8Array(r.data ?? new Uint8Array(0));
    });
  }

  write(path: string, data: Uint8Array): Promise<void> {
    return this.mutex.run(() => this.writeLocked(path, data));
  }

  private async writeLocked(path: string, data: Uint8Array): Promise<void> {
    const meta = await this.index();
    const k = this.key(path);
    if (k === this.root) throw fsError("EISDIR", "Is a directory");
    const existing = meta.get(k);
    if (existing?.dir) throw fsError("EISDIR", "Is a directory");
    if (existing?.readonly) throw fsError("EACCES", "File is read-only");
    const display = existing?.path ?? this.displayPath(meta, k, path);
    const rec: DiskRecord = { path: display, dir: false, data: new Uint8Array(data), readonly: false, mtime: Date.now() };
    await this.store.put(k, rec);
    meta.set(k, toMeta(rec));
  }

  remove(path: string): Promise<void> {
    return this.mutex.run(async () => {
      const meta = await this.index();
      const k = this.key(path);
      if (k === this.root) throw fsError("EACCES", "Cannot remove the root directory");
      const m = meta.get(k);
      if (!m) throw fsError("ENOENT", "File not found");
      if (m.dir) {
        for (const key of meta.keys()) if (dirnameWin(key) === k && key !== k) throw fsError("ENOTEMPTY", "Directory not empty");
      } else if (m.readonly) {
        throw fsError("EACCES", "File is read-only");
      }
      await this.store.delete(k);
      meta.delete(k);
    });
  }

  rename(from: string, to: string): Promise<void> {
    return this.mutex.run(async () => {
      const meta = await this.index();
      const kf = this.key(from);
      const kt = this.key(to);
      if (kf === this.root || kt === this.root) throw fsError("EACCES", "Cannot rename the root directory");
      const m = meta.get(kf);
      if (!m) throw fsError("ENOENT", "File not found");
      if (m.dir && kt.startsWith(kf + "\\")) throw fsError("EINVAL", "Cannot move a directory into itself");
      const parent = this.parentOk(meta, kt)!;
      const display = joinWin(parent.path, basenameWin(normalizeWin(to)));
      if (kt !== kf) {
        const target = meta.get(kt);
        if (target) {
          if (target.dir || m.dir) throw fsError("EEXIST", "File already exists");
          if (target.readonly) throw fsError("EACCES", "Destination is read-only");
        }
      }
      // Move the record and, for a directory, everything under it.
      const moves: Array<[string, string]> = [[kf, kt]];
      if (m.dir) for (const key of meta.keys()) if (key.startsWith(kf + "\\")) moves.push([key, kt + key.slice(kf.length)]);
      for (const [oldKey, newKey] of moves) {
        const r = await this.store.get(oldKey);
        if (!r) continue;
        const rec: DiskRecord = { ...r, path: display + r.path.slice(m.path.length) };
        if (oldKey !== newKey) await this.store.delete(oldKey);
        await this.store.put(newKey, rec);
        meta.delete(oldKey);
        meta.set(newKey, toMeta(rec));
      }
    });
  }

  copy(from: string, to: string): Promise<void> {
    return this.mutex.run(async () => {
      const meta = await this.index();
      const kf = this.key(from);
      const kt = this.key(to);
      const m = kf === this.root ? { dir: true } : meta.get(kf);
      if (!m) throw fsError("ENOENT", "File not found");
      if (m.dir) throw fsError("EISDIR", "Cannot copy a directory");
      if (kf === kt) throw fsError("EINVAL", "File cannot be copied onto itself");
      const r = await this.store.get(kf);
      if (!r) throw fsError("ENOENT", "File not found");
      await this.writeLocked(to, r.data ?? new Uint8Array(0));
    });
  }

  mkdir(path: string): Promise<void> {
    return this.mutex.run(async () => {
      const meta = await this.index();
      const k = this.key(path);
      if (k === this.root || meta.has(k)) throw fsError("EEXIST", "File already exists");
      const rec: DiskRecord = { path: this.displayPath(meta, k, path), dir: true, readonly: false, mtime: Date.now() };
      await this.store.put(k, rec);
      meta.set(k, toMeta(rec));
    });
  }

  setReadonly(path: string, readonly: boolean): Promise<void> {
    return this.mutex.run(async () => {
      const meta = await this.index();
      const k = this.key(path);
      if (k === this.root) return;
      const r = await this.store.get(k);
      if (!r) throw fsError("ENOENT", "File not found");
      if (r.dir) return;
      const rec: DiskRecord = { ...r, readonly };
      await this.store.put(k, rec);
      meta.set(k, toMeta(rec));
    });
  }
}

function toMeta(r: DiskRecord): Meta {
  return { path: r.path, dir: r.dir, size: r.data?.byteLength ?? 0, readonly: r.readonly };
}

// ---------------------------------------------------------------------------
// Real folder via the File System Access API (drive B:)
// ---------------------------------------------------------------------------

type PermissionMode = { mode: "read" | "readwrite" };
interface PermissionedHandle {
  queryPermission?(opts: PermissionMode): Promise<PermissionState>;
  requestPermission?(opts: PermissionMode): Promise<PermissionState>;
}
type DirHandle = FileSystemDirectoryHandle & PermissionedHandle & { values(): AsyncIterable<FileSystemHandle> };
type MovableHandle = FileSystemHandle & { move?(dest: FileSystemDirectoryHandle, name: string): Promise<void> };

function mapDomError(err: unknown): unknown {
  if (err instanceof HostFsError) return err;
  const name = (err as { name?: string } | null)?.name;
  switch (name) {
    case "NotFoundError":
      return fsError("ENOENT", "File not found");
    case "TypeMismatchError":
      return fsError("ENOTDIR", "Not a directory");
    case "InvalidModificationError":
      return fsError("ENOTEMPTY", "Directory not empty");
    case "NotAllowedError":
    case "NoModificationAllowedError":
    case "SecurityError":
      return fsError("EACCES", "Access denied");
    case "QuotaExceededError":
      return fsError("ENOSPC", "Disk full");
    default:
      return fsError("EIO", (err as Error)?.message || "I/O error");
  }
}

/** A real folder exposed as a DOS drive. Read-only attributes are not supported. */
export class FolderDrive implements Drive {
  readonly root: string;
  constructor(
    readonly handle: FileSystemDirectoryHandle,
    readonly letter = "B",
  ) {
    this.root = letter.toUpperCase() + ":\\";
  }

  private async permit(): Promise<void> {
    const h = this.handle as PermissionedHandle;
    const opts: PermissionMode = { mode: "readwrite" };
    if (!h.queryPermission) return;
    if ((await h.queryPermission(opts)) === "granted") return;
    if (h.requestPermission && (await h.requestPermission(opts)) === "granted") return;
    throw fsError("ENOTREADY", `Drive ${this.letter}: not ready (permission denied)`);
  }

  private parts(path: string): string[] {
    const p = parseWin(path);
    if (p.root !== this.root) throw fsError("ENOENT", `Not on drive ${this.letter}: ${path}`);
    return p.parts;
  }

  private async child(dir: FileSystemDirectoryHandle, name: string): Promise<FileSystemHandle | null> {
    const want = name.toLowerCase();
    let found: FileSystemHandle | null = null;
    for await (const h of (dir as DirHandle).values()) {
      if (h.name === name) return h;
      if (!found && h.name.toLowerCase() === want) found = h;
    }
    return found;
  }

  private async dir(parts: string[]): Promise<FileSystemDirectoryHandle> {
    let d = this.handle;
    for (const name of parts) {
      const h = await this.child(d, name);
      if (!h) throw fsError("ENOENT", "Path not found");
      if (h.kind !== "directory") throw fsError("ENOTDIR", "Not a directory");
      d = h as FileSystemDirectoryHandle;
    }
    return d;
  }

  /** Parent directory handle and the existing entry (null if none) for a path. */
  private async locate(path: string): Promise<{ parent: FileSystemDirectoryHandle; name: string; entry: FileSystemHandle | null }> {
    const parts = this.parts(path);
    if (parts.length === 0) throw fsError("EISDIR", "Is a directory");
    const parent = await this.dir(parts.slice(0, -1));
    const name = parts[parts.length - 1];
    return { parent, name, entry: await this.child(parent, name) };
  }

  private async op<R>(fn: () => Promise<R>): Promise<R> {
    await this.permit();
    try {
      return await fn();
    } catch (err) {
      throw mapDomError(err);
    }
  }

  list(dir: string): Promise<DirEntry[]> {
    return this.op(async () => {
      const d = await this.dir(this.parts(dir));
      const out: DirEntry[] = [];
      for await (const h of (d as DirHandle).values()) {
        if (h.kind === "directory") out.push({ name: h.name, isDir: true, size: 0, readonly: false });
        else out.push({ name: h.name, isDir: false, size: (await (h as FileSystemFileHandle).getFile()).size, readonly: false });
      }
      return out;
    });
  }

  stat(path: string): Promise<FileStat | null> {
    return this.op(async () => {
      const parts = this.parts(path);
      if (parts.length === 0) return { size: 0, isDir: true, readonly: false };
      let loc;
      try {
        loc = await this.locate(path);
      } catch {
        return null;
      }
      if (!loc.entry) return null;
      if (loc.entry.kind === "directory") return { size: 0, isDir: true, readonly: false };
      return { size: (await (loc.entry as FileSystemFileHandle).getFile()).size, isDir: false, readonly: false };
    });
  }

  read(path: string): Promise<Uint8Array> {
    return this.op(async () => {
      const { entry } = await this.locate(path);
      if (!entry) throw fsError("ENOENT", "File not found");
      if (entry.kind === "directory") throw fsError("EISDIR", "Is a directory");
      return new Uint8Array(await (await (entry as FileSystemFileHandle).getFile()).arrayBuffer());
    });
  }

  write(path: string, data: Uint8Array): Promise<void> {
    return this.op(async () => {
      const { parent, name, entry } = await this.locate(path);
      if (entry?.kind === "directory") throw fsError("EISDIR", "Is a directory");
      const fh = await parent.getFileHandle(entry?.name ?? name, { create: true });
      const w = await fh.createWritable();
      try {
        await w.write(new Uint8Array(data));
        await w.close();
      } catch (err) {
        await w.abort().catch(() => undefined);
        throw err;
      }
    });
  }

  remove(path: string): Promise<void> {
    return this.op(async () => {
      const { parent, entry } = await this.locate(path);
      if (!entry) throw fsError("ENOENT", "File not found");
      await parent.removeEntry(entry.name);
    });
  }

  rename(from: string, to: string): Promise<void> {
    return this.op(async () => {
      const src = await this.locate(from);
      if (!src.entry) throw fsError("ENOENT", "File not found");
      const dst = await this.locate(to);
      const same = dst.entry !== null && (await dst.entry.isSameEntry(src.entry));
      if (dst.entry && !same) {
        if (dst.entry.kind === "directory" || src.entry.kind === "directory") throw fsError("EEXIST", "File already exists");
      }
      const movable = src.entry as MovableHandle;
      if (movable.move) {
        if (dst.entry && !same) await dst.parent.removeEntry(dst.entry.name);
        await movable.move(dst.parent, dst.name);
        return;
      }
      if (same) return; // case-only rename is not possible without move()
      if (src.entry.kind === "directory") throw fsError("ENOTSUP", "Directories cannot be renamed on this drive");
      const data = new Uint8Array(await (await (src.entry as FileSystemFileHandle).getFile()).arrayBuffer());
      const fh = await dst.parent.getFileHandle(dst.entry?.name ?? dst.name, { create: true });
      const w = await fh.createWritable();
      await w.write(data);
      await w.close();
      await src.parent.removeEntry(src.entry.name);
    });
  }

  copy(from: string, to: string): Promise<void> {
    return this.op(async () => {
      const src = await this.locate(from);
      if (!src.entry) throw fsError("ENOENT", "File not found");
      if (src.entry.kind === "directory") throw fsError("EISDIR", "Cannot copy a directory");
      const dst = await this.locate(to);
      if (dst.entry && (await dst.entry.isSameEntry(src.entry))) throw fsError("EINVAL", "File cannot be copied onto itself");
      if (dst.entry?.kind === "directory") throw fsError("EISDIR", "Is a directory");
      const data = new Uint8Array(await (await (src.entry as FileSystemFileHandle).getFile()).arrayBuffer());
      const fh = await dst.parent.getFileHandle(dst.entry?.name ?? dst.name, { create: true });
      const w = await fh.createWritable();
      await w.write(data);
      await w.close();
    });
  }

  mkdir(path: string): Promise<void> {
    return this.op(async () => {
      const { parent, name, entry } = await this.locate(path);
      if (entry) throw fsError("EEXIST", "File already exists");
      await parent.getDirectoryHandle(name, { create: true });
    });
  }

  async setReadonly(): Promise<void> {
    throw fsError("ENOTSUP", `Read-only files are not supported on drive ${this.letter}:`);
  }
}

// ---------------------------------------------------------------------------
// The browser FileSystem: routes DOS paths to drives
// ---------------------------------------------------------------------------

export interface BrowserFileSystemOptions {
  /** Free bytes for drive A: (navigator.storage.estimate), or null. */
  freeSpace?: () => Promise<number | null>;
  /** Awaited before drive-dependent operations (e.g. restoring a mounted folder). */
  ready?: Promise<unknown>;
}

export class BrowserFileSystem implements FileSystem {
  readonly sep = "\\" as const;
  readonly caseSensitive = false;
  private readonly paths = makeDosPathOps();
  private readonly drivesByLetter = new Map<string, Drive>();
  private readonly ready: Promise<unknown>;

  constructor(
    readonly diskA: VirtualDisk,
    private readonly options: BrowserFileSystemOptions = {},
  ) {
    this.drivesByLetter.set(diskA.letter.toUpperCase(), diskA);
    this.ready = (options.ready ?? Promise.resolve()).catch(() => undefined);
  }

  /** Attach a drive (e.g. a mounted folder as "B"); replaces any drive with that letter. */
  mount(letter: string, drive: Drive): void {
    this.drivesByLetter.set(letter.toUpperCase(), drive);
  }

  unmount(letter: string): void {
    if (letter.toUpperCase() !== this.diskA.letter.toUpperCase()) this.drivesByLetter.delete(letter.toUpperCase());
  }

  isMounted(letter: string): boolean {
    return this.drivesByLetter.has(letter.toUpperCase());
  }

  private async drive(path: string): Promise<Drive> {
    await this.ready;
    const m = /^([A-Z]):\\$/.exec(parseWin(path).root);
    if (!m) throw fsError("ENOENT", `Invalid path: ${path}`);
    const d = this.drivesByLetter.get(m[1]);
    if (!d) throw fsError("ENOTREADY", `Drive ${m[1]}: not ready`);
    return d;
  }

  resolve(base: string, input: string): string {
    return this.paths.resolve(base, input);
  }
  dirname(path: string): string {
    return this.paths.dirname(path);
  }
  basename(path: string): string {
    return this.paths.basename(path);
  }
  join(dir: string, name: string): string {
    return this.paths.join(dir, name);
  }
  label(dir: string): string {
    return this.paths.label(dir);
  }

  async home(): Promise<string> {
    return this.diskA.root;
  }

  async list(dir: string): Promise<DirEntry[]> {
    return (await this.drive(dir)).list(dir);
  }

  async stat(path: string): Promise<FileStat | null> {
    let d: Drive;
    try {
      d = await this.drive(path);
    } catch {
      return null;
    }
    return d.stat(path);
  }

  async read(path: string): Promise<Uint8Array> {
    return (await this.drive(path)).read(path);
  }

  async write(path: string, data: Uint8Array): Promise<void> {
    return (await this.drive(path)).write(path, data);
  }

  async remove(path: string): Promise<void> {
    return (await this.drive(path)).remove(path);
  }

  async mkdir(path: string): Promise<void> {
    return (await this.drive(path)).mkdir(path);
  }

  async rename(from: string, to: string): Promise<void> {
    const a = await this.drive(from);
    const b = await this.drive(to);
    if (a === b) return a.rename(from, to);
    const st = await a.stat(from);
    if (!st) throw fsError("ENOENT", "File not found");
    if (st.isDir) throw fsError("ENOTSUP", "Cannot move a directory to another drive");
    await b.write(to, await a.read(from));
    await a.remove(from);
  }

  async copy(from: string, to: string): Promise<void> {
    const a = await this.drive(from);
    const b = await this.drive(to);
    if (a === b) return a.copy(from, to);
    const st = await a.stat(from);
    if (!st) throw fsError("ENOENT", "File not found");
    if (st.isDir) throw fsError("EISDIR", "Cannot copy a directory");
    await b.write(to, await a.read(from));
  }

  async setReadonly(path: string, readonly: boolean): Promise<void> {
    return (await this.drive(path)).setReadonly(path, readonly);
  }

  async freeSpace(dir: string): Promise<number | null> {
    const d = await this.drive(dir).catch(() => null);
    if (d !== this.diskA || !this.options.freeSpace) return null;
    return this.options.freeSpace().catch(() => null);
  }

  async drives(): Promise<string[]> {
    await this.ready;
    return [...this.drivesByLetter.keys()].sort().map((l) => l + ":\\");
  }
}

// ---------------------------------------------------------------------------
// The browser Host
// ---------------------------------------------------------------------------

const SETTINGS_KEY = "wordstar.settings";
const FOLDER_LETTER = "B";
const FOLDER_HANDLE_KEY = "folder-B";

export function detectOs(): Host["os"] {
  if (typeof navigator === "undefined") return "other";
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  const p = (uaData?.platform || navigator.platform || navigator.userAgent || "").toLowerCase();
  if (p.includes("mac") || p.includes("iphone") || p.includes("ipad")) return "mac";
  if (p.includes("win")) return "win";
  if (p.includes("linux") || p.includes("x11") || p.includes("cros")) return "linux";
  return "other";
}

async function estimateFree(): Promise<number | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    if (!est || est.quota == null) return null;
    return Math.max(0, est.quota - (est.usage ?? 0));
  } catch {
    return null;
  }
}

function printHtmlInIframe(html: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("aria-hidden", "true");
    iframe.tabIndex = -1;
    Object.assign(iframe.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      iframe.remove();
    };
    iframe.onload = async () => {
      const win = iframe.contentWindow;
      if (!win) {
        cleanup();
        reject(new Error("Cannot print"));
        return;
      }
      try {
        const fonts = iframe.contentDocument?.fonts;
        if (fonts) await Promise.race([fonts.ready, new Promise((r) => setTimeout(r, 5000))]);
        win.addEventListener("afterprint", () => setTimeout(cleanup, 0));
        win.focus();
        win.print(); // blocks until the dialog closes in most browsers
        resolve();
        setTimeout(cleanup, 60000); // fallback if afterprint never fires
      } catch (err) {
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    };
    iframe.srcdoc = html;
    document.body.appendChild(iframe);
  });
}

function showEndedScreen(): void {
  const box = document.createElement("div");
  Object.assign(box.style, {
    position: "fixed",
    inset: "0",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    background: "#000",
    color: "#aaa",
    font: "16px monospace",
    textAlign: "center",
    padding: "2em",
  });
  box.textContent = "BreckStar has ended. Reload the page to start again.";
  document.body.replaceChildren(box);
  document.title = "BreckStar";
}

interface KeyboardLock {
  lock?(keys?: string[]): Promise<void>;
  unlock?(): void;
}

export function createBrowserHost(): Host {
  const handles = new IdbStore<FileSystemDirectoryHandle>(HANDLES_STORE);
  const disk = new VirtualDisk(new IdbStore<DiskRecord>(FILES_STORE), "A");

  let fs!: BrowserFileSystem;
  // Restore a folder mounted in an earlier session (permission is re-requested on first use).
  const restore = (async () => {
    try {
      const h = await handles.get(FOLDER_HANDLE_KEY);
      if (h) fs.mount(FOLDER_LETTER, new FolderDrive(h, FOLDER_LETTER));
    } catch {
      // ignore
    }
  })();
  fs = new BrowserFileSystem(disk, { freeSpace: estimateFree, ready: restore });

  let closeHandler: (() => boolean) | null = null;
  let ended = false;
  window.addEventListener("beforeunload", (e) => {
    if (ended || !closeHandler) return;
    let allow = true;
    try {
      allow = closeHandler();
    } catch {
      allow = true;
    }
    if (!allow) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  let fullscreenRequested = false;

  const host: Host = {
    kind: "browser",
    os: detectOs(),
    fs,

    print(req: PrintRequest) {
      return printHtmlInIframe(req.html);
    },

    runCommand: null,

    async clipboardRead() {
      try {
        return (await navigator.clipboard?.readText()) ?? "";
      } catch {
        return "";
      }
    },

    async clipboardWrite(text: string) {
      try {
        await navigator.clipboard?.writeText(text);
      } catch {
        // ignore (no permission / not focused)
      }
    },

    async loadSettings() {
      try {
        const s = localStorage.getItem(SETTINGS_KEY);
        return s == null ? null : (JSON.parse(s) as unknown);
      } catch {
        return null;
      }
    },

    async saveSettings(settings: unknown) {
      try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings ?? null));
      } catch {
        // storage full or disabled
      }
    },

    setTitle(title: string) {
      document.title = title;
    },

    quit() {
      ended = true;
      const ev = new CustomEvent("wordstar-quit", { cancelable: true });
      const notPrevented = window.dispatchEvent(ev);
      if (notPrevented) showEndedScreen();
    },

    onCloseRequest(handler: () => boolean) {
      closeHandler = handler;
    },

    async launchFile() {
      try {
        const open = new URLSearchParams(window.location.search).get("open");
        return open ? fs.resolve(disk.root, open) : null;
      } catch {
        return null;
      }
    },

    onOpenFile() {
      // Browsers never ask a running page to open a file.
    },

    onOpenSettings() {
      // No host menu in the browser.
    },

    toggleFullscreen() {
      const kb = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;
      if (document.fullscreenElement || fullscreenRequested) {
        fullscreenRequested = false;
        kb?.unlock?.();
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
        return;
      }
      const el = document.documentElement;
      if (!el.requestFullscreen) return;
      fullscreenRequested = true;
      el.requestFullscreen()
        .then(() => kb?.lock?.())
        .catch(() => {
          fullscreenRequested = false;
        });
    },

    importFiles() {
      return new Promise<string[]>((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.multiple = true;
        input.style.display = "none";
        let done = false;
        const finish = (paths: string[]) => {
          if (done) return;
          done = true;
          input.remove();
          resolve(paths);
        };
        let changed = false;
        input.addEventListener("cancel", () => finish([]));
        // Fallback for browsers without the "cancel" event: focus returns without a change.
        const onFocus = () => {
          window.removeEventListener("focus", onFocus);
          setTimeout(() => {
            if (!changed) finish([]);
          }, 1000);
        };
        setTimeout(() => window.addEventListener("focus", onFocus), 0);
        input.addEventListener("change", async () => {
          changed = true;
          const imported: string[] = [];
          for (const file of Array.from(input.files ?? [])) {
            const target = joinWin(disk.root, file.name.replace(/[\\/:]/g, "_"));
            try {
              await fs.write(target, new Uint8Array(await file.arrayBuffer()));
              imported.push(target);
            } catch (err) {
              console.warn(`WordStar: could not import ${file.name}:`, err);
            }
          }
          finish(imported);
        });
        document.body.appendChild(input);
        input.click();
      });
    },

    async exportFile(path: string) {
      const data = await fs.read(path);
      const blob = new Blob([new Uint8Array(data)], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = basenameWin(path) || "file";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    },

    async mountFolder() {
      const picker = (window as Window & { showDirectoryPicker?: (opts?: { mode?: string; id?: string }) => Promise<FileSystemDirectoryHandle> })
        .showDirectoryPicker;
      if (!picker) return null;
      let handle: FileSystemDirectoryHandle;
      try {
        handle = await picker.call(window, { mode: "readwrite", id: "wordstar-b" });
      } catch {
        return null; // cancelled
      }
      fs.mount(FOLDER_LETTER, new FolderDrive(handle, FOLDER_LETTER));
      try {
        await handles.put(FOLDER_HANDLE_KEY, handle);
      } catch {
        // could not persist; still mounted for this session
      }
      return FOLDER_LETTER + ":\\";
    },
  };
  return host;
}
