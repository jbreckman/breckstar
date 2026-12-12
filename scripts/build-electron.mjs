// Bundles the Electron main process and preload script with esbuild.
//   electron/main.ts    -> dist-electron/main.cjs
//   electron/preload.ts -> dist-electron/preload.cjs
// Usage: node scripts/build-electron.mjs [--watch]
import { build, context } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const watch = process.argv.includes("--watch");

const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["electron"],
  minify: false,
  sourcemap: watch ? "inline" : false,
  logLevel: "info",
  absWorkingDir: root,
};

const configs = [
  { ...common, entryPoints: ["electron/main.ts"], outfile: "dist-electron/main.cjs" },
  { ...common, entryPoints: ["electron/preload.ts"], outfile: "dist-electron/preload.cjs" },
];

if (watch) {
  for (const cfg of configs) {
    const ctx = await context(cfg);
    await ctx.watch();
  }
} else {
  await Promise.all(configs.map((cfg) => build(cfg)));
}
