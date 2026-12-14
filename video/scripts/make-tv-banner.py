"""La bannière Google TV d'une appli Kaona (640 × 360) : l'orbe doux à gauche, le nom sur deux lignes
(la première en demi-gras, la seconde en léger), le groupe centré dans la bannière, sur un dégradé de la
couleur de l'appli, avec un grain très léger contre les paliers du dégradé.

Kaona Player :  python scripts/make-tv-banner.py "Kaona" "Player" 2e2896 1c165c out.png
Kaona Music :   python scripts/make-tv-banner.py "Kaona" "Music" 7a2470 3e1240 out.png
Mon ordinateur : python scripts/make-tv-banner.py "Mon" "ordinateur" 13706a 0b3a44 out.png pc

Un sixième argument « pc » remplace l'orbe par un ordinateur de bureau dessiné au trait (écran, pied).

Arguments : ligne 1, ligne 2, couleur du coin haut gauche, couleur du coin bas droit (hexadécimal),
fichier de sortie. Polices : Segoe UI Semibold et Segoe UI Light (Windows).
"""
import os
import random
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 640, 360
ORB_VIS = 120  # la largeur où la lueur de l'orbe se voit vraiment
GAP = 66  # entre l'orbe et le texte
LINE_GAP = 13  # entre les deux lignes


def hex_rgb(s):
    s = s.lstrip('#')
    return tuple(int(s[i:i + 2], 16) for i in (0, 2, 4))


def main(line1, line2, c0, c1, out, icon='orb', font_dir=r'C:\Windows\Fonts'):
    a, b = hex_rgb(c0), hex_rgb(c1)
    bg = Image.new('RGB', (W, H))
    px = bg.load()
    for y in range(H):
        for x in range(W):
            k = x / W * 0.6 + y / H * 0.4
            px[x, y] = tuple(int(a[i] + (b[i] - a[i]) * k) for i in range(3))

    draw0 = ImageDraw.Draw(bg)
    f1 = ImageFont.truetype(os.path.join(font_dir, 'seguisb.ttf'), 62)
    f2 = ImageFont.truetype(os.path.join(font_dir, 'segoeuil.ttf'), 62)
    b1 = draw0.textbbox((0, 0), line1, font=f1)
    b2 = draw0.textbbox((0, 0), line2, font=f2)
    text_w = max(b1[2] - b1[0], b2[2] - b2[0])
    # Un nom trop long : la police rapetisse jusqu'à tenir dans la bannière.
    size = 62
    while ORB_VIS + GAP + text_w > W - 60 and size > 36:
        size -= 2
        f1 = ImageFont.truetype(os.path.join(font_dir, 'seguisb.ttf'), size)
        f2 = ImageFont.truetype(os.path.join(font_dir, 'segoeuil.ttf'), size)
        b1 = draw0.textbbox((0, 0), line1, font=f1)
        b2 = draw0.textbbox((0, 0), line2, font=f2)
        text_w = max(b1[2] - b1[0], b2[2] - b2[0])

    group = ORB_VIS + GAP + text_w
    left = (W - group) / 2
    cx, cy = int(left + ORB_VIS / 2), H // 2

    if icon == 'pc':
        # Un ordinateur de bureau minimaliste : l'écran (arrondi, au trait), le pied et le socle. Dessiné
        # quatre fois plus grand puis réduit, pour des traits bien lisses.
        S = 4
        mask = Image.new('L', (W * S, H * S), 0)
        d = ImageDraw.Draw(mask)
        sw, sh, st = 118, 78, 7  # écran : largeur, hauteur, épaisseur du trait
        x0, y0 = cx - sw / 2, cy - sh / 2 - 14
        d.rounded_rectangle([x0 * S, y0 * S, (x0 + sw) * S, (y0 + sh) * S], radius=10 * S, outline=255, width=st * S)
        d.rectangle([(cx - 5) * S, (y0 + sh) * S, (cx + 5) * S, (y0 + sh + 16) * S], fill=255)
        d.rounded_rectangle([(cx - 30) * S, (y0 + sh + 16) * S, (cx + 30) * S, (y0 + sh + 23) * S], radius=3 * S, fill=255)
        mask = mask.resize((W, H), Image.LANCZOS)
        halo = mask.filter(ImageFilter.GaussianBlur(14)).point(lambda v: int(v * 0.45))
        bg = Image.composite(Image.new('RGB', (W, H), (246, 242, 255)), bg, halo)
        bg = Image.composite(Image.new('RGB', (W, H), (250, 250, 255)), bg, mask)
    else:
        glow = Image.new('L', (W, H), 0)
        d = ImageDraw.Draw(glow)
        for rad, val in ((78, 60), (56, 150), (36, 230), (20, 255)):
            d.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), fill=val)
        glow = glow.filter(ImageFilter.GaussianBlur(17))
        bg = Image.composite(Image.new('RGB', (W, H), (246, 242, 255)), bg, glow)

    draw = ImageDraw.Draw(bg)
    h1 = b1[3] - b1[1]
    h2 = b2[3] - b2[1]
    top = cy - (h1 + LINE_GAP + h2) / 2
    x = left + ORB_VIS + GAP
    draw.text((x - b1[0], top - b1[1]), line1, font=f1, fill=(255, 255, 255))
    draw.text((x - b2[0], top + h1 + LINE_GAP - b2[1]), line2, font=f2, fill=(232, 226, 255))

    random.seed(4)
    px = bg.load()
    for yy in range(H):
        for xx in range(W):
            n = random.randint(-2, 2)
            r, g, bb = px[xx, yy]
            px[xx, yy] = (max(0, min(255, r + n)), max(0, min(255, g + n)), max(0, min(255, bb + n)))

    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    bg.save(out, optimize=True)
    print(out)


if __name__ == '__main__':
    if len(sys.argv) not in (6, 7):
        sys.exit(__doc__)
    main(*sys.argv[1:])
