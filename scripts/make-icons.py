#!/usr/bin/env python3
"""Generates the placeholder app icons Tauri needs (PNG sizes, .icns, .ico).

Replace src-tauri/icons/app-icon.png with the real logo (1024x1024, square)
and run `npm run icons` again, or `npx tauri icon src-tauri/icons/app-icon.png`.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent / "src-tauri" / "icons"
ROOT.mkdir(parents=True, exist_ok=True)
SRC = ROOT / "app-icon.png"


def make_base(size=1024):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    r = size * 0.22
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=r, fill=(11, 12, 16, 255))
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((size * 0.18, size * 0.18, size * 0.82, size * 0.82), fill=(196, 168, 255, 160))
    glow = glow.filter(ImageFilter.GaussianBlur(size * 0.12))
    img.alpha_composite(glow)
    orb = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    od = ImageDraw.Draw(orb)
    od.ellipse((size * 0.27, size * 0.27, size * 0.73, size * 0.73), fill=(143, 211, 255, 255))
    od.ellipse((size * 0.31, size * 0.29, size * 0.56, size * 0.52), fill=(255, 255, 255, 110))
    orb = orb.filter(ImageFilter.GaussianBlur(size * 0.004))
    img.alpha_composite(orb)
    return img


base = Image.open(SRC).convert("RGBA").resize((1024, 1024), Image.LANCZOS) if SRC.exists() else make_base()
if not SRC.exists():
    base.save(SRC)

for name, px in {"32x32.png": 32, "128x128.png": 128, "128x128@2x.png": 256, "icon.png": 512}.items():
    base.resize((px, px), Image.LANCZOS).save(ROOT / name)

base.save(ROOT / "icon.icns", sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])
base.resize((256, 256), Image.LANCZOS).save(ROOT / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("icons written to", ROOT)
