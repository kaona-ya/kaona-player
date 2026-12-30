#!/usr/bin/env python3
"""Android's adaptive icon of Kaolu Player (Music + Video), from src-tauri/icons-player/android-square.png.

The Kaolu Player logo is a gradient (pink, violet, blue) with a glow in the middle. As PogoSphere and Kaona
Lens, the whole logo goes inside the visible part of the 108 dp background layer, a little smaller (VISIBLE_DP;
Lucas, 24 Nov.: filling the layer zoomed it far too much); around it the gradient goes on (its edge pixels
stretched outwards, then softened), so no frame shows. The foreground stays empty; the themed icon
(Android 13+) stays res/drawable/ic_launcher_monochrome.xml.

    python scripts/make-player-android-icons.py

Writes src-tauri/gen/android/app/src/main/res/ (what is built).
"""
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src-tauri" / "icons-player" / "android-square.png"
OUT = ROOT / "src-tauri" / "gen" / "android" / "app" / "src" / "main" / "res"
# Layer size of an adaptive icon (108 dp) per density.
DENSITIES = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}
# The logo's side in the 108 dp layer: the launcher shows the middle 72 dp (PogoSphere puts its logo there whole).
VISIBLE_DP = 62

logo = Image.open(SRC).convert("RGB")
w, h = logo.size
side = min(w, h)
logo = logo.crop(((w - side) // 2, (h - side) // 2, (w - side) // 2 + side, (h - side) // 2 + side))

for name, size in DENSITIES.items():
    folder = OUT / f"mipmap-{name}"
    folder.mkdir(parents=True, exist_ok=True)
    v = round(size * VISIBLE_DP / 108)
    pad = (size - v) // 2
    small = np.array(logo.resize((v, v), Image.LANCZOS))
    layer = np.pad(small, ((pad, size - v - pad), (pad, size - v - pad), (0, 0)), mode="edge")
    Image.fromarray(layer).filter(ImageFilter.GaussianBlur(size * 0.03)).save(folder / "ic_launcher_background.png")
    Image.new("RGBA", (size, size), (0, 0, 0, 0)).save(folder / "ic_launcher_foreground.png")

anydpi = OUT / "mipmap-anydpi-v26"
anydpi.mkdir(parents=True, exist_ok=True)
(anydpi / "ic_launcher.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n'
    "<!-- Kaolu Player's logo, whole, in the visible middle of the background layer, its gradient going on\n"
    "     around it (scripts/make-player-android-icons.py). -->\n"
    '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
    '  <background android:drawable="@mipmap/ic_launcher_background"/>\n'
    '  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
    '  <monochrome android:drawable="@drawable/ic_launcher_monochrome"/>\n'
    "</adaptive-icon>\n",
    encoding="utf-8",
)
px = logo.resize((1, 1), Image.LANCZOS).getpixel((0, 0))
(OUT / "values" / "ic_launcher_background.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
    f'  <color name="ic_launcher_background">#{px[0]:02X}{px[1]:02X}{px[2]:02X}</color>\n'
    "</resources>\n",
    encoding="utf-8",
)
print("average colour", "#%02X%02X%02X" % px)
