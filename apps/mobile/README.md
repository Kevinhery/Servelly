# apps/mobile

Appli Android (Capacitor) de Servelly : téléphone du serveur et écran cuisine.

L'appli n'embarque pas l'interface : sa page de départ (`www/index.html`)
demande l'adresse de la caisse sur le Wi-Fi local et le code d'appairage
(Paramètres > Appareils sur la caisse), puis ouvre l'interface servie par la
caisse. Les fois suivantes, elle rouvre directement la dernière caisse
(`/device` mène à l'écran de l'appareil). Aucun appel vers Internet.

## Construire l'APK de debug

Prérequis : Android Studio (JDK 21 et SDK Android inclus).

```bash
pnpm --filter @restokasa/mobile build:apk
# → apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

Sans appli, un navigateur du téléphone suffit : scanner le QR code de la caisse.
