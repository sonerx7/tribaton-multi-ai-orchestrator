"""Generate feature-*.html from one table. Run: python gen_features.py (then sh ../render.sh).
Each card crops a real screenshot (docs/screenshots, 1x, 1400 wide), zooms it and marks numbered callouts.
Callout boxes are in SCREENSHOT pixels; the script maps them into the zoomed window."""
import os
HERE = os.path.dirname(os.path.abspath(__file__))

CARDS = {
  "feature-watch": dict(
    kick="Watch", title="See every AI<br>at work, live",
    text="One panel per AI: what it runs, how far along, and every step it takes.",
    shot="watch.png", crop=(14, 118, 466, 462), scale=2.0, win=(600, 98), bar="tribaton · Watch",
    marks=[((30, 165, 452, 232), "Job, model, time against its limit"),
           ((30, 245, 452, 414), "The AI's live output, step by step"),
           ((26, 424, 76, 450), "Stop it any time")]),
  "feature-tree": dict(
    kick="Tree", title="Every job's<br>family tree",
    text="Each chat gets a column. Follow retries, races and order at a glance.",
    shot="tree.png", crop=(470, 150, 928, 405), scale=2.0, win=(600, 190), bar="tribaton · Tree",
    marks=[((491, 204, 917, 269), "Race: two AIs, one question"),
           ((496, 285, 915, 332), "Lead rejected the answer"),
           ((480, 334, 915, 399), "Retry jumped to Claude")]),
  "feature-settings": dict(
    kick="Settings", title="Fast, Normal<br>or Auto",
    text="Choose how hard each AI works: subagents on or off, jobs in parallel.",
    shot="settings.png", crop=(10, 118, 520, 500), scale=1.8, win=(600, 100), bar="tribaton · Settings",
    marks=[((14, 146, 463, 231), "Speed mode for all AIs"),
           ((120, 290, 256, 322), "Subagents per AI"),
           ((395, 290, 505, 322), "Parallel jobs per AI")]),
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
