# ScattaFrase with Docker

[Italiano](../DOCKER.md) · **English** · [Français](../fr/DOCKER.md) · [Español](../es/DOCKER.md) · [Deutsch](../de/DOCKER.md)

> **Test pre-release 2.3.0-rc.1.** This is not the stable version. The real test status is in [section 17](#17-test-status).

With Docker, ScattaFrase runs on a PC, a mini PC, a NAS or a Raspberry Pi 4/5, and phones play over your home network. The TV, the host and the phones only use a browser.

**What you need**

- Docker Engine or Docker Desktop with Compose v2 (`docker compose version` must answer).
- A **64-bit** system: Intel/AMD (`linux/amd64`) or ARM (`linux/arm64`). Raspberry Pi 4/5: a 64-bit system; 32-bit systems are not supported.
- Internet **only** to download the image the first time. After that the game works without Internet.
- You do **not** need a GitHub account, a login, Git, Node.js, npm or a build.

**The image**

| Name | Use |
|---|---|
| `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` | **recommended**: fixed version, never changes by itself |
| `ghcr.io/sterzuccio/scattafrase:rc` | optional: follows the newest qualified release candidate; exists only while a release candidate is current |
| `ghcr.io/sterzuccio/scattafrase@sha256:d50718210a21128d953a5a41dcaf7daac16c39aac63d07a795f162238ebd80d2` | advanced: immutable digest of 2.3.0-rc.1 |

One name covers amd64 and arm64: Docker picks the right architecture by itself. There is no `latest` tag, on purpose: stable versions will get their own tag with their number. There is no stable version yet. The images are published to GitHub Container Registry from the same Docker archives attached to the [release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1), without rebuilding them.

Contents: [1. Quick install](#1-quick-install) · [2. Settings](#2-settings-env) · [3. NAS](#3-nas) · [4. Raspberry Pi](#4-raspberry-pi-45) · [5. docker run](#5-without-compose-docker-run) · [6. Everyday use](#6-everyday-use) · [7. Versions and channels](#7-versions-and-channels) · [8. Installed version](#8-installed-version-and-available-updates) · [9. Backup and restore](#9-backup-and-restore) · [10. Update](#10-update) · [11. Go back](#11-go-back-to-the-previous-version) · [12. Change computer](#12-move-the-game-to-another-computer-or-architecture) · [13. Remove](#13-remove-the-game-without-losing-data) · [14. Offline](#14-offline-install-without-a-registry) · [15. Troubleshooting](#15-troubleshooting) · [16. Data, network and security](#16-data-network-and-security) · [17. Test status](#17-test-status) · [18. Technical details](#18-technical-details)

## 1. Quick install

Run every command in an empty folder dedicated to ScattaFrase. Save the official Compose file as `compose.yaml`.

**First find the local network address (LAN IP) of the computer that runs Docker:**

- macOS: `ipconfig getifaddr en0`
- Linux, Raspberry Pi, NAS over SSH: `hostname -I` (the first address, usually `192.168.…` or `10.…`)
- Windows: `ipconfig` (the "IPv4 Address" line of the Wi‑Fi or Ethernet adapter)

The examples use `192.168.1.20`: **replace it with yours**.

### macOS and Linux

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

The first time, Docker downloads the image (about 200 MB for arm64, about 65 MB for amd64). When `docker compose ps` shows `healthy`, the game is ready. To follow the start: `docker compose logs -f` (Ctrl+C leaves the logs, the game keeps running).

### Open the game and connect the TV and phones

- **Host**: `http://192.168.1.20:8080/host` (keep it to yourself: it shows the solutions).
- **Board** on the TV or a monitor: `http://192.168.1.20:8080/board`.
- **Players**: scan the QR code on the Board, or open `http://192.168.1.20:8080/join` and type the code.
- **Status**: `http://192.168.1.20:8080/api/health` shows status and version.

The TV and phones must be on the **same network** as the computer (not mobile data, not a guest network that isolates devices).

## 2. Settings (`.env`)

The `.env` file sits next to `compose.yaml`, one variable per line. After a change: `docker compose up -d` (recreates the container, the data stays).

| Variable | Required | Meaning |
|---|---|---|
| `SCATTAFRASE_PUBLIC_URL` | **yes** | `http://<LAN IP of the computer running Docker>:<port>`. It is the address written in links and QR codes. The container cannot guess it: without it, Compose refuses to start with a message. |
| `SCATTAFRASE_PORT` | no | Port on the computer, default `8080` (inside the container the game always listens on 3000). If you change it, change the port in `SCATTAFRASE_PUBLIC_URL` too. |
| `SCATTAFRASE_BIND` | no | Default `0.0.0.0` (all networks of the computer: phones need it). A single LAN IP, for example `192.168.1.20`, limits access to that network; `127.0.0.1` = this computer only (phones cannot join). |
| `SCATTAFRASE_EDITOR_PASSWORD` | no | At least 10 characters. Without a password the content editor (`/contenuti`) stays **closed**. With a password it opens from the home network, with a login. A shorter password prevents the start. |
| `SCATTAFRASE_IMAGE` | no | To use another image: `ghcr.io/sterzuccio/scattafrase:rc`, a specific version or `ghcr.io/sterzuccio/scattafrase@sha256:…` (section 7). |
| `TZ` | no | Time zone of the logs, default `Europe/Rome`. |

Full example:

```sh
SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080
SCATTAFRASE_PORT=8080
TZ=Europe/Rome
```

The `.env` file may contain the editor password: do not share it. Never forward the port on your router to the Internet: the game is made for the home network.

## 3. NAS

You need a 64-bit NAS (Intel/AMD or ARM) with Docker or Container Manager and Compose. **It has not been tested on physical NAS devices.**

The recommended way is the NAS terminal (SSH), with the same commands as [section 1](#macos-and-linux), in a dedicated folder such as `/volume1/docker/scattafrase`. The address to use is the NAS address.

With the graphical interface (for example Compose projects in Container Manager or applications in Container Station): create a project in the dedicated folder, use the content of `compose.yaml` and set `SCATTAFRASE_PUBLIC_URL` (an `.env` file in the same folder or the interface variables). Interfaces differ between models and have not been tested.

- The data lives in the named Docker volume, on the local disk of the NAS. Do **not** use a network share (NFS, SMB) for the data.
- If the interface does not accept an option of the file (`read_only`, `cap_drop`, `init`), do not silently remove it: use the terminal.
- Check that the NAS firewall lets port 8080 through from the local network.

## 4. Raspberry Pi 4/5

- You need a **64-bit** system (Raspberry Pi OS 64-bit or Ubuntu Server arm64). Check with `uname -m`: it must answer `aarch64`. `armv7l` means a 32-bit system, which is not supported.
- Install Docker Engine with the Compose plugin, then use the commands of [section 1](#macos-and-linux). Docker downloads the arm64 version by itself.
- A Raspberry Pi 4 with 4 GB or more is recommended. The game is limited to 768 MB of memory.
- The SD card is slow and wears out: a USB SSD is better for the data (see [section 16](#data-named-volume-or-a-folder-on-the-computer)).
- **It has not been tested on a physical Raspberry Pi.**

## 5. Without Compose: `docker run`

Compose is recommended. If you prefer a single command, use **all** of these options (they are the same as in `compose.yaml`; only the address changes):

The data volume is called `scattafrase_scattafrase-data` when the Compose project is called `scattafrase` (the normal case). A NAS graphical interface or `docker compose -p` can change it: **find your volume name** with `docker volume ls` (it ends with `_scattafrase-data`) and use it instead of `scattafrase_scattafrase-data` in every command of this guide.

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

The volume `scattafrase_scattafrase-data` is the same one Compose uses: you can switch between the two without losing data, but **never** with two containers running at once (the second one never really starts: see "Data folder in use" in section 15). `--hostname scattafrase` is required: the data folder lock remembers the machine name.

## 6. Everyday use

From the folder with `compose.yaml`:

| Task | Command |
|---|---|
| Status (`healthy` = ready) | `docker compose ps` |
| Logs | `docker compose logs -f` (or `docker compose logs --tail 100`) |
| Stop (data kept) | `docker compose stop` |
| Start again after a stop | `docker compose start` |
| Restart | `docker compose restart` |
| Recreate after changing `.env` | `docker compose up -d` |

With `restart: unless-stopped` the game starts again by itself when the computer is switched back on (unless you stopped it).

## 7. Versions and channels

**A. Fixed version (recommended).** `compose.yaml` uses `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`. `docker compose pull` never moves to another version: you update only when you decide to (section 10).

**B. `rc` channel (optional).** Follows the newest qualified release candidate. Add to `.env`:

```sh
SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase:rc
```

Each `docker compose pull --policy always && docker compose up -d` brings the newest release candidate. `--policy always` is required: the Compose file downloads an image only when it is missing, so a plain `docker compose pull` skips a tag that is already present (`Skipped … already present locally`). The `rc` channel exists only while a release candidate is current. Still make a backup first.

**C. Immutable digest (advanced).** Guarantees the very same image, byte for byte:

```sh
SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase@sha256:d50718210a21128d953a5a41dcaf7daac16c39aac63d07a795f162238ebd80d2
```

There is no `latest`, on purpose: no installation changes version by mistake. Stable versions will get a tag with their number.

## 8. Installed version and available updates

- Version in use: open `http://<address>:8080/api/health` (it shows the version), or run `docker compose images`.
- Available versions: [releases page](https://github.com/sterzuccio/scattafrase/releases). Each version has a tag with the same number, for example `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`.
- With the `rc` channel, `docker compose pull --policy always` downloads a newer release candidate only if one exists.

## 9. Backup and restore

A backup contains games, personal catalogues, phrases, wheels and game settings (not the secrets in `config.env`). Format and rules are the same as in [OPERATIONS.md](OPERATIONS.md#2-full-backup).

**Create a backup** (with the game running):

```sh
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-create --data-dir /data
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backups --data-dir /data
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-verify --id <id> --data-dir /data
```

The second command lists the backups with their `id`; the third checks one.

**Copy the backups out of Docker** (archives and `.sha256` files together; the folder `backup-scattafrase` must not exist yet):

```sh
docker compose cp scattafrase:/data/backups/data ./backup-scattafrase
```

Then copy the `backup-scattafrase` folder to a USB stick or another computer.

**Restore a backup that is still in the volume** (only with the game stopped: while it runs the command refuses with `in-use`). First find your volume name with `docker volume ls` (it ends with `_scattafrase-data`; usually it is `scattafrase_scattafrase-data`, as in the commands):

```sh
docker compose stop
docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 restore-backup --id <id> --yes --data-dir /data
docker compose up -d
```

**Restore from a file** (for example from the `backup-scattafrase` folder, with the `.sha256` file next to it):

```sh
docker compose stop
chmod -R a+rX backup-scattafrase
docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data -v "$PWD/backup-scattafrase":/in:ro ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 restore-backup --archive /in/<name>.tar.gz --yes --data-dir /data
docker compose up -d
```

`docker compose cp` creates the folder readable only by your user, while the container runs as user 1000: that is why `chmod -R a+rX` makes it readable before the restore (macOS, Linux, NAS). In PowerShell skip the `chmod` line (it is not needed) and write `-v "${PWD}\backup-scattafrase:/in:ro"`. Without `--yes` the command only checks the backup and changes nothing.

For the restore, use the same image version you run (or a newer one). The restore first saves the current state in a `pre-restore` backup and replaces the data atomically. At every database migration the game creates a `pre-migration` backup by itself, which is never deleted automatically.

## 10. Update

Games and personal catalogues live in the volume and stay. The fixed version never changes by itself:

1. Make a backup and copy it out (section 9).
2. Choose the new version: in `.env` add or change the line

   ```sh
   SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase:<new-version>
   ```

   or download the `compose.yaml` of the new version in place of the old one.
3. Download and restart:

   ```sh
   docker compose pull --policy always
   docker compose up -d
   ```

4. Check `docker compose ps` (`healthy`) and the version on `/api/health`.

With the `rc` channel, `docker compose pull --policy always` and `docker compose up -d` are enough, always after a backup.

## 11. Go back to the previous version

1. Put the version (or the `@sha256:…` digest) you used before back in `.env` and start: `docker compose up -d`.
2. If the previous version starts, you are done.
3. If it stops with a message about newer data, that is expected: an older version **refuses** newer data and changes nothing. Restore the backup made **before** the update, using the previous image in the `docker run` command of section 9, then `docker compose up -d`.

To avoid trouble: never go back without a backup made with the previous version, and keep that backup until the new version works well.

## 12. Move the game to another computer or architecture

Backups work between amd64 and arm64 (tested: a backup made on arm64 and restored on amd64, with the same game and the same scores).

1. On the old computer: backup and copy of the `backup-scattafrase` folder (section 9).
2. On the new computer: quick install (section 1) with the **new** address in `SCATTAFRASE_PUBLIC_URL`.
3. Restore from a file (section 9), then `docker compose up -d`.

A backup from the Mac app has the same format, but restoring a Mac app backup into Docker has not been tested yet.

## 13. Remove the game without losing data

- `docker compose down` removes the container and **keeps the data** in the volume. A new `docker compose up -d` starts again with the same games.
- `docker image rm ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` (after `down`) frees the image space; the data stays.

**These commands delete the data for good** (games, personal catalogues, internal backups):

- `docker compose down -v`
- `docker volume rm scattafrase_scattafrase-data`
- `docker volume prune -a` and `docker system prune --volumes`, when the container does not exist (since Docker 23, `docker volume prune` without `-a` deletes only anonymous volumes, not this one)

You need none of them to update or for a normal uninstall. Use them only after copying a backup out.

## 14. Offline install (without a registry)

For a machine without Internet. The image is loaded from an archive attached to the [release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1) and is never downloaded from a registry.

1. On a computer with Internet, download `SHA256SUMS` and the archive for the architecture of the target machine: `scattafrase-2.3.0-rc.1-docker-amd64.tar.gz` (`uname -m` = `x86_64`) or `scattafrase-2.3.0-rc.1-docker-arm64.tar.gz` (`aarch64` or `arm64`). The archive of the other architecture does not work.
2. Also download the Compose files of the offline install into a `docker` folder (for the variants in the table below, download `docker/compose.raspberry-pi.yaml` or `docker/compose.nas-amd64.yaml`/`docker/compose.nas-arm64.yaml` the same way):

   ```sh
   mkdir docker
   curl -fsSL -o docker/compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.yaml
   curl -fsSL -o docker/.env.example https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/.env.example
   ```

   In PowerShell:

   ```powershell
   mkdir docker
   Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.yaml -OutFile docker/compose.yaml
   Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/.env.example -OutFile docker/.env.example
   ```

3. Bring the files to the machine (USB stick, shared folder) and load the image:

   ```sh
   sha256sum --check --ignore-missing SHA256SUMS      # macOS: shasum -a 256 --check --ignore-missing SHA256SUMS
   docker load -i scattafrase-2.3.0-rc.1-docker-amd64.tar.gz   # or ...-docker-arm64.tar.gz
   docker image ls scattafrase                                 # scattafrase:2.3.0-rc.1 must appear
   ```

4. Configure and start:

   ```sh
   cp docker/.env.example docker/.env
   # edit docker/.env: SCATTAFRASE_PUBLIC_URL=http://<LAN-IP-of-the-computer>:8080
   docker compose -f docker/compose.yaml --env-file docker/.env up -d
   ```

`docker/compose.yaml` uses `pull_policy: never`: it never tries to download anything. The data volume is the same as with the registry version (`scattafrase_scattafrase-data`), so switching from the archive to the registry or back keeps the data. To update, load the new archive with `docker load`, set the new image in `docker/.env` (`SCATTAFRASE_IMAGE=scattafrase:<version>`) and recreate the container. For backup and restore use the commands of section 9, adding `-f docker/compose.yaml` and the image `scattafrase:<version>`. Always keep the archive of the version that works.

**Example variants** (only for the image loaded from the archive; syntax checked with `docker compose config`, **not tested on real devices**):

| Device | Command |
|---|---|
| PC, mini PC (amd64 or arm64) | `docker compose -f docker/compose.yaml --env-file docker/.env up -d` |
| Raspberry Pi 4/5, 64-bit system | `docker compose -f docker/compose.yaml -f docker/compose.raspberry-pi.yaml --env-file docker/.env up -d` |
| 64-bit ARM NAS | `docker compose -f docker/compose.yaml -f docker/compose.nas-arm64.yaml --env-file docker/.env up -d` |
| 64-bit Intel/AMD NAS | `docker compose -f docker/compose.yaml -f docker/compose.nas-amd64.yaml --env-file docker/.env up -d` |

`compose.raspberry-pi.yaml`: arm64 platform, 768 MB without swap, 2 CPUs, smaller logs, an example for data on a USB SSD. `compose.nas-*.yaml`: local NAS data folder with `user` equal to its owner, no security option removed.

## 15. Troubleshooting

Always look at `docker compose ps` and `docker compose logs --tail 100` first.

- **Port in use** (`port is already allocated`, `address already in use`): another program uses port 8080. Put `SCATTAFRASE_PORT=8081` in `.env` **and** change the port in `SCATTAFRASE_PUBLIC_URL` too, then `docker compose up -d`.
- **Firewall**: phones cannot reach the page but the computer can. Allow incoming connections on the port (8080) from the private network, in the firewall of the computer or the NAS.
- **The QR code does not work or leads to an unreachable page**: the QR code contains exactly `SCATTAFRASE_PUBLIC_URL`. Check that address and port are those of the computer running Docker, fix `.env`, run `docker compose up -d` and reload the Board.
- **Wrong or changed LAN address**: do not use the container address (`172.…`) or `localhost`. If the router gives a new address at every start, reserve a fixed address for the computer in the router settings (static DHCP) and update `.env`.
- **A phone cannot join**: same network as the computer, no mobile data, no guest network that isolates devices, VPN off.
- **Download error** (`pull`): check the connection and the image name (`ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`; `latest` does not exist). No login is needed: if you see `denied` or `unauthorized`, run `docker logout ghcr.io` and try again. Without Internet use the offline install (section 14).
- **Unsupported architecture** (`no matching manifest`, for example for `linux/arm/v7`): the system is 32-bit. You need a 64-bit system (`uname -m` = `x86_64` or `aarch64`).
- **Data permissions**: with the named volume the permissions are right by themselves. With a folder on the computer, the folder must exist, be dedicated to ScattaFrase and belong to the user set in `user:` (section 16); otherwise the game refuses it without touching it.
- **Data gone after an update**: check that the volume is still the same (`docker volume ls` must show the volume ending with `_scattafrase-data`, normally `scattafrase_scattafrase-data`) and that the file still has `name: scattafrase`. A Compose file with another `name` uses another, empty volume.
- **Container `unhealthy` or restarting**: read the logs. Typical causes: missing or invalid `SCATTAFRASE_PUBLIC_URL`, an editor password shorter than 10 characters, data folder in use (next item), data from a newer version (section 11).
- **`backup-invalid` ("archive not found") or `data-dir-unwritable` during a restore from a file**: the container (user 1000) cannot read the `backup-scattafrase` folder, which `docker compose cp` creates with permissions for your user only. Run `chmod -R a+rX backup-scattafrase` and repeat the restore (section 9).
- **Data folder in use** (`in-use`): with `restart: unless-stopped` the container keeps restarting and stays `health: starting`; its logs say the data folder is in use (code `in-use`). Sometimes a "not compatible with this version" message appears too, even when the version is the same: it is a known misleading message. The data of the first container is not touched. The cause: another container uses the same volume, for example a `docker run` started by hand or a restore still running. Find it with `docker ps -a` and stop it. With the game stopped, read the lock state with

  ```sh
  docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 status --data-dir /data
  ```

  If the refusal persists although no container uses the volume, do the checks in [OPERATIONS.md](OPERATIONS.md#1-start-status-and-shutdown) ("When the lock stays active and must be removed by hand") and only then remove the lock, with the game stopped:

  ```sh
  docker run --rm -v scattafrase_scattafrase-data:/data --entrypoint node ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 -e "require('node:fs').rmSync('/data/.server.lock',{force:true});require('node:fs').rmSync('/data/.server.sock',{force:true})"
  ```

- **Failed update**: put the previous version back (section 11). Migrations first create a `pre-migration` backup; if that backup fails, the migration does not start.
- **Recovery from a backup**: stop the game, restore (section 9), start again. If the restore is interrupted, read the message and see [OPERATIONS.md](OPERATIONS.md#3-restore-with-the-server-stopped).
- **No Internet connection**: after the first download the game starts and works without Internet (`pull_policy: missing`). Only `docker compose pull --policy always` (that is, downloading a new version) needs Internet. A machine that was never connected uses section 14.

## 16. Data, network and security

### Data: named volume or a folder on the computer

Default: a named volume (`scattafrase_scattafrase-data`), inside Docker's storage, with permissions that are right by themselves. Alternative: a folder on the computer, replacing the volume line in `compose.yaml` with `- ./data:/data` and adding `user: "<uid>:<gid>"` equal to the folder owner (`id -u`, `id -g`). The folder must exist, be dedicated to ScattaFrase and be writable by that user; the game refuses a folder that is not writable or holds other content, without changing it.

**NFS and SMB (network shares) are NOT supported for `/data`.** SQLite in WAL mode needs reliable POSIX locks and consistent shared memory (`-shm`): on NFS/SMB locks can be missing or ignored and the database can be corrupted silently; the "one server per folder" lock also loses its meaning: on a recognised network file system (Linux: NFS, SMB/CIFS, Ceph, 9p, AFS) the lock grants a free folder but never reclaims a leftover automatically. Always use a local file system (ext4, xfs, btrfs, APFS, local NTFS/WSL2 ext4). Never mount `/data` from another computer.

### Network, QR code and editor

- **Links and QR codes** are always `SCATTAFRASE_PUBLIC_URL/join?code=…`: never the container address or the name `scattafrase` (tested on the Host, on the Board and on the Host opened from `localhost`). On the computer itself `http://localhost:8080` works even with a wrong public URL; phones only join through the LAN IP.
- **Origin.** Requests with a foreign `Host` or `Origin` are refused (403), both over HTTP and on the realtime connection (DNS rebinding defence). Accepted: the public URL, loopback, the container addresses and its name when they match `Host`.
- **Rate limits.** Behind Docker NAT all phones arrive from the same address: tested with Board, Host and 10 players joining and reconnecting twice, with the ordinary limits, without `RATE_LIMITED`.
- **Editor `/contenuti`.** Without a password it only accepts requests from the server machine; behind Docker no request is, so it stays closed to everyone, even from `localhost` and even with `X-Forwarded-For: 127.0.0.1`. With `SCATTAFRASE_EDITOR_PASSWORD` it asks for a login; wrong password refused, session expiry, logout.
- `network_mode: host` is not used and not needed (it does not work on Docker Desktop and removes isolation).

### Security

Non-root user (uid/gid 1000); read-only file system with `/tmp` in memory; `cap_drop: ALL`; `no-new-privileges`; no `privileged`, no `docker.sock`, no mount besides the data volume; memory (768 MB) and process (256) limits; secrets generated in `/data/config.env` (mode 0600), never in the logs; no telemetry or outgoing calls (tested on a Docker `--internal` network: the game starts and works). **Limits**: plain HTTP (home network, no TLS); anyone who can use `docker` on the computer can read the data; the game must not be exposed to the Internet.

**Known vulnerabilities of the base.** The image scan (Trivy, database updated on the test day) reports no critical vulnerabilities; one high vulnerability remains in the system C library (`CVE-2026-146838`, character conversion for the CP1255 encoding used only by the Yiddish locale `yi_US`), for which Debian has not yet published a fix. The image holds no locale data beyond the base one and the application selects no system locale: the trigger condition cannot be reached. The base will be updated as soon as a fix exists.

## 17. Test status

- Container tests on native GitHub runners for amd64 and arm64: passed on native amd64 and arm64 runners (31 checks per architecture, same images as the release archives).
- Detailed measurements on Apple Silicon: arm64 native, amd64 emulated (section 18).
- **Not tested** on physical NAS devices, physical Raspberry Pi boards, physical Windows or Linux PCs, or during a full evening with real TVs and phones. Reports from people who try these setups are welcome: [reports](https://github.com/sterzuccio/scattafrase/issues/new/choose).

### Physical test checklist (to be run; not run yet)

**Raspberry Pi 4 (4 GB)** — for each item record result, date, image version and notes:

1. `uname -m` = `aarch64`; `cat /etc/os-release`; `docker version`, `docker compose version`; model and medium of `/data` (SD or SSD).
2. Download from the registry (`docker compose pull --policy always`) or `docker load` of the arm64 archive with `sha256sum --check --ignore-missing SHA256SUMS`; `docker image ls`.
3. `docker compose up -d`; time to *healthy* (also after restarting the Raspberry Pi).
4. From a phone: QR code and joining; Board on a TV or PC; Host on a phone.
5. A game with 6 and then 10 phones: no `RATE_LIMITED`, no disconnection, perceived latency of the turns.
6. `docker stats` idle and during a game (RAM, CPU), `vcgencmd measure_temp` and `vcgencmd get_throttled`.
7. Turn a phone's Wi‑Fi off and on; restart the container mid-game; **pull the power** mid-game and start again: the game resumes, no database error.
8. Backup, copy out of Docker, restore into a new volume; restore of a backup made on a Mac.
9. Stop with `docker stop` (time) and with a system restart.
10. Editor: closed without a password; with a password, login and edit of a test phrase.
11. Memory: confirm that 768 MB is enough; record the peak.

**NAS** — the same items 2‑11 plus: real NAS architecture; Docker/Container Manager version; support for the security options of the Compose file; local volume (not NFS/SMB); persistence after a NAS update; stable host name; NAS firewall.

## 18. Technical details

### What is in the image

- Final base **`gcr.io/distroless/nodejs24-debian13`** (Debian 13, glibc 2.41, Node.js 24.24), pinned by the digest of the multi-arch index `sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55` (checked on 23/12/2026; update only after checking compatibility and the scan). Only Node.js and the essential system libraries: **no shell, no apt/dpkg/perl, no npm, corepack or yarn**. That is why `docker exec <container> sh` does not exist; inspect with `docker exec <container> node -e '…'`. The build stages use `node:24.21.0-bookworm-slim`, which does not end up in the image. Alpine is not adopted (musl not qualified for `better-sqlite3`); the distroless base took the arm64 image from 390 MB to 266 MB, with far fewer known vulnerabilities.
- Official catalogues: `catalogs/` next to `examples/` (read-only, verifiable with `catalogs/SHA256SUMS`).
- Application: the official source package of the commit, installed with the official installer (`npm ci` with `strict-allow-scripts`, `npm run build`). In the image: `.output`, `bootstrap`, `server`, `shared`, `database`, `examples`, `package.json`, `RELEASE.json`, licence, `NOTICE.md`, `CHANGELOG.md` and a minimal `node_modules` (`better-sqlite3` with a single glibc binary for the architecture, plus `zod`). No git repository, tests, development tools, data, secrets, backups or `.env` files.
- Start: `node bootstrap/scripts/desktop-cli.mjs serve --detached --data-dir /data --port 3000` (the desktop supervisor without a launcher): JSON lines on stdout (= `docker logs`), prepares `/data`, generates the secrets in `/data/config.env` at the first start, applies migrations with an **automatic backup before each migration**, keeps a single server per data folder (`/data/.server.lock`) and stops in order on SIGTERM/SIGINT. The container command is `node bootstrap/scripts/desktop-cli.mjs`: that is why `docker run … <image> restore-backup …` runs the data commands.
- User uid/gid 1000 (no entry in `/etc/passwd`, hence `HOME=/tmp`), `VOLUME /data`, `EXPOSE 3000`, `STOPSIGNAL SIGTERM`, OCI labels (licence PolyForm-Noncommercial-1.0.0), a real `HEALTHCHECK`: `/api/health` must answer `status: "ready"` (database open, migrations applied), with `fetch` and without `curl`.
- Fixed variables: `NITRO_HOST=0.0.0.0`, `HOST=0.0.0.0`, `SCATTAFRASE_ADVERTISE_LAN=0` (the container interfaces cannot be reached by phones: links and QR codes never announce them).

### Building the images from source

Users of the registry or of the release archive do **not** need to build anything. To build you need Docker with buildx, Node.js 24 and npm access for the build only:

```sh
git clone https://github.com/sterzuccio/scattafrase.git && cd scattafrase
git checkout v2.3.0-rc.1            # or the commit you want
npm ci                              # needed by the packaging tool
node docker/build-images.mjs --work <work-folder-outside-the-repository> --gzip
# a single architecture (for example on a native arm64 or amd64 computer):
node docker/build-images.mjs --work <folder> --arches arm64 --gzip
```

Steps: `release:pack` of the commit → build context (`scattafrase-<version>.tar.gz`, `assemble.mjs`, `healthcheck.mjs`, `.dockerignore`) → `docker buildx build` for `linux/arm64` and then `linux/amd64` in sequence (builder stage on the native platform, without emulation) → `--load` with the local tags `scattafrase:<version>-<arch>` → `docker save` per architecture (each archive holds `scattafrase:<version>-<arch>` and `scattafrase:<version>`) → `SHA256SUMS` and `IMAGES_MANIFEST.json`. The `scattafrase:*` tags are local only. The registry images have the same manifests and layers as the release archives, plus a multi-architecture index.

### One container per volume

The owner of the data folder keeps a local socket (`/data/.server.sock`) open for the whole life of the process; the kernel closes it by itself when the process ends in any way (even `kill -9` or a container stop) and keeps it open while the process lives, even if it is blocked for minutes, suspended (`SIGSTOP`, `docker pause`) or with the VM paused. A second container on the same volume connects to the socket: if it answers, or nothing else can be established, the folder is **busy** and the second one refuses with `in-use` (what the user sees: the second container keeps restarting and stays `health: starting`); only a socket nobody listens on proves that the owner is dead, and it is reclaimed at once. No timeout ever decides that an owner is dead. Restart, recreation and `kill -9` therefore start again within seconds. The refusal of a second container comes after about 30 s (arm64) or 50 s (emulated amd64) because the supervisor retries up to 20 times: during that time the second container opens and changes nothing.

Conservative cases (the folder stays busy until someone removes `.server.lock` after checking that no server runs): a lock without a socket left by another process namespace or by a 2.0.x version; an unreadable or corrupt lock; a lock from an earlier start on a folder that is not a local file system (bind mount from macOS in Docker Desktop, FUSE, 9p); any leftover on a network file system. A lock left by another machine (another host name) whose socket is closed is instead reclaimed by itself (tested: *healthy* in 4 s); only a lock without a socket stays busy, and it is removed with the command in section 15. Where the file system cannot hold sockets (some macOS bind mounts, FAT/exFAT, SMB) and for paths longer than about 100 bytes, the server uses a socket in `/tmp` or the lock file alone, with the same conservative rule. Procedure: [OPERATIONS.md](OPERATIONS.md).

### Measurements (Apple Silicon, Docker Desktop 29, distroless image)

The tests are in `docker/qa-docker.mjs`. **arm64 is native; amd64 is emulated**: for amd64 times and usage do not represent an x86 machine.

| | arm64 (native) | amd64 (emulated) |
|---|---|---|
| Image (Docker engine, uncompressed) | 268 MB | 261 MB |
| Start to *healthy* | 3.1 s | 4.2 s |
| `docker restart` to *healthy* | 3.4 s | 4.5 s |
| `kill -s KILL` and restart to *healthy* | 4.9 s | 6.0 s |
| Refusal of a second container on the same volume (`in-use`) | 33 s | 49 s |
| Stop (`docker stop`) | 0.16 s, exit code 0 | 0.16 s, exit code 0 |
| RAM idle | 122 MiB | 212 MiB |
| RAM in a game (12 clients and a burst of requests) | 166 MiB | 279 MiB |
| Import of 20,000 solutions (80,000 clues), 768 MiB limit | 5.9 s, peak 280 MiB | 8.0 s, peak 427 MiB |
| Same import with a 1 GiB / 512 MiB limit | peak 291 / 272 MiB | peak 433 / 398 MiB |
| Processes | 15 | 15 |

No `OOMKilled`, not even at 512 MiB. 768 MiB is the qualified limit: it guarantees the import of a file with 20,000 solutions and 4 clues each. With lower limits (Raspberry Pi or NAS configured below about 700 MiB) the standard import succeeded in the tests but is not guaranteed: a large file with very long clues or notes can run out of memory. On those devices, import smaller files.

### Known issues

- **Fixed: two servers on the same volume.** The old 5 s heartbeat with a 20 s expiry let a second container take the data folder of a live but blocked owner. Reproduced with real containers and closed with the kernel-managed lock described above. Not verified on Windows (named pipes) or on real NFS/SMB; network file systems remain unsupported.
- The supervisor `ready` log shows `urls` with `localhost:3000`: it is informational only; links and QR codes use the public URL.
- Docker Desktop (macOS/Windows) does not make the container IP reachable from the computer: it is not needed, the published port is used.
