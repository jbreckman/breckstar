# WordStar 4

A recreation of WordStar Professional Release 4 (1987) that runs as a desktop
app (Electron, macOS / Windows / Linux) and in a web browser. The screens,
menus, messages and keystrokes follow the WordStar 4 manual. It opens and
saves WordStar files, Final Draft (.fdx), RTF, Word (.docx), HTML and plain
text.

## Running it

```sh
npm install

npm run dev            # browser version at http://localhost:5173
npm run electron:dev   # desktop version, reloading as you edit
npm run electron       # desktop version from a production build
npm run dist           # installers for every platform in release/
npm run dist:mac       # or just one platform (also dist:win, dist:linux)

npm test               # unit tests
npm run typecheck
```

`npm run build` makes the browser version in `dist/`. It is a static site and
can be served from any web server.

## Using it

It starts at the Opening Menu. `D` opens (or creates) a document and `N` a
nondocument. Everything after that is WordStar 4: `^K` block & save, `^O`
onscreen format, `^P` print controls, `^Q` quick functions, `^J` help, and
`Esc` shorthand. `^KD` saves and returns to the Opening Menu, and `X` exits.

### Keys that are not in WordStar

| Key | What it does |
| --- | --- |
| F12 | Settings screen (also `S` at the Opening Menu, and *Settings…* in the macOS app menu) |
| F11 | Full screen |
| Cmd/Ctrl + `=` and `-` | Bigger / smaller characters |
| Cmd+C, Cmd+V (Mac); Ctrl+Ins, Shift+Ins | Copy the marked block to the clipboard; paste (can be turned off in settings) |
| Alt + numpad digits | Type any IBM PC character by its code, as on a PC |

The PC keys map the way WordStar 4 mapped them on an IBM PC. The arrows are
`^E ^X ^S ^D`. PgUp and PgDn are `^R ^C`. Home and End are `^QS ^QD`.
Ctrl-Home and Ctrl-End are `^QR ^QC`. Ins is `^V`, Del is Del, Backspace is
`^H`, and Tab is `^I`.

### SmartKey

SmartKey 3.2 (FBN Software, 1982) was a CP/M program that sat between the
keyboard and WordStar and let you redefine any key as a string of
keystrokes. It is built in and on by default. Its escape character is `~`:
SmartKey shipped with ESC, but WordStar needs ESC, as SmartKey's manual
itself warns.

| Type | What it does |
| --- | --- |
| `~` key definition `~` | Defines the key. `~@Sincerely,^M~` makes `@` type "Sincerely," and Enter. |
| `~` key `~` | Returns the key to normal |
| `~~` | Switches between ASCII and HEX entry. In HEX, `~\12h~` makes `\` a `^R`. |

- **The echo line:** while you type a definition, it is echoed on the line
  under the cursor, as SmartKey did. Control keys show as `^M`.
- **Definitions:** they are not recursive, they share SmartKey's 509 bytes,
  and they are kept with the settings.
- **The escape character:** while SmartKey is on, `~` can't be typed. To type
  one, give another key its code in HEX mode: ``~~ ~`7Eh~ ~~`` makes `` ` ``
  type `~`. Or change the escape character, or turn SmartKey off.

Settings `Z` opens SmartKey's FIXKEY menu:

- **Definition files:** save, load and list them (`.DEF`, SmartKey's own 1K
  format).
- **Current definitions:** list or clear them.
- **Escape character:** change it.
- **Terminate SmartKey:** turn it off, or start it again.
- **Lead-in character:** none by default. From SmartKey's application note
  02/82, it tags the next key: with `` ` `` as lead-in, `` `a `` is a
  separate key from `a` that you can define, and ``` `` ``` types a `` ` ``.

**Not carried over from SmartKey:**

- SmartKey sent the program a Return after each definition. In WordStar that
  would insert a line break, so it isn't sent here.
- The CP/M installation options (8-bit key codes, terminal function strings,
  console status and warm boot handling) have no use here.

### The Ctrl key

On the settings screen you choose which physical key acts as WordStar's Ctrl:
Ctrl (the default), Cmd, Ctrl or Cmd, Alt/Option, or Ctrl or Alt.

In a browser, some Ctrl keys belong to the browser: Ctrl+W, Ctrl+N and Ctrl+T
cannot be captured in a normal tab. Press F11 for full screen, where WordStar
gets them (in Chrome and Edge). Or choose a different Ctrl key, or use the
desktop app.

### Screen size and scale

The screen fills the window. It is never smaller than 80 × 25 characters:
when the window is too small to show 80 × 25 at the chosen size, the
characters shrink to fit. It is never wider than 256 columns. Menus stay 80
columns wide and are centred.

On the settings screen you can set:

- the zoom (`Auto`, the largest whole-pixel size that fits, or a fixed scale);
- whether to fill the window or keep a classic 25-, 43- or 50-line screen;
- a 4:3 CRT shape;
- the font: VGA, MDA, EGA or CGA character sets;
- colours: white, green or amber monochrome, colour, blue, or paper.

### Files

The file type is chosen by the extension:

| Extension | Saved as |
| --- | --- |
| none, or any other | WordStar 4 document (soft returns, print controls, dot commands) |
| `.fdx` | Final Draft. Screenplay elements (scene heading, action, character, dialogue, parenthetical, transition) are recognised from their margins. |
| `.rtf`, `.docx`, `.htm`/`.html`, `.txt` | That format, with bold, underline, italics, strikeout, centring, justification and page breaks carried across |

`N` (open a nondocument) always reads and writes plain text. Saving makes a
`.BAK` of the previous version, as WordStar did; you can turn this off.

In a browser, files live on drive A:, which is stored in that browser.
- **Upload and download:** use the settings screen (F12): `1` uploads files
  from your computer, `2` downloads one, and you can also drop files onto the
  window.
- **A real folder:** in Chrome and Edge, `3` makes a folder on your computer
  drive B:.
- **Running commands:** `R` (run a DOS command) needs the desktop app.

### Phones and tablets

On a touch screen (or with *Touch toolbar* set to `On` on the settings
screen) a row of keys appears under the WordStar screen:

| Button | What it does |
| --- | --- |
| Ctrl | The next key you type is a control key. Tap Ctrl, then `k`, then `d` for `^KD`. It lights up while it is waiting. |
| Esc, Tab, Del | Those keys |
| ← ↑ ↓ → | `^S ^E ^X ^D` |
| ^K, ^Q | The block & save and quick menus |
| ⚙ | The settings screen (F12 on a keyboard) |
| ⌨ | Shows or hides the on-screen keyboard |

- **Tap a highlighted key** on a menu, the function-key bar or a `(Y/N)`
  question to press it.
- **Tap a file** in the directory to open it.
- **Tap the text** to move the cursor there.
- **Swipe up or down** to scroll (`^Z` / `^W`).

The screen shrinks to stay above the on-screen keyboard.

### Printing

At the `Name of printer?` question:

| Printer | Output |
| --- | --- |
| `SYSTEM` | The system print dialog |
| `PDF` | A PDF file (desktop) or the print dialog (browser) |
| `ASCII` | Formatted text |
| `PRVIEW` | A formatted preview you can open in the editor |
| `XTRACT` | Text without headers, footers or page breaks |

`ASCII>name` sends the output to a file. Merge printing (`M`), `.AV` / `.DF`
/ `.RV` / `.IF` and the other merge commands, index (`I`) and table of
contents (`T`) are supported.

## Installers

`npm run dist` writes these to `release/`:

| System | Files |
| --- | --- |
| macOS (Apple silicon and Intel) | `.dmg` and `.zip` |
| Windows (x64 and ARM) | `…-win-setup.exe` (installer with both), `…-win-portable-x64.exe` (no install), `.zip` |
| Linux (x64) | `.AppImage` |

On a Mac the app opens WordStar files (`.ws`, `.ws4`, `.wsd`) when you
double-click them, and is offered for `.fdx`, `.rtf`, `.docx` and `.txt`
under *Open With*. The Windows installer installs for the current user only,
so it does not register file types: use *Open with* there. Files with no
extension can be opened with *Open With* or dragged onto the window.

The apps are not signed with a developer certificate. On a Mac,
right-click the app and choose *Open* the first time, or allow it under
*System Settings → Privacy & Security*. On Windows, choose *More info → Run
anyway* in the SmartScreen warning.

## Differences from the original

- **Added:** the settings screen, zoom, themes, clipboard keys, SmartKey
  and the modern file formats.
- **Messages and help:** text the manual doesn't quote was written in
  WordStar's style. This covers some prompts, the help screens, and the
  Opening Menu `?` screen.
- **Function keys:** Ctrl-F1 to Ctrl-F10 are reconstructions. All function
  keys and their labels can be changed (settings, `O`).
- **Hardware features:** the printer drivers, the serial number and the
  floppy-disk prompts have no modern equivalent and are left out.
- **Print formatting:** proportional fonts, microjustification, `.BP`, `.LQ`,
  `.BN`, `.SR`, `.X*` and the 4000-character merge limit are accepted but
  have no effect.

## Credits and licences

- **Character set fonts:** from *The Ultimate Oldschool PC Font Pack* by
  VileR, CC BY-SA 4.0 (`src/assets/FONT-LICENSE-CC-BY-SA-4.0.txt`).
- **Spelling dictionary:** from the `en_US` Hunspell dictionary from
  wordlist.sourceforge.net (`src/assets/dict/LICENSE-dictionary-en.txt`),
  checked with nspell.
- **Trademarks:** WordStar is a trademark of its owner. This project is not
  affiliated with or endorsed by them, and contains no MicroPro code or text
  beyond the command names and screen layouts needed for compatibility.
