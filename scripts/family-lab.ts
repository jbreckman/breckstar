// The family lab, for the dev server only: http://localhost:5173/family-lab shows every splash
// cartoon beside its photo, with a box for the name and a box for notes on it.
// Names are written into scripts/make-family-cartoons.py (and the cartoons redrawn);
// notes go to family/notes.json, which stays local like the photos.
// It also reloads the splash whenever the cartoons are redrawn (public/ isn't hot-reloaded).
import { execFile } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Plugin } from "vite";

const run = promisify(execFile);

export function familyLab(): Plugin {
  return {
    name: "family-lab",
    apply: "serve",
    configureServer(server) {
      const root = server.config.root;
      const script = path.join(root, "scripts", "make-family-cartoons.py");
      const cartoons = path.join(root, "public", "splash-family.js");
      const notesFile = path.join(root, "family", "notes.json");
      const faces = path.join(root, "family", "faces");

      server.watcher.add(cartoons);
      server.watcher.on("change", (file) => {
        if (file === cartoons) server.ws.send({ type: "full-reload" });
      });

      const readNotes = async (): Promise<Record<string, string>> =>
        existsSync(notesFile) ? JSON.parse(await fs.readFile(notesFile, "utf8")) : {};

      const data = async () => {
        const js = await fs.readFile(cartoons, "utf8");
        const people = JSON.parse(js.slice(js.indexOf("= ") + 2, js.lastIndexOf(";")));
        const source = await fs.readFile(script, "utf8");
        // Only the family (lines ending "# NN") take names here; Einstein and Monk keep theirs.
        const named = [...source.matchAll(/^\s*dict\(n=.*#\s*(\d+)\s*$/gm)].map((m) => Number(m[1]));
        const photos = existsSync(faces)
          ? (await fs.readdir(faces)).filter((f) => /^\d+-.*\.jpg$/.test(f)).map((f) => Number(f.slice(0, 2)))
          : [];
        return { people, notes: await readNotes(), named, photos };
      };

      const send = (res: import("node:http").ServerResponse, type: string, body: string | Buffer) => {
        res.setHeader("Content-Type", type);
        res.setHeader("Cache-Control", "no-store");
        res.end(body);
      };

      server.middlewares.use(async (req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        if (!url.startsWith("/family-lab")) return next();
        // Family photos and file writes: only for this machine, never through a tunnel (ngrok).
        const host = (req.headers.host ?? "").replace(/:\d+$/, "");
        if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) {
          res.statusCode = 404;
          return res.end();
        }
        try {
          if (url === "/family-lab" || url === "/family-lab/") {
            // Served as is: without Vite's client, the page doesn't reload under your typing.
            return send(res, "text/html", await fs.readFile(path.join(root, "scripts", "family-lab.html")));
          }
          if (url === "/family-lab/data") return send(res, "application/json", JSON.stringify(await data()));
          const photo = /^\/family-lab\/photo\/(\d+)$/.exec(url);
          if (photo) {
            const nn = photo[1].padStart(2, "0");
            const file = (await fs.readdir(faces)).find((f) => f.startsWith(nn + "-") && f.endsWith(".jpg"));
            if (!file) return next();
            return send(res, "image/jpeg", await fs.readFile(path.join(faces, file)));
          }
          if (url === "/family-lab/save" && req.method === "POST") {
            let body = "";
            for await (const chunk of req) body += chunk;
            const { i, name, note } = JSON.parse(body) as { i: number; name?: string; note?: string };
            const nn = String(i).padStart(2, "0");
            if (typeof note === "string") {
              const notes = await readNotes();
              if (note.trim()) notes[nn] = note;
              else delete notes[nn];
              await fs.mkdir(path.dirname(notesFile), { recursive: true });
              await fs.writeFile(notesFile, JSON.stringify(notes, null, 2) + "\n");
            }
            if (typeof name === "string") {
              const source = await fs.readFile(script, "utf8");
              const line = new RegExp(`^(\\s*dict\\(n=)"(?:[^"\\\\]|\\\\.)*"(.*#\\s*${nn}\\s*)$`, "m");
              if (!line.test(source)) throw new Error(`no line "# ${nn}" in the script`);
              await fs.writeFile(script, source.replace(line, (_, a, b) => a + JSON.stringify(name.trim()) + b));
              await run("python3", [script], { cwd: root });
            }
            return send(res, "application/json", JSON.stringify(await data()));
          }
          next();
        } catch (e) {
          res.statusCode = 500;
          send(res, "text/plain", String(e instanceof Error ? e.message : e));
        }
      });
    },
  };
}
