# ScattaFrase — Which download to choose

[Italiano](../DOWNLOADS.md) · **English** · [Français](../fr/DOWNLOADS.md) · [Español](../es/DOWNLOADS.md) · [Deutsch](../de/DOWNLOADS.md)

This guide covers version **2.3.0-rc.1** (a pre-release for testing). It explains which file to download, how to check it and how to start the game with the desktop packages and with Docker. For the source package see [INSTALL.md](INSTALL.md); for daily use, backups and updates see [OPERATIONS.md](OPERATIONS.md); for playing see [USER_GUIDE.md](USER_GUIDE.md).

The TV and the phones only use a browser: the choice is about the computer that acts as the server.

## Which download to choose

| You have… | Download | Node.js needed? |
|---|---|---|
| A Mac with an Apple chip (M1 or later), macOS 14 or later | [`scattafrase-2.3.0-rc.1-macos-arm64.dmg`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-macos-arm64.dmg) (or `.zip`) | No |
| A 64-bit Windows PC | [`scattafrase-2.3.0-rc.1-windows-x64.zip`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-windows-x64.zip) | No |
| A 64-bit Linux PC | [`scattafrase-2.3.0-rc.1-linux-x64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-linux-x64.tar.gz) | No |
| A NAS, mini PC, 64-bit Raspberry Pi 4/5 or computer with Docker | no file: Docker downloads the image `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` (see [Docker](#docker)) | No (Docker needed) |
| A machine with Docker but no Internet | [`scattafrase-2.3.0-rc.1-docker-amd64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-amd64.tar.gz) (Intel/AMD) or [`scattafrase-2.3.0-rc.1-docker-arm64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-arm64.tar.gz) (ARM) | No (Docker needed) |
| Comfort with the terminal, or a system not listed above | [`scattafrase-2.3.0-rc.1.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1.tar.gz) (source package) | Yes, Node.js 24 LTS |

Each release page lists the files that are **really attached**: a file that is not in the list is not available for that release. GitHub's automatic "Source code" downloads are not official packages.

**Test status.** The portable packages and the Docker images are **experimental**. They were tested automatically, on GitHub-hosted runners or in containers. They have **not yet been tried on physical devices**: Windows 10/11 PCs, Linux PCs, Intel Macs, Raspberry Pi, NAS devices and a full evening with a real TV and real phones. Reports from people who try them are welcome.

**Signing.** The macOS and Windows packages are **not signed and not notarized** (no paid certificate): the system will show a warning the first time. Always check the checksum before opening them.

## Languages and audiences in the packages

Every package contains the same catalogs, available offline: **Classic** in five languages (Italian, English, Spanish, French, German; 5,800 phrases), **Junior** (1,500 Italian phrases) and **Family** (1,301 suitable Italian phrases), plus **Custom** for your own phrases. The interface language (five languages) is independent of the phrase language. **Junior and Family are Italian only for now.** Details in [USER_GUIDE.md](USER_GUIDE.md).

## Check the download

Put the file and the `SHA256SUMS` of the same release in one folder.

- Linux: `sha256sum --check --ignore-missing SHA256SUMS`
- macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`
- Windows PowerShell: `Get-FileHash .\scattafrase-2.3.0-rc.1-windows-x64.zip -Algorithm SHA256` and compare it with the matching line of `SHA256SUMS`.

**If the hash does not match, do not open the file.** The release's `scattafrase-*` files also have a provenance attestation (the `SHA256SUMS` file does not): `gh attestation verify <file> --repo sterzuccio/scattafrase`.

## macOS (Apple Silicon)

1. Open the `.dmg` and drag ScattaFrase to Applications (with the `.zip`: unzip and move the app).
2. The first time, macOS may say it cannot verify the developer. Open *System Settings → Privacy & Security* and press **Open Anyway**.
3. Allow incoming connections when asked: without this the phones cannot join.
4. Press **New game**: the Host opens in the browser. The **Network** menu chooses the network of the phones.

Your data (games, phrases, backups) is in `~/Library/Application Support/ScattaFrase Desktop/`, separate from the app: to update, replace the app; to uninstall, drag it to the Trash (the data stays). Make a backup from the **Manage data** window before updating.

## Windows (x64)

1. **Extract the whole folder** of the ZIP (do not run the program from inside the ZIP) to a place you can write to, for example Documents.
2. Open `ScattaFrase.exe`. If "Windows protected your PC" appears, press *More info → Run anyway*.
3. In the firewall prompt allow access on the **private network**: without it the phones cannot join (a standard account may not be able to grant it; the game on the PC itself still works).
4. The control panel opens in the browser. To stop the game use **Quit ScattaFrase**.

Your data is in `%LOCALAPPDATA%\ScattaFrase Desktop`. To update, replace the program folder; the data stays.

## Linux (x64)

1. `mkdir -p ~/scattafrase-desktop && tar -xzf scattafrase-2.3.0-rc.1-linux-x64.tar.gz -C ~/scattafrase-desktop`
2. Start `ScattaFrase` from the extracted folder (or `ScattaFrase.desktop`: some file managers first ask for permission to run it).
3. The control panel opens in the browser. glibc 2.28 or later is required. There is no AppImage.

Your data is in `~/.local/share/scattafrase-desktop` (or `$XDG_DATA_HOME/scattafrase-desktop`).

## Docker

**From the registry (recommended).** The image `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` is on GitHub Container Registry: it downloads without an account or login, and Docker picks the amd64 or arm64 version by itself. You need Docker Engine or Docker Desktop with Compose v2 and a 64-bit system (Raspberry Pi: a 64-bit system; 32-bit is not supported). In an empty folder, with the local network address of the computer instead of `192.168.1.20`:

```sh
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml
echo "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" > .env
docker compose up -d
```

Commands for Windows PowerShell, NAS, Raspberry Pi, updates, backups and troubleshooting: [Docker guide](DOCKER.md).

**Without Internet (archive).** For an offline machine, download the archive for its architecture (see the table above) and load it with `docker load`; then start with `docker/compose.yaml`, which never downloads anything. The steps are in the [Docker guide](DOCKER.md#14-offline-install-without-a-registry).

- `SCATTAFRASE_PUBLIC_URL` is required: it is the address shown in links and the QR code (for example `http://192.168.1.20:8080`).
- Open the Board at `…/board`, the Host at `…/host`, players at `…/join`.
- The **Contents** editor stays closed until you set `SCATTAFRASE_EDITOR_PASSWORD` (at least 10 characters).
- Data lives in a named Docker volume (the same for registry and archive). Do not use network folders (NFS, SMB) for the data.
- Stop without losing data: `docker compose stop`. The command `docker compose down -v` **also deletes the data**: you do not need it to update.
- Never expose the port to the Internet.

## Updating and backups

Your data lives outside the game: replacing the game does not touch it. **Make a backup before updating** and copy it, together with its `.sha256` file, to another drive. Coming from 2.0.0-rc.2 the data schema stays the same and the official catalogs appear at the first start without touching your phrases. An older version does not open newer data: it stops with a message and changes nothing.

## If something goes wrong

- **Phones cannot join**: they must be on the same network as the computer (not mobile data, not a guest network that isolates devices). Allow the incoming connection in the firewall and turn VPNs off.
- **The QR shows the wrong address**: choose the right network from the **Network** menu (or, with Docker, fix `SCATTAFRASE_PUBLIC_URL`) and reopen the Board.
- **The system blocks the app** (macOS or Windows): expected, the packages are not signed; see above how to open them after checking the checksum.
- **Port in use** or other start-up errors: the package shows a message; for the source package see [INSTALL.md](INSTALL.md).

To report a problem: [issues](https://github.com/sterzuccio/scattafrase/issues/new/choose) (version, system, browser; no passwords, tokens, databases or backups).
