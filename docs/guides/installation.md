# Installer Servelly

Guide pour installer Servelly dans un restaurant, un bar ou un hôtel, sans être
informaticien. Comptez moins de 30 minutes pour le premier poste.

## Ce qu'il faut

- Un PC Windows 10 ou 11, avec au moins 4 Go de mémoire. Ce sera le **poste
  principal** : la caisse centrale qui garde toutes les données.
- La clé USB Servelly, avec le fichier `Servelly-Setup-1.0.0.exe`.
- Internet une seule fois, pour activer le poste (le Wi-Fi d'un téléphone suffit).
- Le coupon d'activation reçu par SMS ou WhatsApp après votre paiement.
- Si possible : une imprimante de tickets (80 mm, réseau ou USB) et un onduleur
  pour protéger le PC des coupures de courant.

## 1. Installer le programme

1. Branchez la clé USB et ouvrez-la.
2. Double-cliquez sur `Servelly-Setup-1.0.0.exe`.
3. Windows peut afficher **« Windows a protégé votre ordinateur »** ou
   **« Éditeur inconnu »**. C'est normal : Servelly n'a pas encore de
   certificat payant de Microsoft. Cliquez sur **Informations complémentaires**,
   puis sur **Exécuter quand même**.
4. Choisissez le dossier (laissez celui proposé), puis cliquez sur **Installer**.
5. À la fin, laissez cochée la case qui lance Servelly et cliquez sur **Fermer**.

Une icône **Servelly** apparaît sur le bureau.

## 2. Choisir le rôle du poste

Au premier lancement, Servelly demande le rôle de ce PC. Ce choix se fait une
seule fois.

- **Poste principal** : la première caisse, celle qui garde toutes les données
  et envoie les clôtures. Un seul par établissement.
- **Poste secondaire** : une caisse de plus, reliée au poste principal par le
  réseau local (voir la partie 6).

Pour le premier PC, choisissez **Poste principal**.

## 3. Configurer l'établissement

L'assistant pose quelques questions simples. Tout se modifie ensuite dans
**Paramètres**.

1. **Votre établissement** : nom, adresse, téléphone (imprimé sur le ticket),
   numéro d'impôt (NIF) et RCCM.
2. **Argent et TVA** : monnaie principale, taux du jour (francs pour 1 dollar),
   arrondi de la monnaie rendue (par exemple à 50 ou 100 FC) et taux de TVA.
3. **Compte du gérant** : votre nom et un code PIN de 4 chiffres que vous seul
   connaissez. Le gérant a tous les droits.
4. **Votre personnel** : les caissiers et serveurs, chacun avec son propre code
   PIN. Vous pouvez aussi les ajouter plus tard.
5. **Votre salle** : vos espaces (salle, terrasse, VIP…) et le nombre de tables.

Pour découvrir le logiciel ou former le personnel, choisissez plutôt **Essayer
avec des données de démonstration** (PIN du gérant : 1111).

## 4. Activer le poste (Internet une seule fois)

1. Connectez le PC à Internet.
2. Ouvrez **Paramètres > Compte Servelly**.
3. Choisissez **Créer mon compte** (ou **J'ai déjà un compte**), remplissez le
   formulaire et validez.
4. Collez le **coupon d'activation** reçu après le paiement, puis **Valider le
   coupon**.

Le poste est activé. Internet n'est plus nécessaire pour vendre : il sert
seulement à envoyer chaque soir la clôture de la journée.

## 5. Brancher l'imprimante des tickets

1. Ouvrez **Paramètres > Imprimantes**.
2. Imprimante réseau : tapez son adresse (elle est imprimée sur la page de test
   de l'imprimante, par exemple 192.168.1.50). Imprimante USB : choisissez-la
   dans la liste Windows.
3. Cliquez sur **Page d'essai**. Un ticket doit sortir.

## 6. Ajouter une caisse secondaire (facultatif)

Les deux PC doivent être sur le même réseau (même box ou même Wi-Fi).

1. Installez Servelly sur le second PC (parties 1 et 2) et choisissez **Poste
   secondaire**.
2. Sur le **poste principal** : **Paramètres > Appareils**, type **Caisse
   secondaire**, donnez-lui un nom (par exemple « Caisse du bar ») et créez le
   code.
3. Sur le **poste secondaire** : il cherche le poste principal tout seul. Sinon,
   tapez l'adresse affichée sur le principal. Saisissez le code de liaison et
   cliquez sur **Relier ce poste**.

Le poste secondaire redémarre et reçoit toutes les données. Si le réseau tombe,
il continue de vendre ; tout se rassemble quand le réseau revient.

## 7. Relier les téléphones des serveurs et l'écran cuisine

1. Les téléphones et tablettes doivent être sur le Wi-Fi de l'établissement.
2. Sur le poste principal : **Paramètres > Appareils**, choisissez **Téléphone
   serveur** ou **Écran cuisine / bar**, donnez un nom et cliquez sur **Créer un
   QR code**.
3. Scannez le QR code avec l'appareil photo du téléphone ou de la tablette.

Le code ne sert qu'une fois et pendant quelques minutes. Pour retirer un
appareil perdu, cliquez sur **Retirer** dans la même page.

## 8. Mettre à jour par clé USB

1. Branchez la clé USB qui contient le fichier de mise à jour Servelly.
2. Ouvrez **Paramètres > Mise à jour** : Servelly trouve la nouvelle version sur
   la clé. Cliquez sur **Installer**.
3. Servelly vérifie que la mise à jour vient bien de Servelly, fait une
   sauvegarde, puis redémarre. En cas de problème, il revient tout seul à
   l'ancienne version, sans perte de données.

## En cas de problème

| Ce que vous voyez                                | Que faire                                                                                             |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| « Éditeur inconnu » à l'installation             | Normal : **Informations complémentaires**, puis **Exécuter quand même**                               |
| La nouvelle journée ne s'ouvre pas               | La clôture d'hier attend Internet. Connectez le PC. En cas de panne : **Ouverture de secours** avec le PIN du gérant |
| Le poste secondaire ne trouve pas le principal   | Vérifiez que les deux PC sont sur le même réseau, puis tapez l'adresse du principal à la main         |
| Le téléphone ne s'ouvre pas après le QR code     | Vérifiez qu'il est sur le Wi-Fi de l'établissement, pas sur les données mobiles ; créez un nouveau code |
| Rien ne s'imprime                                | Vérifiez le papier et le câble, puis **Page d'essai** ; les tickets en attente repartent tout seuls   |
| Servelly ne démarre pas                          | Notez le message affiché et envoyez le fichier `servelly-demarrage.log` (dossier `%TEMP%`) à votre fournisseur |

Vos données restent sur le PC après une désinstallation. Elles se trouvent
dans le dossier `%APPDATA%\Servelly`.
