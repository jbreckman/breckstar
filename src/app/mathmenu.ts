/**
 * The calculator (^QM): the Math Menu. Type an equation and press Enter;
 * the answer shows at "Last result:". ^R restores the last equation, ^U
 * (or Enter on an empty equation) quits.
 */
import { evaluate, formatResult, MathError } from "../core/mathexpr";
import type { App } from "./app";
import { drawBox, editField, Field, type Panel } from "./ui";

/** The fixed lower part of the menu (verified from the image, p.124). */
const MATH_ROWS = [
  "",
  " {+} add        {*} multiply   {int} integer      {exp} e^x      {sin} sine",
  " {-} subtract   {/} divide      {ln} base e log   {sqr} sq root  {cos} cosine",
  " {^} exponentiate            {log} base 10 log  {atn} arc tan  {tan} tangent",
];

export const MSG_CANT_DO = "Can't do that equation. Check it for correctness.";
export const MSG_TOO_COMPLEX = "Equation is too complex. Break it up into smaller ones.";
export const MSG_PARENS = "Mismatched parentheses.";

/** WordStar's message for an equation that can't be calculated, or null if it evaluates. */
export function checkEquation(eq: string): { value: number } | { error: string } {
  let depth = 0;
  let max = 0;
  for (const c of eq) {
    if (c === "(") max = Math.max(max, ++depth);
    else if (c === ")" && --depth < 0) return { error: MSG_PARENS };
  }
  if (depth !== 0) return { error: MSG_PARENS };
  if (max > 32) return { error: MSG_TOO_COMPLEX };
  try {
    const v = evaluate(eq);
    if (Math.abs(v) >= 1e64) return { error: MSG_CANT_DO };
    return { value: Math.abs(v) < 1e-63 ? 0 : v };
  } catch (e) {
    if (e instanceof MathError) return { error: MSG_CANT_DO };
    if (e instanceof RangeError) return { error: MSG_TOO_COMPLEX };
    throw e;
  }
}

export async function mathMenu(app: App, _ed?: unknown) {
  const field = new Field("");
  const rows = () => {
    const pad = " Type a math equation.".padEnd(46);
    return [pad + "Last result: " + formatResult(app.lastMath).replace(/[{}]/g, (c) => c + c), " {◄┘} calculate          {^R} restore last equation                     {^U} quit", ...MATH_ROWS];
  };
  const panel: Panel = {
    height: () => rows().length + 3,
    draw: (fb, row) => {
      const used = drawBox(fb, row, "MATH MENU", rows());
      fb.fill(row + used, 0, fb.cols, 32, 0);
      field.draw(fb, row + used, 0);
    },
  };
  const prevCmd = app.cmd;
  app.cmd = "QM";
  try {
    await app.withPanel(panel, async () => {
      for (;;) {
        field.value = "";
        field.cursor = 0;
        // ^R recalls the last equation (the prompt's recall key is the calculator's own).
        const r = await editField(app.input, field, { recall: "math-equation", maxLength: app.fb.cols - 1 }, app);
        if (r.kind !== "ok" || !r.value.trim()) return;
        const eq = r.value.trim();
        app.lastEquation = eq;
        const res = checkEquation(eq);
        if ("error" in res) {
          await app.message(res.error);
          continue;
        }
        app.lastMath = res.value;
      }
    });
  } finally {
    app.cmd = prevCmd;
  }
}
