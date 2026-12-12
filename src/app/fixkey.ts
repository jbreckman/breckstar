/**
 * SmartKey's utility menu, reached from the settings screen: save, load and
 * list definition files, list and clear the current definitions, change the
 * SMART and SS (supershift) keys, terminate.
 */
import type { App } from "./app";
import { escapeRich } from "./app";
import type { Settings } from "./settings";
import { CAPACITY, defsFromCodes, defsToCodes, keyToCode, readDefFile, showCode, showDefinition, type SmartDefs, spaceUsed, writeDefFile } from "./smartkey";
import { BoxPanel } from "./ui";

const hi = (s: string) => `{${escapeRich(s)}}`;
const ssChar = (s: Settings) => (s.smartKeyLeadIn >= 0 ? String.fromCharCode(s.smartKeyLeadIn) : "~");

/** Definitions in columns, for listing. */
export function definitionList(defs: SmartDefs, width: number, ss = "~"): string[] {
  const items = Object.keys(defs)
    .sort()
    .map((k) => showDefinition(k, defs[k], ss));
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
    const ss = s.smartKeyLeadIn < 0 ? "" : showCode(s.smartKeyLeadIn);
    return [
      ` SmartKey is ${s.smartKey ? "{ON}" : "{OFF}"}.   SMART key ${esc}.   SS (supershift) key ${ss ? hi(ss) : "{none}"}.`,
      ` ${n} key${n === 1 ? "" : "s"} defined, using ${spaceUsed(s.smartKeyDefs)} of ${CAPACITY} keystrokes.`,
      "",
      ` To define a key type ${esc} key definition ${esc}     To undo a key: ${esc} key ${esc}`,
      ss ? ` ${hi(ss)} before a key makes it another key (${hi(ss + "a")} is not ${hi("a")});  ${hi(ss + ss)} types ${hi(ss)}` : "",
      "",
      "                             {COMMAND MENU}",
      `   {1}  Pack and Save current definitions    {5}  Clear current definitions`,
      `   {2}  Load a definition file               {6}  Alter SMART key`,
      `   {3}  List contents of a definition file   {7}  ${s.smartKey ? "Terminate" : "Start"} SMARTKEY`,
      `   {4}  List current definitions             {8}  Alter SS (supershift) key`,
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
          const { codes, skipped } = defsToCodes(s.smartKeyDefs, ssChar(s));
          await app.host.fs.write(app.resolvePath(defFileName(r.value)), writeDefFile(s.smartKeyEscape, codes));
          await app.directory.load(app.logged);
          if (skipped) await app.message(`${skipped} definition${skipped === 1 ? "" : "s"} with function keys or other PC keys could not be saved in a definition file.`);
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
          await app.message([`${name}:  SMART key ${showCode(def.escape)}`, "", ...definitionList(defsFromCodes(def.defs, ssChar(s)), app.fb.cols - 2, ssChar(s))]);
          break;
        }
        s.smartKeyDefs = defsFromCodes(def.defs, ssChar(s));
        if (def.escape !== s.smartKeyLeadIn) s.smartKeyEscape = def.escape;
        app.smartKey.reset();
        await app.saveSettings();
        break;
      }
      case "4":
        await app.message(definitionList(s.smartKeyDefs, app.fb.cols - 2, ssChar(s)));
        break;
      case "5":
        if (await app.ask("Clear all current definitions (Y/N)?")) {
          s.smartKeyDefs = {};
          await app.saveSettings();
        }
        break;
      case "6": {
        const c = await rawKey(app, "Press the new SMART key.");
        if (c === null) break;
        if (c === s.smartKeyLeadIn) await app.message("That is the SS key.");
        else s.smartKeyEscape = c;
        break;
      }
      case "7":
        s.smartKey = !s.smartKey;
        app.smartKey.reset();
        break;
      case "8": {
        const c = await rawKey(app, "Press the new SS key (Space for none).");
        if (c === null) break;
        if (c === s.smartKeyEscape) await app.message("That is the SMART key.");
        else s.smartKeyLeadIn = c === 0x20 ? -1 : c;
        app.smartKey.reset();
        break;
      }
      default:
        app.beep();
    }
  }
}
