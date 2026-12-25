# ScattaFrase installieren

[Italiano](../INSTALL.md) · [English](../en/INSTALL.md) · [Français](../fr/INSTALL.md) · [Español](../es/INSTALL.md) · **Deutsch**

[Überblick](README.md) · [Spielanleitung](USER_GUIDE.md) · [Betrieb](OPERATIONS.md)

> Lieber ohne Node.js? Die Desktop-Pakete und die Docker-Images brauchen es nicht: siehe [DOWNLOADS.md](DOWNLOADS.md) und für Docker [DOCKER.md](DOCKER.md) (das Image lädt ohne Konto aus der Registry).

## 1. Voraussetzungen

Verwende ein normales Benutzerkonto. Plane neben den Daten etwa 600 MB ein. Die Installation lädt Pakete aus dem Internet. Zum Spielen reicht das Heimnetz. Installiere [Node.js](https://nodejs.org/en/download) 24 LTS für 64 Bit ab 24.15 innerhalb der 24er-Reihe. npm 11 muss `strict-allow-scripts` durchsetzen. Getestet wurden Node 24.21 und npm 11.19. Öffne ein neues Terminal.

```sh
node -v
npm -v
```

Nutze in PowerShell `npm.cmd`. Frühere Tests liefen auf Apple Silicon und in Linux-arm64-Containern einschließlich x64-Emulation. Die Installation wurde auf isoliertem Linux x64 geprüft. Intel-Macs wurden nur auf einem von GitHub gehosteten Runner getestet, nicht auf einem echten Mac; Tests auf echten Pi-Geräten stehen noch aus. Die Windows-Skripte (cmd und PowerShell) liefen auf einem von GitHub gehosteten Windows-Server-Runner; auf einem physischen Windows-10/11-PC wurden sie nicht ausprobiert.

## 2. Download prüfen

Öffne den Ordner mit `scattafrase-2.3.0-rc.1.tar.gz` und `SHA256SUMS` aus demselben Release. Nutze den passenden Befehl. Vergleiche unter Windows den Hashwert von Hand mit der Datei. **Bei Abweichungen abbrechen.**

- Linux / Raspberry Pi OS — `sha256sum --check --ignore-missing SHA256SUMS`
- macOS — `shasum -a 256 --check --ignore-missing SHA256SUMS`
- PowerShell — `Get-FileHash .\scattafrase-2.3.0-rc.1.tar.gz -Algorithm SHA256`

## 3. Entpacken und installieren

Nimm einen neuen Installationsordner. Halte beim ersten Fehler an. Lies Abschnitt 4 zuerst, falls du den Datenordner selbst festlegen möchtest.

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

Der Installer prüft Node, npm, Lockdatei und Skriptrichtlinie. Er bereitet den privaten Datenordner vor und erzeugt `config.env` mit einem zufälligen Sitzungsschlüssel, falls die Datei fehlt. Er führt `npm ci --omit=dev` aus, baut `.output/` und initialisiert oder migriert SQLite. Scheitert die Vollsicherung, entfällt die Migration.

Zum Schluss prüft ein temporärer Server auf `127.0.0.1` Version, Schema und Datenbank über `/api/health` und beendet sich. `--no-check` überspringt diese Prüfung. Es wird kein Dienst eingerichtet. Beende vorher alle Server, die diesen Datenordner verwenden.

## 4. Daten und Einstellungen

- Linux / Raspberry Pi OS — `~/.local/share/scattafrase` (`$XDG_DATA_HOME/scattafrase`)
- macOS — `~/Library/Application Support/scattafrase`
- Windows — `%APPDATA%\scattafrase`

Gib bei jedem Befehl mit `--data-dir` einen absoluten Pfad an oder setze `SCATTAFRASE_DATA_DIR`. Wähle einen leeren oder vorhandenen ScattaFrase-Datenordner außerhalb der Anwendung, auch nach Auflösen von Verknüpfungen. Er enthält SQLite mit WAL, Inhalte, Editormetadaten und Sicherungen. Beschränke den Zugriff. FAT32 und exFAT bieten keine Benutzerrechte für einzelne Dateien.

Im Datenordner

| Pfad | Zweck |
|---|---|
| `scattafrase.sqlite` (+ `-wal`, `-shm`) | Spiele und Sitzungen |
| `phrases/`, `wheels/`, `games/`, `presets/` | Verwaltete Inhalte |
| `.editor/` | Editormetadaten und Journal |
| `backups/content/` | Editorsicherungen |
| `backups/data/` | Vollsicherungen |
| `.server.lock` | Serversperre |

Schreibe in `config.env` je Zeile `NAME=Wert`. Vermeide Anführungszeichen, Leerzeichen, `#` und umgekehrte Schrägstriche in Werten. `#` am Zeilenanfang kennzeichnet Kommentare. Trage hier weder `SCATTAFRASE_DATA_DIR` noch `SCATTAFRASE_DB` ein.

- `NUXT_SESSION_SECRET` muss geheim bleiben und mindestens 32 zufällige Zeichen haben.
- `SCATTAFRASE_EDITOR_PASSWORD` mit mindestens 10 Zeichen öffnet den Editor im LAN und verlangt überall eine Anmeldung. Ohne Passwort ist nur der Servercomputer zugelassen. Vermeide dann lokale Reverse-Proxys.
- Standardmäßig lauscht `HOST` auf allen Schnittstellen und `PORT` ist `3000`. Mit `SCATTAFRASE_PUBLIC_URL` änderst du die Adresse für Links und QR-Codes.
- `SCATTAFRASE_LOG_LEVEL` — `debug`, `info`, `warn`, `error`.

## 5. Start und Verbindung

- Linux / macOS / Raspberry Pi OS — `./bootstrap/start.sh`
- Windows — `.\bootstrap\start.cmd`

Lass das Terminal offen. Nutze die angezeigten Adressen und prüfe auf der [Statusseite](http://localhost:3000/api/health) den Wert `"status":"ready"`. Verwende auf Smartphones die LAN-Adresse ohne Gastnetzisolierung. Erlaube Node nur im privaten Netz. Gib den Port nie im Internet frei. Das Linux-Beispiel gilt nur für das angegebene Subnetz.

```bash
sudo ufw allow from 192.168.1.0/24 to any port 3000 proto tcp
```

## 6. Raspberry Pi und Fehlerhilfe

Verwende Pi 4 oder 5 mit 64-Bit Raspberry Pi OS. Prüfe, dass `uname -m` den Wert `aarch64` und `getconf LONG_BIT` den Wert `64` liefert. Folge der Linux-Anleitung. Pi 3 und älter sowie armv7 werden nicht unterstützt. Prüfe bei `better-sqlite3`-Fehlern die Architektur und Node 24. Ändere bei `EADDRINUSE` den `PORT` und starte neu. Nutze den mitgelieferten Starter anstelle von `npm run start`. Zu Sperren, abgebrochenen Wiederherstellungen, systemd und HDMI siehe [Betrieb](OPERATIONS.md).

Für die Startlinks die Umgebungsvariable `SCATTAFRASE_CLI_LANG` auf `de`, `en`, `es`, `fr` oder `it` (Standard) setzen. Wartungsmeldungen bleiben auf Italienisch. Jeder Bildschirm behält seine Sprache.
