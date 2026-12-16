"""
Draw the splash screen's cartoons (the family, plus Einstein and Monk) into public/splash-family.js.

    python3 scripts/make-family-cartoons.py [preview.png]
    python3 scripts/make-family-cartoons.py --who    # family/who-is-who.png: photos beside cartoons
    python3 scripts/make-family-cartoons.py --watch  # redraw on every save of this file

To name people and note what to fix, use the family lab: `npm run dev`, then open
http://localhost:5173/family-lab (see scripts/family-lab.ts).

To see them as you work: run --watch and `npm run dev`, then open
http://localhost:5173/?splash=hold&faces=3,24 (the splash stays up; faces picks people by
number, 24 is Einstein and 25 Monk). The page reloads each time you save.

Each person is a few words below (hair, eyes, glasses, beard, mouth, hat, shirt), drawn as
line art like the old Einstein and Monk: plain ASCII, one colour per character.
Pass a .png path to also draw a preview sheet of everyone (needs Pillow and Menlo).
"""
import json
import os
import sys

COLS, ROWS = 24, 13

SKIN = {"fair": "fdb", "tan": "da7"}
EYES = {"brown": "c84", "blue": "6af", "hazel": "9c6"}
MOUTH = "f77"

# The face. Hair, glasses, beards and hats are drawn over it.
#        012345678901234567890123
FACE = [
    "",
    "      .----------.",
    "     /            \\",
    "     | ___    ___ |",
    "     | (o)    (o) |",
    "    (|      >     |)",
    "     |            |",
    "      \\          /",
    "       '.______.'",
    "      ___|    |___",
    "     /    \\  /    \\",
    "    /      \\/      \\",
    "",
]

MOUTHS = {
    "grin": (6, 9, "\\____/"),
    "smile": (6, 10, "'--'"),
    "flat": (6, 10, "----"),
    "open": (6, 11, "()"),
    "smirk": (6, 10, "__/"),
}

# Hair: rows of (row, col, text). A space leaves what is under it.
HAIR = {
    "short": [(0, 8, ".-''''-."), (1, 6, ".''''''''''."), (2, 5, "/''''''|'''''\\")],
    "swept": [(0, 9, "_,////,"), (1, 6, ".///////////"), (2, 5, "/''''''''''''\\")],
    "ponytail": [(1, 6, ".''''''''''."), (2, 5, "/''''''|'''''\\"), (2, 19, "@")]
    + [(r, 19, "))") for r in (3, 4, 6, 7)]
    + [(5, 20, ")"), (8, 19, "'")],
    "messy": [(0, 7, "/\\/\\/\\/\\/\\"), (1, 6, "////////////"), (2, 5, "/''''''''''''\\")],
    "curly": [(0, 6, ",@@,@@@@,@@,"), (1, 5, "(@@@@@@@@@@@@)"), (2, 5, "(@@@@@@@@@@@@)")],
    "pulled": [(0, 10, "(@@)"), (1, 6, ".''''''''''."), (2, 5, "/''''''|'''''\\")],
    "baby": [(0, 11, "@"), (1, 6, ".----~-----.")],
    "bald": [(3, 4, "~"), (3, 19, "~"), (4, 4, "~"), (4, 19, "~")],
    "long": [(1, 6, ".''''''''''."), (2, 5, "/''''''|'''''\\")]
    + [(r, 3, "((") for r in range(3, 10)]
    + [(r, 19, "))") for r in range(3, 10)]
    + [(10, 3, "''"), (10, 19, "''")],
    "straight": [(1, 6, ".''''''''''."), (2, 5, "/''''|''''''\\")]
    + [(r, 3, "||") for r in range(3, 11)]
    + [(r, 19, "||") for r in range(3, 11)]
    + [(11, 3, "''"), (11, 19, "''")],
    "bangs": [(1, 6, ".''''''''''."), (2, 5, "/||||||||||||\\")]
    + [(r, 3, "((") for r in range(3, 9)]
    + [(r, 19, "))") for r in range(3, 9)],
    "longcurly": [(0, 5, ",@@,@@@@@,@@,"), (1, 4, "(@@@@@@@@@@@@@@)"), (2, 4, "@/@@@@@@@@@@@@\\@")]
    + [(r, 3, "@@") for r in range(3, 11)]
    + [(r, 19, "@@") for r in range(3, 11)],
}

# Names: n="..." shows a name under the cartoon (leave it "" for none); skip=1 keeps a
# cartoon off the splash (a second photo of someone). The number on each
# line matches family/who-is-who.png, made by running this script with --who.
FAMILY = [
    dict(n="Miles", kid=1, skin="tan", hair="curly", hc="a76", eyes="brown", mouth="grin", shirt="68f"),  # 01
    dict(n="Sara", hair="long", hc="e74", eyes="brown", mouth="grin", shirt="f8c"),  # 02
    dict(n="Josh", hair="messy", hc="b86", eyes="brown", glasses="ccc", beard="short", bc="b86", mouth="smile", shirt="8cc"),  # 03
    dict(n="Evan", hair="messy", hc="da6", eyes="hazel", mouth="grin", shirt="fff"),  # 04
    dict(n="Molly", hair="longcurly", hc="a75", eyes="brown", glasses="ccc", mouth="flat", shirt="c8f"),  # 05
    dict(n="Henry", kid=1, hair="short", hc="c96", eyes="brown", mouth="grin", shirt="68c"),  # 06
    dict(n="Rachel", hair="long", hc="d74", eyes="brown", mouth="grin", shirt="f66"),  # 07
    dict(n="Julie", hair="ponytail", hc="c96", eyes="hazel", mouth="grin", shirt="6cf", sunglasses=1),  # 08
    dict(n="Miles", skip=1, kid=1, skin="tan", hair="short", hc="a76", eyes="brown", mouth="open", cap="8a9", shirt="999"),  # 09
    dict(n="Nate", kid=1, hair="short", hc="b86", eyes="brown", mouth="smile", shirt="68c"),  # 10
    dict(n="Tim", hair="short", hc="a75", eyes="brown", beard="stubble", bc="a86", mouth="grin", shirt="f76"),  # 11
    dict(n="Boo/Beth", hair="ponytail", hc="a75", eyes="hazel", mouth="grin", shirt="f86"),  # 12
    dict(n="Pops", hair="bald", hc="ccc", eyes="blue", glasses="ccc", beard="full", bc="ddd", mouth="smile", shirt="89a"),  # 13
    dict(n="Jack", skip=1, kid=1, hair="short", hc="dba", eyes="blue", mouth="flat", shirt="8ab"),  # 14
    dict(n="Jack", kid=1, hair="short", hc="fe8", eyes="blue", mouth="grin", shirt="66c"),  # 15
    dict(n="Lucy", kid=1, hair="bangs", hc="db8", eyes="blue", mouth="grin", shirt="6af"),  # 16
    dict(n="Matt", kid=1, hair="curly", hc="a86", eyes="brown", mouth="grin", shirt="fff"),  # 17
    dict(n="Josh Rudner", hair="short", hc="a75", eyes="brown", glasses="ccc", beard="mustache", bc="a75", mouth="grin", kippah="fff", shirt="edc"),  # 18
    dict(n="Gabe", hair="curly", hc="976", eyes="brown", beard="full", bc="976", mouth="grin", shirt="9cc"),  # 19
    dict(n="Jake", hair="curly", hc="c96", eyes="hazel", mouth="smirk", shirt="fff"),  # 20
    dict(n="David", hair="swept", hc="a75", eyes="brown", mouth="grin", shirt="79e"),  # 21
    dict(n="Ari", hair="straight", hc="fe9", eyes="blue", mouth="grin", shirt="f9e"),  # 22
    dict(n="Brian", hair="short", hc="b75", eyes="hazel", glasses="c96", beard="full", bc="c86", mouth="grin", backcap="777", shirt="eef"),  # 23
]

# Einstein and Monk, as they were: art, then a key giving each character's colour
# (h hair, s skin, e eyes, m mouth, c clothes, y yellow).
EINSTEIN = dict(
    n="Einstein",
    art=[
        "",
        "     ,~~.,~~~~.,~~.",
        "   ,( ~ (~ ~~ ~) ~ ),",
        "  (~ ~ ,'~~~~~~'. ~ ~)",
        " (~ ~ / ~~~  ~~~ \\ ~ ~)",
        "  ~ ~ | (o)  (o) | ~ ~",
        "      |     J    |",
        "      |  ,wwWww, |",
        "       \\  '---' /",
        "        '._____.'",
        "      ___/     \\___",
        "     /    E=mc²    \\",
        "    /               \\",
    ],
    key=[
        "",
        "     hhhhhhhhhhhhhh",
        "   hhhhhhhhhhhhhhhhhh",
        "  hhhhhhhhhhhhhhhhhhhh",
        " hhhhhshhhhhhhhhhshhhhh",
        "  hhhhs see  ees shhhh",
        "      s     s    s",
        "      s  hhhhhhh s",
        "       s  mmmmm s",
        "        sssssssss",
        "      ccccc     cccc",
        "     c    yyyyy    c",
        "    c               c",
    ],
    colors=dict(h="eee", s="fdb", e="9bf", m=MOUTH, c="999", y="ff5"),
)
MONK = dict(
    n="Monk",
    art=[
        "",
        "      ____________",
        "     /''''''|'''''\\",
        "     | ___    ___ |",
        "     | (o)    (o) |",
        "    (|      >     |)",
        "     |     ---    |",
        "      \\__________/",
        "      ___|  |V|  |___",
        "     /   |  |#|  |   \\",
        "    /    |  |#|  |    \\",
        "   |     |  |#|  |     |",
        "   |     |  |#|  |     |",
    ],
    key=[
        "",
        "      hhhhhhhhhhhh",
        "     hhhhhhhhhhhhhh",
        "     s hhh    hhh s",
        "     s seo    seo s",
        "    sss      s     ss",
        "     s     mmm    s",
        "      ssssssssssss",
        "      cccwwwwyyywwccc",
        "     c   wwwwyyywww   c",
        "    c    wwwwyyyww     c",
        "   c     wwwwyyywww    c",
        "   c     wwwwyyywww    c",
    ],
    colors=dict(h="a86", s="fdb", e="c84", o="c84", m=MOUTH, c="999", w="eee", y="58f"),
)


def draw(p):
    ch = [[" "] * COLS for _ in range(ROWS)]
    co = [[None] * COLS for _ in range(ROWS)]

    def text(r, c, s, colour, blank=False):
        for i, x in enumerate(s):
            if 0 <= r < ROWS and 0 <= c + i < COLS and (x != " " or blank):
                ch[r][c + i] = x
                co[r][c + i] = colour

    if "art" in p:
        for r, (line, key) in enumerate(zip(p["art"], p["key"])):
            for c, x in enumerate(line):
                k = key[c] if c < len(key) else " "
                text(r, c, x, p["colors"].get(k, "fff"))
        return ch, co

    skin = SKIN[p.get("skin", "fair")]
    hc = p["hc"]
    style = p["hair"]
    for r, line in enumerate(FACE):
        text(r, 0, line, skin)
    # Shirt and shoulders.
    for r in range(9, ROWS):
        for c in range(COLS):
            if ch[r][c] != " " and not (r == 9 and 9 <= c <= 14):
                co[r][c] = p["shirt"]
    # Brows take the hair colour.
    for c in (7, 8, 9, 14, 15, 16):
        co[3][c] = hc if style != "bald" else "aaa"
    if p.get("kid"):
        text(3, 7, "   ", skin, True)
        text(3, 14, "   ", skin, True)
        text(5, 12, ".", skin, True)
    # Long hair hides the ears.
    if style in ("long", "straight", "bangs", "longcurly"):
        text(5, 4, " ", skin, True)
    if style in ("long", "straight", "bangs", "longcurly", "ponytail"):
        text(5, 19, " ", skin, True)
    if style == "baby":
        text(1, 6, "", skin)
    for r, c, s in HAIR[style]:
        text(r, c, s, hc)
    if style == "baby":
        text(1, 6, ".", skin)
        text(1, 17, ".", skin)
        for c in range(7, 17):
            if ch[1][c] == "-":
                co[1][c] = skin

    # Eyes.
    iris = EYES[p["eyes"]]
    for c in (8, 15):
        text(4, c, "o", iris)
    if p.get("glasses"):
        g = p["glasses"]
        text(4, 6, "=", g)
        text(4, 7, "(", g)
        text(4, 9, ")", g)
        text(4, 10, "----", g)
        text(4, 14, "(", g)
        text(4, 16, ")", g)
        text(4, 17, "=", g)
    else:
        for c in (7, 9, 14, 16):
            co[4][c] = skin

    # Beards and mouths.
    beard = p.get("beard")
    bc = p.get("bc", hc)
    row, col, m = MOUTHS[p["mouth"]]
    if beard in ("mustache", "short", "full"):
        text(6, 8, ",wwWWww,", bc)
        row = 7
    if beard == "short":
        text(7, 7, "%%      %%", bc)
        text(8, 9, "%%%%%%", bc)
    if beard == "full":
        text(5, 6, "%", bc)
        text(5, 17, "%", bc)
        text(6, 6, "%%", bc)
        text(6, 16, "%%", bc)
        text(7, 7, "%%      %%", bc)
        text(8, 7, "'%%%%%%%%'", bc)
    if beard == "stubble":
        text(7, 7, ".:.:  :.:.", bc)
        text(8, 9, ":.:.:.", bc)
    if row == 7:
        m = m.replace("____", "__").replace("\\__/", "\\__/")
        col = 12 - len(m) // 2
    text(row, col, m, MOUTH)

    # Hats and things on the head.
    if p.get("cap"):
        cap = p["cap"]
        text(0, 6, ".----------.", cap, True)
        text(1, 5, "/     ★      \\", cap, True)
        text(2, 3, "=================", cap, True)
        co[1][11] = "fd4"
    if p.get("backcap"):
        # A cap on backwards: the strap's opening over the forehead.
        cap = p["backcap"]
        text(0, 6, ".----------.", cap, True)
        text(1, 5, "/     __     \\", cap, True)
        text(2, 5, "|====/  \\====|", cap, True)
    if p.get("kippah"):
        text(0, 9, ".--.", p["kippah"], True)
    if p.get("sunglasses"):
        text(1, 6, "[##]--[##]", "68a")
    return ch, co


def blink(ch, co):
    """The second frame: eyes shut."""
    out = [row[:] for row in ch]
    for r in range(ROWS):
        for c in range(COLS):
            if ch[r][c] == "o" and co[r][c] in list(EYES.values()) + [EINSTEIN["colors"]["e"]]:
                out[r][c] = "-"
    return out


def encode(p):
    ch, co = draw(p)
    return {
        "n": p.get("n", ""),
        **({"x": 1} if p.get("skip") else {}),
        "t": "\n".join("".join(row).rstrip() for row in ch),
        "b": "\n".join("".join(row).rstrip() for row in blink(ch, co)),
        "c": "".join((co[r][c] or "fff") for r in range(ROWS) for c in range(len("".join(ch[r]).rstrip()))),
    }


def preview(people, path):
    from PIL import Image, ImageDraw, ImageFont

    font = ImageFont.truetype("/System/Library/Fonts/Menlo.ttc", 20)
    cw, lh = 12, 22
    per = 6
    W, H = (COLS + 2) * cw, (ROWS + 2) * lh
    rows = (len(people) + per - 1) // per
    sheet = Image.new("RGB", (per * W, rows * H), "black")
    d = ImageDraw.Draw(sheet)
    rgb = lambda h: tuple(int(x, 16) * 17 for x in h)
    for i, p in enumerate(people):
        ch, co = draw(p)
        ox, oy = (i % per) * W + cw, (i // per) * H
        d.text((ox, oy + 2), str(i + 1) + " " + p.get("n", ""), fill=(90, 90, 90), font=font)
        for r in range(ROWS):
            for c in range(COLS):
                if ch[r][c] != " ":
                    d.text((ox + c * cw, oy + (r + 1) * lh), ch[r][c], fill=rgb(co[r][c] or "fff"), font=font)
    sheet.save(path)


def who(folder):
    """A sheet of each family photo (family/faces/NN-*.jpg) beside its cartoon, numbered as in FAMILY."""
    import glob

    from PIL import Image, ImageDraw, ImageFont

    font = ImageFont.truetype("/System/Library/Fonts/Menlo.ttc", 20)
    cw, lh, ph = 12, 22, 15 * 22
    W, H = ph + (COLS + 2) * cw, ph + 40
    per = 3
    rows = (len(FAMILY) + per - 1) // per
    sheet = Image.new("RGB", (per * W, rows * H), "black")
    d = ImageDraw.Draw(sheet)
    rgb = lambda h: tuple(int(x, 16) * 17 for x in h)
    for i, p in enumerate(FAMILY):
        ox, oy = (i % per) * W, (i // per) * H
        photo = glob.glob(os.path.join(folder, "faces", "%02d-*.jpg" % (i + 1)))
        if photo:
            sheet.paste(Image.open(photo[0]).convert("RGB").resize((ph - 10, ph - 10)), (ox + 5, oy + 35))
        d.text((ox + 5, oy + 6), "%02d  n=%s" % (i + 1, json.dumps(p.get("n", ""))), fill=(255, 230, 80), font=font)
        ch, co = draw(p)
        for r in range(ROWS):
            for c in range(COLS):
                if ch[r][c] != " ":
                    d.text((ox + ph + c * cw, oy + 35 + r * lh), ch[r][c], fill=rgb(co[r][c] or "fff"), font=font)
    out = os.path.join(folder, "who-is-who.png")
    sheet.save(out)
    print("who's who ->", out)


def build():
    people = FAMILY + [EINSTEIN, MONK]
    root = os.path.join(os.path.dirname(__file__), "..")
    out = os.path.join(root, "public", "splash-family.js")
    with open(out, "w") as f:
        f.write("// Made by scripts/make-family-cartoons.py: cartoons for the splash screen.\n")
        f.write("window.BRECKSTAR_FAMILY = " + json.dumps([encode(p) for p in people], separators=(",", ":"), ensure_ascii=False) + ";\n")
    print(f"{len(people)} cartoons -> {os.path.relpath(out, root)} ({os.path.getsize(out)} bytes)")
    return people, root


def watch():
    """Rerun this file whenever it is saved."""
    import subprocess
    import time

    me = os.path.abspath(__file__)
    last = None
    while True:
        m = os.path.getmtime(me)
        if m != last:
            last = m
            subprocess.run([sys.executable, me])
        time.sleep(0.3)


if __name__ == "__main__":
    if "--watch" in sys.argv:
        watch()
    people, root = build()
    if "--who" in sys.argv:
        who(os.path.join(root, "family"))
    elif len(sys.argv) > 1:
        preview(people, sys.argv[1])
