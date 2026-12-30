# Partie iOS native de Kaona Video

`src-tauri/gen/apple` est créé par `npx tauri ios init` et n'est pas dans git. Ce qui doit survivre à une
régénération est rangé ici, puis recopié par `apply-ios.py` avant chaque build iPhone.

| Fichier | Rôle |
|---|---|
| `KaonaPip.m` | Session audio « lecture » (le son continue hors de l'appli), marges de l'écran transmises à la page (`env(safe-area-inset-*)`), journal `Documents/kaona-pip.log` |
| `apply-ios.py` | Recopie `KaonaPip.m` et les icônes, et complète `project.yml` : caméra (QR du Kaolu Account), son en arrière-plan, icône, AVFoundation |
| `../icons/ios/` | Icônes de l'appli : l'orbe bleu-violet de Kaona Video |

## Build iPhone (sur le Mac)

```bash
python3 src-tauri/ios/apply-ios.py
(cd src-tauri/gen/apple && xcodegen generate --spec project.yml)
npx tauri ios build --export-method debugging
```

L'installation sur l'iPhone se fait ensuite avec `xcrun devicectl device install app`, uniquement avec l'accord de Lucas.

## Lire le journal de l'iPhone

```bash
xcrun devicectl device copy from --device <UDID> --domain-type appDataContainer \
  --domain-identifier fr.lucasmoreau.kaona.video.ios --source Documents/kaona-pip.log --destination kaona-pip.log
```
