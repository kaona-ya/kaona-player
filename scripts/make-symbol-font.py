#!/usr/bin/env python3
"""Kaona Symbols: the three symbols Android only has as colour emoji.

Android's WebView draws ♥ (U+2665), ☁ (U+2601) and ⏸ (U+23F8) with Noto
Color Emoji, even after U+FE0E: the system has no text glyph for them. This
font holds plain glyphs for those three only (drawn here, nothing borrowed),
and theme.css puts it first in --k-font with a unicode-range, so they take the
colour of the text like every other symbol of the UI.

    pip install fonttools
    python scripts/make-symbol-font.py

Writes src/assets/kaona-symbols.otf.
"""
from pathlib import Path
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.t2CharStringPen import T2CharStringPen

OUT = Path(__file__).resolve().parent.parent / "src" / "assets" / "kaona-symbols.otf"
K = 0.5523  # a quarter circle as a cubic


def circle(pen, cx, cy, r):
    k = r * K
    pen.moveTo((cx + r, cy))
    pen.curveTo((cx + r, cy + k), (cx + k, cy + r), (cx, cy + r))
    pen.curveTo((cx - k, cy + r), (cx - r, cy + k), (cx - r, cy))
    pen.curveTo((cx - r, cy - k), (cx - k, cy - r), (cx, cy - r))
    pen.curveTo((cx + k, cy - r), (cx + r, cy - k), (cx + r, cy))
    pen.closePath()


def rect(pen, x0, y0, x1, y1):
    pen.moveTo((x0, y0))
    pen.lineTo((x0, y1))
    pen.lineTo((x1, y1))
    pen.lineTo((x1, y0))
    pen.closePath()


def heart(pen):
    pen.moveTo((400, -40))
    pen.curveTo((250, 80), (40, 230), (40, 440))
    pen.curveTo((40, 580), (140, 680), (260, 680))
    pen.curveTo((330, 680), (380, 640), (400, 600))
    pen.curveTo((420, 640), (470, 680), (540, 680))
    pen.curveTo((660, 680), (760, 580), (760, 440))
    pen.curveTo((760, 230), (550, 80), (400, -40))
    pen.closePath()


def cloud(pen):
    # Overlapping contours of one direction: the non-zero rule fills the union.
    circle(pen, 250, 250, 170)
    circle(pen, 450, 380, 230)
    circle(pen, 640, 230, 150)
    rect(pen, 250, 80, 640, 300)


def pause(pen):
    rect(pen, 170, 0, 330, 680)
    rect(pen, 470, 0, 630, 680)


GLYPHS = {  # name: (code point, advance, drawing)
    "heart": (0x2665, 800, heart),
    "cloud": (0x2601, 880, cloud),
    "pause": (0x23F8, 800, pause),
}

fb = FontBuilder(1000, isTTF=False)
order = [".notdef"] + list(GLYPHS)
fb.setupGlyphOrder(order)
fb.setupCharacterMap({cp: name for name, (cp, _, _) in GLYPHS.items()})
charstrings, metrics = {}, {".notdef": (500, 0)}
pen = T2CharStringPen(500, None)
charstrings[".notdef"] = pen.getCharString()
for name, (_, adv, draw) in GLYPHS.items():
    pen = T2CharStringPen(adv, None)
    draw(pen)
    charstrings[name] = pen.getCharString()
    metrics[name] = (adv, 0)
fb.setupCFF("KaonaSymbols-Regular", {"FullName": "Kaona Symbols"}, charstrings, {})
fb.setupHorizontalMetrics(metrics)
fb.setupHorizontalHeader(ascent=900, descent=-250)
fb.setupNameTable({"familyName": "Kaona Symbols", "styleName": "Regular"})
fb.setupOS2(sTypoAscender=900, sTypoDescender=-250, sTypoLineGap=0, usWinAscent=900, usWinDescent=250)
fb.setupPost()
OUT.parent.mkdir(parents=True, exist_ok=True)
fb.save(str(OUT))
print(OUT, OUT.stat().st_size, "bytes")
