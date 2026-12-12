/**
 * The text of WordStar's menus, 78 columns inside a double-line box.
 * Characters in {braces} are command keys, shown highlighted.
 * Positions follow the screen figures in the WordStar 4 manuals.
 */

export const EDIT_MENU = [
  "    CURSOR      SCROLL        ERASE      OTHER               MENUS",
  "{^E} up        {^W} up         {^G} char    {^J} help             {^O} onscreen format",
  "{^X} down      {^Z} down       {^T} word    {^I} tab              {^K} block & save",
  "{^S} left      {^R} up screen  {^Y} line    {^V} turn insert off  {^P} print controls",
  "{^D} right     {^C} down      {Del} char    {^B} align paragraph  {^Q} quick functions",
  "{^A} word left    screen     {^U} unerase {^N} split the line  {Esc} shorthand",
  "{^F} word right                         {^L} find/replace again",
];

export const BLOCK_MENU = [
  "    SAVE                        BLOCK                          FILE",
  "{S} save & resume edit    {B} mark begin           {C} copy     {O} copy    {P} print",
  "{D} save document         {K} mark end             {V} move     {E} rename",
  "{X} save & exit WordStar  {H} turn display on      {Y} delete   {J} erase",
  "{Q} quit without saving   {W} write to disk        {M} math     {L} logged drive/dir",
  "    CURSOR              {N} turn column mode on             {R} insert a document",
  "{0-9} set/hide marker     {I} turn column replace on          {F} run a DOS command",
];

export const ONSCREEN_MENU = [
  "   MARGINS            TYPING                        DISPLAY",
  " {L} set left         {W} turn word wrap off          {D} turn print controls off",
  " {R} set right        {J} turn right justify off      {H} turn hyphen help on",
  " {X} release          {E} enter soft hyphen           {P} turn preview on",
  " {T} turn ruler off   {G} temporary indent              TABS",
  " {F} ruler from text  {S} set line spacing            {I} set tab stop",
  " {O} ruler to text    {C} center line                 {N} clear tab stop",
];

export const QUICK_MENU = [
  "         CURSOR                 FIND             OTHER              SPELL",
  "{E} upper left  {P} previous  {F} find text     {U} align paragraphs {L} check rest",
  "{X} lower right {V} last find {A} find/replace  {M} math    {Q} repeat  {N} check word",
  "{S} left side   {B} beg block {G} char forward    ERASE            {O} enter word",
  "{D} right side  {K} end block {H} char back     {Y} line to right      SCROLL",
  "{R} beg doc   {0-9} marker    {I} find page   {Del} line to left     {W} up, repeat",
  "{C} end doc     {?} char count  (or line)     {T} to character     {Z} down",
];

export const PRINT_MENU = [
  "          BEGIN & END                              OTHER",
  " {B} bold          {X} strikeout          {H} overprint char    {O} binding space",
  " {S} underline     {D} double strike      {↵} overprint line    {C} print pause",
  " {V} subscript     {Y} italics/color      {F} phantom space     {I} column tab",
  " {T} superscript   {K} indexing           {G} phantom rubout    {@} fixed position",
  "                               {Q W E R} custom             {N} normal pitch",
  "                                      {L} form feed         {A} alternate pitch",
];

export const OPENING_MENU = [
  "      {D} open a document                    {L} change logged drive/directory",
  "      {N} open a nondocument                 {C} protect a file",
  "      {P} print a file                       {E} rename a file",
  "      {M} merge print a file                 {O} copy a file",
  "      {I} index a document                   {Y} delete a file",
  "      {T} table of contents                  {F} turn directory off",
  "      {X} exit WordStar                    {Esc} shorthand",
  "      {J} help                               {R} run a DOS command",
  "      {S} settings (not in WordStar 4)",
];

