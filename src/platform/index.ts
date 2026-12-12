/**
 * Pick the host for the current environment: Electron when the preload script
 * exposed window.wsHost, otherwise a plain web browser.
 */
import type { Host } from "./types";
import { createElectronHost } from "./electron";
import { createBrowserHost } from "./browser";

export type { Host } from "./types";

export function createHost(): Host {
  if (typeof window !== "undefined" && window.wsHost) return createElectronHost(window.wsHost);
  return createBrowserHost();
}
