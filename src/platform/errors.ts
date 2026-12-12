/**
 * File system errors raised by both hosts. `code` follows Node's names
 * (ENOENT, EEXIST, EACCES, EISDIR, ENOTDIR, ENOTEMPTY, ENOTREADY, ENOTSUP, EIO)
 * so the app can map them to WordStar messages without knowing the host.
 */
export class HostFsError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "HostFsError";
    this.code = code;
  }
}

export function fsError(code: string, message: string): HostFsError {
  return new HostFsError(code, message);
}

/** The error code of anything thrown by a Host file operation ("" if none). */
export function errorCode(err: unknown): string {
  if (err && typeof err === "object" && "code" in err && typeof (err as { code: unknown }).code === "string") {
    return (err as { code: string }).code;
  }
  return "";
}
