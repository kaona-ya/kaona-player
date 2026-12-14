# Builds the Mac icon (icon.icns) from app-icon.png on Apple's grid:
# a 1024 canvas, an 824 rounded square centred, corners ~185, soft shadow.
#
#   python scripts/make-mac-icon.py          Kaona Music (src-tauri/icons)
#   python scripts/make-mac-icon.py player   Kaona Player (src-tauri/icons-player): its app-icon.png is
#                                            already a rounded tile with a margin (the Windows icon), so
#                                            its inside is taken, then laid on Apple's grid the same way.
from PIL import Image, ImageDraw, ImageFilter

import os
import sys
PLAYER = sys.argv[1:] == ['player']
R = os.path.join(os.path.dirname(__file__), '..', 'src-tauri', 'icons-player' if PLAYER else 'icons') + os.sep
S = 4  # supersampling for smooth corners
src = Image.open(R + 'app-icon.png').convert('RGBA')
if PLAYER:
    # The tile spans 35..989 of 1024, its soft edge to ~50: the inside, square, without the edge.
    src = src.crop((52, 52, 972, 972))
src = src.resize((824, 824), Image.LANCZOS)

mask = Image.new('L', (824 * S, 824 * S), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, 824 * S - 1, 824 * S - 1), radius=185 * S, fill=255)
mask = mask.resize((824, 824), Image.LANCZOS)

tile = Image.new('RGBA', (824, 824), (0, 0, 0, 0))
tile.paste(src, (0, 0), mask)

canvas = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
shadow = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
sm = Image.new('L', (1024, 1024), 0)
sm.paste(mask.point(lambda v: v * 0.30), (100, 112))
shadow.putalpha(sm.filter(ImageFilter.GaussianBlur(14)))
canvas = Image.alpha_composite(canvas, shadow)
canvas.alpha_composite(tile, (100, 100))

canvas.save(R + 'icon.icns', sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])
print('ok')
