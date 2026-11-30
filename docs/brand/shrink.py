"""Shrink rendered PNGs to under ~900 KB: palette quantize (256 colours, dithered). Usage: python shrink.py a.png ..."""
import sys, os
from PIL import Image
for f in sys.argv[1:]:
    im = Image.open(f).convert("RGB")
    im.quantize(256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG).save(f, optimize=True)
    print(f, os.path.getsize(f)//1024, "KB")
