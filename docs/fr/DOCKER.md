# ScattaFrase avec Docker

[Italiano](../DOCKER.md) · [English](../en/DOCKER.md) · **Français** · [Español](../es/DOCKER.md) · [Deutsch](../de/DOCKER.md)

> **Pré-version de test 2.3.0-rc.1.** Ce n'est pas la version stable. L'état réel des tests figure à la [section 17](#17-état-des-tests).

Avec Docker, ScattaFrase fonctionne sur un PC, un mini-PC, un NAS ou un Raspberry Pi 4/5, et les téléphones jouent depuis le réseau de la maison. La télé, l'animateur et les téléphones n'utilisent qu'un navigateur.

**Ce qu'il faut**

- Docker Engine ou Docker Desktop avec Compose v2 (`docker compose version` doit répondre).
- Un système **64 bits** : Intel/AMD (`linux/amd64`) ou ARM (`linux/arm64`). Raspberry Pi 4/5 : système 64 bits ; les systèmes 32 bits ne sont pas pris en charge.
- Internet **uniquement** pour télécharger l'image la première fois. Ensuite, le jeu fonctionne sans Internet.
- **Inutile** d'avoir un compte GitHub, une connexion, Git, Node.js, npm ou de compiler.

**L'image**

| Nom | Usage |
|---|---|
| `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` | **recommandé** : version fixe, ne change jamais toute seule |
| `ghcr.io/sterzuccio/scattafrase:rc` | facultatif : suit la dernière release candidate qualifiée ; n'existe que tant qu'une release candidate est en cours |
| `ghcr.io/sterzuccio/scattafrase@sha256:d50718210a21128d953a5a41dcaf7daac16c39aac63d07a795f162238ebd80d2` | avancé : empreinte immuable de la 2.3.0-rc.1 |

Un seul nom vaut pour amd64 et arm64 : Docker choisit tout seul la bonne architecture. Il n'existe pas de tag `latest`, volontairement : les versions stables auront leur propre tag avec leur numéro. Il n'existe pas encore de version stable. Les images sont publiées dans GitHub Container Registry à partir des archives Docker jointes à la [release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1), sans être reconstruites.

Sommaire : [1. Installation rapide](#1-installation-rapide) · [2. Réglages](#2-réglages-env) · [3. NAS](#3-nas) · [4. Raspberry Pi](#4-raspberry-pi-45) · [5. docker run](#5-sans-compose--docker-run) · [6. Usage courant](#6-usage-courant) · [7. Versions et canaux](#7-versions-et-canaux) · [8. Version installée](#8-version-installée-et-mises-à-jour-disponibles) · [9. Sauvegarde et restauration](#9-sauvegarde-et-restauration) · [10. Mettre à jour](#10-mettre-à-jour) · [11. Revenir en arrière](#11-revenir-à-la-version-précédente) · [12. Changer d'ordinateur](#12-déplacer-le-jeu-vers-un-autre-ordinateur-ou-une-autre-architecture) · [13. Supprimer](#13-supprimer-le-jeu-sans-perdre-les-données) · [14. Hors ligne](#14-installation-hors-ligne-sans-registre) · [15. Problèmes](#15-résolution-des-problèmes) · [16. Données, réseau et sécurité](#16-données-réseau-et-sécurité) · [17. État des tests](#17-état-des-tests) · [18. Détails techniques](#18-détails-techniques)

## 1. Installation rapide

Lancez toutes les commandes dans un dossier vide réservé à ScattaFrase. Le fichier Compose officiel s'enregistre sous le nom `compose.yaml`.

**Trouvez d'abord l'adresse du réseau local (IP LAN) de l'ordinateur qui exécute Docker :**

- macOS : `ipconfig getifaddr en0`
- Linux, Raspberry Pi, NAS en SSH : `hostname -I` (la première adresse, en général `192.168.…` ou `10.…`)
- Windows : `ipconfig` (ligne « Adresse IPv4 » de la carte Wi‑Fi ou Ethernet)

Les exemples utilisent `192.168.1.20` : **remplacez-la par la vôtre**.

### macOS et Linux

```sh
mkdir scattafrase && cd scattafrase
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml
echo "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" > .env
docker compose up -d
docker compose ps
```

### Windows (PowerShell)

```powershell
mkdir scattafrase; cd scattafrase
Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml -OutFile compose.yaml
Set-Content -Path .env -Value "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" -Encoding ascii
docker compose up -d
docker compose ps
```

La première fois, Docker télécharge l'image (environ 200 Mo pour arm64, environ 65 Mo pour amd64). Quand `docker compose ps` affiche `healthy`, le jeu est prêt. Pour suivre le démarrage : `docker compose logs -f` (Ctrl+C quitte les journaux, le jeu continue).

### Ouvrir le jeu et connecter la télé et les téléphones

- **Animateur** : `http://192.168.1.20:8080/host` (gardez-le pour vous : il montre les solutions).
- **Plateau** sur la télé ou un écran : `http://192.168.1.20:8080/board`.
- **Joueurs** : ils scannent le QR code du plateau, ou ouvrent `http://192.168.1.20:8080/join` et saisissent le code.
- **État** : `http://192.168.1.20:8080/api/health` affiche l'état et la version.

La télé et les téléphones doivent être sur le **même réseau** que l'ordinateur (pas les données mobiles, pas un réseau invité qui isole les appareils).

## 2. Réglages (`.env`)

Le fichier `.env` se trouve à côté de `compose.yaml`, une variable par ligne. Après une modification : `docker compose up -d` (recrée le conteneur, les données restent).

| Variable | Obligatoire | Signification |
|---|---|---|
| `SCATTAFRASE_PUBLIC_URL` | **oui** | `http://<IP LAN de l'ordinateur avec Docker>:<port>`. C'est l'adresse écrite dans les liens et le QR code. Le conteneur ne peut pas la deviner : sans elle, Compose refuse de démarrer avec un message. |
| `SCATTAFRASE_PORT` | non | Port sur l'ordinateur, `8080` par défaut (dans le conteneur, le jeu écoute toujours sur 3000). Si vous le changez, changez aussi le port dans `SCATTAFRASE_PUBLIC_URL`. |
| `SCATTAFRASE_BIND` | non | Par défaut `0.0.0.0` (tous les réseaux de l'ordinateur : nécessaire aux téléphones). Une seule IP LAN, par exemple `192.168.1.20`, limite l'accès à ce réseau ; `127.0.0.1` = cet ordinateur seulement (les téléphones n'entrent pas). |
| `SCATTAFRASE_EDITOR_PASSWORD` | non | Au moins 10 caractères. Sans mot de passe, l'éditeur de contenus (`/contenuti`) reste **fermé**. Avec un mot de passe, il s'ouvre depuis le réseau de la maison, avec connexion. Un mot de passe plus court empêche le démarrage. |
| `SCATTAFRASE_IMAGE` | non | Pour utiliser une autre image : `ghcr.io/sterzuccio/scattafrase:rc`, une version précise ou `ghcr.io/sterzuccio/scattafrase@sha256:…` (section 7). |
| `TZ` | non | Fuseau horaire des journaux, `Europe/Rome` par défaut. |

Exemple complet :

```sh
SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080
SCATTAFRASE_PORT=8080
TZ=Europe/Paris
```

Le fichier `.env` peut contenir le mot de passe de l'éditeur : ne le partagez pas. Ne redirigez jamais le port du routeur vers Internet : le jeu est fait pour le réseau de la maison.

## 3. NAS

Il faut un NAS 64 bits (Intel/AMD ou ARM) avec Docker ou Container Manager et Compose. **Aucun test sur un NAS physique.**

La méthode recommandée est le terminal (SSH) du NAS, avec les mêmes commandes qu'à la [section 1](#macos-et-linux), dans un dossier dédié, par exemple `/volume1/docker/scattafrase`. L'adresse à utiliser est celle du NAS.

Avec l'interface graphique (par exemple les projets Compose de Container Manager ou les applications de Container Station) : créez un projet dans le dossier dédié, utilisez le contenu de `compose.yaml` et définissez `SCATTAFRASE_PUBLIC_URL` (fichier `.env` dans le même dossier ou variables de l'interface). Les interfaces varient selon les modèles et n'ont pas été testées.

- Les données sont dans le volume Docker nommé, sur le disque local du NAS. N'utilisez **pas** de dossier partagé en réseau (NFS, SMB) pour les données.
- Si l'interface n'accepte pas une option du fichier (`read_only`, `cap_drop`, `init`), ne la supprimez pas en silence : utilisez le terminal.
- Vérifiez que le pare-feu du NAS laisse passer le port 8080 depuis le réseau local.

## 4. Raspberry Pi 4/5

- Il faut un système **64 bits** (Raspberry Pi OS 64 bits ou Ubuntu Server arm64). Vérifiez avec `uname -m` : la réponse doit être `aarch64`. `armv7l` indique un système 32 bits, non pris en charge.
- Installez Docker Engine avec le plugin Compose, puis utilisez les commandes de la [section 1](#macos-et-linux). Docker télécharge tout seul la version arm64.
- Un Raspberry Pi 4 avec 4 Go ou plus est recommandé. Le jeu est limité à 768 Mo de mémoire.
- La carte SD est lente et s'use : pour les données, mieux vaut un SSD USB (voir [section 16](#données--volume-nommé-ou-dossier-de-lordinateur)).
- **Aucun test sur un Raspberry Pi physique.**

## 5. Sans Compose : `docker run`

Compose est recommandé. Si vous préférez une seule commande, utilisez **toutes** ces options (ce sont celles de `compose.yaml` ; seule l'adresse change) :

Le volume de données s'appelle `scattafrase_scattafrase-data` quand le projet Compose s'appelle `scattafrase` (le cas normal). Une interface graphique de NAS ou `docker compose -p` peuvent le changer : **trouvez le nom de votre volume** avec `docker volume ls` (il se termine par `_scattafrase-data`) et utilisez-le à la place de `scattafrase_scattafrase-data` dans toutes les commandes de ce guide.

```sh
docker run -d --name scattafrase \
  --hostname scattafrase --init --read-only \
  --tmpfs /tmp:size=64m,mode=1777 \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 768m --pids-limit 256 \
  -p 8080:3000 \
  -v scattafrase_scattafrase-data:/data \
  -e SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080 \
  --restart unless-stopped \
  ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1
```

Le volume `scattafrase_scattafrase-data` est celui qu'utilise Compose : vous pouvez passer de l'un à l'autre sans perdre les données, mais **jamais** avec deux conteneurs allumés en même temps (le second ne démarre jamais vraiment : voir « Dossier de données occupé » à la section 15). `--hostname scattafrase` est nécessaire : le verrou du dossier de données retient le nom de la machine.

## 6. Usage courant

Depuis le dossier qui contient `compose.yaml` :

| Opération | Commande |
|---|---|
| État (`healthy` = prêt) | `docker compose ps` |
| Journaux | `docker compose logs -f` (ou `docker compose logs --tail 100`) |
| Arrêter (données intactes) | `docker compose stop` |
| Relancer après un arrêt | `docker compose start` |
| Redémarrer | `docker compose restart` |
| Recréer après une modification de `.env` | `docker compose up -d` |

Avec `restart: unless-stopped`, le jeu redémarre tout seul quand l'ordinateur se rallume (sauf si vous l'aviez arrêté).

## 7. Versions et canaux

**A. Version fixe (recommandée).** `compose.yaml` utilise `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`. `docker compose pull` ne passe jamais à une autre version : vous mettez à jour seulement quand vous le décidez (section 10).

**B. Canal `rc` (facultatif).** Suit la dernière release candidate qualifiée. Ajoutez à `.env` :

```sh
SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase:rc
```

Chaque `docker compose pull --policy always && docker compose up -d` apporte la dernière release candidate. `--policy always` est nécessaire : le fichier Compose ne télécharge une image que si elle manque, donc un simple `docker compose pull` ignore un tag déjà présent (`Skipped … already present locally`). Le canal `rc` n'existe que tant qu'une release candidate est en cours. Faites tout de même une sauvegarde avant.

**C. Empreinte immuable (avancé).** Garantit exactement la même image, octet par octet :

```sh
SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase@sha256:d50718210a21128d953a5a41dcaf7daac16c39aac63d07a795f162238ebd80d2
```

Il n'y a pas de `latest`, volontairement : aucune installation ne change de version par erreur. Les versions stables auront un tag avec leur numéro.

## 8. Version installée et mises à jour disponibles

- Version utilisée : ouvrez `http://<adresse>:8080/api/health` (il affiche la version), ou lancez `docker compose images`.
- Versions disponibles : [page des releases](https://github.com/sterzuccio/scattafrase/releases). Chaque version a un tag portant le même numéro, par exemple `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`.
- Avec le canal `rc`, `docker compose pull --policy always` télécharge une release candidate plus récente seulement s'il en existe une.

## 9. Sauvegarde et restauration

Une sauvegarde contient les parties, les catalogues personnels, les phrases, les roues et les réglages du jeu (pas les secrets de `config.env`). Format et règles sont ceux de [OPERATIONS.md](OPERATIONS.md#2-sauvegarde-complète).

**Créer une sauvegarde** (jeu allumé) :

```sh
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-create --data-dir /data
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backups --data-dir /data
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-verify --id <id> --data-dir /data
```

La deuxième commande liste les sauvegardes avec leur `id` ; la troisième en vérifie une.

**Copier les sauvegardes hors de Docker** (archives et fichiers `.sha256` ensemble ; le dossier `backup-scattafrase` ne doit pas encore exister) :

```sh
docker compose cp scattafrase:/data/backups/data ./backup-scattafrase
```

Copiez ensuite le dossier `backup-scattafrase` sur une clé USB ou un autre ordinateur.

**Restaurer une sauvegarde encore dans le volume** (jeu arrêté uniquement : jeu allumé, la commande refuse avec `in-use`). Trouvez d'abord le nom de votre volume avec `docker volume ls` (il se termine par `_scattafrase-data` ; en général `scattafrase_scattafrase-data`, comme dans les commandes) :

```sh
docker compose stop
docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 restore-backup --id <id> --yes --data-dir /data
docker compose up -d
```

**Restaurer depuis un fichier** (par exemple depuis le dossier `backup-scattafrase`, avec le fichier `.sha256` à côté) :

```sh
docker compose stop
chmod -R a+rX backup-scattafrase
docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data -v "$PWD/backup-scattafrase":/in:ro ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 restore-backup --archive /in/<nom>.tar.gz --yes --data-dir /data
docker compose up -d
```

`docker compose cp` crée le dossier lisible seulement par votre utilisateur, alors que le conteneur utilise l'utilisateur 1000 : c'est pourquoi `chmod -R a+rX` le rend lisible avant la restauration (macOS, Linux, NAS). Dans PowerShell, sautez la ligne `chmod` (inutile) et écrivez `-v "${PWD}\backup-scattafrase:/in:ro"`. Sans `--yes`, la commande vérifie seulement la sauvegarde et ne change rien.

Pour restaurer, utilisez la même version d'image que celle en service (ou une plus récente). La restauration enregistre d'abord l'état actuel dans une sauvegarde `pre-restore` et remplace les données de façon atomique. À chaque migration de la base, le jeu crée tout seul une sauvegarde `pre-migration`, jamais supprimée automatiquement.

## 10. Mettre à jour

Les parties et les catalogues personnels sont dans le volume et restent. La version fixe ne change jamais toute seule :

1. Faites une sauvegarde et copiez-la à l'extérieur (section 9).
2. Indiquez la nouvelle version : dans `.env`, ajoutez ou modifiez la ligne

   ```sh
   SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase:<nouvelle-version>
   ```

   ou téléchargez le `compose.yaml` de la nouvelle version à la place de l'ancien.
3. Téléchargez et redémarrez :

   ```sh
   docker compose pull --policy always
   docker compose up -d
   ```

4. Vérifiez `docker compose ps` (`healthy`) et la version sur `/api/health`.

Avec le canal `rc`, `docker compose pull --policy always` et `docker compose up -d` suffisent, toujours après une sauvegarde.

## 11. Revenir à la version précédente

1. Remettez dans `.env` la version (ou l'empreinte `@sha256:…`) utilisée avant et démarrez : `docker compose up -d`.
2. Si la version précédente démarre, c'est terminé.
3. Si elle s'arrête avec un message sur des données plus récentes, c'est normal : une version plus ancienne **refuse** des données plus récentes et ne change rien. Restaurez la sauvegarde faite **avant** la mise à jour, avec l'image précédente dans la commande `docker run` de la section 9, puis `docker compose up -d`.

Pour éviter les ennuis : ne revenez jamais en arrière sans une sauvegarde faite avec la version précédente, et gardez-la tant que la nouvelle version ne fonctionne pas bien.

## 12. Déplacer le jeu vers un autre ordinateur ou une autre architecture

Les sauvegardes fonctionnent entre amd64 et arm64 (testé : sauvegarde créée sur arm64 et restaurée sur amd64, avec la même partie et les mêmes scores).

1. Sur l'ancien ordinateur : sauvegarde et copie du dossier `backup-scattafrase` (section 9).
2. Sur le nouvel ordinateur : installation rapide (section 1) avec la **nouvelle** adresse dans `SCATTAFRASE_PUBLIC_URL`.
3. Restauration depuis un fichier (section 9), puis `docker compose up -d`.

La sauvegarde de l'application Mac a le même format, mais la restauration dans Docker d'une sauvegarde de l'application Mac n'a pas encore été testée.

## 13. Supprimer le jeu sans perdre les données

- `docker compose down` supprime le conteneur et **garde les données** dans le volume. Un nouveau `docker compose up -d` repart avec les mêmes parties.
- `docker image rm ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` (après `down`) libère l'espace de l'image ; les données restent.

**Ces commandes effacent les données pour toujours** (parties, catalogues personnels, sauvegardes internes) :

- `docker compose down -v`
- `docker volume rm scattafrase_scattafrase-data`
- `docker volume prune -a` et `docker system prune --volumes`, quand le conteneur n'existe pas (depuis Docker 23, `docker volume prune` sans `-a` n'efface que les volumes anonymes, pas celui-ci)

Aucune n'est nécessaire pour mettre à jour ni pour une désinstallation normale. Utilisez-les seulement après avoir copié une sauvegarde à l'extérieur.

## 14. Installation hors ligne (sans registre)

Pour une machine sans Internet. L'image se charge depuis une archive jointe à la [release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1) et n'est jamais téléchargée depuis un registre.

1. Sur un ordinateur avec Internet, téléchargez `SHA256SUMS` et l'archive pour l'architecture de la machine cible : `scattafrase-2.3.0-rc.1-docker-amd64.tar.gz` (`uname -m` = `x86_64`) ou `scattafrase-2.3.0-rc.1-docker-arm64.tar.gz` (`aarch64` ou `arm64`). L'archive de l'autre architecture ne fonctionne pas.
2. Téléchargez aussi les fichiers Compose de l'installation hors ligne dans un dossier `docker` (pour les variantes du tableau ci-dessous, téléchargez de la même façon `docker/compose.raspberry-pi.yaml` ou `docker/compose.nas-amd64.yaml`/`docker/compose.nas-arm64.yaml`) :

   ```sh
   mkdir docker
   curl -fsSL -o docker/compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.yaml
   curl -fsSL -o docker/.env.example https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/.env.example
   ```

   Dans PowerShell :

   ```powershell
   mkdir docker
   Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.yaml -OutFile docker/compose.yaml
   Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/.env.example -OutFile docker/.env.example
   ```

3. Apportez les fichiers sur la machine (clé USB, dossier partagé) et chargez l'image :

   ```sh
   sha256sum --check --ignore-missing SHA256SUMS      # macOS : shasum -a 256 --check --ignore-missing SHA256SUMS
   docker load -i scattafrase-2.3.0-rc.1-docker-amd64.tar.gz   # ou ...-docker-arm64.tar.gz
   docker image ls scattafrase                                 # scattafrase:2.3.0-rc.1 doit apparaître
   ```

4. Configurez et démarrez :

   ```sh
   cp docker/.env.example docker/.env
   # modifiez docker/.env : SCATTAFRASE_PUBLIC_URL=http://<IP-LAN-de-l-ordinateur>:8080
   docker compose -f docker/compose.yaml --env-file docker/.env up -d
   ```

`docker/compose.yaml` utilise `pull_policy: never` : il n'essaie jamais de télécharger quoi que ce soit. Le volume de données est le même qu'avec la version du registre (`scattafrase_scattafrase-data`) : passer de l'archive au registre ou l'inverse conserve les données. Pour mettre à jour, chargez la nouvelle archive avec `docker load`, indiquez la nouvelle image dans `docker/.env` (`SCATTAFRASE_IMAGE=scattafrase:<version>`) et recréez le conteneur. Pour la sauvegarde et la restauration, utilisez les commandes de la section 9 en ajoutant `-f docker/compose.yaml` et l'image `scattafrase:<version>`. Gardez toujours l'archive de la version qui fonctionne.

**Variantes d'exemple** (uniquement pour l'image chargée depuis l'archive ; syntaxe vérifiée avec `docker compose config`, **non testées sur de vrais appareils**) :

| Appareil | Commande |
|---|---|
| PC, mini-PC (amd64 ou arm64) | `docker compose -f docker/compose.yaml --env-file docker/.env up -d` |
| Raspberry Pi 4/5, système 64 bits | `docker compose -f docker/compose.yaml -f docker/compose.raspberry-pi.yaml --env-file docker/.env up -d` |
| NAS ARM 64 bits | `docker compose -f docker/compose.yaml -f docker/compose.nas-arm64.yaml --env-file docker/.env up -d` |
| NAS Intel/AMD 64 bits | `docker compose -f docker/compose.yaml -f docker/compose.nas-amd64.yaml --env-file docker/.env up -d` |

`compose.raspberry-pi.yaml` : plateforme arm64, 768 Mo sans swap, 2 CPU, journaux réduits, exemple pour les données sur SSD USB. `compose.nas-*.yaml` : dossier de données local du NAS avec `user` égal à son propriétaire, aucune option de sécurité retirée.

## 15. Résolution des problèmes

Regardez toujours d'abord `docker compose ps` et `docker compose logs --tail 100`.

- **Port occupé** (`port is already allocated`, `address already in use`) : un autre programme utilise le port 8080. Mettez `SCATTAFRASE_PORT=8081` dans `.env` **et** changez aussi le port dans `SCATTAFRASE_PUBLIC_URL`, puis `docker compose up -d`.
- **Pare-feu** : les téléphones n'atteignent pas la page, l'ordinateur si. Autorisez les connexions entrantes sur le port (8080) depuis le réseau privé, dans le pare-feu de l'ordinateur ou du NAS.
- **Le QR code ne marche pas ou mène à une page injoignable** : le QR code contient exactement `SCATTAFRASE_PUBLIC_URL`. Vérifiez que l'adresse et le port sont ceux de l'ordinateur avec Docker, corrigez `.env`, lancez `docker compose up -d` et rechargez le plateau.
- **Adresse LAN erronée ou changée** : n'utilisez ni l'adresse du conteneur (`172.…`) ni `localhost`. Si le routeur donne une nouvelle adresse à chaque démarrage, réservez une adresse fixe à l'ordinateur dans les réglages du routeur (DHCP statique) et mettez `.env` à jour.
- **Un téléphone n'entre pas** : même réseau que l'ordinateur, pas de données mobiles, pas de réseau invité qui isole les appareils, VPN désactivé.
- **Erreur de téléchargement** (`pull`) : vérifiez la connexion et le nom de l'image (`ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` ; `latest` n'existe pas). Aucune connexion n'est nécessaire : si `denied` ou `unauthorized` apparaît, lancez `docker logout ghcr.io` et réessayez. Sans Internet, utilisez l'installation hors ligne (section 14).
- **Architecture non prise en charge** (`no matching manifest`, par exemple pour `linux/arm/v7`) : le système est en 32 bits. Il faut un système 64 bits (`uname -m` = `x86_64` ou `aarch64`).
- **Permissions des données** : avec le volume nommé, les permissions sont correctes d'elles-mêmes. Avec un dossier de l'ordinateur, le dossier doit exister, être réservé à ScattaFrase et appartenir à l'utilisateur indiqué dans `user:` (section 16) ; sinon le jeu le refuse sans y toucher.
- **Données disparues après une mise à jour** : vérifiez que le volume est toujours le même (`docker volume ls` doit afficher le volume qui se termine par `_scattafrase-data`, normalement `scattafrase_scattafrase-data`) et que le fichier contient toujours `name: scattafrase`. Un fichier Compose avec un autre `name` utilise un autre volume, vide.
- **Conteneur `unhealthy` ou qui redémarre** : lisez les journaux. Causes fréquentes : `SCATTAFRASE_PUBLIC_URL` absente ou invalide, mot de passe de l'éditeur de moins de 10 caractères, dossier de données occupé (point suivant), données d'une version plus récente (section 11).
- **`backup-invalid` (« archive introuvable ») ou `data-dir-unwritable` pendant une restauration depuis un fichier** : le conteneur (utilisateur 1000) ne peut pas lire le dossier `backup-scattafrase`, que `docker compose cp` crée avec des droits réservés à votre utilisateur. Lancez `chmod -R a+rX backup-scattafrase` et recommencez la restauration (section 9).
- **Dossier de données occupé** (`in-use`) : avec `restart: unless-stopped`, le conteneur redémarre sans cesse et reste `health: starting` ; ses journaux disent que le dossier de données est utilisé (code `in-use`). Parfois un message « non compatible avec cette version » apparaît aussi alors que la version est la même : c'est un message trompeur connu. Les données du premier conteneur ne sont pas touchées. La cause : un autre conteneur utilise le même volume, par exemple un `docker run` lancé à la main ou une restauration encore en cours. Trouvez-le avec `docker ps -a` et arrêtez-le. Jeu arrêté, l'état du verrou se lit avec

  ```sh
  docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 status --data-dir /data
  ```

  Si le refus persiste alors qu'aucun conteneur n'utilise le volume, faites les vérifications de [OPERATIONS.md](OPERATIONS.md) (section 1, verrou à supprimer à la main) et seulement ensuite supprimez le verrou, jeu arrêté :

  ```sh
  docker run --rm -v scattafrase_scattafrase-data:/data --entrypoint node ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 -e "require('node:fs').rmSync('/data/.server.lock',{force:true});require('node:fs').rmSync('/data/.server.sock',{force:true})"
  ```

- **Mise à jour ratée** : remettez la version précédente (section 11). Les migrations créent d'abord une sauvegarde `pre-migration` ; si cette sauvegarde échoue, la migration ne démarre pas.
- **Récupération depuis une sauvegarde** : arrêtez le jeu, restaurez (section 9), redémarrez. Si la restauration s'interrompt, lisez le message et voyez [OPERATIONS.md](OPERATIONS.md) (section 3).
- **Pas de connexion Internet** : après le premier téléchargement, le jeu démarre et fonctionne sans Internet (`pull_policy: missing`). Seul `docker compose pull --policy always` (c'est-à-dire télécharger une nouvelle version) demande Internet. Une machine jamais connectée utilise la section 14.

## 16. Données, réseau et sécurité

### Données : volume nommé ou dossier de l'ordinateur

Par défaut : un volume nommé (`scattafrase_scattafrase-data`), dans l'espace de Docker, avec des permissions correctes d'elles-mêmes. Variante : un dossier de l'ordinateur, en remplaçant dans `compose.yaml` la ligne du volume par `- ./donnees:/data` et en ajoutant `user: "<uid>:<gid>"` égaux au propriétaire du dossier (`id -u`, `id -g`). Le dossier doit exister, être réservé à ScattaFrase et accessible en écriture à cet utilisateur ; le jeu refuse un dossier non inscriptible ou au contenu étranger, sans le modifier.

**NFS et SMB (partages réseau) ne sont PAS pris en charge pour `/data`.** SQLite en mode WAL a besoin de verrous POSIX fiables et d'une mémoire partagée (`-shm`) cohérente : sur NFS/SMB les verrous peuvent manquer ou ne pas être respectés et la base peut se corrompre en silence ; le verrou « un serveur par dossier » perd aussi son sens : sur un système de fichiers réseau reconnu (Linux : NFS, SMB/CIFS, Ceph, 9p, AFS), le verrou accorde un dossier libre mais ne récupère jamais automatiquement un reste. Utilisez toujours un système de fichiers local (ext4, xfs, btrfs, APFS, NTFS local/ext4 WSL2). Ne montez jamais `/data` depuis un autre ordinateur.

### Réseau, QR code et éditeur

- **Liens et QR codes** sont toujours `SCATTAFRASE_PUBLIC_URL/join?code=…` : jamais l'adresse du conteneur ni le nom `scattafrase` (testé sur l'Animateur, le plateau et l'Animateur ouvert depuis `localhost`). Sur l'ordinateur lui-même, `http://localhost:8080` marche même avec une URL publique erronée ; les téléphones n'entrent que par l'IP LAN.
- **Origine.** Les requêtes avec un `Host` ou un `Origin` étranger sont refusées (403), en HTTP comme sur la connexion temps réel (défense contre le DNS rebinding). Sont acceptés : l'URL publique, le loopback, les adresses du conteneur et son nom quand ils correspondent à `Host`.
- **Limites de fréquence.** Derrière le NAT de Docker, tous les téléphones arrivent de la même adresse : testé avec plateau, animateur et 10 joueurs qui entrent et se reconnectent deux fois, avec les limites ordinaires, sans `RATE_LIMITED`.
- **Éditeur `/contenuti`.** Sans mot de passe, il n'accepte que les requêtes de la machine du serveur ; derrière Docker aucune ne l'est, donc il reste fermé à tous, même depuis `localhost` et même avec `X-Forwarded-For: 127.0.0.1`. Avec `SCATTAFRASE_EDITOR_PASSWORD`, il demande une connexion ; mot de passe erroné refusé, session qui expire, déconnexion.
- `network_mode: host` n'est pas utilisé et n'est pas nécessaire (il ne fonctionne pas sur Docker Desktop et supprime l'isolation).

### Sécurité

Utilisateur non root (uid/gid 1000) ; système de fichiers en lecture seule avec `/tmp` en mémoire ; `cap_drop: ALL` ; `no-new-privileges` ; pas de `privileged`, pas de `docker.sock`, aucun montage hors du volume de données ; limites de mémoire (768 Mo) et de processus (256) ; secrets générés dans `/data/config.env` (droits 0600), jamais dans les journaux ; aucune télémétrie ni appel sortant (testé sur un réseau Docker `--internal` : le jeu démarre et fonctionne). **Limites** : HTTP en clair (réseau domestique, pas de TLS) ; quiconque peut utiliser `docker` sur l'ordinateur peut lire les données ; le jeu ne doit pas être exposé à Internet.

**Vulnérabilités connues de la base.** L'analyse de l'image (Trivy, base mise à jour le jour du test) ne signale aucune vulnérabilité critique ; il reste une vulnérabilité élevée dans la bibliothèque C du système (`CVE-2026-146838`, conversion de caractères pour l'encodage CP1255 utilisé seulement par la locale yiddish `yi_US`), que Debian n'a pas encore corrigée. L'image ne contient pas de données de langue au-delà de celles de base et l'application ne sélectionne aucune locale système : la condition de déclenchement est inatteignable. La base sera mise à jour dès qu'un correctif existera.

## 17. État des tests

- Tests des conteneurs sur des runners GitHub natifs amd64 et arm64 : réussis sur des runners natifs amd64 et arm64 (31 contrôles par architecture, mêmes images que les archives de la release).
- Mesures détaillées sur Apple Silicon : arm64 natif, amd64 émulé (section 18).
- **Non testé** sur NAS physiques, Raspberry Pi physiques, PC Windows ou Linux physiques, ni lors d'une soirée complète avec de vrais téléviseurs et téléphones. Les retours de ceux qui essaient ces configurations sont les bienvenus : [signalements](https://github.com/sterzuccio/scattafrase/issues/new/choose).

### Liste des tests physiques (à faire ; pas encore faits)

**Raspberry Pi 4 (4 Go)** — notez pour chaque point le résultat, la date, la version de l'image et des remarques :

1. `uname -m` = `aarch64` ; `cat /etc/os-release` ; `docker version`, `docker compose version` ; modèle et support de `/data` (SD ou SSD).
2. Téléchargement depuis le registre (`docker compose pull --policy always`) ou `docker load` de l'archive arm64 avec `sha256sum --check --ignore-missing SHA256SUMS` ; `docker image ls`.
3. `docker compose up -d` ; temps jusqu'à *healthy* (aussi après le redémarrage du Raspberry Pi).
4. Depuis un téléphone : QR code et entrée ; plateau sur une télé ou un PC ; animateur sur un téléphone.
5. Partie avec 6 puis 10 téléphones : pas de `RATE_LIMITED`, pas de déconnexion, latence perçue des tours.
6. `docker stats` au repos et en partie (RAM, CPU), `vcgencmd measure_temp` et `vcgencmd get_throttled`.
7. Couper et rétablir le Wi‑Fi d'un téléphone ; redémarrer le conteneur en pleine partie ; **couper l'alimentation** en pleine partie et repartir : la partie reprend, aucune erreur de base de données.
8. Sauvegarde, copie hors de Docker, restauration dans un nouveau volume ; restauration d'une sauvegarde créée sur Mac.
9. Arrêt avec `docker stop` (durée) et avec un redémarrage du système.
10. Éditeur : fermé sans mot de passe ; avec mot de passe, connexion et modification d'une phrase de test.
11. Mémoire : confirmer que 768 Mo suffisent ; noter le pic.

**NAS** — mêmes points 2‑11, plus : architecture réelle du NAS ; version de Docker/Container Manager ; prise en charge des options de sécurité du fichier Compose ; volume local (pas NFS/SMB) ; persistance après une mise à jour du NAS ; nom d'hôte stable ; pare-feu du NAS.

## 18. Détails techniques

### Contenu de l'image

- Base finale **`gcr.io/distroless/nodejs24-debian13`** (Debian 13, glibc 2.41, Node.js 24.24), fixée par l'empreinte de l'index multi-arch `sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55` (vérifiée le 23/12/2026 ; à mettre à jour seulement après vérification de compatibilité et analyse). Seulement Node.js et les bibliothèques système indispensables : **pas de shell, pas d'apt/dpkg/perl, pas de npm, corepack ou yarn**. C'est pourquoi `docker exec <conteneur> sh` n'existe pas ; on inspecte avec `docker exec <conteneur> node -e '…'`. Les étapes de construction utilisent `node:24.21.0-bookworm-slim`, qui ne finit pas dans l'image. Alpine n'est pas adoptée (musl non qualifié pour `better-sqlite3`) ; la base distroless a fait passer l'image arm64 de 390 Mo à 266 Mo, avec beaucoup moins de vulnérabilités connues.
- Catalogues officiels : `catalogs/` à côté de `examples/` (lecture seule, vérifiable avec `catalogs/SHA256SUMS`).
- Application : le paquet source officiel du commit, installé avec l'installateur officiel (`npm ci` avec `strict-allow-scripts`, `npm run build`). Dans l'image : `.output`, `bootstrap`, `server`, `shared`, `database`, `examples`, `package.json`, `RELEASE.json`, licence, `NOTICE.md`, `CHANGELOG.md` et un `node_modules` minimal (`better-sqlite3` avec un seul binaire glibc pour l'architecture, plus `zod`). Pas de dépôt git, de tests, d'outils de développement, de données, de secrets, de sauvegardes ni de fichiers `.env`.
- Démarrage : `node bootstrap/scripts/desktop-cli.mjs serve --detached --data-dir /data --port 3000` (le superviseur du bureau sans lanceur) : lignes JSON sur stdout (= `docker logs`), prépare `/data`, génère les secrets dans `/data/config.env` au premier démarrage, applique les migrations avec une **sauvegarde automatique avant chaque migration**, garde un seul serveur par dossier de données (`/data/.server.lock`) et s'arrête proprement sur SIGTERM/SIGINT. La commande du conteneur est `node bootstrap/scripts/desktop-cli.mjs` : c'est pourquoi `docker run … <image> restore-backup …` exécute les commandes de données.
- Utilisateur uid/gid 1000 (sans entrée dans `/etc/passwd`, d'où `HOME=/tmp`), `VOLUME /data`, `EXPOSE 3000`, `STOPSIGNAL SIGTERM`, étiquettes OCI (licence PolyForm-Noncommercial-1.0.0), un vrai `HEALTHCHECK` : `/api/health` doit répondre `status: "ready"` (base ouverte, migrations appliquées), avec `fetch` et sans `curl`.
- Variables fixées : `NITRO_HOST=0.0.0.0`, `HOST=0.0.0.0`, `SCATTAFRASE_ADVERTISE_LAN=0` (les interfaces du conteneur ne sont pas joignables par les téléphones : liens et QR codes ne les annoncent jamais).

### Construire les images depuis les sources

Qui utilise le registre ou l'archive de la release n'a **rien** à construire. Pour construire, il faut Docker avec buildx, Node.js 24 et un accès à npm pour la construction uniquement :

```sh
git clone https://github.com/sterzuccio/scattafrase.git && cd scattafrase
git checkout v2.3.0-rc.1            # ou le commit voulu
npm ci                              # nécessaire à l'outil d'empaquetage
node docker/build-images.mjs --work <dossier-de-travail-hors-du-depot> --gzip
# une seule architecture (par exemple sur un ordinateur arm64 ou amd64 natif) :
node docker/build-images.mjs --work <dossier> --arches arm64 --gzip
```

Étapes : `release:pack` du commit → contexte de construction (`scattafrase-<version>.tar.gz`, `assemble.mjs`, `healthcheck.mjs`, `.dockerignore`) → `docker buildx build` pour `linux/arm64` puis `linux/amd64` à la suite (étape de construction sur la plateforme native, sans émulation) → `--load` avec les tags locaux `scattafrase:<version>-<arch>` → `docker save` par architecture (chaque archive contient `scattafrase:<version>-<arch>` et `scattafrase:<version>`) → `SHA256SUMS` et `IMAGES_MANIFEST.json`. Les tags `scattafrase:*` sont uniquement locaux. Les images du registre ont les mêmes manifestes et couches que les archives de la release, avec en plus un index multi-architecture.

### Un seul conteneur par volume

Le propriétaire du dossier de données garde ouvert pendant toute la vie du processus un socket local (`/data/.server.sock`) ; le noyau le ferme tout seul quand le processus se termine de n'importe quelle façon (même `kill -9` ou arrêt du conteneur) et le garde ouvert tant que le processus vit, même bloqué pendant des minutes, suspendu (`SIGSTOP`, `docker pause`) ou avec la VM en pause. Un second conteneur sur le même volume se connecte au socket : s'il répond, ou si rien d'autre ne peut être établi, le dossier est **occupé** et le second refuse avec `in-use` (ce que voit l'utilisateur : le second conteneur redémarre sans cesse et reste `health: starting`) ; seul un socket que personne n'écoute prouve que le propriétaire est mort, et il est récupéré aussitôt. Aucun délai ne décide jamais qu'un propriétaire est mort. Redémarrage, recréation et `kill -9` repartent donc en quelques secondes. Le refus d'un second conteneur arrive après environ 30 s (arm64) ou 50 s (amd64 émulé) car le superviseur réessaie jusqu'à 20 fois : pendant ce temps, le second conteneur n'ouvre et ne modifie rien.

Cas prudents (le dossier reste occupé jusqu'à ce que quelqu'un supprime `.server.lock` après avoir vérifié qu'aucun serveur ne tourne) : verrou sans socket laissé par un autre espace de processus ou par une version 2.0.x ; verrou illisible ou corrompu ; verrou d'un démarrage précédent sur un dossier qui n'est pas un système de fichiers local (bind mount depuis macOS dans Docker Desktop, FUSE, 9p) ; tout reste sur un système de fichiers réseau. Un verrou laissé par une autre machine (autre nom d'hôte) dont le socket est fermé est en revanche récupéré tout seul (testé : *healthy* en 4 s) ; seul un verrou sans socket reste occupé, et il se supprime avec la commande de la section 15. Là où le système de fichiers ne peut pas contenir de socket (certains bind mounts macOS, FAT/exFAT, SMB) et pour les chemins de plus de 100 octets environ, le serveur utilise un socket dans `/tmp` ou le seul fichier de verrou, avec la même règle prudente. Procédure : [OPERATIONS.md](OPERATIONS.md).

### Mesures (Apple Silicon, Docker Desktop 29, image distroless)

Les tests sont dans `docker/qa-docker.mjs`. **arm64 est natif ; amd64 est émulé** : pour amd64, durées et consommation ne représentent pas une machine x86.

| | arm64 (natif) | amd64 (émulé) |
|---|---|---|
| Image (moteur Docker, non compressée) | 268 Mo | 261 Mo |
| Démarrage jusqu'à *healthy* | 3,1 s | 4,2 s |
| `docker restart` jusqu'à *healthy* | 3,4 s | 4,5 s |
| `kill -s KILL` et redémarrage jusqu'à *healthy* | 4,9 s | 6,0 s |
| Refus d'un second conteneur sur le même volume (`in-use`) | 33 s | 49 s |
| Arrêt (`docker stop`) | 0,16 s, code 0 | 0,16 s, code 0 |
| RAM au repos | 122 Mio | 212 Mio |
| RAM en partie (12 clients et rafale de requêtes) | 166 Mio | 279 Mio |
| Import de 20 000 solutions (80 000 indices), limite 768 Mio | 5,9 s, pic 280 Mio | 8,0 s, pic 427 Mio |
| Même import avec limite 1 Gio / 512 Mio | pic 291 / 272 Mio | pic 433 / 398 Mio |
| Processus | 15 | 15 |

Aucun `OOMKilled`, même à 512 Mio. 768 Mio est la limite qualifiée : elle garantit l'import d'un fichier de 20 000 solutions avec 4 indices. Avec des limites plus basses (Raspberry Pi ou NAS réglés sous 700 Mio environ), l'import standard a réussi lors des tests mais n'est pas garanti : un gros fichier, avec des indices ou des notes très longs, peut épuiser la mémoire. Sur ces appareils, importez des fichiers plus petits.

### Problèmes connus

- **Corrigé : deux serveurs sur le même volume.** L'ancien battement de 5 s avec expiration à 20 s laissait un second conteneur prendre le dossier de données d'un propriétaire vivant mais bloqué. Reproduit avec de vrais conteneurs et corrigé par le verrou géré par le noyau décrit plus haut. Non vérifié sous Windows (named pipes) ni sur de vrais NFS/SMB ; les systèmes de fichiers réseau restent non pris en charge.
- Le journal `ready` du superviseur affiche `urls` avec `localhost:3000` : c'est seulement informatif ; liens et QR codes utilisent l'URL publique.
- Docker Desktop (macOS/Windows) ne rend pas l'IP du conteneur joignable depuis l'ordinateur : inutile, on utilise le port publié.
