/**
 * SmartKey's FIXKEY utility, reached from the settings screen: its command
 * menu (save, load and list definition files, list and clear the current
 * definitions, change the escape character, terminate) plus this version's
 * lead-in character setting.
 */
import type { App } from "./app";
import { escapeRich } from "./app";
import type { Settings } from "./settings";
import { HEAP_SPACE, keyToCode, readDefFile, showCode, showDefinition, spaceUsed, writeDefFile } from "./smartkey";
import { BoxPanel } from "./ui";

const hi = (s: string) => `{${escapeRich(s)}}`;

/** Definitions in columns, for listing. */
export function definitionList(defs: Record<string, number[]>, width: number): string[] {
  const items = Object.keys(defs)
    .map(Number)
    .sort((a, b) => a - b)
    .map((k) => showDefinition(k, defs[String(k)]));
  if (!items.length) return ["No keys are defined."];
  const colW = Math.min(width, Math.max(...items.map((i) => i.length)) + 3);
  const perRow = Math.max(1, Math.floor(width / colW));
  const out: string[] = [];
  for (let i = 0; i < items.length; i += perRow) out.push(items.slice(i, i + perRow).map((t) => t.slice(0, colW - 1).padEnd(colW)).join("").trimEnd());
  return out;
}

function defFileName(typed: string): string {
  const t = typed.trim();
  return /\.[^\\/.]*$/.test(t) ? t : t + ".DEF";
}

/** Read one key from the keyboard, bypassing SmartKey. */
async function rawKey(app: App, question: string): Promise<number | null> {
  app.smartKey.suspended = true;
  try {
    const panel = new BoxPanel("SMARTKEY", () => [` ${question}`, ` (^U cancels)`]);
    for (;;) {
      const k = (await app.withPanel(panel, () => app.input.next())).k;
      if (k === "^U") return null;
      const c = keyToCode(k);
      if (c !== null) return c;
      app.beep();
    }
  } finally {
    app.smartKey.suspended = false;
  }
}

export async function fixkeyMenu(app: App, s: Settings) {
  const rows = () => {
    const n = Object.keys(s.smartKeyDefs).length;
    const esc = hi(showCode(s.smartKeyEscape));
    return [
      ` SmartKey is ${s.smartKey ? "{ON}" : "{OFF}"}.   Escape character ${esc}.   Lead-in character ${s.smartKeyLeadIn < 0 ? "{none}" : hi(showCode(s.smartKeyLeadIn))}.`,
      ` ${n} key${n === 1 ? "" : "s"} defined, using ${spaceUsed(s.smartKeyDefs)} of ${HEAP_SPACE} bytes.`,
      "",
      ` To define a key type ${esc} key definition ${esc}     To undo a key: ${esc} key ${esc}`,
      ` ${esc}${esc} switches between ASCII and HEX definitions (e.g. ${esc}\\12h${esc} makes \\ a ^R)`,
      "",
      "                             {COMMAND MENU}",
      `   {1}  Pack and Save current definitions    {5}  Clear current definitions`,
      `   {2}  Load a definition file               {6}  Alter escape character`,
      `   {3}  List contents of a definition file   {7}  ${s.smartKey ? "Terminate" : "Start"} SMARTKEY`,
      `   {4}  List current definitions             {8}  Alter lead-in character`,
      `   {0}  Exit`,
    ];
  };
  const panel = new BoxPanel("SMARTKEY", rows);
  for (;;) {
    app.cmd = "";
    const k = (await app.withPanel(panel, () => app.input.next())).k;
    if (k === "0" || k === "Esc" || k === "^U") return;
    app.cmd = k.length === 1 ? k : "";
    switch (k) {
      case "1": {
        const r = await app.prompt("Definition file to save to?", { file: true, maxLength: 64 });
        if (r.kind !== "ok" || !r.value.trim()) break;
        try {
          await app.host.fs.write(app.resolvePath(defFileName(r.value)), writeDefFile(s.smartKeyEscape, s.smartKeyDefs));
          await app.directory.load(app.logged);
        } catch (e) {
          await app.message(`Can't save ${defFileName(r.value)}: ${(e as Error).message}`);
        }
        break;
      }
      case "2":
      case "3": {
        const r = await app.prompt(k === "2" ? "Definition file to load?" : "Definition file to list?", { file: true, maxLength: 64 });
        if (r.kind !== "ok" || !r.value.trim()) break;
        const name = defFileName(r.value);
        const path = await app.findExisting(app.resolvePath(name));
        const bytes = path ? await app.host.fs.read(path).catch(() => null) : null;
        const def = bytes ? readDefFile(bytes) : null;
        if (!bytes) {
          await app.message(`Can't find ${name}.`);
          break;
        }
        if (!def) {
          await app.message(`${name} is not a SmartKey definition file.`);
          break;
        }
        if (k === "3") {
          await app.message([`${name}:  escape character ${showCode(def.escape)}`, "", ...definitionList(def.defs, app.fb.cols - 2)]);
          break;
        }
        s.smartKeyDefs = def.defs;
        if (def.escape !== s.smartKeyLeadIn) s.smartKeyEscape = def.escape;
        app.smartKey.reset();
        await app.saveSettings();
        break;
      }
      case "4":
        await app.message(definitionList(s.smartKeyDefs, app.fb.cols - 2));
        break;
      case "5":
        if (await app.ask("Clear all current definitions (Y/N)?")) {
          s.smartKeyDefs = {};
          await app.saveSettings();
        }
        break;
      case "6": {
        const c = await rawKey(app, "Press the new escape character.");
        if (c === null) break;
        if (c === s.smartKeyLeadIn) await app.message("That is the lead-in character.");
        else s.smartKeyEscape = c;
        break;
      }
      case "7":
        s.smartKey = !s.smartKey;
        app.smartKey.reset();
        break;
      case "8": {
        const c = await rawKey(app, "Press the new lead-in character (Space for none).");
        if (c === null) break;
        if (c === s.smartKeyEscape) await app.message("That is the escape character.");
        else s.smartKeyLeadIn = c === 0x20 ? -1 : c;
        app.smartKey.reset();
        break;
      }
      default:
        app.beep();
    }
  }
}
