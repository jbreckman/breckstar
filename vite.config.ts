import { defineConfig } from "vitest/config";
import { familyLab } from "./scripts/family-lab";

export default defineConfig({
  base: "./",
  // The splash cartoons' family lab at /family-lab (dev server only): see scripts/family-lab.ts.
  plugins: [familyLab()],
  // Allow tunnels (ngrok) to reach the dev and preview servers.
  server: { allowedHosts: [".ngrok-free.app", ".ngrok.app", ".ngrok.io", ".ngrok-free.dev"] },
  preview: { allowedHosts: [".ngrok-free.app", ".ngrok.app", ".ngrok.io", ".ngrok-free.dev"] },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    // The thesaurus (WordNet, ~13 MB) is one chunk, loaded the first time ^QJ is used.
    chunkSizeWarningLimit: 14000,
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
