# Builds the Linux icons (the PNGs of tauri.conf.json's bundle.icon, and
# icon.png, the window's and the tray's) from app-icon.png: a rounded square,
# as GNOME's own apps, a little inside the canvas. Windows keeps icon.ico,
# the Mac icon.icns (make-mac-icon.py).
from PIL import Image, ImageDraw

import os
R = os.path.join(os.path.dirname(__file__), '..', 'src-tauri', 'icons') + os.sep
src = Image.open(R + 'app-icon.png').convert('RGBA')

def rounded(size):
    S = 4  # supersampling for smooth corners
    big = size * S
    margin = round(big * 0.04)
    tile = big - 2 * margin
    mask = Image.new('L', (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle((margin, margin, margin + tile - 1, margin + tile - 1), radius=round(tile * 0.2), fill=255)
    canvas = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    canvas.paste(src.resize((tile, tile), Image.LANCZOS), (margin, margin))
    canvas.putalpha(mask)
    return canvas.resize((size, size), Image.LANCZOS)

for name, size in [('32x32', 32), ('64x64', 64), ('128x128', 128), ('128x128@2x', 256), ('icon', 512)]:
    rounded(size).save(R + name + '.png')
print('ok')
