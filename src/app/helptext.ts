/**
 * The text of WordStar's help screens (^J, J at the Opening Menu, Esc ^J).
 *
 * Each entry is a list of rich-text lines ("{...}" is highlighted) no wider
 * than 78 columns. A line holding only "\f" starts a new screen; otherwise
 * help.ts splits long entries into screens to fit the display.
 *
 * Keys: "^E", "Del", "^\\", "^6", "Esc" (Edit Menu); "^KB", "^K0", '^K"',
 * "^OL", "^PB", "^PM" (Enter), "^POTHER", "^QF", "^Q?", "^QDel" (prefix
 * commands); "^K" "^O" "^P" "^Q" (the menus themselves, shown under the
 * menu box, so kept short); "^O:N" (^O in a nondocument); "STATUS"
 * (^J ?), "DOT" (^J .), "FKEYS" (function and PC keys); "OPEN:D" ... (the
 * Opening Menu commands).
 */

const RAW: Record<string, string> = {
  // ------------------------------------------------------------ Edit Menu
  "^A": `{^A}  WORD LEFT   (or Ctrl and the left arrow key)

Moves the cursor left one word, to the first character of the previous
word. At the beginning of a line, goes to the last word of the line above.`,

  "^B": `{^B}  ALIGN PARAGRAPH

Aligns the paragraph from the line the cursor is on to the next hard
return, between the current margins (including a temporary indent set with
{^OG}, which is then turned off). Lines that are too long have words moved
down; lines that are too short have words moved up. Justification follows
{^OJ} or {.OJ}. Lines above the cursor are not changed.

Put the cursor on the first line of the paragraph to align all of it. After
aligning, the cursor goes to the start of the next paragraph, so you can
press {^B} again to align the next one. Use {^QU} to align the rest of the
file.

If hyphen help is on ({^OH}), aligning stops at each word that could be
hyphenated: move the cursor with {^S} and {^D} and press {-} to hyphenate,
{^B} to move the whole word down, or {^U} to stop hyphen help for this
paragraph.

Aligning does not change text where {.AW off} is in effect.
In nondocuments, {^B} has no effect.`,

  "^C": `{^C}  SCROLL DOWN A SCREEN   (or PgDn)

Moves the text up almost a full screen so you see the next part of the
file. The cursor goes to column 1 on the same row of the screen. At the end
of the file, moves the cursor to the last line.`,

  "^D": `{^D}  RIGHT   (or the right arrow key)

Moves the cursor right one character. At the end of a line, goes to the
beginning of the next line.`,

  "^E": `{^E}  UP   (or the up arrow key)

Moves the cursor up one line. The cursor stays in the same column, or goes
to the end of the line if the line above is shorter.`,

  "^F": `{^F}  WORD RIGHT   (or Ctrl and the right arrow key)

Moves the cursor right one word, to the first character of the next word.
At the end of a line, goes to the first word of the next line.`,

  "^G": `{^G}  ERASE CHARACTER   (or Del)

Erases the character, space or print control at the cursor. The text to the
right moves left to fill the space. At the end of a line, erases the hard
or soft return, joining the next line to this one.

Single characters are not saved for unerase ({^U}).`,

  "^H": `{^H}  BACKSPACE   (or the Backspace key)

Erases the character to the left of the cursor. At the beginning of a line,
erases the return at the end of the line above, joining the two lines.

Single characters are not saved for unerase ({^U}).`,

  "^I": `{^I}  TAB   (or the Tab key)

Moves the cursor to the next tab stop shown on the ruler line ({!} for a
regular tab, {#} for a decimal tab). If the line has no more tab stops,
nothing happens.

With Insert on, inserts spaces and moves the existing text to the tab stop.
With Insert off, moves the cursor over the existing text without changing
it (spaces are added only past the end of the line).

At a decimal tab stop the status line shows {Decimal}: the characters you
type are inserted to the left of the cursor, so a number lines up on its
decimal point, until you type a period.

In nondocuments, inserts a real tab character; tab stops are fixed every 8
columns unless you change the width with {^O}.`,

  "^J": `{^J}  HELP   (or F1)

Displays the Edit Menu and asks which command you want help with. Hold down
the Ctrl key and press the letter of a command (for {^K}, {^O}, {^P} and
{^Q}, then press the second letter of the command).

  {^J ?}   explains the status line, ruler line and flag column.
  {^J .}   lists the dot commands.
  {^J ^J}  changes the help level:
             {3} All menus and prompts are displayed.
             {2} The Edit Menu is not displayed; submenus and prompts are
               displayed (pause after {^K} {^O} {^P} {^Q} or {Esc} to see a menu).
             {1} No menus are displayed; some prompts are displayed.
             {0} No menus are displayed; some prompts are displayed; the
               status line is not displayed.
  {Esc ^J} explains shorthand.

On a help screen, press {Esc} to see the next screen, or {^U} to return to
editing. The help level you choose lasts until you leave WordStar; the
starting level is set with the settings screen (F12).`,

  "^K": `{^K}  BLOCK & SAVE MENU
Saves and abandons files, marks and works with blocks of text, sets place
markers, and copies, renames, erases, prints and inserts files.
Hold Ctrl or not for the second key. Press the Spacebar or {Esc} to cancel.`,

  "^L": `{^L}  FIND/REPLACE AGAIN   (or Ctrl-F2)

Repeats the last find ({^QF}) or find and replace ({^QA}) with the same text
and options, starting from the cursor.`,

  "^M": `{^M}  RETURN   (the Enter key)

With Insert on, ends the line with a hard return ({<} in the flag column)
and starts a new line, indented to the left margin (or the paragraph
margin set with {.PM}). With line spacing set to more than 1 ({^OS} or
{.LS}), extra blank lines are added with soft returns.

With Insert off, just moves the cursor to the beginning of the next line.

Enter also ends a temporary indent ({^OG}) and margin release ({^OX}).
In nondocuments, the new line is indented like the one above when auto
indent ({^6}) is on.`,

  "^N": `{^N}  SPLIT THE LINE

Inserts a hard return at the cursor. The cursor stays where it is and the
text to its right moves down to a new line. Use it to insert a blank line.
{^N} always enters a single return, whatever the line spacing.`,

  "^O": `{^O}  ONSCREEN FORMAT MENU
Sets margins, tabs, line spacing, justification and word wrap, centers
lines, and turns the ruler, print-control display and preview on and off.
Changes made here last for this editing session; use {^OO} or dot commands
to store a format in the document. Press the Spacebar or {Esc} to cancel.`,

  "^O:N": `{^O}  TAB WIDTH (nondocuments)

In a nondocument, {^O} asks for the width of the fixed tab stops. Type 1,
2, 4, 8 or 16 and press Enter. Tab ({^I}) then inserts a tab character and
moves to the next multiple of that width. The default is 8.

The Onscreen Format Menu is not available in nondocuments, which have no
margins, ruler, word wrap or justification.`,

  "^P": `{^P}  PRINT CONTROLS MENU
Inserts print controls into the text. They are shown as {^B}, {^S} and so on,
take no room on paper, and change how the following text prints. Text
between a pair of controls is highlighted. To insert any other control
character, press {^P} and then that key. Press the Spacebar or {Esc} to cancel.`,

  "^Q": `{^Q}  QUICK MENU
Moves the cursor in large steps, finds and replaces text, erases to the
ends of lines, repeats commands, checks spelling and calculates.
Hold Ctrl or not for the second key. Press the Spacebar or {Esc} to cancel.`,

  "^R": `{^R}  SCROLL UP A SCREEN   (or PgUp)

Moves the text down almost a full screen so you see the part of the file
before this one. The cursor goes to column 1 on the same row of the screen.
At the beginning of the file, moves the cursor to the first line.`,

  "^S": `{^S}  LEFT   (or the left arrow key)

Moves the cursor left one character. At the beginning of a line, goes to the
end of the line above.`,

  "^T": `{^T}  ERASE WORD

Erases from the cursor to the end of the word, together with the spaces
after it. A word ends at a space or at one of these punctuation marks:
{. , : ; ! ?} -- the mark itself is not erased (with the cursor on a
punctuation mark, {^T} erases just the mark and the spaces after it). On a
run of spaces, erases the spaces up to the next word.

At the end of a line, erases the hard or soft return (or {^P} Enter),
joining the next line to this one.

The erased text can be restored with {^U}.`,

  "^U": `{^U}  UNDO   (or F2)

Inserts the text you erased most recently at the cursor, wherever the
cursor is now. The cursor stays at the start of the restored text.
Erasures saved for unerase are those made with {^T} {^Y} {^QY} {^Q Del}
{^QT} and {^KY}; single characters erased with {^G}, {Del} or {^H} are not.

Only the last erasure is kept, and each new one replaces it. Unerasing does
not empty the buffer, so you can press {^U} again to make another copy.

An erasure larger than the unerase buffer (500 characters unless changed
in the settings) asks first, because it cannot be restored.

{^U} also cancels prompts, and stops commands that are running: {^QU},
find and replace, spelling checks, hyphen help and repeating shorthand.`,

  "^V": `{^V}  INSERT ON/OFF   (or the Ins key)

Turns Insert on or off. With Insert on (the status line shows {Insert}), what
you type is inserted at the cursor and the text to the right moves over.
With Insert off, what you type replaces the characters at the cursor, and
Enter moves to the next line instead of inserting a return.

The Edit Menu shows the action {^V} will take: "turn insert off" or "turn
insert on".`,

  "^W": `{^W}  SCROLL UP A LINE   (or Ctrl-PgUp)

Moves the text down one line so you see one more line above. The cursor
moves with the text; if its line goes off the screen, the cursor moves to
the bottom line. Use {^QW} to keep scrolling.`,

  "^X": `{^X}  DOWN   (or the down arrow key)

Moves the cursor down one line. The cursor stays in the same column, or goes
to the end of the line if the line below is shorter.`,

  "^Y": `{^Y}  ERASE LINE

Erases the whole line the cursor is on, including its hard or soft return.
The lines below move up. Also erases dot-command lines.
The erased line can be restored with {^U}.`,

  "^Z": `{^Z}  SCROLL DOWN A LINE   (or Ctrl-PgDn)

Moves the text up one line so you see one more line below. The cursor moves
with the text; if its line goes off the screen, the cursor moves to the top
line. Use {^QZ} to keep scrolling.`,

  Del: `{Del}  ERASE CHARACTER

Erases the character, space or print control at the cursor, like {^G}. At
the end of a line, erases the return and joins the next line to this one.
Single characters are not saved for unerase ({^U}).`,

  "^\\": `{^\\}  REDISPLAY

Clears the screen and displays it again.`,

  "^6": `{^6}  SOFT RETURN / AUTO INDENT

In documents, changes the hard return at the end of the cursor line into a
soft return, so the line becomes part of the following paragraph when you
align it with {^B} or {^QU}. The flag column changes from {<} to blank.

In nondocuments, turns auto indent on and off (the status line shows
{Auto-In}). With auto indent on, each new line starts with the same tabs
and spaces as the line above.

Use the 6 key above the letters, not the 6 on the numeric keypad.`,

  Esc: `{Esc}  SHORTHAND

Press {Esc} and then a letter or digit to type the shorthand definition
stored for that key: text, commands, or both. A definition can contain any
keys, including commands such as {^OC}, and can use other shorthands.
{^U} stops a definition that is running.

These {Esc} keys are always available:
  {=}  inserts the result of the last math ({^QM} or {^KM}). At a decimal
       tab stop, the number is lined up on its decimal point.
  {$}  inserts the last result as a dollar amount (1,234.50 -- 2 decimals
       and commas, no dollar sign).
  {#}  inserts the last {^QM} math equation.
  {@}  inserts today's date.            {!}  inserts the current time.
  {?}  displays the definitions so you can add, change or erase them.
  {^J} displays this help.

The shorthand definitions shipped with WordStar:
  {C} Center ({^OC})          {M} Memo           {P} Previous Paragraph
  {S} Sincerely               {T} Transpose Word ({^T^F^U})

To define a shorthand, press {Esc ?} and type the character to define (A-Z
or 0-9; case does not matter). Then type a description (shown on the
Shorthand Menu, up to 50 characters) and the definition (up to 80
characters). To put a control key or Enter into a definition, press {^P}
first and then the key: {^P} Enter shows as {^M}, {^P}{^B} as {^B}. To put the
{^P} print control itself in, press {^P} {^P} and then the second key.
An empty description and definition erases a shorthand. Press Enter at
"Character to be defined?" when you are done.

Shorthand also works at the Opening Menu.`,

  // ------------------------------------------------------------ ^K
  "^KB": `{^KB}  MARK BLOCK BEGINNING   (or F7)

Marks the beginning of a block at the cursor with {<B>}. When the end is also
marked ({^KK}) after it, the text between is highlighted, the markers are
hidden, and the flag column shows {B} and {K} on their lines.

Press {^KB} somewhere else to move the marker, or press it again at the
marker to remove it. In column mode ({^KN}), {^KB} marks the upper left
corner of the column. Block markers are not saved with the file.`,

  "^KK": `{^KK}  MARK BLOCK END   (or F8)

Marks the end of a block at the cursor with {<K>}. The block runs from the
{<B>} marker up to (not including) the character at {<K>}. To include the
return at the end of the last line, mark {<K>} at the start of the next line.

Press {^KK} somewhere else to move the marker, or press it again at the
marker to remove it. In column mode ({^KN}), {^KK} marks the lower right
corner of the column. If {<K>} is before {<B>}, no block is marked.`,

  "^KC": `{^KC}  COPY BLOCK   (or Shift-F8)

Copies the marked block to the cursor position. The original block is
unchanged and is still the marked block. The cursor stays at the start of
the copy.

In column mode, the column is inserted at the cursor column on the lines
below, pushing text to the right (or replacing it with column replace on).`,

  "^KV": `{^KV}  MOVE BLOCK   (or Shift-F7)

Moves the marked block to the cursor position. The block markers move with
the text, so the block is still marked and highlighted in its new place.
Place markers ({^K0}-{^K9}) do not move with the block. Moving a block to a
position inside itself does nothing.

In column mode, the column is taken out of its lines and inserted at the
cursor column. With column replace on, it leaves spaces where it was and
replaces the text it is moved over.`,

  "^KY": `{^KY}  ERASE BLOCK   (or Shift-F5)

Erases the marked block. The cursor can be anywhere; it goes to where the
block was. {^U} restores the erased block at the cursor.

A block larger than the unerase buffer asks first: "The block is too large
to unerase later. Erase anyway (Y/N)?"

In column mode, erases the column and closes the gap (with column replace
on, leaves spaces instead).`,

  "^KH": `{^KH}  BLOCK DISPLAY ON/OFF   (or Shift-F6)

Turns the highlighting of the marked block, and the display of the block
and place markers, off and on. Marking a block or setting a place marker
displays them again.

At help levels 2 and 3, block commands do not work on a hidden block:
press {^KH} to display it first.`,

  "^KW": `{^KW}  WRITE BLOCK TO A FILE

Writes a copy of the marked block to a file. Type the name of the new file
and press Enter, or move to a name in the directory with {^X}. If the file
already exists, WordStar asks: {Y} replaces it, {A} adds the block to the
end of it, and {N} lets you type another name. The block stays in your
document.`,

  "^KR": `{^KR}  INSERT A FILE

Reads another file into the document at the cursor. Type the file name and
press Enter, or pick it from the directory with {^X}. Existing text moves
down. Reading the file you are editing inserts the version last saved on
disk.`,

  "^KN": `{^KN}  COLUMN MODE ON/OFF

Turns column mode on or off (the status line shows {Column}). In column mode
a block is a rectangle: {<B>} marks its upper left corner and {<K>} the
lower right corner, and only the columns between them are marked on each
line. Hard returns do not move with a column block, and dot commands are
not part of it.

Copying or inserting a column pushes the text at the cursor to the right;
erasing or moving one closes the gap. See {^KI} for column replace.`,

  "^KI": `{^KI}  COLUMN REPLACE ON/OFF

Turns column replace on or off. It works only in column mode ({^KN}); the
status line shows {ColRepl} instead of {Column}. With column replace on,
copying, moving or inserting a column overwrites the text at the cursor
instead of pushing it right, and erasing or moving a column leaves spaces
in its place.`,

  "^KM": `{^KM}  BLOCK MATH

Adds up all the numbers in the marked block (regular or column) and shows
the total at the top of the screen; press {Esc} to return to editing.
A number in parentheses or preceded by a hyphen is subtracted. Numbers in
dot-command lines are ignored.

After {^KM}, {Esc =} inserts the total in the text and {Esc $} inserts it as
a dollar amount.`,

  '^K"': `{^K"}  BLOCK TO UPPERCASE

Changes all the lowercase letters in the marked block to uppercase.
Press {^K} and then {"} (do not hold Ctrl for the second key).
`,

  "^K'": `{^K'}  BLOCK TO LOWERCASE

Changes all the uppercase letters in the marked block to lowercase.
Press {^K} and then {'} (do not hold Ctrl for the second key).`,

  "^K.": `{^K.}  BLOCK TO SENTENCE CASE

Changes the marked block so that the first letter of each sentence is
uppercase and everything else is lowercase. A sentence starts after a
period, question mark or exclamation point followed by a space. The word
{I} on its own stays uppercase. Press {^K} and then {.}.`,

  "^K?": `{^K?}  WORD COUNT

Counts the words and characters in the marked block. If no block is
marked, counts the whole file. Dot commands and print controls are not
counted. Press {Esc} to return to editing.`,

  "^KZ": `{^KZ}  SORT BLOCK

Sorts the lines of the marked block. Type {A} for ascending order (A to Z)
or {D} for descending (Z to A). Spaces come first, then symbols, numbers
and letters; upper and lower case sort together. With column mode on
({^KN}), lines are sorted by the text in the marked column, but whole lines
move.`,

  "^KT": `{^KT}  SAVE AND NAME FILE

Saves the document under a new name and returns to the Opening Menu. The
file you opened is not changed. Use it to name a Speed Write document, or
to keep the old version of a file under its own name.

Under the name, the file types: {WordStar}, {Text}, {Word} (.DOCX), {RTF},
{HTML} and {Final Draft} (.FDX). Press {Tab} (or tap one) to choose: the
name's extension changes to match. A name typed with an extension saves as
that type.`,

  "^KS": `{^KS}  SAVE AND RESUME EDITING   (or F6)

Saves the document and continues editing at the same place. Save often:
your work is only on disk after you save it.

When a file is saved over an older version, the older version is kept as
a backup file with the extension .BAK (unless backups are turned off in
the settings).`,

  "^KD": `{^KD}  SAVE DOCUMENT AND RETURN

Saves the document and returns to the Opening Menu. The previous version on
disk is kept as a .BAK file (unless backups are turned off in the
settings).`,

  "^KX": `{^KX}  SAVE AND EXIT WORDSTAR

Saves the document and leaves WordStar.`,

  "^KQ": `{^KQ}  ABANDON CHANGES

Abandons the changes made since you last saved and returns to the Opening
Menu. If you have made changes, WordStar asks first: "Changes have been
made. Abandon anyway (Y/N)?" Press {Y} to
throw them away, or {N} to keep editing.`,

  "^KP": `{^KP}  PRINT A FILE

Prints a file while you keep editing. Press {P} to print or {M} to merge
print, then fill in the Print dialog box (see {P} at the Opening Menu) and
press {F10}.

Printing the file you are editing prints the version last saved on disk.
Ctrl-PrtSc saves the document first and opens the Print dialog box with
it filled in: press {F10} to print.`,

  "^KO": `{^KO}  COPY A FILE

Makes a copy of a file. Type the name of the file to copy, then the name
of the new copy. If a file with the new name exists, WordStar asks whether
to overwrite it.`,

  "^KE": `{^KE}  RENAME A FILE

Gives a file a new name. Type the current name of the file, then the new
name.`,

  "^KJ": `{^KJ}  ERASE A FILE

Erases a file from the disk. Type the name of the file to erase. You can't
erase the file you are editing or a protected file.`,

  "^KL": `{^KL}  CHANGE LOGGED DRIVE/DIRECTORY

Changes the logged drive or directory: the place where WordStar looks for
files you name without a path, and whose files the directory display lists.
Type a drive or directory name; {\\} is the root directory and {..} goes up
one level.`,

  "^KF": `{^KF}  RUN A DOS COMMAND

Runs an operating system command or program and then returns to editing.
Type the command and press Enter. Where the system does not allow
WordStar to run commands, a message says so.`,

  // ------------------------------------------------------------ ^O
  "^OK": `{^OK}  OPEN/SWITCH WINDOW

With one document on the screen, asks for the name of a second file and
splits the screen: your document above, the new one below, with the new
file's ruler line between them. The cursor goes to the new window.

With two windows open, moves the cursor to the other window. The status
line shows {1} or {2} for the window the cursor is in.

Opening a window on the file you are editing shows the version last saved.
Save or abandon a window's file ({^KD} {^KS} {^KQ}) to close that window.`,

  "^OM": `{^OM}  SIZE CURRENT WINDOW

Sets the number of lines in the window the cursor is in; the ruler line
counts as one. Type {0} to give each window the whole screen: the screen
then changes from one file to the other when you press {^OK}.`,

  "^KA": `{^KA}  COPY BLOCK FROM OTHER WINDOW

Copies the block marked in the other window to the cursor. The copy
becomes the block in this window.`,

  "^KG": `{^KG}  MOVE BLOCK FROM OTHER WINDOW

Moves the block marked in the other window to the cursor, removing it
from the other file. The text becomes the block in this window.`,

  "^OA": `{^OA}  AUTO-ALIGN ON/OFF

With auto-align on (the status line shows {Align}), WordStar realigns the
paragraph you are editing to fit the margins as soon as you stop typing or
move the cursor to another line. With auto-align off, edited lines are
left as they are until you press {^B} or {^QU}.

{^OA} turns auto-align off (or on again) for this editing session only.
Text after {.AW off} is never aligned.`,

  "^OL": `{^OL}  MARGINS & TABS: LEFT MARGIN

Opens the Margins & Tabs dialog box at the left margin.

The Margins & Tabs dialog box shows the settings in effect at the cursor,
in inches: left, right and paragraph margins, top, bottom, header and
footer margins, page length, even and odd page offsets, line spacing and
tab stops. Move between them with {Tab} or {Enter}; typing replaces a
setting ({^R} brings it back). {F10} or {^K} puts a dot command for each
change in column 1 above the cursor line ({.lm 1"} {.rm 6"} {.tb ...});
{^U} or {Esc} cancels. Text is realigned as you edit it, or with {^B}.`,

  "^OR": `{^OR}  MARGINS & TABS: RIGHT MARGIN

Opens the Margins & Tabs dialog box at the right margin.

The Margins & Tabs dialog box shows the settings in effect at the cursor,
in inches: left, right and paragraph margins, top, bottom, header and
footer margins, page length, even and odd page offsets, line spacing and
tab stops. Move between them with {Tab} or {Enter}; typing replaces a
setting ({^R} brings it back). {F10} or {^K} puts a dot command for each
change in column 1 above the cursor line ({.lm 1"} {.rm 6"} {.tb ...});
{^U} or {Esc} cancels. Text is realigned as you edit it, or with {^B}.`,

  "^OX": `{^OX}  MARGIN RELEASE

Releases the margins so you can type outside them; the status line shows
{Mar-Rel}. Press {^OX} again, or press Enter, to return to the margins.`,

  "^OI": `{^OI}  MARGINS & TABS: TAB STOPS

Opens the Margins & Tabs dialog box at the tab stops, to set or clear
several at once. Type them separated by spaces or commas, in inches (1.5)
or columns (16); {#} before one makes a decimal tab, for lining numbers up
on their decimal points. Typing {0} clears all tabs; {^R} brings back the
tabs there were, to add to them. {F10} puts a {.tb} line in the document.

Regular tabs show as {!} on the ruler line and decimal tabs as {#}.`,

  "^ON": `{^ON}  NOTES

Shows the Notes Menu:
  {F} footnote      {E} endnote      {A} annotation     {C} comment
  {I} index entry   {D} display or edit the note at the cursor
  {G} find a note   {U} align notes  {V} convert a note {L} spell check notes
A new note is typed in a window at the bottom of the screen; {^KD} puts it
in the document. The reference shows highlighted in the text ({^OD} shows
the first words of each note, and comments and index entries). Footnotes
print at the bottom of the page, endnotes at the end or at {.pe}.
Footnotes and endnotes are numbered for you ({.f#} and {.e#} set the style);
delete a reference to delete its note.`,

  "^OZ": `{^OZ}  PARAGRAPH NUMBER

Puts a paragraph number at the cursor. The prompt shows the number before
it and the new one; press {^S} (or Left) to go up a level, {^D} (or Right)
to go down a level, and Enter to accept. From 2.1.1 the choices are 2.1.2,
2.2, 3 and 2.1.1.1. Numbers change by themselves when you add, delete or
move one. Use {^OZ} on a number to change its level; {Del} deletes it.
{.p#} sets the starting number and the style: {.p# Z.9.z} gives A, A.1, A.1.a.`,

  "^P.": `{^P.}  DOT LEADER

Fills with periods from the cursor to the next tab stop, as in a table
of contents: {Chapter one.........12}.`,

  "^P0": `{^P0}  EXTENDED CHARACTERS

Shows the IBM extended characters and their codes. Type a code and press
Enter to put that character in the text: {21} is §, {20} is ¶, {156} is £.`,

  "^OG": `{^OG}  TEMPORARY INDENT

Sets a temporary left margin one tab stop to the right of the current left
margin; press it again to indent another tab stop. The ruler line shows a
{V} at the temporary margin.

The temporary margin lasts until you press Enter, or until {^B} has aligned
the paragraph using it. Use {^OG} then {^B} to indent an existing paragraph.`,

  "^OF": `{^OF}  RULER FROM TEXT

Sets the ruler from the line the cursor is on.

On a typed ruler line (a line of {L} {R} {P} {!} {#} and {-} characters,
usually begun with {..} so it doesn't print), sets the margins, paragraph
margin and tabs from the characters. On an ordinary line of text, sets the
left and right margins at the first and last characters of the line.`,

  "^OO": `{^OO}  RULER TO TEXT   (or Ctrl-F8)

Inserts the current ruler into the document as a {.RR} dot command above the
cursor line, so the margins and tabs are stored with the file and apply
from that line on.`,

  "^OT": `{^OT}  RULER DISPLAY ON/OFF

Turns the display of the ruler line on or off. The margins and tabs still
work when the ruler is not shown. Whether documents open with the ruler
shown is a setting ({F12}, then {5}); it starts off.`,

  "^OS": `{^OS}  MARGINS & TABS: LINE SPACING

Opens the Margins & Tabs dialog box at the line spacing. Type a number
from 1 to 9: 1 is single spacing, 2 double, and so on. {F10} puts a {.ls}
line in the document. When the spacing is not 1, the status line shows
{LinSp-n}.`,

  "^OC": `{^OC}  CENTER LINE   (or Shift-F2)

Centers the text of the cursor line between the current margins. Spaces
before and after the text are ignored. Centering does not change by itself
when you edit the line: press {^OC} again.`,

  "^OW": `{^OW}  WORD WRAP ON/OFF

Turns word wrap on or off. With word wrap on, a word that would go past
the right margin moves to the next line and the line ends with a soft
return. With word wrap off, you can type past the right margin (WordStar
beeps) until you press Enter.`,

  "^OJ": `{^OJ}  JUSTIFICATION ON/OFF

Turns right justification on or off. With justification on, WordStar puts
soft spaces between words so that every wrapped line ends at the right
margin; with it off, the right edge is ragged. Text already typed changes
when you align it. To store the setting in the document, use {.OJ}.
Whether documents start justified is a setting ({F12}, then {4}); it starts
off.`,

  "^OE": `{^OE}  SOFT HYPHEN

Inserts a soft hyphen at the cursor. It is shown as {=} when it is not at
the end of a line, and prints only if it falls at the end of a line after
aligning. A hyphen you type with the {-} key always prints.`,

  "^OD": `{^OD}  PRINT CONTROL DISPLAY ON/OFF   (or Shift-F1)

Turns the display of print controls ({^B}, {^S} and so on) and soft hyphens
on or off, so you can see how the lines will look when printed. The text
they affect is still highlighted.`,

  "^OH": `{^OH}  HYPHEN HELP ON/OFF

Turns hyphen help on or off. With hyphen help on, aligning ({^B} {^QU})
stops at each word at the end of a line that could be hyphenated. Move the
cursor with {^S} and {^D} and press {-} to put a soft hyphen there, press
{^B} to move the whole word to the next line, or {^U} to stop hyphenating
this paragraph.`,

  "^OP": `{^OP}  PREVIEW ON/OFF

Turns preview on or off. In preview, print controls and dot commands are
hidden, so you see the text much as it will print, and the document is
protected from changes (the status line shows {Preview}). Turn preview off
to edit again.`,

  "^OB": `{^OB}  SOFT SPACE DISPLAY ON/OFF

Turns the display of soft spaces on or off. Soft spaces are the spaces
WordStar adds to justify and indent lines; when displayed they appear as
dots. This command is not shown on the Onscreen Format Menu.`,

  // ------------------------------------------------------------ ^P
  "^PB": `{^PB}  BOLD   (or F4)

Prints the text between a pair of {^B} controls in boldface. On the screen
the text is highlighted. Put one {^PB} before the text and one after it.`,

  "^PS": `{^PS}  UNDERLINE   (or F3 or F5)

Underlines the text between a pair of {^S} controls. Spaces between words
are underlined only if {.UL on} is used.`,

  "^PV": `{^PV}  SUBSCRIPT

Prints the text between a pair of {^V} controls a fraction of a line below
the other text (if the printer allows). {.SR} sets how far.`,

  "^PT": `{^PT}  SUPERSCRIPT

Prints the text between a pair of {^T} controls a fraction of a line above
the other text (if the printer allows). {.SR} sets how far.`,

  "^PX": `{^PX}  STRIKEOUT

Prints hyphens over the characters (except spaces) between a pair of {^X}
controls.`,

  "^PD": `{^PD}  DOUBLE STRIKE

Prints the text between a pair of {^D} controls twice, for a light
boldface.`,

  "^PY": `{^PY}  ITALICS/COLOR

Prints the text between a pair of {^Y} controls in italics, or in the
second ribbon color, depending on the printer.`,

  "^PK": `{^PK}  INDEXING

Marks a word or phrase for the index: put a {^K} before and after it, then
use {I} at the Opening Menu to make the index.

In a header or footer ({.HE} {.FO}), {^K} makes the text alternate sides:
on even-numbered pages the spaces before it are ignored.`,

  "^PH": `{^PH}  OVERPRINT CHARACTER

Prints the next character on top of the one before it, for accents and
special symbols (for example e{^H}' prints an accented e).`,

  "^PM": `{^P} Enter  OVERPRINT LINE

Ends the line with a carriage return but no line feed, so the next line
prints on top of this one. The flag column shows {-}.`,

  "^PF": `{^PF}  PHANTOM SPACE

Prints the printer's "phantom space" character (code 20h), a special
character on some daisy-wheel printers.`,

  "^PG": `{^PG}  PHANTOM RUBOUT

Prints the printer's "phantom rubout" character (code 7Fh), a special
character on some daisy-wheel printers.`,

  "^PO": `{^PO}  BINDING SPACE

Inserts a space that holds two words together: word wrap and aligning
never split a line there. It is shown as {^O} and prints as a space.`,

  "^PC": `{^PC}  PRINT PAUSE

Stops printing at this spot ({Print wait} shows) so you can change the paper
or the print wheel. Continue with {C} at the Printing screen.`,

  "^PI": `{^PI}  COLUMN TAB

Inserts a tab character into the text. It prints as a tab, moving to the
next fixed tab position (every 8 columns).`,

  "^P@": `{^P@}  FIXED POSITION

Makes the rest of the line print starting at the column where the {^@} is,
measured in normal-pitch characters. Use it at the start of each column in
tables that mix pitches or use proportional spacing.`,

  "^PN": `{^PN}  NORMAL PITCH

Changes back to normal pitch (10 characters per inch unless changed with
{.CW}).`,

  "^PA": `{^PA}  ALTERNATE PITCH

Changes to alternate pitch (12 characters per inch unless changed with
{.CW}). Use {^PN} to change back.`,

  "^PL": `{^PL}  FORM FEED

Inserts a form feed: the printer goes on to the next sheet of paper. The
footer and page number are not printed on that page. The flag column shows
{F}.`,

  "^PJ": `{^PJ}  LINE FEED

Ends the line with a line feed instead of a carriage return. The flag column
shows {J}.`,

  "^PQ": `{^PQ}  CUSTOM PRINT CONTROL

Sends a printer code you define with {.XQ} (as hexadecimal codes, for
example {.XQ 1B0E}) -- for a printer feature the other print controls don't
handle.`,

  "^PW": `{^PW}  CUSTOM PRINT CONTROL

Sends a printer code you define with {.XW} (as hexadecimal codes, for
example {.XW 1B0F}) -- for a printer feature the other print controls don't
handle.`,

  "^PE": `{^PE}  CUSTOM PRINT CONTROL

Sends a printer code you define with {.XE} (as hexadecimal codes) -- for a
printer feature the other print controls don't handle.`,

  "^PR": `{^PR}  CUSTOM PRINT CONTROL

Sends a printer code you define with {.XR} (as hexadecimal codes) -- for a
printer feature the other print controls don't handle.`,

  "^POTHER": `{^P}  OTHER CONTROL CHARACTERS

Press {^P} and then any other control key to put that control character in
the text, for example {^P}{^Z}. It is shown as {^} and a letter
and is sent to the printer as is. In nondocuments, {^P} enters any control
character, including {^6} and {^-}.

At find and replace prompts, {^P} also lets you type a control character,
and {^N} stands for a carriage return.`,

  // ------------------------------------------------------------ ^Q
  "^QE": `{^QE}  TOP OF SCREEN   (or Home)

Moves the cursor to the beginning of the first line on the screen. The
text does not move.`,

  "^QX": `{^QX}  BOTTOM OF SCREEN   (or End)

Moves the cursor to the end of the last line on the screen. The text does
not move.`,

  "^QS": `{^QS}  LEFT SIDE OF LINE   (or Ctrl-F9)

Moves the cursor to column 1 of the current line.`,

  "^QD": `{^QD}  RIGHT SIDE OF LINE   (or Ctrl-F10)

Moves the cursor to the end of the current line.`,

  "^QR": `{^QR}  BEGINNING OF FILE   (or Ctrl-Home, F9)

Moves the cursor to the beginning of the file.`,

  "^QC": `{^QC}  END OF FILE   (or Ctrl-End, F10)

Moves the cursor to the end of the file.`,

  "^QP": `{^QP}  PREVIOUS POSITION

Returns the cursor to where it was before the last {^Q} cursor command,
find, go to page or go to marker. Use it right after that command; press
{^QP} again to go back.`,

  "^QV": `{^QV}  LAST FIND OR BLOCK POSITION

Moves the cursor to where the last find ({^QF} {^QA} {^L}) left it, or to
where the last block moved ({^KV}) or erased ({^KY}) used to be, whichever
came last. To undo a move, press {^QV}, then {^KV}: the block is still
marked, and moves back.`,

  "^QB": `{^QB}  BEGINNING OF BLOCK

Moves the cursor to the block beginning marker {<B>}, if it is set.`,

  "^QK": `{^QK}  END OF BLOCK

Moves the cursor to the block end marker {<K>}, if it is set.`,

  "^QF": `{^QF}  FIND TEXT   (or Ctrl-F1)

Finds text. In the Find box, type the text to look for (up to 65
characters); the last text found is shown above the field, and if you leave
the field empty WordStar looks for that again ({^R} brings it back to edit).
Press {Tab} or {Enter} for Options: the field holds the default options
({G}, set on the settings screen); type others to replace them, or a space
for none. Press {F10} or {^K} (or {Enter} on Options) to find, {^U} or {Esc}
to cancel.
  {W}  whole words only
  {U}  ignore uppercase and lowercase
  {B}  search backward from the cursor
  {G}  start at the beginning of the file (the end with {B})
  {?}  a {?} in the find text matches any character
  {n}  a number: find the nth occurrence
Use {^L} to find the next occurrence, and {^QV} to return to the last text
found. In the find text, {^P} lets you type a control character and {^N}
stands for a carriage return.`,

  "^QA": `{^QA}  FIND AND REPLACE   (or Ctrl-F3)

Finds text and replaces it. In the Find & Replace box, type the text to find,
press {Tab}, type the new text (leave it empty to erase what is found), press
{Tab} again for the options, then {F10} or {^K}. The last find and
replacement are shown above their fields. Options:
  {W}  whole words only            {U}  ignore uppercase and lowercase
  {M}  the replacement takes the case of the text it replaces
  {?}  {?} in the find text matches anything
  {A}  align the paragraph after each replacement
  {R}  replace in the rest of the file, from the cursor
  {G}  replace throughout the file, from the beginning (the end with {B})
  {N}  replace without asking      {B}  search backward
  {n}  a number: replace n occurrences
Unless you use {N}, WordStar shows {Replace Y/N} in the status line at each
occurrence: press {Y} to replace it or {N} to skip it. {^U} stops.
Without {G}, {R} or a number, one occurrence is replaced; press {^L} for the
next one.`,

  "^QG": `{^QG}  GO TO CHARACTER FORWARD

Moves the cursor to the next occurrence of a character. Type the character
and press Enter. For example, {^QG} {.} goes to the end of the sentence.`,

  "^QH": `{^QH}  GO TO CHARACTER BACK

Moves the cursor back to the previous occurrence of a character. Type the
character and press Enter.`,

  "^QI": `{^QI}  GO TO PAGE (OR LINE)   (or Ctrl-F4)

Moves the cursor to a page. Type the page number and press Enter. Going
forward, the cursor goes to the first line of the page; going back, to the
last line of the page. In nondocuments, {^QI} goes to a line number.

Type {+} or {-} before the number to move forward or back that many pages
(or lines): {+2} moves forward two pages. {+} or {-} alone moves one.`,

  "^Q?": `{^Q?}  CHARACTER COUNT

Displays the number of characters from the beginning of the file to the
cursor. Press {Esc} to return to editing.`,

  "^QY": `{^QY}  ERASE TO END OF LINE   (or Ctrl-F5)

Erases from the cursor to the end of the line. The return at the end of the
line is not erased. {^U} restores the erased text.`,

  "^QDel": `{^Q Del}  ERASE TO BEGINNING OF LINE   (or Ctrl-F6)

Erases from the beginning of the line up to the cursor; the character at
the cursor and the rest of the line move to the left. {^U} restores the
erased text.`,

  "^QT": `{^QT}  ERASE TO CHARACTER

Erases from the cursor up to (but not including) the next occurrence of a
character. Type the character; you don't need to press Enter. The
character is found after the cursor, on this line or a later one.

Press Enter as the character to erase to the end of the paragraph (the next
hard return, which is kept). {^U} restores the erased text.`,

  "^QU": `{^QU}  ALIGN REST OF FILE   (or Ctrl-F7)

Aligns every paragraph from the cursor to the end of the file, as {^B}
does for one paragraph. Press {^U} to stop. With hyphen help on ({^OH}), it
stops at each word that could be hyphenated.
In nondocuments, {^QU} has no effect.`,

  "^QM": `{^QM}  MATH

Displays the Math Menu. Type an equation and press Enter; the answer shows
after "Last result". Use {+} {-} {*} {/} {^} (exponent) and parentheses, and the
functions int, ln, log, exp, sqr (square root), atn, sin, cos and tan, as
in sin(45). Angles are in degrees. {^R} brings back the last equation to
edit; {^U}, or Enter on an empty equation, returns to editing.

Afterwards, {Esc =} inserts the result in the text, {Esc $} inserts it as a
dollar amount, and {Esc #} inserts the equation.`,

  "^QQ": `{^QQ}  REPEAT

Repeats the next command or character over and over. For example, {^QQ}{^C}
pages down through the file, and {^QQ}{^X} moves down a line at a time.
While it repeats, type a digit to change the speed: {0} is fastest and {9}
slowest (the default is 3). Press any other key to stop.`,

  "^QW": `{^QW}  SCROLL UP CONTINUOUSLY

Scrolls the text down a line at a time, continuously, so you move toward
the beginning of the file. Type a digit to change the speed: {0} is fastest
and {9} slowest (the default is 3). Press any other key to stop.`,

  "^QZ": `{^QZ}  SCROLL DOWN CONTINUOUSLY

Scrolls the text up a line at a time, continuously, so you move toward the
end of the file. Type a digit to change the speed: {0} is fastest and {9}
slowest (the default is 3). Press any other key to stop.`,

  "^QJ": `{^QJ}  THESAURUS

Shows synonyms for the word at the cursor, grouped by meaning and part of
speech, most common first. A word that isn't listed is looked up by its
root ("running" by "run"); failing that, the nearest words alphabetically
are shown: press {Enter} on one to look it up.

  {Enter}   replace the word in the text with the synonym at the cursor
  {L}       show the synonyms of the synonym at the cursor (cross ref)
  {P}       back to the previous word
  {I}       type a word to look up
  {K}       definitions of the word at the cursor ({N} next, {P} previous,
          {^U} back to the synonyms)
  {^U}      return to the text

The cursor keys move between synonyms; {^R} and {^C} show more. A synonym
takes the capitals of the word it replaces, and the paragraph is realigned
if auto-align is on. The thesaurus is WordNet 3.1 (Princeton University).`,

  "^QL": `{^QL}  CHECK SPELLING OF REST   (or Shift-F3)

Checks the spelling of the words from the cursor to the end of the file
(dot-command lines are skipped). At each word not in the dictionary, the
Spelling Check Menu offers:
  {I}  ignore this word for the rest of the check
  {A}  add the word to your personal dictionary
  {B}  bypass the word this time only
  {E}  enter a correction (the paragraph is then realigned if auto-align
       is on; {T} turns auto-align off and on)
  {G}  global replacement: correct the word everywhere in the check
  a number to use one of the suggested spellings
{^U} stops the check.`,

  "^QN": `{^QN}  CHECK SPELLING OF WORD   (or Shift-F4)

Checks the spelling of the word at the cursor (or the next word) and shows
the Spelling Check Menu with suggestions, as for {^QL}. It also checks
words in dot-command lines.`,

  "^QO": `{^QO}  CHECK A TYPED WORD

Asks for a word, checks its spelling, and shows suggestions. You can insert
the word or a suggestion at the cursor, or check another word.`,

  // ------------------------------------------------------------ PC keys
  FKEYS: `FUNCTION KEYS

The function keys type WordStar commands. The labels on the two bottom
lines of the screen show F1-F10 (bottom) and Shift-F1-F10 (top).

        alone           Shift              Ctrl               Alt
  F1    {^J} help         {^OD} display       {^QF} find           {│}
  F2    {^U} unerase      {^OC} center        {^L} find again      {─}
  F3    {^PS} underline   {^QL} check rest    {^QA} find/replace   {┌}
  F4    {^PB} bold        {^QN} check word    {^QI} go to page     {┐}
  F5    {^PS} underline   {^KY} erase block   {^QY} erase right    {└}
  F6    {^KS} save        {^KH} hide block    {^Q Del} erase left  {┘}
  F7    {^KB} begin block {^KV} move block    {^QU} align rest     {┬}
  F8    {^KK} end block   {^KC} copy block    {^OO} ruler to text  {┴}
  F9    {^QR} top of file no page break     {^QS} left side      {├}
  F10   {^QC} end of file page break        {^QD} right side     {┤}

F3 and F5 both underline. Shift-F9 puts {.cp 3} above the
cursor's line (keep the next 3 lines on one page); Shift-F10 puts {.pa}
there (start a new page). The Alt keys type line-drawing characters.
All of these can be changed, and the labels turned off, on the settings
screen.
\f
OTHER KEYS

  Arrow keys       {^E} {^X} {^S} {^D}       Ctrl-left/right  {^A} {^F}
  PgUp / PgDn      {^R} {^C}             Ctrl-PgUp/PgDn   {^W} {^Z}
  Home / End       {^QE} {^QX}           Ctrl-Home/End    {^QR} {^QC}
  Ins              {^V}                Del              erase at the cursor
  Backspace        {^H}                Tab              {^I}
  Enter            {^M}                Ctrl-PrtSc       save, then print

  Alt + numeric keypad digits   type the character with that code (0-255)
  F11              full screen on/off (maximizing the window in the
                   Windows app also goes full screen; {F12} {6} sets it)
  F12              settings screen: display, keyboard, help level,
                   function keys, shorthand and more
  Cmd/Ctrl and =   larger characters       Cmd/Ctrl and -   smaller
  Cmd-C / Ctrl-Ins copy the marked block to the clipboard
  Cmd-V / Shift-Ins paste the clipboard at the cursor

The key used as Ctrl (Ctrl, Cmd or Alt) and the clipboard keys are chosen
on the settings screen.`,

  // ------------------------------------------------------------ ^J ?
  STATUS: `THE SCREEN

The top line is the status line. From left to right it shows:
  the command   the letters of the command being carried out ({KS}, {QA})
  file name     the file you are editing ({Wait} during long operations)
  {P01 L01 C01}   page, line on the page, and column of the cursor
                (nondocuments show the line number and column: {L00001 C01})
  {Insert}        Insert is on ({^V}); {Prtect} if the file is protected
  {Align}         word wrap and aligning are on here ({.AW}); {Mar-Rel}
                when the margins are released ({^OX}); {Preview} in preview
                ({^OP}); {Auto-In} in nondocuments with auto indent ({^6})
  {Spacing-n}     the line spacing, when it is not 1 ({^OS} {.LS})
  {Column}        column mode ({^KN}); {ColRepl} with column replace ({^KI});
                {Decimal} while typing at a decimal tab stop
  {Replace Y/N}   find and replace is waiting for your answer

Below the status line are the menu (at help level 3) and the ruler line.
At the bottom, two lines show what the function keys do: the lower line
for the keys alone, the upper line with Shift (see {^J} F1).

The status line is not shown at help level 0.
\f
THE RULER LINE

The ruler line shows the margins and tabs at the cursor:
  {L}  left margin             {R}  right margin
  {P}  paragraph margin ({.PM})  {V}  temporary indent ({^OG})
  {!}  tab stop                {#}  decimal tab stop
  {-}  any other column

Change the ruler with {^OL} {^OR} {^OI} {^ON} {^OF}, or with dot commands
such as {.LM} {.RM} {.RR}. {^OT} turns the ruler display off and on.
\f
THE FLAG COLUMN

The rightmost column of the screen tells you about each line:
  {<}      the line ends with a hard return (Enter)
  blank  the line ends with a soft return made by word wrap
  {P}      a page break: a new page begins below this line
  {F}      the line contains a form feed ({^PL})
  {^}      the file ends above this line
  {+}      the line continues past the right edge of the screen
  {.}      a dot command that changes the screen display and the printout
  {:}      a dot command that changes only the printout
  {1}      a dot command that changes the screen display and the printout,
         best placed at the beginning of a page
  {?}      a dot command WordStar doesn't recognize
  {-}      the line ends in a return without a line feed ({^P} Enter); the
         next line prints on top of it
  {J}      the line ends with a line feed ({^PJ})
  {B}      the block beginning marker is on this line
  {K}      the block end marker is on this line`,

  // ------------------------------------------------------------ ^J .
  DOT: `DOT COMMANDS

A dot command is a line that starts with a period in column 1, followed by
two letters (upper or lowercase) and usually a number or text. It changes
the page layout or the printing from that point on. Dot-command lines are
shown on the screen (the flag column shows {.} {:} {1} or {?}) but do not
print. They are not word-wrapped; erase one with {^Y}.

Numbers are whole numbers; on/off can also be typed as 1/0. Margins and
lengths are in columns and lines unless shown otherwise.
\f
PAGE LAYOUT
  {.PL} n      page length in lines (default 66)
  {.MT} n      top margin in lines (default 3)
  {.MB} n      bottom margin in lines (default 8)
  {.HM} n      header margin: lines between header and text (default 2)
  {.FM} n      footer margin: lines between text and footer (default 2)
  {.PO} n      page offset: columns added on the left of the paper (default 8)
  {.LM} n      left margin (default 1)
  {.RM} n      right margin (default 65)
  {.PM} n      paragraph margin for the first line of paragraphs (0 = off)
  {.RR} ruler  embedded ruler line: margins and tabs ({^OO} inserts one)
  {.LS} n      line spacing, 1 to 9 (default 1)
  {.LH} n      line height in 48ths of an inch (default 8 = 6 lines/inch)
  {.CW} n      character width in 120ths of an inch (default 12 = 10/inch)
  {.OJ} on/off right justification (default on)
  {.AW} on/off word wrap and aligning (default on)
  {.PA}        start a new page
  {.CP} n      start a new page if fewer than n lines are left on this one
\f
HEADERS, FOOTERS AND PAGE NUMBERS
  {.HE} text   header (also {.H1} {.H2} {.H3} for three header lines)
  {.FO} text   footer (also {.F1} {.F2} {.F3}); # prints the page number
  {.PN} n      set the page number (and turn page numbers back on)
  {.PC} n      column for the page number when there is no footer (28)
  {.OP}        omit page numbers
  {.PG}        print page numbers again

PRINTING
  {.BP} on/off bidirectional printing (default on)
  {.LQ} on/off near letter quality printing (default on)
  {.PS} on/off proportional spacing (default off)
  {.UJ} on/off/dis  microjustification (default dis)
  {.UL} on/off underline the spaces between words (default off)
  {.SR} n      subscript/superscript roll in 48ths of an inch (default 3)
  {.BN} n      sheet feeder bin (0 = no bin selection)
  {.XL} codes  form feed codes for the printer (hexadecimal)
  {.XE} {.XQ} {.XR} {.XW} codes   define custom print controls {^PE} {^PQ} {^PR} {^PW}
  {.RP} n      repeat printing the document n times
  {.FI} file   print another file here (chain or nest files)
\f
COMMENTS, INDEX AND TABLE OF CONTENTS
  {..} text    comment: shown on the screen, never printed
  {.IG} text   comment (ignore), the same as {..}
  {.IX} entry  index entry (entry,subentry; -entry for a cross reference)
  {.TC} text # table of contents entry; # prints the page number
              ({.TC1} through {.TC9} make separate tables)

MERGE PRINTING
  {.DF} file   data file to read values from
  {.RV} names  read variables from the data file, in order
  {.AV} name   ask for a variable's value at print time ({.AV} "prompt",name)
  {.SV} name=text  set a variable, or define a print format
  {.MA} name=equation  set a variable to the result of math
  {.IF} cond   print the following text only if the condition is true
  {.EL}        else: print the following text if the condition is false
  {.EI}        end of an {.IF}
  {.GO} t/b    go to the top or bottom of the document
  {.PF} on/off/dis  reformat paragraphs at print time (default dis)
  {.DM} text   display a message on the Printing screen
  {.CS} text   clear the Printing screen and display a message

Use {&name&} in the text to print a variable's value.`,

  // ------------------------------------------------------------ Opening Menu
  "OPEN:D": `{D}  OPEN A DOCUMENT

Opens a document file for editing. Type the name of the file and press
Enter, or press {^X} to move into the directory, highlight a name and press
Enter. If the file doesn't exist, WordStar asks whether to create it (at
help levels 0 and 1 it is created without asking).

Documents use word wrap, margins, page breaks, print controls and dot
commands. Use {N} for program files and other plain text.`,

  "OPEN:S": `{S}  SPEED WRITE

Opens a new, unnamed document so you can start typing at once. WordStar
asks for a filename when you save the document ({^KS}, {^KD}, {^KX} or
{^KT}).`,

  "OPEN:W": `{W}  SETTINGS

BreckStar's settings: screen size, colours and fonts, keyboard, file
formats and defaults. {F12} opens them from anywhere.`,

  "OPEN:A": `{A}  ADDITIONAL

In WordStar, this menu started MailList and TelMerge. BreckStar has
neither; press {S} here for BreckStar's settings (also F12).`,

  "OPEN:N": `{N}  OPEN A NONDOCUMENT

Opens a nondocument (plain ASCII text) file for editing: program files,
batch files, merge data files and so on. There is no word wrap,
justification, ruler or page breaks; each line ends where you press Enter.
Tab inserts a tab character, {^O} sets the tab width, and {^6} turns auto
indent on and off. {^QI} goes to a line number.`,

  "OPEN:P": `{P}  PRINT A FILE

Prints a document from the Print dialog box. The file you last edited or
printed is filled in; type another name or press {^X} to choose one from
the directory. Move between the answers with {Tab} or {Enter} ({Shift-Tab}
or {^E} to go back) and change any you like:
  File                  Page numbers ({A}ll, or 1-3,5,7)
  All/even/odd pages    Printer name          Redirect output to
  Pause between pages   Use form feeds        Nondocument
  Number of copies
Press {F10} or {^K} to print, {^U} or {Esc} to cancel.`,

  "OPEN:M": `{M}  MERGE PRINT A FILE

Merge prints a master document: prints one copy for each record of a data
file, filling in variables ({&name&}) with the data. The master document
uses dot commands such as {.DF} (data file), {.RV} (read variables), {.AV}
(ask for a value), {.SV} (set a value) and {.IF} (conditions); see {^J .}.
The Print dialog box is the same as for {P}; File is the master document.`,

  "OPEN:I": `{I}  INDEX A DOCUMENT

Makes an index of a document. Mark words and phrases to index with {^PK}
before and after them, or with {.IX} dot commands. WordStar asks for the
document, whether to index every word, and the pages to index ({Esc} uses
the defaults). The index is written to a file with the extension .IDX.`,

  "OPEN:T": `{T}  TABLE OF CONTENTS

Makes a table of contents from the {.TC} dot commands in a document. WordStar
asks for the document and the pages to use. The table is written to a file
with the extension .TOC ({.TC1}-{.TC9} entries go to .TO1-.TO9).`,

  "OPEN:X": `{X}  EXIT WORDSTAR

Leaves WordStar. If printing is in progress, the Printing screen is shown
first.`,

  "OPEN:J": `{J}  HELP

Displays help for an Opening Menu command: press {J} and then the command's
letter. Press {J} twice to change the help level:
  {3}  All menus and prompts are displayed.
  {2}  The Edit Menu is not displayed; submenus and prompts are displayed.
  {1}  No menus are displayed; some prompts are displayed.
  {0}  No menus are displayed; some prompts are displayed; the status line
       is not displayed.
While editing, press {^J} for help.`,

  "OPEN:L": `{L}  CHANGE LOGGED DRIVE/DIRECTORY

Changes the logged drive or directory: the place where WordStar looks for
files you name without a path, and whose files the directory lists. Type
the drive or directory and press Enter. {\\} is the root directory and {..}
goes up one level.`,

  "OPEN:C": `{C}  PROTECT A FILE

Protects a file from changes, or removes the protection. Type the file
name; WordStar shows whether it is protected and asks whether to change it.
A protected file can be opened and read but not changed (the status line
shows {Prtect}), and it can't be erased.`,

  "OPEN:E": `{E}  RENAME A FILE

Gives a file a new name. Type the current name and press Enter, then type
the new name and press Enter.`,

  "OPEN:O": `{O}  COPY A FILE

Copies a file. Type the name of the file to copy, then the name of the new
copy. If a file with that name exists, WordStar asks whether to overwrite
it.`,

  "OPEN:Y": `{Y}  DELETE A FILE

Erases a file from the disk. Type the name of the file and press Enter.
Wild cards are allowed: {*} matches any characters and {?} any one character,
so {*.BAK} erases all backup files. Protected files can't be erased.`,

  "OPEN:F": `{F}  DIRECTORY ON/OFF

Turns the file directory display off and on. When you turn it on, WordStar
asks which files to show: press Enter for all, or type a file
specification with wild cards ({*} and {?}), such as {*.DOC}.
Use {^W} and {^Z} to scroll a long directory.`,

  "OPEN:R": `{R}  RUN A DOS COMMAND

Runs an operating system command or program and then returns to WordStar.
Type the command and press Enter. Where the system does not allow WordStar
to run commands, a message says so.`,

  "OPEN:Esc": `{Esc}  SHORTHAND

Displays the Shorthand Menu. Press a shorthand character to use its
definition, or {?} to see and change the definitions. Press {Esc} {^J} for
help with shorthand.`,

  "OPEN:?": `{?}  WORDSTAR INFORMATION

Displays information about this copy of WordStar: the version and how
memory is being used.`,
};

function digits(prefix: string, text: (d: string) => string): Record<string, string> {
  const out: Record<string, string> = {};
  for (let d = 0; d <= 9; d++) out[prefix + d] = text(String(d));
  return out;
}

const MARKERS = {
  ...digits(
    "^K",
    (d) => `{^K${d}}  SET/HIDE PLACE MARKER ${d}

Sets place marker ${d} at the cursor; the digit ${d} is shown highlighted in
the text there. Use {^Q${d}} to go back to it. Pressing {^K${d}} somewhere else
moves the marker; pressing it again at the marker removes it.

There are ten markers, {^K0} through {^K9}. They are not saved with the file
and do not move with blocks. {^KH} hides and shows them with the block.`,
  ),
  ...digits(
    "^Q",
    (d) => `{^Q${d}}  GO TO PLACE MARKER ${d}

Moves the cursor to place marker ${d}, set with {^K${d}}. If the marker is not
set, WordStar says "Cannot move to a marker that has not yet been defined."
{^QP} returns to where you were.`,
  ),
};

/** Help screens, as rich-text lines. */
export const HELP: Record<string, string[]> = Object.fromEntries(
  Object.entries({ ...RAW, ...MARKERS }).map(([k, v]) => [k, v.split("\n")]),
);

/** Screen columns a rich-text line occupies ("{" and "}" are not shown; "{{" is one brace). */
export function richWidth(s: string): number {
  return s.replace(/\{\{|\}\}/g, "x").replace(/[{}]/g, "").length;
}
