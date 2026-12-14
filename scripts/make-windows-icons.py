#!/usr/bin/env python3
"""Rounded-corner desktop and Windows icons for Kaona Music, from
src-tauri/icons/app-icon.png, using the same squircle/rounded-square geometry
as Kaona Speech (4 px margin, 214 px corner radius on a 1024×1024 canvas,
4× supersampled for smooth anti-aliased edges).

Leaves app-icon.png (the uncropped master used by make-android-icons.py),
icon.icns, menubar-template.png, icons/android/ and icons/ios/ untouched.

    python scripts/make-windows-icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "src-tauri" / "icons"
SRC = ICONS / "app-icon.png"

PNG_TARGETS = {
    "icon.png": 512,
    "128x128@2x.png": 256,
    "128x128.png": 128,
    "64x64.png": 64,
    "32x32.png": 32,
    "Square310x310Logo.png": 310,
    "Square284x284Logo.png": 284,
    "Square150x150Logo.png": 150,
    "Square142x142Logo.png": 142,
    "Square107x107Logo.png": 107,
    "Square89x89Logo.png": 89,
    "Square71x71Logo.png": 71,
    "Square44x44Logo.png": 44,
    "Square30x30Logo.png": 30,
    "StoreLogo.png": 50,
}
ICO_SIZES = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]


def make_rounded_master(src_path: Path) -> Image.Image:
    base = Image.open(src_path).convert("RGBA")
    w, h = base.size
    scale = 4
    sw, sh = w * scale, h * scale
    margin = round(4 * (w / 1024) * scale)
    radius = round(214 * (w / 1024) * scale)
    mask_hi = Image.new("L", (sw, sh), 0)
    draw = ImageDraw.Draw(mask_hi)
    draw.rounded_rectangle([margin, margin, sw - 1 - margin, sh - 1 - margin], radius=radius, fill=255)
    mask = mask_hi.resize((w, h), Image.LANCZOS)
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    out.paste(base, (0, 0), mask)
    return out


def main():
    master = make_rounded_master(SRC)
    for name, size in PNG_TARGETS.items():
        img = master.resize((size, size), Image.LANCZOS)
        img.save(ICONS / name, format="PNG")
    master.save(ICONS / "icon.ico", format="ICO", sizes=ICO_SIZES)
    favicon = ROOT / "public" / "favicon.png"
    if favicon.exists():
        fw, fh = Image.open(favicon).size
        master.resize((fw, fh), Image.LANCZOS).save(favicon, format="PNG")
    print("updated Windows/desktop rounded icons in", ICONS)


if __name__ == "__main__":
    main()
