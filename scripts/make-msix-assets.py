#!/usr/bin/env python3
"""Assets visuels du paquet MSIX de Kaolu Player (Microsoft Store, a-lire/store-msix-kaona-player.md).

Part de l'icône officielle src-tauri/icons-player/icon.png (512 px, l'orbe de Kaolu Player,
icône des installeurs) et écrit dans src-tauri/msix/Assets/ les tailles que
Windows et Partner Center attendent, avec les qualificateurs MRT que `makepri` indexe :

- Square44x44Logo   : barre des tâches, menu Démarrer (liste), Paramètres
                      scale-100/125/150/200/400 + targetsize-16/24/32/48/256 (plated et
                      altform-unplated : l'icône sans plaque dans la barre des tâches)
- Square71x71Logo   : petite vignette du menu Démarrer
- Square150x150Logo : vignette moyenne
- Wide310x150Logo   : vignette large
- Square310x310Logo : grande vignette
- StoreLogo         : logo du paquet (page du Store, installeur d'application)
- SplashScreen      : écran de lancement (620 × 300)

Les icônes à plaque (Square44x44Logo, Square71x71Logo, Square150x150Logo, Square310x310Logo,
Wide310x150Logo, StoreLogo) sont des carrés OPAQUES pleine page, comme celles des autres applis
Kaona : le Store et Windows arrondissent eux-mêmes les coins. Des coins transparents laissent
voir la couleur de plaque du manifeste (bords sombres). Les coins arrondis de l'icône source sont
donc comblés par la couleur voisine (`fill_corners`). Seules les variantes `altform-unplated`
(barre des tâches sans plaque) gardent la forme arrondie transparente, et l'écran de lancement
garde l'orbe sur la couleur de fond du manifeste.

Nécessite Pillow, numpy et scipy.

    python scripts/make-msix-assets.py
"""
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'src-tauri' / 'icons-player' / 'icon.png'
OUT = ROOT / 'src-tauri' / 'msix' / 'Assets'

SCALES = (100, 125, 150, 200, 400)
TARGET_SIZES = (16, 24, 32, 48, 256)

# (nom, largeur, hauteur à scale-100, part de la hauteur occupée par l'orbe, plein cadre opaque)
TILES = (
    ('Square44x44Logo', 44, 44, 1.0, True),
    ('Square71x71Logo', 71, 71, 1.0, True),
    ('Square150x150Logo', 150, 150, 1.0, True),
    ('Wide310x150Logo', 310, 150, 1.0, True),
    ('Square310x310Logo', 310, 310, 1.0, True),
    ('StoreLogo', 50, 50, 1.0, True),
    ('SplashScreen', 620, 300, 0.55, False),
)


def fill_corners(icon: Image.Image) -> Image.Image:
    """Carré opaque : chaque pixel (semi-)transparent prend la couleur du pixel opaque le plus proche."""
    arr = np.array(icon.convert('RGBA'))
    solid = ndimage.binary_erosion(arr[..., 3] >= 250, iterations=3)
    _, (iy, ix) = ndimage.distance_transform_edt(~solid, return_indices=True)
    rgb = arr[..., :3][iy, ix]
    return Image.fromarray(np.dstack([rgb, np.full(arr.shape[:2], 255, np.uint8)]), 'RGBA')


def render_bleed(full: Image.Image, width: int, height: int) -> Image.Image:
    """Pleine page : l'icône carrée à la largeur de l'image, recadrée au centre en hauteur."""
    side = max(width, height)
    img = full.resize((side, side), Image.LANCZOS)
    top = (side - height) // 2
    left = (side - width) // 2
    return img.crop((left, top, left + width, top + height))


def render(icon: Image.Image, width: int, height: int, ratio: float) -> Image.Image:
    canvas = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    side = max(1, round(min(width, height) * ratio))
    orb = icon.resize((side, side), Image.LANCZOS)
    canvas.alpha_composite(orb, ((width - side) // 2, (height - side) // 2))
    return canvas


def main() -> None:
    icon = Image.open(SRC).convert('RGBA')
    full = fill_corners(icon)
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob('*.png'):
        old.unlink()
    written = 0
    for name, w, h, ratio, bleed in TILES:
        for scale in SCALES:
            tw, th = round(w * scale / 100), round(h * scale / 100)
            img = render_bleed(full, tw, th) if bleed else render(icon, tw, th, ratio)
            img.save(OUT / f'{name}.scale-{scale}.png', optimize=True)
            written += 1
    for size in TARGET_SIZES:
        render_bleed(full, size, size).save(OUT / f'Square44x44Logo.targetsize-{size}.png', optimize=True)
        render(icon, size, size, 1.0).save(
            OUT / f'Square44x44Logo.targetsize-{size}_altform-unplated.png', optimize=True)
        written += 2
    print(f'{written} assets MSIX écrits dans {OUT}')


if __name__ == '__main__':
    main()
