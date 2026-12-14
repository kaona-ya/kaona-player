#!/usr/bin/env python3
"""Generates all Kaona Video Player icons (Windows .ico, macOS .icns, PNGs, favicon,
and the soft sidebar orb) from the aura image given by KAONA_AURA_SOURCE (else the copy kept in
src-tauri/icons/aura-source.jpg), with the rounded iOS squircle mask of Kaona Speech's icon when
KAONA_SPEECH_ICON names it (else the same mask, drawn here).
"""
import os
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = ROOT / "src-tauri" / "icons"
ICONS_DIR.mkdir(parents=True, exist_ok=True)

RAW_AURA_COPY = ICONS_DIR / "aura-source.jpg"
AURA_SOURCE = Path(os.environ["KAONA_AURA_SOURCE"]) if os.environ.get("KAONA_AURA_SOURCE") else RAW_AURA_COPY
SPEECH_ICON_REF = Path(os.environ["KAONA_SPEECH_ICON"]) if os.environ.get("KAONA_SPEECH_ICON") else None
APP_ICON_PNG = ICONS_DIR / "app-icon.png"


def make_squircle_mask(size=1024):
    """Uses the exact alpha mask from Kaona Speech's icon if present,
    or generates a high-resolution iOS continuous-curvature squircle mask (radius ~22.5%).
    """
    if SPEECH_ICON_REF and SPEECH_ICON_REF.exists():
        ref = Image.open(SPEECH_ICON_REF).convert("RGBA")
        if ref.size != (size, size):
            ref = ref.resize((size, size), Image.LANCZOS)
        return ref.split()[3]

    # Supersampled 4x anti-aliased rounded rectangle mask (22.37% iOS corner radius)
    ss = size * 4
    mask = Image.new("L", (ss, ss), 0)
    draw = ImageDraw.Draw(mask)
    r = int(ss * 0.2237)
    draw.rounded_rectangle((0, 0, ss - 1, ss - 1), radius=r, fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def make_soft_orb(source_img, size=256):
    """Creates the soft radial orb (src/orb.png) from the Kaona Video Player aura."""
    src = source_img.convert("RGBA").resize((size, size), Image.LANCZOS)
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    pad = int(size * 0.06)
    draw.ellipse((pad, pad, size - pad - 1, size - pad - 1), fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(size * 0.035))
    src.putalpha(mask)
    return src


def main():
    if AURA_SOURCE != RAW_AURA_COPY and AURA_SOURCE.exists():
        raw = Image.open(AURA_SOURCE).convert("RGBA")
        # Save a copy in the repo so builds stay reproducible anywhere
        Image.open(AURA_SOURCE).convert("RGB").save(RAW_AURA_COPY, quality=95)
    elif RAW_AURA_COPY.exists():
        raw = Image.open(RAW_AURA_COPY).convert("RGBA")
    else:
        raise FileNotFoundError(f"Aura source not found at {AURA_SOURCE}")

    size = 1024
    square = raw.resize((size, size), Image.LANCZOS)
    mask = make_squircle_mask(size)

    rounded = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    rounded.paste(square, (0, 0), mask)
    rounded.save(APP_ICON_PNG)

    for name, px in {
        "32x32.png": 32,
        "64x64.png": 64,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "icon.png": 512,
    }.items():
        rounded.resize((px, px), Image.LANCZOS).save(ICONS_DIR / name)

    # Public favicon
    (ROOT / "public").mkdir(parents=True, exist_ok=True)
    rounded.resize((64, 64), Image.LANCZOS).save(ROOT / "public" / "favicon.png")

    # Sidebar soft orb
    orb = make_soft_orb(square, 256)
    orb.save(ROOT / "src" / "orb.png")

    # macOS .icns and Windows .ico
    rounded.save(
        ICONS_DIR / "icon.icns",
        sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)],
    )
    rounded.resize((256, 256), Image.LANCZOS).save(
        ICONS_DIR / "icon.ico",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print("Successfully generated rounded iOS-style icons and orb for Kaona Video Player in", ICONS_DIR)


if __name__ == "__main__":
    main()
