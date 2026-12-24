# ScattaFrase — Quel téléchargement choisir

[Italiano](../DOWNLOADS.md) · [English](../en/DOWNLOADS.md) · **Français** · [Español](../es/DOWNLOADS.md) · [Deutsch](../de/DOWNLOADS.md)

Ce guide concerne la version **2.3.0-rc.1** (pré-version de test). Il explique quel fichier télécharger, comment le vérifier et comment lancer le jeu avec les paquets pour ordinateur et avec Docker. Pour le paquet source voir [INSTALL.md](INSTALL.md) ; pour l'usage quotidien, les sauvegardes et les mises à jour voir [OPERATIONS.md](OPERATIONS.md) ; pour jouer voir [USER_GUIDE.md](USER_GUIDE.md).

La télé et les téléphones n'utilisent qu'un navigateur : le choix concerne l'ordinateur qui sert de serveur.

## Quel téléchargement choisir

| Vous avez… | Téléchargez | Node.js nécessaire ? |
|---|---|---|
| Un Mac à puce Apple (M1 ou plus récent), macOS 14 ou plus récent | [`scattafrase-2.3.0-rc.1-macos-arm64.dmg`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-macos-arm64.dmg) (ou `.zip`) | Non |
| Un PC Windows 64 bits | [`scattafrase-2.3.0-rc.1-windows-x64.zip`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-windows-x64.zip) | Non |
| Un PC Linux 64 bits | [`scattafrase-2.3.0-rc.1-linux-x64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-linux-x64.tar.gz) | Non |
| Un NAS, un mini-PC, un Raspberry Pi 4/5 en 64 bits ou un ordinateur avec Docker | aucun fichier : Docker télécharge l'image `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` (voir [Docker](#docker)) | Non (Docker requis) |
| Une machine avec Docker mais sans Internet | [`scattafrase-2.3.0-rc.1-docker-amd64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-amd64.tar.gz) (Intel/AMD) ou [`scattafrase-2.3.0-rc.1-docker-arm64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-arm64.tar.gz) (ARM) | Non (Docker requis) |
| À l'aise avec le terminal, ou un système non listé ci-dessus | [`scattafrase-2.3.0-rc.1.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1.tar.gz) (paquet source) | Oui, Node.js 24 LTS |

La page de chaque version liste les fichiers **réellement joints** : un fichier absent de la liste n'est pas disponible pour cette version. Les téléchargements automatiques « Source code » de GitHub ne sont pas des paquets officiels.

**État des essais.** Les paquets portables et les images Docker sont **expérimentaux**. Ils ont été testés automatiquement, sur des runners hébergés par GitHub ou dans des conteneurs. Ils **n'ont pas encore été essayés sur des appareils physiques** : PC Windows 10/11, PC Linux, Mac Intel, Raspberry Pi, NAS et une soirée complète avec une vraie télé et de vrais téléphones. Les retours de ceux qui les essaient sont les bienvenus.

**Signature.** Les paquets macOS et Windows **ne sont ni signés ni notarisés** (aucun certificat payant) : le système affichera un avertissement la première fois. Vérifiez toujours l'empreinte avant de les ouvrir.

## Langues et publics dans les paquets

Chaque paquet contient les mêmes catalogues, disponibles hors ligne : **Classique** en cinq langues (italien, anglais, espagnol, français, allemand ; 5 800 phrases), **Junior** (1 500 phrases italiennes) et **Famille** (1 301 phrases italiennes adaptées), plus **Personnalisé** pour vos propres phrases. La langue de l'interface (cinq langues) est indépendante de la langue des phrases. **Junior et Famille sont pour l'instant uniquement en italien.** Détails dans [USER_GUIDE.md](USER_GUIDE.md).

## Vérifier le téléchargement

Placez le fichier et le `SHA256SUMS` de la même version dans le même dossier.

- Linux : `sha256sum --check --ignore-missing SHA256SUMS`
- macOS : `shasum -a 256 --check --ignore-missing SHA256SUMS`
- Windows PowerShell : `Get-FileHash .\scattafrase-2.3.0-rc.1-windows-x64.zip -Algorithm SHA256` et comparez avec la ligne correspondante de `SHA256SUMS`.

**Si l'empreinte ne correspond pas, n'ouvrez pas le fichier.** Les fichiers `scattafrase-*` de la version ont aussi une attestation de provenance (le fichier `SHA256SUMS` non) : `gh attestation verify <fichier> --repo sterzuccio/scattafrase`.

## macOS (Apple Silicon)

1. Ouvrez le `.dmg` et glissez ScattaFrase dans Applications (avec le `.zip` : décompressez et déplacez l'application).
2. La première fois, macOS peut indiquer qu'il ne peut pas vérifier le développeur. Ouvrez *Réglages Système → Confidentialité et sécurité* et appuyez sur **Ouvrir quand même**.
3. Autorisez les connexions entrantes lorsqu'on vous le demande : sinon les téléphones ne peuvent pas entrer.
4. Appuyez sur **Nouvelle partie** : l'animateur s'ouvre dans le navigateur. Le menu **Réseau** choisit le réseau des téléphones.

Vos données (parties, phrases, sauvegardes) sont dans `~/Library/Application Support/ScattaFrase Desktop/`, séparées de l'application : pour mettre à jour, remplacez l'application ; pour désinstaller, glissez-la dans la corbeille (les données restent). Faites une sauvegarde depuis la fenêtre **Gestion des données** avant de mettre à jour.

## Windows (x64)

1. **Extrayez tout le dossier** du ZIP (ne lancez pas le programme depuis l'intérieur du ZIP) à un endroit où vous pouvez écrire, par exemple Documents.
2. Ouvrez `ScattaFrase.exe`. Si « Windows a protégé votre PC » apparaît, appuyez sur *Informations complémentaires → Exécuter quand même*.
3. Dans la fenêtre du pare-feu, autorisez l'accès au **réseau privé** : sans cela les téléphones ne peuvent pas entrer (un compte standard peut ne pas pouvoir l'accorder ; le jeu sur le PC fonctionne quand même).
4. Le panneau de contrôle s'ouvre dans le navigateur. Pour arrêter le jeu, utilisez **Quitter ScattaFrase**.

Vos données sont dans `%LOCALAPPDATA%\ScattaFrase Desktop`. Pour mettre à jour, remplacez le dossier du programme ; les données restent.

## Linux (x64)

1. `mkdir -p ~/scattafrase-desktop && tar -xzf scattafrase-2.3.0-rc.1-linux-x64.tar.gz -C ~/scattafrase-desktop`
2. Lancez `ScattaFrase` depuis le dossier extrait (ou `ScattaFrase.desktop` : certains gestionnaires de fichiers demandent d'abord l'autorisation de l'exécuter).
3. Le panneau de contrôle s'ouvre dans le navigateur. glibc 2.28 ou plus récent est requis. Il n'y a pas d'AppImage.

Vos données sont dans `~/.local/share/scattafrase-desktop` (ou `$XDG_DATA_HOME/scattafrase-desktop`).

## Docker

**Depuis le registre (recommandé).** L'image `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` est dans GitHub Container Registry : elle se télécharge sans compte ni connexion, et Docker choisit tout seul la version amd64 ou arm64. Il faut Docker Engine ou Docker Desktop avec Compose v2 et un système 64 bits (Raspberry Pi : système 64 bits ; le 32 bits n'est pas pris en charge). Dans un dossier vide, avec l'adresse du réseau local de l'ordinateur à la place de `192.168.1.20` :

```sh
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml
echo "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" > .env
docker compose up -d
```

Commandes pour Windows PowerShell, NAS, Raspberry Pi, mises à jour, sauvegardes et problèmes : [guide Docker](DOCKER.md).

**Sans Internet (archive).** Pour une machine hors ligne, téléchargez l'archive de son architecture (voir le tableau ci-dessus) et chargez-la avec `docker load` ; démarrez ensuite avec `docker/compose.yaml`, qui ne télécharge jamais rien. Les étapes sont dans le [guide Docker](DOCKER.md#14-installation-hors-ligne-sans-registre).

- `SCATTAFRASE_PUBLIC_URL` est obligatoire : c'est l'adresse qui figure dans les liens et le QR (par exemple `http://192.168.1.20:8080`).
- Ouvrez le plateau `…/board`, l'animateur `…/host`, les joueurs `…/join`.
- L'éditeur **Contenus** reste fermé tant que vous ne définissez pas `SCATTAFRASE_EDITOR_PASSWORD` (au moins 10 caractères).
- Les données sont dans un volume Docker nommé (le même pour le registre et l'archive). N'utilisez pas de dossiers réseau (NFS, SMB) pour les données.
- Arrêter sans perdre les données : `docker compose stop`. La commande `docker compose down -v` **efface aussi les données** : elle ne sert pas à mettre à jour.
- N'exposez jamais le port à Internet.

## Mettre à jour et sauvegarder

Vos données sont hors du jeu : remplacer le jeu n'y touche pas. **Faites une sauvegarde avant de mettre à jour** et copiez-la, avec son fichier `.sha256`, sur un autre support. Depuis la 2.0.0-rc.2 le schéma des données reste le même et les catalogues officiels apparaissent au premier démarrage sans toucher à vos phrases. Une version plus ancienne n'ouvre pas des données plus récentes : elle s'arrête avec un message et ne change rien.

## En cas de problème

- **Les téléphones n'entrent pas** : ils doivent être sur le même réseau que l'ordinateur (pas en données mobiles, pas sur un réseau invité qui isole les appareils). Autorisez la connexion entrante dans le pare-feu et désactivez les VPN.
- **Le QR montre la mauvaise adresse** : choisissez le bon réseau dans le menu **Réseau** (ou, avec Docker, corrigez `SCATTAFRASE_PUBLIC_URL`) et rouvrez le plateau.
- **Le système bloque l'application** (macOS ou Windows) : c'est attendu, les paquets ne sont pas signés ; voir plus haut comment les ouvrir après avoir vérifié l'empreinte.
- **Port occupé** ou autres erreurs de démarrage : le paquet affiche un message ; pour le paquet source voir [INSTALL.md](INSTALL.md).

Pour signaler un problème : [signalements](https://github.com/sterzuccio/scattafrase/issues/new/choose) (version, système, navigateur ; sans mots de passe, jetons, bases de données ni sauvegardes).
