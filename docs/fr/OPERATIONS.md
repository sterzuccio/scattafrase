# Administrer ScattaFrase

[Italiano](../OPERATIONS.md) · [English](../en/OPERATIONS.md) · **Français** · [Español](../es/OPERATIONS.md) · [Deutsch](../de/OPERATIONS.md)

[Présentation](README.md) · [Installation](INSTALL.md) · [Jouer](USER_GUIDE.md)

Lancez les commandes depuis le dossier de l’application installée. Utilisez `npm.cmd` dans PowerShell. Pour un emplacement personnalisé, définissez `SCATTAFRASE_DATA_DIR` ou ajoutez `--data-dir` avec le chemin absolu à chaque commande. Avec npm, placez les options après `--`, par exemple `npm run backup -- --data-dir "/srv/scattafrase-data"`. Avec Docker, démarrage, sauvegarde, restauration, mise à jour et retour arrière utilisent les commandes de [DOCKER.md](DOCKER.md) ; le format et les règles des sauvegardes sont ceux décrits ici.

## 1. Démarrage, état et arrêt

- Linux / macOS / Raspberry Pi OS — `./bootstrap/start.sh`
- Windows — `.\bootstrap\start.cmd`
- `npm run check` — `/api/health`
- Ctrl+C / SIGTERM

Le contrôle vérifie la version, le schéma et la base. À l’arrêt, il lance un serveur temporaire sur `127.0.0.1`, le teste et l’arrête. **Cela peut migrer la base.** Lors d’un retour arrière, lancez le contrôle depuis l’ancien dossier. L’arrêt normal intègre le journal WAL à SQLite et libère le verrou. `SCATTAFRASE_LOG_LEVEL` règle les journaux du terminal et de systemd.

Un seul serveur par dossier de données. Le serveur en marche garde aussi `.server.sock` ouvert, et le système ne le ferme qu’à la fin du processus : un serveur lent, suspendu ou occupé n’est jamais remplacé, tandis qu’après un incident le démarrage suivant reprend le verrou aussitôt. Les dossiers de données sur un système de fichiers réseau (NFS, SMB) ne sont pas pris en charge ; un verrou venant d’un autre ordinateur ou d’un ancien format attend une vérification manuelle. Le démarrage reprend normalement `.server.lock` après un incident. Avant de retirer un verrou persistant, vérifiez l’absence de serveur, d’installation, de migration et de restauration en cours. Si la récupération a été interrompue, faites les mêmes contrôles puis lancez `rmdir .server.lock.reclaim` dans le dossier de données. Si ce dossier n’est pas vide, arrêtez et examinez-le.

**Quand le verrou reste actif et doit être retiré à la main.** ScattaFrase ne remplace un verrou que s'il peut prouver que le serveur précédent est arrêté ; dans le doute, il refuse de démarrer. Ni le temps écoulé, ni l'heure inscrite dans le verrou, ni un redémarrage invérifiable ne suffisent. Le refus peut donc persister alors qu'aucun serveur ne tourne, en particulier :

- après un arrêt brutal d'une version 2.0.x, si la nouvelle version est lancée sans redémarrer l'ordinateur ;
- après un redémarrage, si le dossier de données se trouve sur un dossier partagé ou monté depuis une autre machine ou une machine virtuelle (par exemple un dossier du Mac monté dans Docker Desktop) ;
- si le numéro de processus inscrit dans le verrou a été réattribué à un autre programme Node.js en cours d'exécution.

Avant de retirer `.server.lock` à la main :

1. Vérifier qu'aucun serveur ScattaFrase n'utilise le dossier, **sur chaque ordinateur, conteneur ou machine virtuelle qui le voit** : `node bootstrap/scripts/desktop-cli.mjs status --data-dir <dossier>`, `systemctl status scattafrase`, `docker ps`, application de bureau fermée. Sous Linux et macOS, serveur arrêté, `lsof <dossier>/.server.sock` ne doit afficher aucun processus.
2. Vérifier qu'aucune installation, mise à jour, migration ou restauration n'est en cours.
3. Seulement alors retirer `.server.lock` (et `.server.sock`, s'il existe) du dossier de données et redémarrer.

Les dossiers de données sur des systèmes de fichiers réseau (NFS, SMB, AFP) ne sont pas pris en charge : sous Linux, le verrou n'y est jamais récupéré automatiquement ; sous macOS et Windows, le verrou ne protège que contre les démarrages sur le même ordinateur, il ne faut donc jamais utiliser le même dossier réseau depuis deux ordinateurs.

## 2. Sauvegarde complète

Remplacez `BACKUP_ID` par un identifiant de la liste ou le chemin de l’archive.

```bash
npm run backup
npm run backup:list
npm run backup:verify -- BACKUP_ID
```

Même en cours de jeu, la sauvegarde prend un instantané cohérent de SQLite, vérifie son intégrité et inclut les programmes dès le schéma 11, les contenus gérés, les métadonnées et les sauvegardes de l’éditeur. Un manifeste contient les versions et empreintes. Les verrous, fichiers temporaires, anciennes sauvegardes complètes et `config.env` sont exclus. Gardez les secrets à part. Si un enregistrement reste en attente malgré les tentatives, redémarrez avant de réessayer.

Copiez les archives importantes de `backups/data/` vers un stockage externe protégé **avec le `.sha256` associé**. Les noms commencent par `scattafrase-data-` et portent un identifiant UTC et le motif. La rétention est par type : les dix dernières sauvegardes `manual` et, séparément, les dix dernières `pre-restore` sont conservées ; dix sauvegardes manuelles n’effacent donc jamais une `pre-restore`, un type sous la limite ne perd rien, et on n’élague qu’à la création d’une nouvelle sauvegarde du même type. Les sauvegardes `pre-migration` ne sont jamais purgées automatiquement. Un échec de sauvegarde obligatoire bloque la migration.

## 3. Restaurer à l’arrêt

Arrêtez avec Ctrl+C ou `sudo systemctl stop scattafrase`. Faites d’abord une simulation sans écriture. Vérifiez les changements annoncés avant de confirmer séparément.

```bash
npm run restore -- BACKUP_ID
```

```bash
npm run restore -- BACKUP_ID --yes
```

L’outil contrôle les empreintes, les chemins, l’absence de liens, le manifeste, la base et le schéma. Sortez les fichiers étrangers signalés des dossiers gérés. Un schéma plus récent exige une application plus récente. Un ancien schéma migre au prochain démarrage. Une sauvegarde `pre-restore` protège l’état actuel avant remplacement. `config.env` reste intact. Sur une nouvelle machine, installez, transférez l’archive et son empreinte, restaurez par chemin puis démarrez.

La restauration déplace les fichiers par étapes. Si `annullato (rolled back): i dati sono invariati` apparaît, corrigez l’espace libre ou les droits et recommencez. Après une coupure ou `could not be fully rolled back`, `.restore-in-progress` bloque démarrage, sauvegarde, installation et migration. Laissez ce marqueur en place. Serveur arrêté, restaurez à nouveau l’archive initiale ou la sauvegarde `pre-restore` citée dans le message. Une restauration réussie enlève le marqueur et supprime automatiquement les restes de l’interrompue (`.restore-staging-*`, `.restore-previous-*`, `.restore-*.sqlite`, noms exacts uniquement, chaque suppression est journalisée) ; `.restore-previous-*` est conservé si la sauvegarde `pre-restore` citée n’est pas vérifiable.

## 4. Mise à jour

Sauvegardez puis copiez l’archive et l’empreinte hors du serveur. Arrêtez le jeu. Extrayez la nouvelle version à côté de l’ancienne. Suivez [Installation](INSTALL.md) avec **le même dossier de données**. Copiez également la sauvegarde `pre-migration` sur un support externe. Démarrez la nouvelle version, lancez `npm run check` et régénérez l’unité de service éventuelle.

### De 2.0.0-rc.2 à 2.3.0-rc.1

Faites d'abord une sauvegarde complète et copiez-la, avec son fichier `.sha256`, hors de l'ordinateur. Le schéma de la base reste à 12 : la mise à jour n'applique aucune migration et ne crée donc pas de sauvegarde `pre-migration`. Les catalogues officiels, Classique (5 800 phrases), Junior (1 500 phrases italiennes) et Famille (1 301 phrases italiennes adaptées), apparaissent au premier démarrage sans modifier vos phrases, modifications, exclusions, historique ou préférences ; si vous n'en voulez pas, désactivez-les dans Contenu → Catalogues. Pour revenir en arrière, réinstallez la version précédente et restaurez la sauvegarde faite avant la mise à jour : si vous avez enregistré ou importé des phrases avec la nouvelle version, la version précédente n'afficherait que celles-ci sur les mêmes données. Avec les paquets pour ordinateur et avec Docker, mettre à jour revient à remplacer le paquet ou l'image : voir [DOWNLOADS.md](DOWNLOADS.md).

**Gros imports et mémoire.** Un import jusqu'à 20 000 solutions est qualifié avec 768 MiB de mémoire disponibles pour le serveur. Avec moins d'environ 700 MiB, l'import de fichiers très volumineux n'est pas garanti : le jeu le refuse avant de commencer et ne modifie aucune donnée.

### De 2.0.0-rc.1 à 2.0.0-rc.2

Le schéma de la base ne change pas (12) : la mise à jour n'applique aucune migration et ne crée donc pas de sauvegarde `pre-migration`. Suivez la procédure ci-dessus ; l'installation indique « aucune migration à appliquer » et laisse `config.env`, les sessions, les parties et vos propres phrases et roues intactes. Sous Windows, la rc.2 n'exige plus `--no-check`. Pour revenir à la rc.1, lancez la rc.1 depuis son dossier sur le même dossier de données (possible car le schéma est identique ; les changements faits avec la rc.2 restent), ou restaurez la sauvegarde faite avant la mise à jour avec `npm run restore -- <sauvegarde> --yes` depuis le dossier de la rc.1. Aucun retour en arrière de la base n'est prévu ni promis : le moyen sûr est toujours de restaurer une sauvegarde.

## 5. Retour à la version précédente

Arrêtez le nouveau serveur. Dans son dossier, lancez `npm run backup:list`. Si la mise à jour a migré la base, restaurez la sauvegarde `pre-migration` de cette mise à jour comme en section 3. **Sinon (par exemple de la 2.0.0-rc.2 à la 2.3.0-rc.1), cette sauvegarde n’existe pas : restaurez la sauvegarde manuelle faite juste avant la mise à jour**, et non une `pre-migration` plus ancienne. **Revenez dans l’ancien dossier avant de démarrer ou de lancer `npm run check`**. Régénérez l’ancien service si nécessaire. Les changements ultérieurs restent seulement dans la sauvegarde `pre-restore` : restaurez-la avec la nouvelle version (obligatoire si la mise à jour a migré la base).

## 6. Démarrage automatique facultatif sous Linux et Pi

Installez d’abord normalement puis arrêtez le serveur au premier plan. Depuis le dossier de l’application, générez l’unité avec le compte ordinaire propriétaire des données. Placez les options `--user` et `--data-dir` avant la redirection si nécessaire.

```bash
node bootstrap/scripts/scattafrase.mjs service > scattafrase.service
```

Vérifiez le chemin absolu de Node et le compte. Les secrets viennent de `config.env`. L’unité limite les écritures au dossier de données, s’arrête avec SIGTERM et redémarre seulement après échec. Pour l’activer volontairement, lancez les commandes suivantes.

```bash
sudo install -m 0644 scattafrase.service /etc/systemd/system/scattafrase.service
sudo systemctl daemon-reload
sudo systemctl enable scattafrase
sudo systemctl start scattafrase
systemctl status scattafrase
```

Consultez `journalctl -u scattafrase -f`. Après cinq échecs en dix minutes, corrigez la cause, lancez `sudo systemctl reset-failed scattafrase` et redémarrez. Régénérez l’unité si les chemins de l’application, de Node ou des données changent. Pour retirer uniquement le service, lancez ces commandes.

```bash
sudo systemctl disable --now scattafrase
sudo rm /etc/systemd/system/scattafrase.service
sudo systemctl daemon-reload
```

## 7. Téléviseur via HDMI sur Pi

Le service ne lance que le serveur. Créez une partie depuis le téléphone de l’animateur. Sur le bureau du Pi, ouvrez `http://localhost:3000/board`, entrez le code et basculez en plein écran avec F11. Désactivez la veille de l’écran dans les réglages. Fermer ce plateau en lecture seule laisse la partie en cours.

## 8. Déplacement des données et accès privé

Arrêtez le serveur et déplacez tout le dossier avec `config.env` et `backups/`. Utilisez le nouveau chemin partout et régénérez l’unité systemd si nécessaire. Restez sur un réseau local de confiance et protégez la configuration. Sans mot de passe de l’éditeur, évitez un proxy inverse local. Si seules des adresses locales apparaissent, vérifiez le réseau et `SCATTAFRASE_PUBLIC_URL`. Sur un téléphone, `localhost` désigne le téléphone lui-même.

## Mise à jour avec un catalogue personnel

Sauvegardez et exportez votre catalogue avant toute mise à jour. Les catalogues officiels sont déjà actifs : il ne faut pas les importer. Quand vous importez vos propres fichiers, vérifiez les conflits et conservez les fiches existantes pour préserver vos modifications. Un fichier d’import peut contenir jusqu’à 20 000 solutions et peser environ 40 Mo, moins si le serveur a peu de mémoire (environ 22 Mo avec Docker et les 768 Mo des fichiers Compose officiels) ; au-delà il est refusé avec HTTP 413 `IMPORT_TOO_LARGE`. Après cinq mots de passe erronés, l’éditeur autorise une tentative toutes les 30 secondes par adresse et indique l’attente réelle (`Retry-After`).

### Passage à la 2.3.0-rc.1 : catalogues officiels

Au premier démarrage de la 2.3.0-rc.1, les cinq catalogues Classique officiels (italien, anglais, espagnol, français, allemand) sont activés même si le dossier de données contient déjà vos propres phrases, écrites à la main ou avec l'éditeur. La mise à jour ne modifie et ne supprime rien : phrases personnelles, modifications, phrases désactivées ou supprimées, identifiants, historique des parties et préférences restent inchangés, et un second démarrage donne le même résultat. Vos phrases non classées restent dans le public Classique. Junior et Famille ne sont utilisés que si vous les choisissez explicitement dans la configuration de la partie. Si vous ne voulez pas d'un catalogue officiel, désactivez-le dans Contenu → Catalogues : il reste désactivé lors des mises à jour suivantes.
