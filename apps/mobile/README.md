# apps/mobile

Appli Android (Capacitor) de Servelly : téléphone du serveur et écran cuisine.

L'appli n'embarque pas l'interface : sa page de départ (`www/index.html`)
demande l'adresse de la caisse sur le Wi-Fi local et le code d'appairage
(Paramètres > Appareils sur la caisse), puis ouvre l'interface servie par la
caisse. Les fois suivantes, elle rouvre directement la dernière caisse
(`/device` mène à l'écran de l'appareil). Aucun appel vers Internet.

## Construire l'APK

Prérequis : Java 21 et le SDK Android (plateforme 37, build-tools 37). Sur le PC
de développement, ils sont installés dans `D:\Android` (`jdk21`, `sdk`, cache
Gradle dans `gradle`) et le script les utilise d'office (autre dossier :
`SERVELLY_ANDROID_TOOLS`).

```bash
pnpm build:apk
```

- Sans clé de signature : APK de debug, pour les essais
  (`android/app/build/outputs/apk/debug/app-debug.apk`).
- Avec la clé : APK de production signé
  (`android/app/build/outputs/apk/release/app-release.apk`).

### Créer la clé de signature (une seule fois)

La clé ne va **jamais** dans le dépôt. Gardez-en une copie de secours : sans
elle, les téléphones ne pourront plus recevoir de mise à jour de l'appli.

```bash
keytool -genkeypair -v -keystore D:/Restokasa-secrets/servelly-android.jks -alias servelly -keyalg RSA -keysize 4096 -validity 10000
```

Puis créez `D:/Restokasa-secrets/android-signing.properties` :

```
storeFile=D:/Restokasa-secrets/servelly-android.jks
storePassword=…
keyAlias=servelly
keyPassword=…
```

Autre emplacement : variable d'environnement `SERVELLY_ANDROID_SIGNING`.

Sans appli, un navigateur du téléphone suffit : scanner le QR code de la caisse.
