/**
 * The text of WordStar's menus, 78 columns inside a double-line box.
 * Characters in {braces} are command keys, shown highlighted.
 * Positions follow the screen figures in the WordStar manuals. The Opening
 * and Edit Menus are WordStar 5's (Release 5 manual, pp. 63-64); the WordStar 5
 * manual shows no figure of the other classic menus, which it says are
 * unchanged from Release 4 except for the new commands, so those are
 * Release 4's with the new commands added.
 */

export const EDIT_MENU = [
  "    CURSOR      SCROLL        DELETE     OTHER               MENUS",
  "{^E} up        {^W} up         {^G} char    {^J} help             {^O} onscreen format",
  "{^X} down      {^Z} down       {^T} word    {^I} tab              {^K} block & save",
  "{^S} left      {^R} screen up  {^Y} line    {^V} turn insert off  {^P} print controls",
  "{^D} right     {^C} screen    {Del} char    {^B} align paragraph  {^Q} quick functions",
  "{^A} word left    down       {^U} undo    {^N} split the line  {Esc} shorthand",
  "{^F} word right                         {^L} find/replace again",
];

export const BLOCK_MENU = [
  "     {SAVE}                     {BLOCK}              {FILE}                 {CURSOR}",
  " {D} save  {T} save as  {B} begin block    {C} copy    {O} copy             {0-9} set",
  " {S} save & resume    {K} end block      {V} move    {E} rename               marker",
  " {X} save & exit      {H} turn disp on   {Y} delete  {J} delete",
  " {Q} abandon changes  {W} write to disk  {M} math    {P} print                {CASE}",
  "    {WINDOW}          {?} word count     {Z} sort    {L} change drive/dir   {\"} upper",
  " {A} copy between     {N} turn column mode on      {R} insert a file      {'} lower",
  " {G} move between     {I} turn column replace on   {F} run a DOS command  {.} sentence",
];

export const ONSCREEN_MENU = [
  "   MARGINS & TABS     TYPING                        DISPLAY",
  " {L} left margin      {W} turn word wrap off          {D} turn print controls off",
  " {R} right margin     {J} turn right justify off      {H} turn hyphen help on",
  " {X} release          {E} enter soft hyphen           {P} turn preview on",
  " {T} turn ruler off   {G} temporary indent              OTHER",
  " {F} ruler from text  {S} line spacing                {N} notes",
  " {O} ruler to text    {C} center line                 {Z} paragraph number",
  " {I} tab stops        {A} turn auto-align off         {K} open/switch window",
  "                                                      {M} size current window",
];

export const QUICK_MENU = [
  "         CURSOR                 FIND             OTHER              SPELL",
  "{E} upper left  {P} previous  {F} find text     {U} align paragraphs {L} check rest",
  "{X} lower right {V} last find {A} find/replace  {M} math    {Q} repeat  {N} check word",
  "{S} left side   {B} beg block {G} char forward    ERASE            {O} enter word",
  "{D} right side  {K} end block {H} char back     {Y} line to right  {J} thesaurus",
  "{R} beg doc   {0-9} marker    {I} find page   {Del} line to left     SCROLL",
  "{C} end doc     {?} char count  (or line)     {T} to character   {W} up  {Z} down",
];

export const PRINT_MENU = [
  "          BEGIN & END                              OTHER",
  " {B} bold          {X} strikeout          {H} overprint char    {O} binding space",
  " {S} underline     {D} double strike      {↵} overprint line    {C} print pause",
  " {V} subscript     {Y} italics            {F} phantom space     {I} column tab",
  " {T} superscript   {K} indexing           {G} phantom rubout    {@} fixed position",
  "                               {Q W E R} custom             {N} normal pitch",
  "                                      {L} form feed         {A} alternate pitch",
  "                    {.} dot leader     {0} extended character",
];

export const OPENING_MENU = [
  "      {D} open a document                    {L} change drive/directory",
  "      {S} speed write (new file)             {C} protect/unprotect a file",
  "      {N} open a nondocument                 {E} rename a file",
  "      {P} print a file                       {O} copy a file",
  "      {M} merge print a file                 {Y} delete a file",
  "      {I} index a document                   {F} turn directory off",
  "      {T} table of contents                {Esc} shorthand",
  "      {X} exit WordStar                      {R} run a DOS command",
  "      {J} help                               {A} additional",
  "      {W} settings",
];

