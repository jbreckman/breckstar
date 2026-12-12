/**
 * Entry point (browser and Electron renderer): create the host and the
 * program, connect the keyboard and window, and run the Opening Menu.
 */
import { createHost } from "./platform";
import { App } from "./app/app";
import { Editor } from "./app/editor";
import { openingMenu } from "./app/opening";
import { settingsScreen } from "./app/settings-ui";
import { type Key, pcNames } from "./app/keys";
import { F_BRIGHT } from "./screen/framebuffer";
import { TouchControls } from "./touch";

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 8];

async function main() {
  const host = createHost();
  const canvas = document.getElementById("screen") as HTMLCanvasElement;
  const app = new App(host, canvas);
  await app.init();
  app.openSettings = () => settingsScreen(app);
  // Development builds expose the program for testing from the console.
  if (import.meta.env.DEV) (await import("./devtools")).installDevtools(app);

  // Keys that act wherever the program is waiting.
  app.input.special = {
    Settings: () => settingsScreen(app),
    OpenFile: async () => {
      if (app.view instanceof Editor && app.pendingOpen) {
        await app.message(`Finish with this document (^KD or ^KQ) and ${host.fs.basename(app.pendingOpen)} will open.`, { flush: false });
      }
    },
    CloseRequest: async () => {
      const a = await app.ask("Modifications have not been saved. Quit WordStar anyway (Y/N)?");
      if (a) host.quit();
    },
  };
  const setZoom = (dir: 1 | -1) => {
    const cur = app.currentZoom;
    const next = dir > 0 ? ZOOMS.find((z) => z > cur + 0.01) : [...ZOOMS].reverse().find((z) => z < cur - 0.01);
    if (next === undefined) return app.beep();
    app.settings.zoom = next;
    app.layout();
    void app.saveSettings();
  };
  // Handled at once, outside the typeahead queue.
  app.input.intercept = (k: Key) => {
    switch (k.k) {
      case "ZoomIn":
        setZoom(1);
        return true;
      case "ZoomOut":
        setZoom(-1);
        return true;
      case "Fullscreen":
        host.toggleFullscreen();
        return true;
    }
    return false;
  };

  const touch = new TouchControls(app, canvas);
  app.onDisplaySettings = () => touch.update();

  const browser = host.kind === "browser";
  window.addEventListener("keydown", (e) => {
    const { keys, prevent, pc } = app.keyMapper.down(e);
    // In a browser, reading the clipboard needs the paste event (no permission prompt).
    if (browser && keys.length === 1 && keys[0] === "Paste") return;
    if (prevent) e.preventDefault();
    touch.noteKeydown(keys);
    const names = pc ? pcNames(pc, keys) : [];
    keys.forEach((k, i) => app.typeKey(names[i] === undefined ? { k: touch.filter(k) } : { k, name: names[i] }));
  });
  window.addEventListener("keyup", (e) => {
    for (const k of app.keyMapper.up(e)) app.typeKey({ k });
  });
  window.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (text) app.pushKey({ k: "Paste", text });
  });
  window.addEventListener("copy", (e) => e.preventDefault());
  // Dropped files: copied onto WordStar's disk in a browser; never navigated to.
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    if (!browser) return;
    const files = Array.from(e.dataTransfer?.files ?? []);
    void (async () => {
      for (const f of files) {
        const target = host.fs.join(app.logged, f.name.replace(/[\\/:]/g, "_"));
        await host.fs.write(target, new Uint8Array(await f.arrayBuffer())).catch(() => {});
      }
      await app.directory.load(app.logged);
      app.redraw();
    })();
  });
  new ResizeObserver(() => app.layout()).observe(canvas.parentElement!);
  window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener("change", () => app.layout());
  canvas.addEventListener("mousedown", (e) => e.preventDefault());

  host.onOpenSettings(() => app.pushKey({ k: "Settings" }));
  host.onOpenFile((path) => {
    app.pendingOpen = path;
    app.pushKey({ k: "OpenFile" });
  });
  host.onCloseRequest(() => {
    const ed = app.view instanceof Editor ? app.view : null;
    const eds = app.windows?.eds ?? (ed ? [ed] : []);
    if (!eds.some((e) => e.doc.modified)) return true;
    // Electron: ask inside WordStar; a browser shows its own "leave page?" dialog.
    if (host.kind === "electron") app.pushKey({ k: "CloseRequest" });
    return false;
  });
  // In a browser, X shows our own "ended" screen, from which WordStar can start again.
  let ended = false;
  window.addEventListener("wordstar-quit", (e) => {
    e.preventDefault();
    ended = true;
  });

  const launch = await host.launchFile().catch(() => null);
  if (launch) app.pendingOpen = launch;
  for (;;) {
    ended = false;
    await openingMenu(app);
    host.quit();
    if (!browser || !ended) return;
    app.view = {
      draw(fb) {
        fb.text(0, 0, "BreckStar has ended.", F_BRIGHT);
        fb.text(2, 0, "Press any key to start WordStar again.");
        fb.setCursor(3, 0, true);
      },
    };
    app.panel = null;
    await app.input.next();
  }
}

main().catch((e) => {
  console.error(e);
  document.body.textContent = "BreckStar could not start: " + (e instanceof Error ? e.message : String(e));
});
