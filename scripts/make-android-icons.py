#!/usr/bin/env python3
"""Android's adaptive icon of Kaona Music, from src-tauri/icons/app-icon.png.

An adaptive icon is a 108 dp square of which the launcher shows the middle
72 dp (the rest goes under the mask, or moves with the parallax). `tauri icon`
fills the whole 108 dp with the logo: the launcher then shows its middle
two thirds, zoomed to 150 %. Here, as for PogoSphere, the whole logo goes into
the visible 72 dp of the background layer, the border takes the logo's edge
colour, and the foreground stays empty: the icon shows the logo uncropped.

    python scripts/make-android-icons.py

Writes src-tauri/icons/android/ (the source) and
src-tauri/gen/android/app/src/main/res/ (what is built).
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src-tauri" / "icons" / "app-icon.png"
OUTS = [ROOT / "src-tauri" / "icons" / "android", ROOT / "src-tauri" / "gen" / "android" / "app" / "src" / "main" / "res"]
# Layer size of an adaptive icon (108 dp) per density.
DENSITIES = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}

logo = Image.open(SRC).convert("RGB")


def edge_colour(img):
    """The average colour of the logo's border, to fill around it."""
    w, h = img.size
    px = [img.getpixel((x, y)) for x in range(0, w, 8) for y in (0, h - 1)] + \
         [img.getpixel((x, y)) for y in range(0, h, 8) for x in (0, w - 1)]
    return tuple(sum(c[i] for c in px) // len(px) for i in range(3))


edge = edge_colour(logo)

for out in OUTS:
    for name, size in DENSITIES.items():
        folder = out / f"mipmap-{name}"
        folder.mkdir(parents=True, exist_ok=True)
        visible = round(size * 72 / 108)
        bg = Image.new("RGB", (size, size), edge)
        inner = logo.resize((visible, visible), Image.LANCZOS)
        off = (size - visible) // 2
        bg.paste(inner, (off, off))
        bg.save(folder / "ic_launcher_background.png")
        Image.new("RGBA", (size, size), (0, 0, 0, 0)).save(folder / "ic_launcher_foreground.png")
    anydpi = out / "mipmap-anydpi-v26"
    anydpi.mkdir(parents=True, exist_ok=True)
    (anydpi / "ic_launcher.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!-- Kaona Music's aura, whole: the logo fills the visible 72 dp of the\n"
        "     background layer (scripts/make-android-icons.py), nothing is zoomed. -->\n"
        '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
        '  <background android:drawable="@mipmap/ic_launcher_background"/>\n'
        '  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
        # The themed icon (Android 13+), drawn by hand: res/drawable/ic_launcher_monochrome.xml.
        '  <monochrome android:drawable="@drawable/ic_launcher_monochrome"/>\n'
        "</adaptive-icon>\n",
        encoding="utf-8",
    )
    values = out / "values"
    values.mkdir(parents=True, exist_ok=True)
    (values / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
        f'  <color name="ic_launcher_background">#{edge[0]:02X}{edge[1]:02X}{edge[2]:02X}</color>\n'
        "</resources>\n",
        encoding="utf-8",
    )
print("edge colour", "#%02X%02X%02X" % edge)
