# Installer ScattaFrase

[Italiano](../INSTALL.md) · [English](../en/INSTALL.md) · **Français** · [Español](../es/INSTALL.md) · [Deutsch](../de/INSTALL.md)

[Présentation](README.md) · [Jouer](USER_GUIDE.md) · [Administration](OPERATIONS.md)

> Vous préférez ne pas installer Node.js ? Les paquets pour ordinateur et les images Docker n’en ont pas besoin : voir [DOWNLOADS.md](DOWNLOADS.md) et, pour Docker, [DOCKER.md](DOCKER.md) (l’image se télécharge depuis le registre sans compte).

## 1. Prérequis

Utilisez un compte ordinaire. Prévoyez environ 600 Mo en plus des données. L’installation télécharge les dépendances sur Internet. Le réseau local suffit ensuite. Installez [Node.js](https://nodejs.org/en/download) 24 LTS 64 bits, à partir de 24.15 dans la série 24. npm 11 doit appliquer `strict-allow-scripts`. Node 24.21 et npm 11.19 ont été testés ensemble. Rouvrez le terminal.

```sh
node -v
npm -v
```

Sous PowerShell, utilisez `npm.cmd`. Les premiers essais couvraient Apple Silicon et des conteneurs Linux arm64 avec notamment une émulation x64. L’installation a été testée sur Linux x64 isolé. Les Mac Intel n’ont été testés que sur un runner hébergé par GitHub, pas sur un Mac physique ; les Pi physiques restent à tester. Les scripts Windows (cmd et PowerShell) ont été exécutés sur un runner Windows Server hébergé par GitHub ; ils n’ont pas été essayés sur un PC Windows 10/11 physique.

## 2. Vérifier le téléchargement

Ouvrez le dossier contenant `scattafrase-2.3.0-rc.1.tar.gz` et `SHA256SUMS` de la même version. Lancez la commande de votre système. Sous Windows, comparez manuellement l’empreinte au fichier. **Arrêtez en cas d’écart.**

- Linux / Raspberry Pi OS — `sha256sum --check --ignore-missing SHA256SUMS`
- macOS — `shasum -a 256 --check --ignore-missing SHA256SUMS`
- PowerShell — `Get-FileHash .\scattafrase-2.3.0-rc.1.tar.gz -Algorithm SHA256`

## 3. Extraire et installer

Utilisez un nouveau dossier d’installation. Arrêtez à la première erreur. Pour personnaliser l’emplacement des données, lisez d’abord la section 4.

### Linux / macOS / Raspberry Pi OS

```bash
mkdir -p "$HOME/scattafrase"
tar -xzf scattafrase-2.3.0-rc.1.tar.gz -C "$HOME/scattafrase"
cd "$HOME/scattafrase/scattafrase-2.3.0-rc.1"
./bootstrap/install.sh
```

### Windows PowerShell

```powershell
New-Item -ItemType Directory -Force -Path "$HOME\scattafrase" | Out-Null
tar.exe -xzf scattafrase-2.3.0-rc.1.tar.gz -C "$HOME\scattafrase"
Set-Location -LiteralPath "$HOME\scattafrase\scattafrase-2.3.0-rc.1" -ErrorAction Stop
.\bootstrap\install.cmd
```

L’installation contrôle Node, npm, les versions verrouillées et la politique des scripts. Elle prépare un dossier privé et crée `config.env` avec un secret aléatoire si le fichier manque. Elle exécute `npm ci --omit=dev`, compile dans `.output/` et initialise ou migre SQLite. Tout échec de la sauvegarde complète bloque la migration.

Pour finir, un serveur temporaire sur `127.0.0.1` vérifie la version, le schéma et la base via `/api/health`, puis s’arrête. L’option `--no-check` saute ce test. Aucun service n’est installé. Arrêtez tout serveur qui utilise déjà ces données avant l’installation.

## 4. Données et réglages

- Linux / Raspberry Pi OS — `~/.local/share/scattafrase` (`$XDG_DATA_HOME/scattafrase`)
- macOS — `~/Library/Application Support/scattafrase`
- Windows — `%APPDATA%\scattafrase`

Pour changer de dossier, précisez `--data-dir` avec un chemin absolu à chaque commande ou définissez `SCATTAFRASE_DATA_DIR`. Choisissez un dossier vide ou déjà dédié à ScattaFrase, hors de l’application même après résolution des liens. Il contient SQLite, son journal WAL, les contenus, les métadonnées et les sauvegardes. Protégez son accès. FAT32 et exFAT ne permettent pas les droits individuels.

Dans le dossier de données

| Chemin | Rôle |
|---|---|
| `scattafrase.sqlite` (+ `-wal`, `-shm`) | Parties et sessions |
| `phrases/`, `wheels/`, `games/`, `presets/` | Contenus gérés |
| `.editor/` | Métadonnées et journal de l’éditeur |
| `backups/content/` | Sauvegardes de l’éditeur |
| `backups/data/` | Sauvegardes complètes |
| `.server.lock` | Verrou du serveur |

Dans `config.env`, écrivez un `NOM=valeur` par ligne. Évitez guillemets, espaces, `#` et barres obliques inverses dans les valeurs. Un `#` en début de ligne marque un commentaire. N’y mettez jamais `SCATTAFRASE_DATA_DIR` ni `SCATTAFRASE_DB`.

- `NUXT_SESSION_SECRET` doit rester privé et contenir au moins 32 caractères aléatoires.
- `SCATTAFRASE_EDITOR_PASSWORD` ouvre l’éditeur au réseau local à partir de 10 caractères et impose une connexion partout. Sans mot de passe, seul le serveur y accède. Évitez alors les proxys inverses locaux.
- Par défaut, `HOST` écoute sur toutes les interfaces et `PORT` vaut `3000`. Utilisez `SCATTAFRASE_PUBLIC_URL` pour changer l’adresse des liens et des codes QR.
- `SCATTAFRASE_LOG_LEVEL` — `debug`, `info`, `warn`, `error`.

## 5. Démarrer et se connecter

- Linux / macOS / Raspberry Pi OS — `./bootstrap/start.sh`
- Windows — `.\bootstrap\start.cmd`

Laissez le terminal ouvert. Utilisez les adresses affichées et cherchez `"status":"ready"` sur la [page d’état](http://localhost:3000/api/health). Sur les téléphones utilisez l’adresse du réseau local, sans isolation des invités. Autorisez Node sur le réseau privé uniquement. N’exposez jamais le port à Internet. Cet exemple Linux ne vaut que pour le sous-réseau indiqué.

```bash
sudo ufw allow from 192.168.1.0/24 to any port 3000 proto tcp
```

## 6. Raspberry Pi et dépannage

Sur Pi 4 ou 5, utilisez Raspberry Pi OS 64 bits. Vérifiez que `uname -m` donne `aarch64` et `getconf LONG_BIT` donne `64`, puis suivez les étapes Linux. Les Pi 3 et antérieurs et armv7 sont exclus. En cas d’erreur `better-sqlite3`, vérifiez l’architecture et Node 24. Pour `EADDRINUSE`, changez `PORT` puis redémarrez. Utilisez le lanceur fourni plutôt que `npm run start`. Consultez [Administration](OPERATIONS.md) pour les verrous, restaurations interrompues, systemd et HDMI.

Pour les liens de démarrage, réglez la variable d’environnement `SCATTAFRASE_CLI_LANG` sur `fr`, `en`, `es`, `de` ou `it` (par défaut). Les messages de maintenance restent en italien. Chaque écran conserve sa préférence.
