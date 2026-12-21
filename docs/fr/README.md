# ScattaFrase

[Italiano](../../README.md) · [English](../en/README.md) · **Français** · [Español](../es/README.md) · [Deutsch](../de/README.md)

> Tourne la roue. Dévoile les lettres. Devine la phrase.

Un jeu de mots multijoueur hors ligne pour la télévision, l'ordinateur et le smartphone, à jouer sur le réseau local.

![Le Board pendant une manche](../images/board-round.png)

[![Release](https://img.shields.io/github/v/release/sterzuccio/scattafrase?include_prereleases&sort=semver&label=release)](https://github.com/sterzuccio/scattafrase/releases) [![CI](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml) [![CodeQL](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml) [![Node.js 24](https://img.shields.io/badge/node-24%20LTS-339933)](https://nodejs.org/) [![Licence: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/licence-PolyForm%20Noncommercial%201.0.0-blue)](../../LICENSE) ![5 languages](https://img.shields.io/badge/UI-it%20%7C%20en%20%7C%20fr%20%7C%20es%20%7C%20de-informational)

> **Version candidate 2.0.0-rc.2** — [télécharger la pré-version](https://github.com/sterzuccio/scattafrase/releases/tag/v2.0.0-rc.2). Ce n'est pas encore la version stable.

ScattaFrase est un projet indépendant avec son propre design. Il n'est affilié à aucune émission de télévision, chaîne ou titulaire de marque, et n'est ni parrainé ni approuvé par eux. Le nom reste italien dans toutes les langues.

[Téléchargement](#téléchargement) · [Installation](#installation) · [Comment jouer](#comment-jouer) · [Documentation](#documentation) · [Signalements](#signalements-et-suggestions) · [Licence](#licence)

## Fonctions principales

- Multijoueur en réseau local (Wi-Fi ou câble), sans compte et sans Internet pendant le jeu.
- **Board** pour la télévision : tableau 16:9 lisible de loin, en lecture seule.
- **Host** (animateur) : panneau de conduite sur téléphone ou ordinateur (partie, manches, indices, joueurs, jugement des réponses), ou partie **sans animateur**.
- **Joueurs** depuis le navigateur du smartphone, sans application : on entre avec le code QR du Board ou le code de la partie.
- Six modes de jeu, interface en cinq langues (italien, anglais, français, espagnol, allemand) et effets sonores synthétisés qui fonctionnent hors ligne.
- L'état du jeu est décidé par le serveur : roue, lettres et scores ne dépendent pas des téléphones, et la solution n'arrive au Board et aux joueurs qu'une fois trouvée.
- Parties et sessions persistantes : après un rechargement de page ou un redémarrage du serveur, le joueur revient comme le même joueur.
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

**La deuxième version candidate publique est disponible : [ScattaFrase 2.0.0-rc.2](https://github.com/sterzuccio/scattafrase/releases/tag/v2.0.0-rc.2)** (pré-version, pas encore la version stable).

- Paquet officiel : [`scattafrase-2.0.0-rc.2.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0-rc.2/scattafrase-2.0.0-rc.2.tar.gz) et [`SHA256SUMS`](https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0-rc.2/SHA256SUMS). C'est un paquet de sources à installer avec les scripts fournis, pas un installateur exécutable.
- Les téléchargements automatiques « Source code » de GitHub contiennent tout le dépôt et ne sont **pas** le paquet officiel.
- Vérification : `sha256sum --check --ignore-missing SHA256SUMS` (macOS : `shasum -a 256 --check --ignore-missing SHA256SUMS`).
- Installation : extraire l'archive, puis `./bootstrap/install.sh` et `./bootstrap/start.sh` (voir [Installation](#installation)).

Il s'agit d'une version candidate : signalez problèmes et suggestions avec les [formulaires](https://github.com/sterzuccio/scattafrase/issues/new/choose).

## Installation

Installez le jeu **uniquement sur l'ordinateur qui fera office de serveur** : la télévision et les téléphones n'ont besoin que d'un navigateur.

### Prérequis

- [Node.js](https://nodejs.org/en/download) **24 LTS 64 bits** (24.15 ou plus récent de la série 24) avec npm 11.
- Environ 600 Mo pour le jeu, plus l'espace pour les données. Internet n'est nécessaire que pendant l'installation, pour télécharger les dépendances.
- Un navigateur récent sur la télévision, l'animateur et les téléphones, et un réseau local partagé.

### À partir d'une archive de version

Avec l'archive et `SHA256SUMS` dans le même dossier (Linux ; sous macOS utilisez `shasum -a 256 -c SHA256SUMS`) :

```bash
sha256sum -c SHA256SUMS &&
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

Le catalogue fourni est **uniquement italien** : 3 000 phrases avec quatre indices chacune, en 30 catégories et trois niveaux de difficulté. La page **Contenus** permet d'ajouter ses propres phrases et roues, y compris dans d'autres langues ; le catalogue italien est le seul distribué. Informations et périmètre des droits : [catalogue](https://github.com/sterzuccio/scattafrase/blob/main/docs/content/README.md).

## Documentation

La documentation est disponible en cinq langues.

| Langue | Présentation | Installation | Exploitation | Guide d'utilisation |
|---|---|---|---|---|
| Italiano | [README](../../README.md) | [INSTALL](../INSTALL.md) | [OPERATIONS](../OPERATIONS.md) | [USER_GUIDE](../USER_GUIDE.md) |
| English | [README](../en/README.md) | [INSTALL](../en/INSTALL.md) | [OPERATIONS](../en/OPERATIONS.md) | [USER_GUIDE](../en/USER_GUIDE.md) |
| Français | ce fichier | [INSTALL](INSTALL.md) | [OPERATIONS](OPERATIONS.md) | [USER_GUIDE](USER_GUIDE.md) |
| Español | [README](../es/README.md) | [INSTALL](../es/INSTALL.md) | [OPERATIONS](../es/OPERATIONS.md) | [USER_GUIDE](../es/USER_GUIDE.md) |
| Deutsch | [README](../de/README.md) | [INSTALL](../de/INSTALL.md) | [OPERATIONS](../de/OPERATIONS.md) | [USER_GUIDE](../de/USER_GUIDE.md) |

Autres documents : [Dépendances](../DEPENDENCIES.md) · [Licences tierces](../THIRD_PARTY_LICENSES.md) · [Changelog](../../CHANGELOG.md).

## Plateformes et limites connues

| Plateforme | État |
|---|---|
| macOS sur Apple Silicon (arm64) | vérifiée en exécution |
| Linux x64 (conteneur) | vérifiée en exécution |
| Raspberry Pi 4 et 5 avec Raspberry Pi OS 64 bits | prise en charge sur le papier, **pas encore validée** sur matériel physique |
| Windows 10/11 natif | scripts `.cmd` et PowerShell exécutés sur un runner Windows Server hébergé, **pas sur un poste Windows 10/11 ni sur un réseau physique** ; `--no-check` n'est plus nécessaire depuis 2.0.0-rc.2 (2.0.0-rc.1 l'exigeait) |
| macOS sur Intel | **pas encore validé** |
| Raspberry Pi OS 32 bits, armv7, Pi 3 ou antérieur | non pris en charge |

Une soirée complète avec une vraie télévision et de vrais téléphones n'a pas encore été validée. Les retours de ceux qui essaient ces configurations sont les bienvenus. Aucun installateur ni image Docker n'est disponible.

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
