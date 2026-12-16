# BreckStar

[![Build](https://github.com/jbreckman/breckstar/actions/workflows/build.yml/badge.svg)](https://github.com/jbreckman/breckstar/actions/workflows/build.yml)

**[Run it in your browser](https://jbreckman.github.io/breckstar/app/)** ·
**[Download for macOS, Windows or Linux](https://jbreckman.github.io/breckstar/)**

BreckStar is a recreation of WordStar Professional Release 5 (1988) that runs as a desktop
app (Electron, macOS / Windows / Linux) and in a web browser. The screens,
menus, dialog boxes, messages and keystrokes follow the Release 5 manual. It
opens and saves WordStar files, Final Draft (.fdx), RTF, Word (.docx), HTML
and plain text.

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

It starts at the Opening Menu. `D` opens (or creates) a document, `S` starts
a new one with Speed Write (it is named when you save it), and `N` opens a
nondocument. Everything after that is WordStar 5: `^K` block & save, `^O`
onscreen format, `^P` print controls, `^Q` quick functions, `^J` help, and
`Esc` shorthand. `^KD` saves and returns to the Opening Menu, and `X` exits.
`W` opens the settings.

The help level starts at 2 (no Edit Menu, menus after a pause); `^JJ`
changes it.

New documents start ragged right and without the ruler line. WordStar
started with both on. `^OJ` and `^OT` turn them on for a document, and the
settings (`4` and `5`) change where new documents start.

Some conveniences WordStar didn't have:

- **Spelling marks:** misspelled words get a red wavy underline (words in
  capitals, like character cues, are left alone). `A` at the Spelling Check
  Menu (`^QN`, `^QL`) adds a word to your personal dictionary; settings `0`
  lists the words and takes them out again, and `9` turns the marks off.
- **Typeahead:** at a file name prompt, the directory shows only the files
  that start with what you've typed so far.
- **Save as a type:** `^KT` shows the file types under the name; `Tab`
  chooses one and changes the extension to match.
- **Small screens:** while you're just editing, the text keeps its size on
  a short window (a tablet's keyboard taking half the screen) and shows
  fewer lines; it shrinks only while a menu needs the room.
- **Cursor:** a block over the character, as on most PCs of the day (settings
  `8` switches to a thin underline).

Release 5 features include:

- **Auto-align:** paragraphs realign as you type (`^OA` turns it off).
- **Windows:** `^OK` opens a second file below the first or moves between
  them, `^OM` sizes a window, `^KA` / `^KG` copy or move a block from the
  other window.
- **Notes:** `^ON` makes footnotes, endnotes, annotations, comments and
  index entries, typed in a window at the bottom of the screen. They are
  numbered for you (`.f#`, `.e#`), print at the foot of the page or at the
  end (`.pe`, `.cv`), and are saved in WordStar 5's own format.
- **Paragraph numbers** (`^OZ`, `.p#`) and **line numbers** (`.l#`).
- **Dialog boxes:** Print (`P`, `^KP`) and Margins & Tabs (`^OL`, `^OR`,
  `^OI`, `^OS`), which put dot commands such as `.lm 1"` in the text.
  Dot commands take inches (`.rm 6.5"`) and relative values (`.lm +.5"`).
- **Block commands:** word count (`^K?`), sort (`^KZ`), sentence case
  (`^K.`), save as (`^KT`), and appending with `^KW`.
- **Print controls:** dot leaders (`^P.`) and the extended character menu
  (`^P0`).

### Keys that are not in WordStar

| Key | What it does |
| --- | --- |
| F12 | Settings screen (also `W` at the Opening Menu, and *Settings…* in the macOS app menu) |
| F11 | Full screen (in the Windows and Linux app, maximizing the window also goes full screen, over the taskbar; settings `6` turns that off) |
| Cmd/Ctrl + `=` and `-` | Bigger / smaller characters |
| Cmd+C, Cmd+V (Mac); Ctrl+Ins, Shift+Ins | Copy the marked block to the clipboard; paste (can be turned off in settings) |
| Alt + numpad digits | Type any IBM PC character by its code, as on a PC |

The PC keys map the way WordStar 5 mapped them on an IBM PC. The arrows are
`^E ^X ^S ^D`. PgUp and PgDn are `^R ^C`. Home and End are `^QS ^QD`.
Ctrl-Home and Ctrl-End are `^QR ^QC`. Ins is `^V`, Del is Del, Backspace is
`^H`, and Tab is `^I`.

### SmartKey

SmartKey 3.2 (FBN Software, 1982) was a CP/M program that sat between the
keyboard and WordStar and let you redefine any key as a string of
keystrokes. It is built in and on by default. Its escape character is
`` ` ``: press it to start a definition and again to finish it. SmartKey
shipped with ESC, but WordStar needs ESC, as SmartKey's manual itself warns.
Function keys and control keys can be defined and used inside definitions.

| Type | What it does |
| --- | --- |
| <code>&#96;</code> key definition <code>&#96;</code> | Defines the key. <code>&#96;@Sincerely,^M&#96;</code> makes `@` type "Sincerely," and Enter. |
| <code>&#96;</code> key <code>&#96;</code> | Returns the key to normal |
| <code>&#96;&#96;</code> | Switches between ASCII and HEX entry. |

- **The echo line:** while you type a definition, it is echoed on the line
  under the cursor, as SmartKey did. Control keys show as `^M`.
- **Definitions:** they are not recursive, they share SmartKey's 509 bytes,
  and they are kept with the settings.
- **The escape character:** while SmartKey is on, `` ` `` can't be typed. To
  type one, give another key its code in HEX mode, change the escape
  character, or turn SmartKey off.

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
| none, or any other | WordStar document (soft returns, print controls, dot commands, and Release 5 notes and paragraph numbers) |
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

With a mouse, clicking does what a tap does (on any computer, with or
without the toolbar): click a highlighted key, a file or the text.

### Printing

`P` at the Opening Menu, or `^KP` then `P` while editing, opens the Print
dialog box: file, pages (`All` or `1-3,5`), all/even/odd pages, printer,
where to send the output, pausing, form feeds, nondocument and copies.
`F10` prints. The printers are:

| Printer | Output |
| --- | --- |
| `SYSTEM` | The system print dialog |
| `PDF` | A PDF file (desktop) or the print dialog (browser) |
| `ASCII` | Formatted text |
| `PRVIEW` | A formatted preview you can open in the editor |
| `XTRACT` | Text without headers, footers or page breaks |

*Redirect output to* sends the output to a file. Merge printing (`M`), `.AV` / `.DF`
/ `.RV` / `.IF` and the other merge commands, index (`I`) and table of
contents (`T`) are supported.

## Downloads

The [download page](https://jbreckman.github.io/breckstar/) always has the
newest build. The files are also on the
[latest release](https://github.com/jbreckman/breckstar/releases/tag/latest).

| System | File |
| --- | --- |
| macOS, Apple silicon | [BreckStar-mac-arm64.dmg](https://github.com/jbreckman/breckstar/releases/download/latest/BreckStar-mac-arm64.dmg) |
| macOS, Intel | [BreckStar-mac-x64.dmg](https://github.com/jbreckman/breckstar/releases/download/latest/BreckStar-mac-x64.dmg) |
| Windows installer (x64 and ARM) | [BreckStar-win-setup.exe](https://github.com/jbreckman/breckstar/releases/download/latest/BreckStar-win-setup.exe) |
| Windows, no install (x64) | [BreckStar-win-portable-x64.exe](https://github.com/jbreckman/breckstar/releases/download/latest/BreckStar-win-portable-x64.exe) |
| Linux (x64) | [BreckStar-linux-x86_64.AppImage](https://github.com/jbreckman/breckstar/releases/download/latest/BreckStar-linux-x86_64.AppImage) |

### How they are built

Nothing built is kept in the repository. On every push to `master`,
[the Build workflow](.github/workflows/build.yml) runs on GitHub Actions:

1. **Tests:** the typecheck and the unit tests.
2. **Installers:** built on GitHub's macOS, Windows and Linux machines.
3. **Release:** the installers replace the files of the release tagged
   `latest`, so the download links never change.
4. **Site:** `site/index.html` (the download page) and the browser version
   (in `app/`) are published to GitHub Pages.

You can also start it by hand from the Actions tab (*Run workflow*).

### Installers you build yourself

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

The apps are not signed with a developer certificate, so the computer asks
before opening them the first time:
- **macOS:** open the app once, then choose *Open Anyway* under *System
  Settings → Privacy & Security*.
- **Windows:** choose *More info → Run anyway* in the SmartScreen warning.
- **Linux:** make the AppImage executable (`chmod +x`).

## Differences from the original

- **Added:** the settings screen, zoom, themes, clipboard keys, SmartKey
  and the modern file formats.
- **Not in the manual's pictures:** the classic `^K`, `^O`, `^P`, `^Q` and
  Notes menus of Release 5 are not shown in its manual. They are Release 4's
  menus with the new commands added. The note window, the `^OZ`, `^ONG` and
  `^ONV` prompts and the `^P0` menu are reconstructions too.
- **Left out:** TelMerge and electronic mail, PC-Outline, printer
  installation, fonts and colours for particular printers (`^P=`, `^P-`,
  `^P?`, `^P!`), and the pull-down menus of help level 4.
- **Messages and help:** text the manual doesn't quote was written in
  WordStar's style. This covers some prompts, the help screens, and the
  Opening Menu `?` screen.
- **Function keys:** Ctrl-F1 to Ctrl-F10 are reconstructions. All function
  keys and their labels can be changed (settings, `O`).
- **Hardware features:** the printer drivers, the serial number and the
  floppy-disk prompts have no modern equivalent and are left out.
- **Print formatting:** proportional fonts, microjustification, newspaper
  columns (`.co`), `.BP`, `.LQ`, `.BN`, `.SR`, `.X*` and the 4000-character
  merge limit are accepted but have no effect.

## Credits and licences

- **Character set fonts:** from *The Ultimate Oldschool PC Font Pack* by
  VileR, CC BY-SA 4.0 (`src/assets/FONT-LICENSE-CC-BY-SA-4.0.txt`).
- **Spelling dictionary:** from the `en_US` Hunspell dictionary from
  wordlist.sourceforge.net (`src/assets/dict/LICENSE-dictionary-en.txt`),
  checked with nspell.
- **Thesaurus:** WordNet 3.1, Copyright 2006 by Princeton University
  (`src/assets/LICENSE-wordnet.txt`). It is built from the `wordnet-db`
  package when the app is built.
- **Trademarks:** WordStar is a trademark of its owner. This project is not
  affiliated with or endorsed by them, and contains no MicroPro code or text
  beyond the command names and screen layouts needed for compatibility.
