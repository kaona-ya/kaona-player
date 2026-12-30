#!/usr/bin/env python3
"""Applique la partie iOS native de Kaona Video au projet Xcode généré par Tauri.

`src-tauri/gen/apple` est créé par `tauri ios init` et n'est pas suivi par git : ce script y recopie
ce qui doit survivre à une régénération. À lancer depuis la racine du dépôt, avant `tauri ios build`.
Il ne fait rien de plus s'il a déjà été appliqué.

  python3 src-tauri/ios/apply-ios.py && (cd src-tauri/gen/apple && xcodegen generate --spec project.yml)
"""
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
APPLE = ROOT / "src-tauri" / "gen" / "apple"
PROJECT = APPLE / "project.yml"
SOURCES = APPLE / "Sources" / "kaona-video"
APPICON = APPLE / "Assets.xcassets" / "AppIcon.appiconset"
ICONS = ROOT / "src-tauri" / "icons" / "ios"

# (texte repère présent dans project.yml, ligne ajoutée juste après, mot qui prouve qu'elle y est déjà)
PROJECT_INSERTS = [
    # Accès à la caméra pour le QR code du Kaolu Account (sans cette phrase, iOS ferme l'appli).
    ("        LSRequiresIPhoneOS: true\n",
     "        NSCameraUsageDescription: \"Scanner le QR code d’un appareil à connecter à votre Kaolu Account\"\n",
     "NSCameraUsageDescription"),
    # Le son continue hors de l'appli et l'image dans l'image peut prendre le relais.
    ("        LSRequiresIPhoneOS: true\n",
     "        UIBackgroundModes: [audio]\n",
     "UIBackgroundModes"),
    # Sans ce réglage, iOS affiche une icône vide.
    ("        ENABLE_BITCODE: false\n",
     "        # L'icône de l'appli (orbe bleu-violet de Kaona Video), sans quoi iOS affiche une icône vide.\n"
     "        ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon\n",
     "ASSETCATALOG_COMPILER_APPICON_NAME"),
    # Session audio de KaonaPip.m.
    ("      - sdk: WebKit.framework\n",
     "      - sdk: AVFoundation.framework\n",
     "AVFoundation.framework"),
    # Le modèle de Tauri compile l'Objective-C sans ARC : nos fichiers natifs (KaonaBridge.m…) en ont besoin.
    ("        ENABLE_BITCODE: false\n",
     "        CLANG_ENABLE_OBJC_ARC: YES\n",
     "CLANG_ENABLE_OBJC_ARC"),
    # KaonaActivities.swift est dans l'appli : il faut une version de Swift.
    ("        ENABLE_BITCODE: false\n",
     "        SWIFT_VERSION: \"5.0\"\n",
     "SWIFT_VERSION"),
    # Activités en direct (Dynamic Island, écran verrouillé).
    ("        LSRequiresIPhoneOS: true\n",
     "        NSSupportsLiveActivities: true\n",
     "NSSupportsLiveActivities"),
    ("      - sdk: WebKit.framework\n",
     "      - sdk: ActivityKit.framework\n        weak: true\n",
     "ActivityKit.framework\n        weak"),
    # L'extension est construite puis rangée dans l'appli.
    ("      - framework: libapp.a\n        embed: false\n",
     "      - target: KaonaActivity\n",
     "- target: KaonaActivity"),
]

# Extension des activités en direct, ajoutée à la fin de « targets: » (dernière clé du fichier de Tauri).
ACTIVITY_TARGET = """
  # Activités en direct de Kaona Video (src-tauri/ios/activity, recopié par apply-ios.py).
  KaonaActivity:
    type: app-extension
    platform: iOS
    deploymentTarget: "16.2"
    sources:
      - path: KaonaActivity
    info:
      path: KaonaActivity-Info.plist
      properties:
        CFBundleDisplayName: Kaona Video
        CFBundleShortVersionString: "__VERSION__"
        CFBundleVersion: "__VERSION__"
        NSExtension:
          NSExtensionPointIdentifier: com.apple.widgetkit-extension
    settings:
      base:
        PRODUCT_NAME: KaonaActivity
        PRODUCT_BUNDLE_IDENTIFIER: fr.lucasmoreau.kaona.video.ios.activity
        DEVELOPMENT_TEAM: P5XGV7D886
        CODE_SIGN_STYLE: Automatic
        SWIFT_VERSION: "5.0"
        TARGETED_DEVICE_FAMILY: "1,2"
        SKIP_INSTALL: YES
        ARCHS: [arm64]
        EXCLUDED_ARCHS[sdk=iphoneos*]: x86_64
    dependencies:
      - sdk: SwiftUI.framework
      - sdk: WidgetKit.framework
      - sdk: ActivityKit.framework
"""
ACTIVITY_DIR = APPLE / "KaonaActivity"
TAURI_CONF = ROOT / "src-tauri" / "tauri.conf.json"

# Après un build, régénérer avec xcodegen transformait les libapp.a de chaque configuration en
# ressources en double (« Multiple commands produce …/libapp.a ») : on les exclut, elles sont liées
# par LIBRARY_SEARCH_PATHS.
EXTERNALS_OLD = "      - path: Externals\n      - path:"
EXTERNALS_NEW = '      - path: Externals\n        excludes: ["**/*.a"]\n      - path:'


def main() -> int:
    if not PROJECT.exists():
        print(f"Projet iOS absent ({PROJECT}) : lance d'abord `npx tauri ios init`.", file=sys.stderr)
        return 1

    text = PROJECT.read_text(encoding="utf-8")
    changed = []
    # Première version de ce script : l'extension glissée entre libapp.a et son « embed: false »
    # (Xcode copiait alors la bibliothèque Rust dans l'appli et échouait).
    broken = "      - framework: libapp.a\n      - target: KaonaActivity\n        embed: false\n"
    if broken in text:
        text = text.replace(broken, "      - framework: libapp.a\n        embed: false\n      - target: KaonaActivity\n")
        changed.append("ordre des dépendances")
    for anchor, line, marker in PROJECT_INSERTS:
        if marker in text:
            continue
        if text.count(anchor) != 1:
            print(f"Repère introuvable ou en double dans project.yml : {anchor.strip()}", file=sys.stderr)
            return 1
        text = text.replace(anchor, anchor + line)
        changed.append(marker)
    if "excludes: [\"**/*.a\"]" not in text and EXTERNALS_OLD in text:
        text = text.replace(EXTERNALS_OLD, EXTERNALS_NEW, 1)
        changed.append("Externals sans .a")
    if "  KaonaActivity:\n" in text and "PRODUCT_NAME: KaonaActivity" not in text:
        # Sans nom de produit, Xcode fabrique un « .appex » sans nom, en double.
        text = text.replace(
            "        PRODUCT_BUNDLE_IDENTIFIER: fr.lucasmoreau.kaona.video.ios.activity\n",
            "        PRODUCT_NAME: KaonaActivity\n        PRODUCT_BUNDLE_IDENTIFIER: fr.lucasmoreau.kaona.video.ios.activity\n",
        )
        changed.append("nom de l'extension")
    if "  KaonaActivity:\n" not in text:
        text = text.rstrip("\n") + "\n" + ACTIVITY_TARGET
        changed.append("extension KaonaActivity")
    # L'extension doit porter la même version que l'appli (celle de tauri.conf.json).
    version = json.loads(TAURI_CONF.read_text(encoding="utf-8")).get("version", "0.0.0")
    text = re.sub(
        r'(        CFBundle(?:ShortVersionString|Version): )"[^"]*"(?=\n(?:        CFBundleVersion|        NSExtension))',
        lambda m: f'{m.group(1)}"{version}"',
        text,
    )
    if text != PROJECT.read_text(encoding="utf-8"):
        PROJECT.write_text(text, encoding="utf-8")
        if not changed:
            changed.append(f"version de l'extension {version}")

    def copy(src: Path, dest: Path) -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        if not dest.exists() or dest.read_bytes() != src.read_bytes():
            shutil.copyfile(src, dest)
            changed.append(f"{dest.parent.name}/{src.name}")

    # Code natif de l'appli : Objective-C et Swift de src-tauri/ios, plus le type partagé des activités.
    for src in sorted(list(HERE.glob("*.m")) + list(HERE.glob("*.swift"))):
        copy(src, SOURCES / src.name)
    shared = HERE / "activity" / "KaonaActivityAttributes.swift"
    copy(shared, SOURCES / shared.name)
    # Extension : tout le dossier activity.
    for src in sorted((HERE / "activity").glob("*.swift")):
        copy(src, ACTIVITY_DIR / src.name)

    APPICON.mkdir(parents=True, exist_ok=True)
    for src in sorted(ICONS.glob("*.png")):
        dest = APPICON / src.name
        if not dest.exists() or dest.read_bytes() != src.read_bytes():
            shutil.copyfile(src, dest)
            changed.append(f"icône {src.name}")

    print("Partie iOS appliquée : " + (", ".join(changed) if changed else "déjà à jour"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
