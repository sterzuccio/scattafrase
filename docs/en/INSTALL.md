# Installing ScattaFrase

[Italiano](../INSTALL.md) · **English** · [Français](../fr/INSTALL.md) · [Español](../es/INSTALL.md) · [Deutsch](../de/INSTALL.md)

[Overview](README.md) · [Playing](USER_GUIDE.md) · [Operations](OPERATIONS.md)

> Prefer not to install Node.js? The desktop packages and the Docker images need no Node.js: see [DOWNLOADS.md](DOWNLOADS.md) and, for Docker, [DOCKER.md](DOCKER.md) (the image downloads from the registry without an account).

## 1. Requirements

Use a regular user account. Allow about 600 MB plus space for data. Installation needs Internet for dependencies. Playing only needs the LAN. Install 64-bit [Node.js](https://nodejs.org/en/download) 24 LTS from 24.15 within the 24 series. npm 11 must enforce `strict-allow-scripts`. A tested pair is Node 24.21 with npm 11.19. Open a new terminal.

```sh
node -v
npm -v
```

Use `npm.cmd` in PowerShell. Earlier runtime tests covered Apple Silicon and Linux arm64 containers, including x64 emulation. The installer ran on isolated Linux x64. Intel Macs were tested only on a GitHub-hosted runner, not on a physical Mac; physical Pi systems have not been tested yet. The Windows scripts (cmd and PowerShell) ran on a GitHub-hosted Windows Server runner; they have not been tried on a physical Windows 10/11 PC.

## 2. Verify the download

Open the folder containing `scattafrase-2.3.0-rc.1.tar.gz` and `SHA256SUMS` from the same release. Run the command for your platform. On Windows compare the printed hash with the file by hand. **Stop on any mismatch.**

- Linux / Raspberry Pi OS — `sha256sum --check --ignore-missing SHA256SUMS`
- macOS — `shasum -a 256 --check --ignore-missing SHA256SUMS`
- PowerShell — `Get-FileHash .\scattafrase-2.3.0-rc.1.tar.gz -Algorithm SHA256`

## 3. Extract and install

Use a new installation folder. Stop at the first error. For a custom data location, read section 4 first.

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

The installer checks Node, npm, the lockfile and dependency script policy. It prepares private storage and creates `config.env` with a random session secret only if absent. It runs `npm ci --omit=dev`, builds `.output/` and initializes or migrates SQLite. It stops before migration if the full backup fails.

Finally it checks version, schema and database via `/api/health` on a temporary server at `127.0.0.1` and stops it. Only `--no-check` skips this test. No service is installed. Stop any server already using this data before installing.

## 4. Data and settings

- Linux / Raspberry Pi OS — `~/.local/share/scattafrase` (`$XDG_DATA_HOME/scattafrase`)
- macOS — `~/Library/Application Support/scattafrase`
- Windows — `%APPDATA%\scattafrase`

To override the default use `--data-dir` with an absolute path on every command, or set `SCATTAFRASE_DATA_DIR`. Choose an empty or existing ScattaFrase data folder outside the app, even after resolving links. It holds SQLite and its WAL files, content, editor metadata and backups. Keep access private. FAT32 and exFAT cannot enforce per-user permissions.

Inside the data folder

| Path | Purpose |
|---|---|
| `scattafrase.sqlite` (+ `-wal`, `-shm`) | Games and sessions |
| `phrases/`, `wheels/`, `games/`, `presets/` | Managed content |
| `.editor/` | Editor metadata and journal |
| `backups/content/` | Editor backups |
| `backups/data/` | Full backups |
| `.server.lock` | Server lock |

Edit `config.env` with one `NAME=value` per line. Avoid quotes, whitespace, `#` and backslashes in values. A leading `#` marks a comment. Never put `SCATTAFRASE_DATA_DIR` or `SCATTAFRASE_DB` here.

- `NUXT_SESSION_SECRET` must stay private and contain at least 32 random characters.
- `SCATTAFRASE_EDITOR_PASSWORD` optionally opens the editor to the LAN. Use at least 10 characters. With it, login is required everywhere. Without it, only the server computer has access. Avoid local reverse proxies in that configuration.
- `HOST` listens on all interfaces by default. `PORT` defaults to `3000`. Set `SCATTAFRASE_PUBLIC_URL` to override the address for links and QR codes.
- `SCATTAFRASE_LOG_LEVEL` — `debug`, `info`, `warn`, `error`.

## 5. Start and connect

- Linux / macOS / Raspberry Pi OS — `./bootstrap/start.sh`
- Windows — `.\bootstrap\start.cmd`

Keep the terminal open. Use the printed URLs and check [health](http://localhost:3000/api/health) for `"status":"ready"`. On phones use the LAN address, with guest isolation off. Allow Node only on your private network. Never forward the port to the Internet. This Linux example applies only to the indicated subnet.

```bash
sudo ufw allow from 192.168.1.0/24 to any port 3000 proto tcp
```

## 6. Raspberry Pi and troubleshooting

Use Pi 4 or 5 with 64-bit Raspberry Pi OS. Check `uname -m` for `aarch64` and `getconf LONG_BIT` for `64`, then follow Linux instructions. Pi 3 or earlier and armv7 are unsupported. For `better-sqlite3` errors check architecture and Node 24. For `EADDRINUSE` change `PORT` and restart. Use the supplied launcher instead of `npm run start`. See [Operations](OPERATIONS.md) for locks, interrupted restores, systemd and HDMI.

To change the startup link labels, set the environment variable `SCATTAFRASE_CLI_LANG` to `en`, `fr`, `es`, `de` or `it` (default). Maintenance messages stay in Italian. Each screen keeps its own preference.
