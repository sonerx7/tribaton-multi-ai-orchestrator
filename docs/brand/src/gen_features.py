"""Generate feature-*.html from one table. Run: python gen_features.py (then sh ../render.sh).
Each card crops a real screenshot (docs/screenshots, taken at 2x of a 1400 px wide window; coordinates are CSS px), zooms it and marks numbered callouts.
Callout boxes are in SCREENSHOT pixels; the script maps them into the zoomed window."""
import os
HERE = os.path.dirname(os.path.abspath(__file__))

CARDS = {
  "feature-watch": dict(
    kick="Live", title="Watch the lead<br>and every AI work",
    text="One sentence tells the story. The line below slides along as the work moves.",
    shot="live.png", crop=(270, 70, 1380, 420), scale=0.86, win=(620, 200), bar="tribaton · Live",
    marks=[((360, 125, 512, 142), "What the lead is doing now"),
           ((311, 159, 910, 250), "The whole story in plain words"),
           ((311, 267, 1349, 387), "Each step, and the jobs it handed out")]),
  "feature-tree": dict(
    kick="Flow", title="Who does what,<br>and where it moved",
    text="The lead hands out jobs. When an AI runs out, the job moves on, and you see it.",
    shot="flow.png", crop=(290, 300, 1372, 840), scale=0.88, win=(600, 120), bar="tribaton · Flow",
    marks=[((1045, 631, 1348, 688), "Gemini ran out of quota"),
           ((727, 792, 909, 816), "The job moved on by itself"),
           ((312, 701, 615, 758), "Claude finishes it")]),
  "feature-sessions": dict(
    kick="Chats", title="Every chat<br>in one window",
    text="Each chat that uses Tribaton gets a row. Pick one to focus, or watch them all.",
    shot="flow.png", crop=(0, 54, 259, 335), scale=2.0, win=(700, 120), bar="tribaton · Chats",
    marks=[((10, 95, 248, 149), "All chats at once"),
           ((17, 173, 245, 216), "One row per chat"),
           ((185, 185, 242, 204), "How many jobs are running")]),
  "feature-settings": dict(
    kick="Settings", title="Fast, Normal<br>or Auto",
    text="Choose how hard each AI works: helpers on or off, how many jobs at once.",
    shot="settings.png", crop=(272, 66, 1380, 590), scale=0.86, win=(600, 150), bar="tribaton · Settings",
    marks=[((292, 126, 1368, 239), "One switch for all AIs"),
           ((457, 358, 597, 388), "Helpers per AI"),
           ((735, 358, 823, 388), "Jobs at once per AI")]),
}

def card(name, c):
    x0, y0, x1, y1 = c["crop"]; s = c["scale"]; wx, wy = c["win"]
    w, h = (x1 - x0) * s, (y1 - y0) * s
    rings, legend = [], []
    for i, ((a, b, cc, d), lab) in enumerate(c["marks"], 1):
        L, T = wx + (a - x0) * s, wy + 34 + (b - y0) * s
        W, H = (cc - a) * s, (d - b) * s
        rings.append(f'<div class="ring" style="left:{L-4:.0f}px;top:{T-4:.0f}px;width:{W+8:.0f}px;height:{H+8:.0f}px"></div>'
                     f'<div class="num abs" style="left:{L-30:.0f}px;top:{T-26:.0f}px">{i}</div>')
        legend.append(f'<div><span class="num">{i}</span>{lab}</div>')
    return f'''<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="brand.css"></head><body>
<div class="stage feat">
<div class="txt"><div class="kick">{c["kick"]}</div><h2>{c["title"]}</h2><p>{c["text"]}</p>
<div class="legend">{"".join(legend)}</div></div>
<div class="abs win" style="left:{wx}px;top:{wy}px;width:{w:.0f}px;height:{h+34:.0f}px">
 <div class="bar"><i></i><i></i><i></i><b>{c["bar"]}</b></div>
 <div class="crop" style="width:{w:.0f}px;height:{h:.0f}px"><img src="../../screenshots/{c["shot"]}"
  style="width:1400px;left:{-x0*s:.0f}px;top:{-y0*s:.0f}px;transform:scale({s})"></div></div>
{"".join(rings)}
</div></body></html>'''

for n, c in CARDS.items():
    open(os.path.join(HERE, n + ".html"), "w", encoding="utf-8").write(card(n, c))
    print("wrote", n)
