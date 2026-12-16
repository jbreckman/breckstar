// Runs the app under Electron for development: `node scripts/run-electron.mjs [args...]`.
//
// The stock Electron.app would show in the Dock and app switcher as "Electron" with
// Electron's icon, because macOS reads both from the app bundle. On macOS this makes a
// copy of the bundle named BreckStar, with build/icon.png as its icon, and runs that
// copy. The copy is an APFS clone, so it costs almost no disk space, and it is rebuilt
// only when the Electron version or the icon changes. Elsewhere it runs Electron as is.
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const stockBinary = require("electron"); // path to the Electron executable
const args = process.argv.slice(2);
if (args.length === 0) args.push(".");

function devBundle() {
  const stockApp = path.resolve(stockBinary, "../../..");
  const icon = path.join(root, "build", "icon.png");
  const cacheDir = path.join(root, "node_modules", ".cache", "breckstar-dev");
  const app = path.join(cacheDir, "BreckStar.app");
  const binary = path.join(app, "Contents", "MacOS", path.basename(stockBinary));
  const stampFile = path.join(cacheDir, "stamp.json");
  const stamp = JSON.stringify({
    electron: require("electron/package.json").version,
    icon: statSync(icon).mtimeMs,
  });
  if (existsSync(binary) && existsSync(stampFile) && readFileSync(stampFile, "utf8") === stamp) return binary;

  console.log("Making BreckStar.app for development...");
  rmSync(cacheDir, { recursive: true, force: true });
  mkdirSync(cacheDir, { recursive: true });
  try {
    execFileSync("cp", ["-cR", stockApp, app]); // clone on APFS
  } catch {
    execFileSync("cp", ["-R", stockApp, app]);
  }

  const plist = path.join(app, "Contents", "Info.plist");
  for (const [key, value] of [
    ["CFBundleName", "BreckStar"],
    ["CFBundleDisplayName", "BreckStar"],
    ["CFBundleIdentifier", "com.breckstar.dev"],
  ]) {
    execFileSync("/usr/libexec/PlistBuddy", ["-c", `Set :${key} ${value}`, plist]);
  }
  const iconFile = execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIconFile", plist], {
    encoding: "utf8",
  }).trim();

  // build/icon.png -> .iconset -> .icns, written over Electron's icon in the copy.
  const iconset = path.join(cacheDir, "icon.iconset");
  mkdirSync(iconset);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = String(size * scale);
      const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      execFileSync("sips", ["-z", px, px, icon, "--out", path.join(iconset, name)], { stdio: "ignore" });
    }
  }
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", path.join(app, "Contents", "Resources", iconFile)]);
  rmSync(iconset, { recursive: true });

  // Editing Info.plist breaks the bundle's signature; sign the copy again, ad hoc.
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "ignore" });
  writeFileSync(stampFile, stamp);
  return binary;
}

let binary = stockBinary;
if (process.platform === "darwin") {
  try {
    binary = devBundle();
  } catch (err) {
    console.warn(`Could not make BreckStar.app (${err.message}); running stock Electron.`);
  }
}

const child = spawn(binary, args, { stdio: "inherit", cwd: root, env: process.env });
child.on("exit", (code) => process.exit(code ?? 1));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
