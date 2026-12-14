#!/usr/bin/env python3
"""Kaona Player's desktop and Windows icons, the same size as Kaona Music's and Kaona Video's.

src-tauri/icons-player/app-icon.png (the master, 1024×1024) has a transparent margin around its rounded square
(about 8 % of the width), so the icons made from it looked smaller than the other Kaona apps' in the taskbar
(Lucas, 24 Nov.). Here the square is cropped to its own bounds, then drawn edge to edge with Kaona Music's
geometry (make-windows-icons.py: 4 px margin, 214 px corner radius on 1024, 4× supersampled).

Leaves app-icon.png and icon.icns (the Mac follows Apple's grid, make-mac-icon.py) untouched.

    python scripts/make-player-windows-icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "src-tauri" / "icons-player"
SRC = ICONS / "app-icon.png"

PNG_TARGETS = {
    "icon.png": 512, "128x128@2x.png": 256, "128x128.png": 128, "64x64.png": 64, "32x32.png": 32,
    "Square310x310Logo.png": 310, "Square284x284Logo.png": 284, "Square150x150Logo.png": 150,
    "Square142x142Logo.png": 142, "Square107x107Logo.png": 107, "Square89x89Logo.png": 89,
    "Square71x71Logo.png": 71, "Square44x44Logo.png": 44, "Square30x30Logo.png": 30, "StoreLogo.png": 50,
}
ICO_SIZES = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]


def full_bleed_master(src_path: Path) -> Image.Image:
    base = Image.open(src_path).convert("RGBA")
    bbox = base.split()[3].point(lambda v: 255 if v > 16 else 0).getbbox()
    side = max(bbox[2] - bbox[0], bbox[3] - bbox[1])
    cx, cy = (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2
    box = (round(cx - side / 2), round(cy - side / 2), round(cx + side / 2), round(cy + side / 2))
    w = 1024
    square = base.crop(box).resize((w, w), Image.LANCZOS)
    scale = 4
    margin, radius = round(4 * scale), round(214 * scale)
    mask_hi = Image.new("L", (w * scale, w * scale), 0)
    ImageDraw.Draw(mask_hi).rounded_rectangle([margin, margin, w * scale - 1 - margin, w * scale - 1 - margin], radius=radius, fill=255)
    out = Image.new("RGBA", (w, w), (0, 0, 0, 0))
    out.paste(square, (0, 0), mask_hi.resize((w, w), Image.LANCZOS))
    return out


def main():
    master = full_bleed_master(SRC)
    for name, size in PNG_TARGETS.items():
        master.resize((size, size), Image.LANCZOS).save(ICONS / name, format="PNG")
    master.save(ICONS / "icon.ico", format="ICO", sizes=ICO_SIZES)
    print("updated Kaona Player's desktop/Windows icons in", ICONS)


if __name__ == "__main__":
    main()
