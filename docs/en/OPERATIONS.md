# Operating ScattaFrase

[Italiano](../OPERATIONS.md) · **English** · [Français](../fr/OPERATIONS.md) · [Español](../es/OPERATIONS.md) · [Deutsch](../de/OPERATIONS.md)

[Overview](README.md) · [Installing](INSTALL.md) · [Playing](USER_GUIDE.md)

Run commands in the installed application folder. Use `npm.cmd` in PowerShell. For a custom data folder set `SCATTAFRASE_DATA_DIR` or add `--data-dir` with its absolute path to every command. With npm put options after `--`, as in `npm run backup -- --data-dir "/srv/scattafrase-data"`. With Docker, start, backup, restore, update and rollback use the commands in [DOCKER.md](DOCKER.md); the backup format and rules are the ones described here.

## 1. Start, status and shutdown

- Linux / macOS / Raspberry Pi OS — `./bootstrap/start.sh`
- Windows — `.\bootstrap\start.cmd`
- `npm run check` — `/api/health`
- Ctrl+C / SIGTERM

The check verifies the application version, schema and database. If stopped, it starts a temporary server on `127.0.0.1`, tests it and shuts it down. **This may migrate the database.** During rollback use the old folder for this check. Normal shutdown checkpoints the SQLite WAL and releases the lock. Terminal and systemd logs follow `SCATTAFRASE_LOG_LEVEL`.

One server per data directory. A running server also keeps `.server.sock` open, and the operating system closes it only when the process ends: a slow, suspended or busy server is never replaced, while after a crash the next start reclaims the lock immediately. Data directories on network file systems (NFS, SMB) are not supported; a lock from another computer or an older format waits for a manual check. After a crash, startup normally reclaims `.server.lock`. Only remove a persistent lock after confirming that no server, installer, migration or restore is running. If recovery itself was interrupted, apply the same checks and run `rmdir .server.lock.reclaim` in the data directory. Stop and investigate if it is not empty.

**When the lock stays active and must be removed by hand.** ScattaFrase replaces a lock only when it can prove that the previous server has ended; when in doubt it refuses to start. Elapsed time, the time recorded in the lock or an unverifiable restart are never enough. The refusal can therefore persist even when no server is running, in particular:

- after a crash of a 2.0.x version, when the new version is started without restarting the computer;
- after a restart, when the data directory is on a folder shared or mounted from another machine or a virtual machine (for example a Mac folder mounted into Docker Desktop);
- when the process number recorded in the lock was given to another running Node.js program.

Before removing `.server.lock` by hand:

1. Check that no ScattaFrase server uses the folder, **on every computer, container or virtual machine that can see it**: `node bootstrap/scripts/desktop-cli.mjs status --data-dir <folder>`, `systemctl status scattafrase`, `docker ps`, the desktop app closed. On Linux and macOS, with the server stopped, `lsof <folder>/.server.sock` must show no process.
2. Check that no installation, update, migration or restore is running.
3. Only then remove `.server.lock` (and `.server.sock`, if present) from the data directory and start again.

Data directories on network file systems (NFS, SMB, AFP) are not supported: on Linux the lock is never reclaimed automatically; on macOS and Windows the lock only protects against starts on the same computer, so never use the same network folder from two computers.

## 2. Full backup

Replace `BACKUP_ID` with a listed ID or the path to the archive.

```bash
npm run backup
npm run backup:list
npm run backup:verify -- BACKUP_ID
```

A live backup takes a consistent SQLite snapshot, checks integrity and includes saved plans from schema 11, managed content, editor metadata and content backups. A manifest records versions and file hashes. It excludes `config.env`, locks, temporary files and prior full backups. Keep the secret file separately. If an editor save is pending after retries, restart the server before retrying.

Copy important archives from `backups/data/` to secure external storage **with the matching `.sha256`**. Filenames start with `scattafrase-data-` and include a UTC identifier and reason. Retention is per kind: the last ten `manual` and, separately, the last ten `pre-restore` backups are kept, so ten manual backups never remove a pre-restore copy; a kind below ten loses nothing, and an archive is pruned only when a new one of the same kind is created. `pre-migration` backups are never pruned automatically. An unsuccessful mandatory backup blocks migration.

## 3. Restore with the server stopped

Stop with Ctrl+C or `sudo systemctl stop scattafrase`. First preview without writing. Review the reported changes before confirming separately.

```bash
npm run restore -- BACKUP_ID
```

```bash
npm run restore -- BACKUP_ID --yes
```

The tool verifies checksums, safe paths, absence of links, manifest, database and schema. Move any unrelated files it flags out of managed folders. A newer schema needs a newer application. An older one migrates at next startup. A `pre-restore` backup saves the current state before replacement. The tool preserves `config.env`. On a new machine install first, transfer the archive and checksum, restore by path and start.

The restore moves files in stages. If you see `annullato (rolled back): i dati sono invariati`, fix space or permissions and retry. After a power cut or `could not be fully rolled back`, `.restore-in-progress` blocks startup, backups, installation and migration. Leave the marker in place, keep the server stopped and restore again from the original archive or the specific `pre-restore` named in the message. Success clears the marker and automatically removes the scratch left by the interrupted restore (`.restore-staging-*`, `.restore-previous-*`, `.restore-*.sqlite`, exact names only, each removal logged); `.restore-previous-*` is kept if the named `pre-restore` backup cannot be verified.

## 4. Upgrade

Back up first and copy the archive and hash off the machine. Stop the server. Extract the new version alongside the old one. Follow [Installation](INSTALL.md) with **the same data directory**. Save the automatic `pre-migration` backup externally. Start the new version, run `npm run check` and regenerate any service unit.

### From 2.0.0-rc.2 to 2.3.0-rc.1

First make a full backup and copy it, with its `.sha256` file, off the computer. The database schema stays at 12: the upgrade applies no migration and therefore creates no `pre-migration` backup. The official catalogs, Classic (5,800 phrases), Junior (1,500 Italian phrases) and Family (1,301 suitable Italian phrases), appear at the first start without changing your phrases, edits, exclusions, history or preferences; if you do not want them, switch them off in Content → Catalogs. To go back, reinstall the previous version and restore the backup made before the upgrade: if you saved or imported phrases with the new version, the previous version would show only those on the same data. With the desktop packages and with Docker, upgrading means replacing the package or the image: see [DOWNLOADS.md](DOWNLOADS.md).

**Large imports and memory.** An import of up to 20,000 solutions is qualified with 768 MiB of memory available to the server. With less than about 700 MiB, importing very large files is not guaranteed: the game refuses it before starting any work and changes no data.

### From 2.0.0-rc.1 to 2.0.0-rc.2

The database schema does not change (12): the upgrade applies no migration and therefore creates no `pre-migration` backup. Follow the procedure above; the installer reports "no migration to apply" and leaves `config.env`, sessions, games and your own phrases and wheels untouched. On Windows rc.2 no longer needs `--no-check`. To go back to rc.1, start rc.1 from its own folder on the same data directory (possible because the schema is the same; changes made with rc.2 stay), or restore the backup taken before the upgrade with `npm run restore -- <backup> --yes` from the rc.1 folder. No database downgrade is provided or promised: the safe way back is always restoring a backup.

## 5. Rollback

Stop the new server. From its folder run `npm run backup:list`. If the update migrated the database, restore the `pre-migration` backup of that update using section 3. **If it did not (for example from 2.0.0-rc.2 to 2.3.0-rc.1) that backup does not exist: restore the manual backup made just before updating**, not an older `pre-migration` one. **Switch to the old application folder before starting or running `npm run check`**. Regenerate the old service if needed. Later changes survive only in the `pre-restore` backup: restore it with the newer version (required if the update migrated the database).

## 6. Optional Linux and Pi startup

Install normally first. Stop the foreground server. As the regular data owner, generate the unit in the app folder. Optional arguments are `--user` and `--data-dir` before the redirection.

```bash
node bootstrap/scripts/scattafrase.mjs service > scattafrase.service
```

Review the absolute Node path and user. Secrets come from `config.env`. The unit restricts writes to the data folder, stops with SIGTERM and restarts only after failures. To enable it explicitly, run the following.

```bash
sudo install -m 0644 scattafrase.service /etc/systemd/system/scattafrase.service
sudo systemctl daemon-reload
sudo systemctl enable scattafrase
sudo systemctl start scattafrase
systemctl status scattafrase
```

View logs with `journalctl -u scattafrase -f`. After five failures in ten minutes, fix the cause, run `sudo systemctl reset-failed scattafrase` and start again. Regenerate the unit after changing application, Node or data paths. To remove just the service, run these commands.

```bash
sudo systemctl disable --now scattafrase
sudo rm /etc/systemd/system/scattafrase.service
sudo systemctl daemon-reload
```

## 7. Pi over HDMI

The service starts only the server. Create a game on the host phone. On the Pi desktop open `http://localhost:3000/board`, enter the code and toggle full screen with F11. Disable screen blanking in display settings. Closing this read-only screen leaves the game running.

## 8. Moving data and keeping access private

Stop the server and move the entire folder including `config.env` and `backups/`. Use the new path for every command and regenerate systemd if applicable. Keep the server on a trusted LAN and protect the configuration file. Without an editor password, avoid a local reverse proxy. If startup lists only local addresses, check the network and `SCATTAFRASE_PUBLIC_URL`. On a phone, `localhost` refers to the phone itself.

## Updating with a personal catalogue

Back up and export before updating a personal catalog. The official catalogues are already active and must not be imported. When you import your own files, preview conflicts and keep existing records to preserve local edits. An import file may hold up to 20,000 solutions and be about 40 MB in size, less when the server has little memory (about 22 MB with Docker and the 768 MB of the official Compose files); larger files are refused with HTTP 413 `IMPORT_TOO_LARGE`. After five wrong passwords the editor allows one attempt every 30 seconds per address and reports the real wait (`Retry-After`).

### Moving to 2.3.0-rc.1: official catalogues

On the first 2.3.0-rc.1 start the five official Classic catalogues (Italian, English, Spanish, French, German) are switched on even when the data directory already holds your own phrases, written by hand or with the editor. The update changes or deletes nothing: personal phrases, customizations, disabled or deleted phrases, ids, game history and preferences stay as they are, and a second start gives the same result. Your unclassified phrases stay in the Classic audience. Junior and Family are used only when you choose them explicitly in the game setup. If you do not want an official catalogue, switch it off under Content → Catalogs: it stays off in later updates too.
