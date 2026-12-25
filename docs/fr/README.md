# ScattaFrase

[Italiano](../../README.md) · [English](../en/README.md) · **Français** · [Español](../es/README.md) · [Deutsch](../de/README.md)

> Tourne la roue. Dévoile les lettres. Devine la phrase.

Un jeu de mots multijoueur hors ligne pour la télévision, l'ordinateur et le smartphone, à jouer sur le réseau local.

![Le Board pendant une manche](../images/board-round.png)

[![Release](https://img.shields.io/github/v/release/sterzuccio/scattafrase?include_prereleases&sort=semver&label=release)](https://github.com/sterzuccio/scattafrase/releases) [![CI](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml) [![CodeQL](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml) [![Node.js 24](https://img.shields.io/badge/node-24%20LTS-339933)](https://nodejs.org/) [![Licence: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/licence-PolyForm%20Noncommercial%201.0.0-blue)](../../LICENSE) ![5 languages](https://img.shields.io/badge/UI-it%20%7C%20en%20%7C%20fr%20%7C%20es%20%7C%20de-informational) [![GHCR](https://img.shields.io/badge/ghcr.io-2.3.0--rc.1-2496ED?logo=docker&logoColor=white)](https://github.com/sterzuccio/scattafrase/pkgs/container/scattafrase)

> **Pré-version de test 2.3.0-rc.1** — [télécharger depuis la page de la version](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1). Ce n'est pas la version stable ; les paquets portables et les images Docker sont expérimentaux.

ScattaFrase est un projet indépendant avec son propre design. Il n'est affilié à aucune émission de télévision, chaîne ou titulaire de marque, et n'est ni parrainé ni approuvé par eux. Le nom reste italien dans toutes les langues.

[Téléchargement](#téléchargement) · [Docker](#démarrage-rapide-avec-docker) · [Installation](#installation) · [Comment jouer](#comment-jouer) · [Documentation](#documentation) · [Signalements](#signalements-et-suggestions) · [Licence](#licence)

## Fonctions principales

- Multijoueur en réseau local (Wi-Fi ou câble), sans compte et sans Internet pendant le jeu.
- **Board** pour la télévision : tableau 16:9 lisible de loin, en lecture seule.
- **Host** (animateur) : panneau de conduite sur téléphone ou ordinateur (partie, manches, indices, joueurs, jugement des réponses), ou partie **sans animateur**.
- **Joueurs** depuis le navigateur du smartphone, sans application : on entre avec le code QR du Board ou le code de la partie.
- Six modes de jeu, interface en cinq langues (italien, anglais, français, espagnol, allemand) et effets sonores synthétisés qui fonctionnent hors ligne.
- L'état du jeu est décidé par le serveur : roue, lettres et scores ne dépendent pas des téléphones, et la solution n'arrive au Board et aux joueurs qu'une fois trouvée.
- Parties et sessions persistantes : après un rechargement de page ou un redémarrage du serveur, le joueur revient comme le même joueur.
- **Catalogues hors ligne** : Classique en cinq langues, Junior et Famille en italien, Personnalisé pour vos propres phrases (7 300 phrases et 29 200 indices).
- Éditeur **Contenus** pour phrases, indices et roues, avec import, export, sauvegarde et restauration.
- Données séparées de l'application, sauvegarde complète, mise à jour et retour arrière ; service systemd facultatif sous Linux.

## Comment jouer

1. L'ordinateur serveur lance le jeu ; la télévision, l'animateur et les joueurs ouvrent une page du serveur dans leur navigateur, tous sur le même réseau local.
2. L'animateur crée la partie ; le Board affiche un code et un QR, et les joueurs entrent depuis leur téléphone en choisissant un nom.
3. Chaque manche présente une catégorie et une phrase masquée. On tourne la roue, on demande des lettres, on résout la phrase ; le serveur gère tours, temps et scores.
4. Seul l'animateur voit la solution et juge les réponses, ou bien le serveur les juge lui-même dans les parties sans animateur.

Règles complètes : [**guide d'utilisation**](USER_GUIDE.md).

## Modes de jeu

| Mode | En bref |
|---|---|
| **Classic** | On tourne la roue (24 secteurs avec bonus et pénalités), on demande des consonnes, on achète des voyelles et on répond. |
| **Lettres cachées** | Comme Classic, mais les lettres déjà demandées ne sont pas affichées : il faut s'en souvenir. |
| **Découvrir et deviner** | L'animateur découvre des lettres, puis chaque joueur a quelques secondes pour répondre ; prix fixe, sans roue. |
| **Flash** | Quelques cases apparaissent un instant ; répond le premier qui se réserve. |
| **Flash progressif** | Flash par étapes : chaque étape montre plus de cases mais le prix baisse. |
| **Chronométré** | Un joueur court contre la montre sur plusieurs phrases, avec révélations automatiques, bonus et pénalités. |

## Captures d'écran

Captures réelles avec des données d'exemple (interface en italien).

![Accueil](../images/home.png)
![Board dans le salon : code et QR pour entrer](../images/board-lobby.png)
![Animateur pendant une manche](../images/host-round.png)
![Joueur : le tour sur le téléphone](../images/player-turn.png)
![Éditeur de contenus](../images/editor.png)

## Téléchargement

**Comment installer** (version **2.3.0-rc.1**). La télé et les téléphones n'utilisent qu'un navigateur : le choix concerne l'ordinateur qui sert de serveur.

| Méthode | Prérequis | Architectures | Téléchargement | État des essais et limites |
|---|---|---|---|---|
| Application macOS | Mac à puce Apple, macOS 14 ou plus récent | arm64 | [`.dmg`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-macos-arm64.dmg) / `.zip` | tests automatiques ; ni signée ni notarisée |
| Paquet Windows | PC Windows 10/11 64 bits | x64 | [`windows-x64.zip`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-windows-x64.zip) | runner Windows Server hébergé ; non signé ; pas sur un PC physique |
| Paquet Linux | PC Linux 64 bits (glibc 2.28 ou plus récente) | x64 | [`linux-x64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-linux-x64.tar.gz) | runner Ubuntu hébergé ; pas sur un PC physique |
| **Docker depuis le registre** (NAS, mini-PC, Raspberry Pi 4/5, ordinateur avec Docker) | Docker avec Compose v2 ; ni compte, ni Git, ni Node.js, ni npm | amd64 et arm64, choix automatique | `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` — [démarrage rapide](#démarrage-rapide-avec-docker) | Testé sur des runners natifs amd64 et arm64 ; pas sur NAS ni Raspberry Pi physiques ; 64 bits seulement |
| Docker hors ligne (archive) | Docker ; aucune connexion sur la machine | amd64 ou arm64, à choisir | [`docker-amd64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-amd64.tar.gz) / [`docker-arm64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-arm64.tar.gz) | testé dans un conteneur ; pas sur de vrais NAS |
| Paquet source | Node.js 24 LTS, aisance avec le terminal | 64 bits | [`scattafrase-2.3.0-rc.1.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1.tar.gz) | voir [Plateformes](#plateformes-et-limites-connues) |

- **Disponibilité réelle.** Les fichiers listés sont joints à la [version 2.3.0-rc.1](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1) ; n'existe que ce qui figure dans la liste de la page de la version. L'image Docker se télécharge sans connexion à un compte depuis GitHub Container Registry.
- Les paquets portables et les images Docker sont **expérimentaux** ; les paquets macOS et Windows **ne sont ni signés ni notarisés** et le système affiche un avertissement la première fois. Instructions, vérification de l'empreinte et avertissements : [guide des téléchargements](DOWNLOADS.md).
- Les téléchargements automatiques « Source code » de GitHub contiennent tout le dépôt et ne sont **pas** le paquet officiel.
- Vérification des fichiers : `sha256sum --check --ignore-missing SHA256SUMS` (macOS : `shasum -a 256 --check --ignore-missing SHA256SUMS`).

C'est une pré-version de test : signalez problèmes et suggestions via les [formulaires](https://github.com/sterzuccio/scattafrase/issues/new/choose).

## Démarrage rapide avec Docker

Il suffit de Docker avec Compose v2 sur un système 64 bits. Docker choisit tout seul la version amd64 ou arm64. Utilisez un dossier vide et, à la place de `192.168.1.20`, l'adresse du réseau local de l'ordinateur avec Docker (macOS : `ipconfig getifaddr en0` ; Linux : `hostname -I` ; Windows : `ipconfig`).

macOS et Linux :

```sh
mkdir scattafrase && cd scattafrase
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml
echo "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" > .env
docker compose up -d
```

Windows (PowerShell) :

```powershell
mkdir scattafrase; cd scattafrase
Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml -OutFile compose.yaml
Set-Content -Path .env -Value "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" -Encoding ascii
docker compose up -d
```

Ensuite :

- `docker compose ps` affiche `healthy` quand le jeu est prêt ; `docker compose logs -f` affiche les journaux.
- Ouvrez l'Animateur sur `http://192.168.1.20:8080/host` et le plateau sur la télé sur `http://192.168.1.20:8080/board` ; les téléphones scannent le QR code (même réseau Wi‑Fi).
- Arrêter : `docker compose stop` ; relancer : `docker compose start`. Les données restent dans un volume Docker.
- Mettre à jour : faites une sauvegarde, indiquez la nouvelle version, puis `docker compose pull --policy always` et `docker compose up -d`. La version fixée ne change jamais toute seule ; il n'y a pas de tag `latest`.
- Sauvegarde, restauration, NAS, Raspberry Pi, installation sans Internet et problèmes : [guide Docker](DOCKER.md). `docker compose down -v` **efface les données** : il ne sert ni à mettre à jour ni à désinstaller.

## Installation

Cette section concerne le **paquet source** (Node.js requis). Pour l'application macOS et les paquets Windows et Linux, qui n'exigent pas Node.js, voir le [guide des téléchargements](DOWNLOADS.md) ; pour Docker, le [démarrage rapide](#démarrage-rapide-avec-docker) et le [guide Docker](DOCKER.md).

Installez le jeu **uniquement sur l'ordinateur qui fera office de serveur** : la télévision et les téléphones n'ont besoin que d'un navigateur.

### Prérequis

- [Node.js](https://nodejs.org/en/download) **24 LTS 64 bits** (24.15 ou plus récent de la série 24) avec npm 11.
- Environ 600 Mo pour le jeu, plus l'espace pour les données. Internet n'est nécessaire que pendant l'installation, pour télécharger les dépendances.
- Un navigateur récent sur la télévision, l'animateur et les téléphones, et un réseau local partagé.

### À partir d'une archive de version

Avec l'archive et `SHA256SUMS` dans le même dossier (Linux ; sous macOS utilisez `shasum -a 256 --check --ignore-missing SHA256SUMS`) :

```bash
sha256sum --check --ignore-missing SHA256SUMS &&
  mkdir -p "$HOME/scattafrase" &&
  tar -xzf scattafrase-<version>.tar.gz -C "$HOME/scattafrase" &&
  cd "$HOME/scattafrase/scattafrase-<version>" &&
  ./bootstrap/install.sh &&
  ./bootstrap/start.sh
```

Pour redémarrer ensuite, lancez `./bootstrap/start.sh` depuis le même dossier. Pour Windows, le dossier de données, la configuration et le dépannage, voir [Installation](INSTALL.md).

### À partir des sources

```bash
git clone https://github.com/sterzuccio/scattafrase.git
cd scattafrase
npm ci --omit=dev --no-audit --no-fund
npm run release:pack
npm run release:verify -- dist/scattafrase-<version>.tar.gz
cd dist
```

Vous êtes maintenant dans le dossier de l'archive et du fichier de contrôle : poursuivez avec les commandes de la section précédente. Sous Windows, utilisez `npm.cmd` à la place de `npm`.

## Réseau local et connexion des appareils

Après le démarrage, le serveur affiche les adresses à utiliser. Avec le port par défaut :

- **Board** (télévision) : `http://<adresse-du-serveur>:3000/board`, puis le code de la partie ;
- **Host** : `http://<adresse-du-serveur>:3000/host`, à garder privé car il montre les solutions ;
- **Joueurs** : ils scannent le QR du Board ou ouvrent `/join` et saisissent le code.

Sur l'ordinateur serveur, `localhost` convient ; les autres appareils ont besoin de l'adresse du réseau local affichée au démarrage (par exemple `192.168.1.50`). Évitez les réseaux invités qui isolent les appareils et autorisez Node.js à recevoir des connexions sur le réseau privé. L'état du serveur est sur `/api/health` (`"status":"ready"`, version et schéma).

## Catalogue disponible

7 300 phrases et 29 200 indices (quatre par phrase), tous inclus et disponibles hors ligne :

- **Classique** : 5 800 phrases en cinq langues (italien 3 000, anglais 1 000, espagnol, français et allemand 600 chacun).
- **Junior** : 1 500 phrases **uniquement en italien**, en trois tranches d'âge.
- **Famille** : 1 301 phrases italiennes adaptées (choisies parmi Junior), avec le préréglage Anniversaire.
- **Personnalisé** : uniquement le contenu que vous créez ou importez.

La **langue de l'interface** (cinq langues) est indépendante de la **langue des phrases** ; Junior et Famille sont pour l'instant uniquement en italien. Informations et périmètre des droits : [catalogue](https://github.com/sterzuccio/scattafrase/blob/main/docs/content/README.md).

## Documentation

La documentation est disponible en cinq langues.

| Langue | Présentation | Installation | Exploitation | Guide d'utilisation |
|---|---|---|---|---|
| Italiano | [README](../../README.md) | [INSTALL](../INSTALL.md) | [OPERATIONS](../OPERATIONS.md) | [USER_GUIDE](../USER_GUIDE.md) |
| English | [README](../en/README.md) | [INSTALL](../en/INSTALL.md) | [OPERATIONS](../en/OPERATIONS.md) | [USER_GUIDE](../en/USER_GUIDE.md) |
| Français | ce fichier | [INSTALL](INSTALL.md) | [OPERATIONS](OPERATIONS.md) | [USER_GUIDE](USER_GUIDE.md) |
| Español | [README](../es/README.md) | [INSTALL](../es/INSTALL.md) | [OPERATIONS](../es/OPERATIONS.md) | [USER_GUIDE](../es/USER_GUIDE.md) |
| Deutsch | [README](../de/README.md) | [INSTALL](../de/INSTALL.md) | [OPERATIONS](../de/OPERATIONS.md) | [USER_GUIDE](../de/USER_GUIDE.md) |

Autres documents : [Quel téléchargement choisir](DOWNLOADS.md) · [Docker](DOCKER.md) · [Dépendances](../DEPENDENCIES.md) · [Licences tierces](../THIRD_PARTY_LICENSES.md) · [Changelog](../../CHANGELOG.md).

## Plateformes et limites connues

| Plateforme | Comment | État des essais |
|---|---|---|
| macOS Apple Silicon | application (DMG ou ZIP) | tests automatiques ; ni signée ni notarisée ; non essayée sur d'autres Mac physiques |
| Windows 10/11 x64 | ZIP portable, ou paquet source | test natif sur un runner Windows Server hébergé ; non signé ; **pas sur un PC Windows 10/11 physique** |
| Linux x64 | tar.gz portable, ou paquet source | testé sur un runner Ubuntu hébergé ; pas sur un PC Linux physique |
| Docker amd64 et arm64 | image depuis GitHub Container Registry, ou archive chargée en local | tests en conteneur (voir [Téléchargement](#téléchargement)) ; pas sur de vrais NAS |
| Raspberry Pi 4 et 5 (64 bits) | Docker (arm64, choisi automatiquement), ou paquet source | **non testé sur du matériel physique** |
| macOS sur Intel | paquet source | **pas encore validé** sur un Mac physique |
| Raspberry Pi OS 32 bits, armv7, Pi 3 ou antérieurs | — | non pris en charge |

Un fichier n'est disponible que s'il figure dans la liste jointe à la version. Une soirée complète avec une vraie télé et de vrais téléphones n'a pas encore été validée : les retours de ceux qui essaient ces configurations sont les bienvenus. Gros imports : jusqu'à 20 000 solutions avec 768 MiB de mémoire pour le serveur ; en dessous d'environ 700 MiB, les très gros fichiers ne sont pas garantis (le jeu les refuse avant de commencer).

## Signalements et suggestions

Pour un dysfonctionnement, une proposition, une suggestion, une erreur de catalogue ou de documentation, ouvrez un [ticket](https://github.com/sterzuccio/scattafrase/issues/new/choose) avec le formulaire adapté. Indiquez la version (depuis `/api/health`), le système, le navigateur, l'appareil et le mode de jeu. Ne joignez ni mots de passe, ni jetons, ni bases de données, ni sauvegardes, ni `config.env`, ni adresses privées.

## Sécurité

- N'utilisez ScattaFrase que sur un **réseau local de confiance**. Il n'est pas conçu pour être exposé sur Internet : pas de redirection de ports sur le routeur, de tunnels ni d'accès distant.
- Il n'y a pas de comptes : toute personne du réseau connaissant l'adresse peut ouvrir le Board et le salon ; l'identité de l'animateur et des joueurs est décidée par le serveur via des sessions de navigateur.
- Sans `SCATTAFRASE_EDITOR_PASSWORD`, l'éditeur de contenus ne s'ouvre que depuis l'ordinateur serveur ; avec le mot de passe (au moins 10 caractères), chaque accès l'exige. Avec un proxy inverse local, définissez d'abord le mot de passe.
- `config.env` contient le secret des sessions et les sauvegardes contiennent des données de jeu : ne les publiez pas.

Pour signaler une vulnérabilité, utilisez le signalement privé de GitHub, jamais un ticket public : voir [SECURITY.md](https://github.com/sterzuccio/scattafrase/blob/main/SECURITY.md).

## Contribuer

Dans cette première phase, les signalements, propositions et suggestions sont les bienvenus. Les contributions externes de code, de catalogue et de traduction ne sont pas acceptées de façon ordinaire. Détails dans [CONTRIBUTING.md](https://github.com/sterzuccio/scattafrase/blob/main/CONTRIBUTING.md).

## Développement

Pile : Node.js 24 LTS, Nuxt 4, Vue 3, TypeScript, Socket.IO, SQLite (`better-sqlite3`), Vitest, Playwright. npm est le seul gestionnaire de paquets et les dépendances s'installent uniquement depuis le lockfile (`npm ci`) ; les scripts d'installation des dépendances sont bloqués sauf décision explicite ([Dépendances](../DEPENDENCIES.md)).

```bash
npm run setup        # .env avec secret généré, npm ci, Chromium pour les tests, contrôles, migrations
npm run dev          # serveur de développement sur 0.0.0.0:3000, accessible depuis le réseau local
npm run test:gate    # contrôles, catalogue, typecheck, tests unitaires et d'intégration, build, E2E
```

N'exposez pas le serveur de développement en dehors de votre réseau local.

## Licence

ScattaFrase est **source-available pour un usage non commercial** sous la licence **PolyForm Noncommercial 1.0.0** (ce n'est pas une licence open source approuvée par l'OSI). L'usage commercial nécessite une autorisation distincte du titulaire. Texte complet : [`LICENSE`](../../LICENSE) ; détails et périmètre : [`NOTICE.md`](../../NOTICE.md). Les dépendances tierces conservent leurs propres licences : [licences tierces](../THIRD_PARTY_LICENSES.md).

Le catalogue original de phrases et d'indices et les autres composants originaux sont proposés sous la même licence, dans la limite des droits effectivement détenus par le titulaire, qui peut accorder des licences commerciales distinctes. Sont exclus les faits, les éléments du domaine public, les proverbes traditionnels, les titres et noms propres, les éléments de tiers, les polices et les icônes. Aucune licence de marque n'est accordée.

## Changelog

Historique des versions : [`CHANGELOG.md`](../../CHANGELOG.md).

Copyright © 2026 Stefano Foresta.
