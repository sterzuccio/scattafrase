# ScattaFrase mit Docker

[Italiano](../DOCKER.md) · [English](../en/DOCKER.md) · [Français](../fr/DOCKER.md) · [Español](../es/DOCKER.md) · **Deutsch**

> **Test-Vorabversion 2.3.0-rc.1.** Das ist nicht die stabile Version. Der tatsächliche Teststand steht in [Abschnitt 17](#17-teststand).

Mit Docker läuft ScattaFrase auf einem PC, einem Mini-PC, einem NAS oder einem Raspberry Pi 4/5, und die Handys spielen im Heimnetz. Fernseher, Spielleitung und Handys brauchen nur einen Browser.

**Was du brauchst**

- Docker Engine oder Docker Desktop mit Compose v2 (`docker compose version` muss antworten).
- Ein **64-Bit**-System: Intel/AMD (`linux/amd64`) oder ARM (`linux/arm64`). Raspberry Pi 4/5: ein 64-Bit-System; 32-Bit-Systeme werden nicht unterstützt.
- Internet **nur**, um das Image beim ersten Mal herunterzuladen. Danach läuft das Spiel ohne Internet.
- Du brauchst **kein** GitHub-Konto, keine Anmeldung, kein Git, kein Node.js, kein npm und keinen Build.

**Das Image**

| Name | Verwendung |
|---|---|
| `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` | **empfohlen**: feste Version, ändert sich nie von selbst |
| `ghcr.io/sterzuccio/scattafrase:rc` | optional: folgt dem neuesten qualifizierten Release Candidate; gibt es nur, solange ein Release Candidate aktuell ist |
| `ghcr.io/sterzuccio/scattafrase@sha256:d50718210a21128d953a5a41dcaf7daac16c39aac63d07a795f162238ebd80d2` | fortgeschritten: unveränderlicher Digest von 2.3.0-rc.1 |

Ein Name gilt für amd64 und arm64: Docker wählt die passende Architektur selbst. Es gibt kein `latest`-Tag, mit Absicht: stabile Versionen bekommen ein eigenes Tag mit ihrer Nummer. Eine stabile Version gibt es noch nicht. Die Images werden in der GitHub Container Registry aus denselben Docker-Archiven veröffentlicht, die am [Release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1) hängen, ohne sie neu zu bauen.

Inhalt: [1. Schnellinstallation](#1-schnellinstallation) · [2. Einstellungen](#2-einstellungen-env) · [3. NAS](#3-nas) · [4. Raspberry Pi](#4-raspberry-pi-45) · [5. docker run](#5-ohne-compose-docker-run) · [6. Alltag](#6-alltag) · [7. Versionen und Kanäle](#7-versionen-und-kanäle) · [8. Installierte Version](#8-installierte-version-und-verfügbare-updates) · [9. Sicherung und Wiederherstellung](#9-sicherung-und-wiederherstellung) · [10. Aktualisieren](#10-aktualisieren) · [11. Zurück](#11-zur-vorherigen-version-zurückkehren) · [12. Rechner wechseln](#12-das-spiel-auf-einen-anderen-rechner-oder-eine-andere-architektur-umziehen) · [13. Entfernen](#13-das-spiel-entfernen-ohne-daten-zu-verlieren) · [14. Offline](#14-offline-installation-ohne-registry) · [15. Probleme](#15-fehlerbehebung) · [16. Daten, Netz und Sicherheit](#16-daten-netz-und-sicherheit) · [17. Teststand](#17-teststand) · [18. Technische Details](#18-technische-details)

## 1. Schnellinstallation

Führe alle Befehle in einem leeren Ordner nur für ScattaFrase aus. Die offizielle Compose-Datei wird unter dem Namen `compose.yaml` gespeichert.

**Ermittle zuerst die lokale Netzwerkadresse (LAN-IP) des Rechners, auf dem Docker läuft:**

- macOS: `ipconfig getifaddr en0`
- Linux, Raspberry Pi, NAS per SSH: `hostname -I` (die erste Adresse, meist `192.168.…` oder `10.…`)
- Windows: `ipconfig` (Zeile „IPv4-Adresse“ des WLAN- oder Ethernet-Adapters)

Die Beispiele verwenden `192.168.1.20`: **ersetze sie durch deine**.

### macOS und Linux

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

Beim ersten Mal lädt Docker das Image herunter (etwa 200 MB für arm64, etwa 65 MB für amd64). Sobald `docker compose ps` `healthy` zeigt, ist das Spiel bereit. Den Start verfolgen: `docker compose logs -f` (Strg+C verlässt die Protokolle, das Spiel läuft weiter).

### Spiel öffnen, Fernseher und Handys verbinden

- **Spielleitung**: `http://192.168.1.20:8080/host` (für dich behalten: zeigt die Lösungen).
- **Board** auf dem Fernseher oder einem Monitor: `http://192.168.1.20:8080/board`.
- **Spieler**: scannen den QR-Code auf dem Board oder öffnen `http://192.168.1.20:8080/join` und tippen den Code ein.
- **Status**: `http://192.168.1.20:8080/api/health` zeigt Status und Version.

Fernseher und Handys müssen im **selben Netz** wie der Rechner sein (keine mobilen Daten, kein Gastnetz, das Geräte voneinander trennt).

## 2. Einstellungen (`.env`)

Die Datei `.env` liegt neben `compose.yaml`, eine Variable pro Zeile. Nach einer Änderung: `docker compose up -d` (erstellt den Container neu, die Daten bleiben).

| Variable | Pflicht | Bedeutung |
|---|---|---|
| `SCATTAFRASE_PUBLIC_URL` | **ja** | `http://<LAN-IP des Rechners mit Docker>:<Port>`. Diese Adresse steht in Links und QR-Codes. Der Container kann sie nicht erraten: ohne sie verweigert Compose den Start mit einer Meldung. |
| `SCATTAFRASE_PORT` | nein | Port auf dem Rechner, Standard `8080` (im Container lauscht das Spiel immer auf 3000). Wenn du ihn änderst, ändere auch den Port in `SCATTAFRASE_PUBLIC_URL`. |
| `SCATTAFRASE_BIND` | nein | Standard `0.0.0.0` (alle Netze des Rechners: nötig für die Handys). Eine einzelne LAN-IP, zum Beispiel `192.168.1.20`, beschränkt den Zugriff auf dieses Netz; `127.0.0.1` = nur dieser Rechner (Handys kommen nicht hinein). |
| `SCATTAFRASE_EDITOR_PASSWORD` | nein | Mindestens 10 Zeichen. Ohne Passwort bleibt der Inhaltseditor (`/contenuti`) **geschlossen**. Mit Passwort öffnet er sich im Heimnetz, mit Anmeldung. Ein kürzeres Passwort verhindert den Start. |
| `SCATTAFRASE_IMAGE` | nein | Für ein anderes Image: `ghcr.io/sterzuccio/scattafrase:rc`, eine bestimmte Version oder `ghcr.io/sterzuccio/scattafrase@sha256:…` (Abschnitt 7). |
| `TZ` | nein | Zeitzone der Protokolle, Standard `Europe/Rome`. |

Vollständiges Beispiel:

```sh
SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080
SCATTAFRASE_PORT=8080
TZ=Europe/Berlin
```

Die Datei `.env` kann das Editor-Passwort enthalten: nicht weitergeben. Leite den Port am Router nie ins Internet weiter: das Spiel ist für das Heimnetz gedacht.

## 3. NAS

Du brauchst ein 64-Bit-NAS (Intel/AMD oder ARM) mit Docker oder Container Manager und Compose. **Auf echten NAS-Geräten nicht getestet.**

Empfohlen ist das Terminal (SSH) des NAS, mit denselben Befehlen wie in [Abschnitt 1](#macos-und-linux), in einem eigenen Ordner, zum Beispiel `/volume1/docker/scattafrase`. Als Adresse dient die des NAS.

Mit der grafischen Oberfläche (zum Beispiel Compose-Projekte im Container Manager oder Anwendungen in der Container Station): lege ein Projekt im eigenen Ordner an, verwende den Inhalt von `compose.yaml` und setze `SCATTAFRASE_PUBLIC_URL` (Datei `.env` im selben Ordner oder Variablen der Oberfläche). Die Oberflächen unterscheiden sich je nach Modell und wurden nicht getestet.

- Die Daten liegen im benannten Docker-Volume auf der lokalen Platte des NAS. Verwende für die Daten **keine** Netzwerkfreigabe (NFS, SMB).
- Akzeptiert die Oberfläche eine Option der Datei nicht (`read_only`, `cap_drop`, `init`), entferne sie nicht stillschweigend: nimm das Terminal.
- Prüfe, dass die Firewall des NAS Port 8080 aus dem lokalen Netz durchlässt.

## 4. Raspberry Pi 4/5

- Du brauchst ein **64-Bit**-System (Raspberry Pi OS 64-Bit oder Ubuntu Server arm64). Prüfe mit `uname -m`: die Antwort muss `aarch64` sein. `armv7l` bedeutet ein 32-Bit-System, das nicht unterstützt wird.
- Installiere Docker Engine mit dem Compose-Plugin und nutze dann die Befehle aus [Abschnitt 1](#macos-und-linux). Docker lädt die arm64-Version selbst herunter.
- Empfohlen ist ein Raspberry Pi 4 mit 4 GB oder mehr. Das Spiel ist auf 768 MB Speicher begrenzt.
- Die SD-Karte ist langsam und nutzt sich ab: für die Daten ist eine USB-SSD besser (siehe [Abschnitt 16](#daten-benanntes-volume-oder-ordner-auf-dem-rechner)).
- **Auf einem echten Raspberry Pi nicht getestet.**

## 5. Ohne Compose: `docker run`

Compose wird empfohlen. Wenn du lieber einen einzigen Befehl nutzt, verwende **alle** diese Optionen (es sind dieselben wie in `compose.yaml`; nur die Adresse ändert sich):

Das Datenvolume heißt `scattafrase_scattafrase-data`, wenn das Compose-Projekt `scattafrase` heißt (der Normalfall). Eine grafische NAS-Oberfläche oder `docker compose -p` können den Namen ändern: **finde den Namen deines Volumes** mit `docker volume ls` (er endet auf `_scattafrase-data`) und verwende ihn in allen Befehlen dieser Anleitung statt `scattafrase_scattafrase-data`.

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

Das Volume `scattafrase_scattafrase-data` ist dasselbe, das Compose verwendet: du kannst zwischen beiden Wegen wechseln, ohne Daten zu verlieren, aber **nie** mit zwei gleichzeitig laufenden Containern (der zweite startet nie richtig: siehe „Datenordner belegt“ in Abschnitt 15). `--hostname scattafrase` ist nötig: die Sperre des Datenordners merkt sich den Rechnernamen.

## 6. Alltag

Im Ordner mit `compose.yaml`:

| Aufgabe | Befehl |
|---|---|
| Status (`healthy` = bereit) | `docker compose ps` |
| Protokolle | `docker compose logs -f` (oder `docker compose logs --tail 100`) |
| Stoppen (Daten bleiben) | `docker compose stop` |
| Nach dem Stoppen wieder starten | `docker compose start` |
| Neu starten | `docker compose restart` |
| Nach einer Änderung an `.env` neu erstellen | `docker compose up -d` |

Mit `restart: unless-stopped` startet das Spiel von selbst, wenn der Rechner wieder eingeschaltet wird (außer du hattest es gestoppt).

## 7. Versionen und Kanäle

**A. Feste Version (empfohlen).** `compose.yaml` verwendet `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`. `docker compose pull` wechselt nie zu einer anderen Version: du aktualisierst nur, wenn du es entscheidest (Abschnitt 10).

**B. Kanal `rc` (optional).** Folgt dem neuesten qualifizierten Release Candidate. In `.env` ergänzen:

```sh
SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase:rc
```

Jedes `docker compose pull --policy always && docker compose up -d` bringt den neuesten Release Candidate. `--policy always` ist nötig: die Compose-Datei lädt ein Image nur, wenn es fehlt, daher überspringt ein einfaches `docker compose pull` ein bereits vorhandenes Tag (`Skipped … already present locally`). Den Kanal `rc` gibt es nur, solange ein Release Candidate aktuell ist. Trotzdem vorher sichern.

**C. Unveränderlicher Digest (fortgeschritten).** Garantiert Byte für Byte dasselbe Image:

```sh
SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase@sha256:d50718210a21128d953a5a41dcaf7daac16c39aac63d07a795f162238ebd80d2
```

Es gibt kein `latest`, mit Absicht: keine Installation wechselt aus Versehen die Version. Stabile Versionen bekommen ein Tag mit ihrer Nummer.

## 8. Installierte Version und verfügbare Updates

- Verwendete Version: öffne `http://<Adresse>:8080/api/health` (zeigt die Version) oder führe `docker compose images` aus.
- Verfügbare Versionen: [Release-Seite](https://github.com/sterzuccio/scattafrase/releases). Jede Version hat ein Tag mit derselben Nummer, zum Beispiel `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`.
- Mit dem Kanal `rc` lädt `docker compose pull --policy always` nur dann einen neueren Release Candidate, wenn es einen gibt.

## 9. Sicherung und Wiederherstellung

Eine Sicherung enthält Spiele, eigene Kataloge, Sätze, Räder und Spieleinstellungen (nicht die Geheimnisse aus `config.env`). Format und Regeln sind dieselben wie in [OPERATIONS.md](OPERATIONS.md#2-vollsicherung).

**Sicherung erstellen** (Spiel läuft):

```sh
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-create --data-dir /data
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backups --data-dir /data
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-verify --id <id> --data-dir /data
```

Der zweite Befehl listet die Sicherungen mit ihrer `id`; der dritte prüft eine davon.

**Sicherungen aus Docker herauskopieren** (Archive und `.sha256`-Dateien zusammen; der Ordner `backup-scattafrase` darf noch nicht existieren):

```sh
docker compose cp scattafrase:/data/backups/data ./backup-scattafrase
```

Kopiere den Ordner `backup-scattafrase` danach auf einen USB-Stick oder einen anderen Rechner.

**Eine Sicherung wiederherstellen, die noch im Volume liegt** (nur bei gestopptem Spiel: läuft es, verweigert der Befehl mit `in-use`). Finde zuerst den Namen deines Volumes mit `docker volume ls` (er endet auf `_scattafrase-data`; meist ist es `scattafrase_scattafrase-data` wie in den Befehlen):

```sh
docker compose stop
docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 restore-backup --id <id> --yes --data-dir /data
docker compose up -d
```

**Aus einer Datei wiederherstellen** (zum Beispiel aus dem Ordner `backup-scattafrase`, mit der `.sha256`-Datei daneben):

```sh
docker compose stop
chmod -R a+rX backup-scattafrase
docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data -v "$PWD/backup-scattafrase":/in:ro ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 restore-backup --archive /in/<name>.tar.gz --yes --data-dir /data
docker compose up -d
```

`docker compose cp` legt den Ordner nur für deinen Benutzer lesbar an, der Container läuft aber als Benutzer 1000: deshalb macht `chmod -R a+rX` ihn vor der Wiederherstellung lesbar (macOS, Linux, NAS). In PowerShell lässt du die Zeile `chmod` weg (nicht nötig) und schreibst `-v "${PWD}\backup-scattafrase:/in:ro"`. Ohne `--yes` prüft der Befehl nur die Sicherung und ändert nichts.

Verwende für die Wiederherstellung dieselbe Image-Version, die läuft (oder eine neuere). Die Wiederherstellung speichert zuerst den aktuellen Stand in einer `pre-restore`-Sicherung und ersetzt die Daten atomar. Bei jeder Datenbankmigration legt das Spiel selbst eine `pre-migration`-Sicherung an, die nie automatisch gelöscht wird.

## 10. Aktualisieren

Spiele und eigene Kataloge liegen im Volume und bleiben erhalten. Die feste Version ändert sich nie von selbst:

1. Sicherung erstellen und nach außen kopieren (Abschnitt 9).
2. Neue Version angeben: in `.env` die Zeile ergänzen oder ändern

   ```sh
   SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase:<neue-version>
   ```

   oder die `compose.yaml` der neuen Version anstelle der alten herunterladen.
3. Herunterladen und neu starten:

   ```sh
   docker compose pull --policy always
   docker compose up -d
   ```

4. `docker compose ps` (`healthy`) und die Version unter `/api/health` prüfen.

Mit dem Kanal `rc` genügen `docker compose pull --policy always` und `docker compose up -d`, immer nach einer Sicherung.

## 11. Zur vorherigen Version zurückkehren

1. Trage in `.env` wieder die vorher genutzte Version (oder den Digest `@sha256:…`) ein und starte: `docker compose up -d`.
2. Startet die vorherige Version, bist du fertig.
3. Stoppt sie mit einer Meldung über neuere Daten, ist das erwartet: eine ältere Version **lehnt** neuere Daten ab und ändert nichts. Stelle die **vor** dem Update erstellte Sicherung wieder her, mit dem vorherigen Image im `docker run`-Befehl aus Abschnitt 9, dann `docker compose up -d`.

Um Ärger zu vermeiden: kehre nie ohne eine mit der vorherigen Version erstellte Sicherung zurück und behalte sie, bis die neue Version gut läuft.

## 12. Das Spiel auf einen anderen Rechner oder eine andere Architektur umziehen

Sicherungen funktionieren zwischen amd64 und arm64 (getestet: Sicherung auf arm64 erstellt und auf amd64 wiederhergestellt, mit demselben Spiel und denselben Punkten).

1. Auf dem alten Rechner: Sicherung und Kopie des Ordners `backup-scattafrase` (Abschnitt 9).
2. Auf dem neuen Rechner: Schnellinstallation (Abschnitt 1) mit der **neuen** Adresse in `SCATTAFRASE_PUBLIC_URL`.
3. Wiederherstellung aus einer Datei (Abschnitt 9), dann `docker compose up -d`.

Die Sicherung der Mac-App hat dasselbe Format, aber das Wiederherstellen einer Sicherung der Mac-App in Docker wurde noch nicht getestet.

## 13. Das Spiel entfernen, ohne Daten zu verlieren

- `docker compose down` entfernt den Container und **behält die Daten** im Volume. Ein neues `docker compose up -d` startet mit denselben Spielen.
- `docker image rm ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` (nach `down`) gibt den Platz des Images frei; die Daten bleiben.

**Diese Befehle löschen die Daten endgültig** (Spiele, eigene Kataloge, interne Sicherungen):

- `docker compose down -v`
- `docker volume rm scattafrase_scattafrase-data`
- `docker volume prune -a` und `docker system prune --volumes`, wenn der Container nicht existiert (seit Docker 23 löscht `docker volume prune` ohne `-a` nur anonyme Volumes, nicht dieses)

Keiner davon ist für ein Update oder eine normale Deinstallation nötig. Nutze sie nur, nachdem du eine Sicherung nach außen kopiert hast.

## 14. Offline-Installation (ohne Registry)

Für einen Rechner ohne Internet. Das Image wird aus einem Archiv geladen, das am [Release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1) hängt, und nie aus einer Registry heruntergeladen.

1. Lade auf einem Rechner mit Internet `SHA256SUMS` und das Archiv für die Architektur des Zielrechners herunter: `scattafrase-2.3.0-rc.1-docker-amd64.tar.gz` (`uname -m` = `x86_64`) oder `scattafrase-2.3.0-rc.1-docker-arm64.tar.gz` (`aarch64` oder `arm64`). Das Archiv der anderen Architektur funktioniert nicht.
2. Lade außerdem die Compose-Dateien der Offline-Installation in einen Ordner `docker` herunter (für die Varianten der Tabelle unten lädst du `docker/compose.raspberry-pi.yaml` oder `docker/compose.nas-amd64.yaml`/`docker/compose.nas-arm64.yaml` genauso herunter):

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

3. Bring die Dateien auf den Rechner (USB-Stick, freigegebener Ordner) und lade das Image:

   ```sh
   sha256sum --check --ignore-missing SHA256SUMS      # macOS: shasum -a 256 --check --ignore-missing SHA256SUMS
   docker load -i scattafrase-2.3.0-rc.1-docker-amd64.tar.gz   # oder ...-docker-arm64.tar.gz
   docker image ls scattafrase                                 # scattafrase:2.3.0-rc.1 muss erscheinen
   ```

4. Einrichten und starten:

   ```sh
   cp docker/.env.example docker/.env
   # docker/.env bearbeiten: SCATTAFRASE_PUBLIC_URL=http://<LAN-IP-des-Rechners>:8080
   docker compose -f docker/compose.yaml --env-file docker/.env up -d
   ```

`docker/compose.yaml` verwendet `pull_policy: never`: es versucht nie, etwas herunterzuladen. Das Datenvolume ist dasselbe wie bei der Registry-Version (`scattafrase_scattafrase-data`); der Wechsel vom Archiv zur Registry oder umgekehrt behält also die Daten. Zum Aktualisieren lädst du das neue Archiv mit `docker load`, trägst das neue Image in `docker/.env` ein (`SCATTAFRASE_IMAGE=scattafrase:<version>`) und erstellst den Container neu. Für Sicherung und Wiederherstellung nutzt du die Befehle aus Abschnitt 9 mit zusätzlichem `-f docker/compose.yaml` und dem Image `scattafrase:<version>`. Behalte immer das Archiv der Version, die funktioniert.

**Beispielvarianten** (nur für das aus dem Archiv geladene Image; Syntax mit `docker compose config` geprüft, **nicht auf echten Geräten getestet**):

| Gerät | Befehl |
|---|---|
| PC, Mini-PC (amd64 oder arm64) | `docker compose -f docker/compose.yaml --env-file docker/.env up -d` |
| Raspberry Pi 4/5, 64-Bit-System | `docker compose -f docker/compose.yaml -f docker/compose.raspberry-pi.yaml --env-file docker/.env up -d` |
| 64-Bit-ARM-NAS | `docker compose -f docker/compose.yaml -f docker/compose.nas-arm64.yaml --env-file docker/.env up -d` |
| 64-Bit-Intel/AMD-NAS | `docker compose -f docker/compose.yaml -f docker/compose.nas-amd64.yaml --env-file docker/.env up -d` |

`compose.raspberry-pi.yaml`: Plattform arm64, 768 MB ohne Swap, 2 CPUs, kleinere Protokolle, Beispiel für Daten auf einer USB-SSD. `compose.nas-*.yaml`: lokaler Datenordner des NAS mit `user` gleich dem Eigentümer, keine Sicherheitsoption entfernt.

## 15. Fehlerbehebung

Schau immer zuerst `docker compose ps` und `docker compose logs --tail 100` an.

- **Port belegt** (`port is already allocated`, `address already in use`): ein anderes Programm nutzt Port 8080. Setze `SCATTAFRASE_PORT=8081` in `.env` **und** ändere den Port auch in `SCATTAFRASE_PUBLIC_URL`, dann `docker compose up -d`.
- **Firewall**: die Handys erreichen die Seite nicht, der Rechner schon. Erlaube eingehende Verbindungen auf dem Port (8080) aus dem privaten Netz, in der Firewall des Rechners oder des NAS.
- **Der QR-Code funktioniert nicht oder führt zu einer unerreichbaren Seite**: der QR-Code enthält genau `SCATTAFRASE_PUBLIC_URL`. Prüfe, dass Adresse und Port die des Rechners mit Docker sind, korrigiere `.env`, führe `docker compose up -d` aus und lade das Board neu.
- **Falsche oder geänderte LAN-Adresse**: verwende weder die Container-Adresse (`172.…`) noch `localhost`. Vergibt der Router bei jedem Start eine neue Adresse, reserviere dem Rechner in den Router-Einstellungen eine feste Adresse (statisches DHCP) und passe `.env` an.
- **Ein Handy kommt nicht hinein**: selbes Netz wie der Rechner, keine mobilen Daten, kein Gastnetz, das Geräte trennt, VPN aus.
- **Fehler beim Herunterladen** (`pull`): prüfe die Verbindung und den Image-Namen (`ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`; `latest` gibt es nicht). Eine Anmeldung ist nicht nötig: erscheint `denied` oder `unauthorized`, führe `docker logout ghcr.io` aus und versuche es erneut. Ohne Internet nimm die Offline-Installation (Abschnitt 14).
- **Nicht unterstützte Architektur** (`no matching manifest`, zum Beispiel für `linux/arm/v7`): das System ist 32-Bit. Nötig ist ein 64-Bit-System (`uname -m` = `x86_64` oder `aarch64`).
- **Berechtigungen der Daten**: beim benannten Volume stimmen die Berechtigungen von selbst. Bei einem Ordner auf dem Rechner muss der Ordner existieren, nur für ScattaFrase da sein und dem in `user:` angegebenen Benutzer gehören (Abschnitt 16); sonst lehnt das Spiel ihn ab, ohne ihn anzurühren.
- **Daten nach einem Update weg**: prüfe, dass das Volume dasselbe ist (`docker volume ls` muss das Volume zeigen, das auf `_scattafrase-data` endet, normalerweise `scattafrase_scattafrase-data`) und dass die Datei noch `name: scattafrase` enthält. Eine Compose-Datei mit anderem `name` nutzt ein anderes, leeres Volume.
- **Container `unhealthy` oder startet ständig neu**: lies die Protokolle. Typische Ursachen: fehlende oder ungültige `SCATTAFRASE_PUBLIC_URL`, ein Editor-Passwort mit weniger als 10 Zeichen, Datenordner belegt (nächster Punkt), Daten einer neueren Version (Abschnitt 11).
- **`backup-invalid` („Archiv nicht gefunden“) oder `data-dir-unwritable` bei einer Wiederherstellung aus einer Datei**: der Container (Benutzer 1000) kann den Ordner `backup-scattafrase` nicht lesen, den `docker compose cp` nur mit Rechten für deinen Benutzer anlegt. Führe `chmod -R a+rX backup-scattafrase` aus und wiederhole die Wiederherstellung (Abschnitt 9).
- **Datenordner belegt** (`in-use`): mit `restart: unless-stopped` startet der Container immer wieder neu und bleibt bei `health: starting`; seine Protokolle melden, dass der Datenordner belegt ist (Code `in-use`). Manchmal erscheint zusätzlich eine Meldung „nicht kompatibel mit dieser Version“, obwohl die Version dieselbe ist: eine bekannte irreführende Meldung. Die Daten des ersten Containers bleiben unberührt. Die Ursache: ein anderer Container nutzt dasselbe Volume, zum Beispiel ein von Hand gestartetes `docker run` oder eine noch laufende Wiederherstellung. Finde ihn mit `docker ps -a` und stoppe ihn. Bei gestopptem Spiel liest du den Sperrstatus mit

  ```sh
  docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 status --data-dir /data
  ```

  Bleibt die Ablehnung, obwohl kein Container das Volume nutzt, mache die Prüfungen aus [OPERATIONS.md](OPERATIONS.md#1-start-status-und-beenden) (Sperre, die von Hand entfernt werden muss) und entferne erst danach die Sperre, bei gestopptem Spiel:

  ```sh
  docker run --rm -v scattafrase_scattafrase-data:/data --entrypoint node ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 -e "require('node:fs').rmSync('/data/.server.lock',{force:true});require('node:fs').rmSync('/data/.server.sock',{force:true})"
  ```

- **Update fehlgeschlagen**: setze die vorherige Version wieder ein (Abschnitt 11). Migrationen erstellen zuerst eine `pre-migration`-Sicherung; schlägt diese fehl, startet die Migration nicht.
- **Wiederherstellung aus einer Sicherung**: Spiel stoppen, wiederherstellen (Abschnitt 9), neu starten. Bricht die Wiederherstellung ab, lies die Meldung und siehe [OPERATIONS.md](OPERATIONS.md#3-wiederherstellung-bei-gestopptem-server).
- **Keine Internetverbindung**: nach dem ersten Download startet und läuft das Spiel ohne Internet (`pull_policy: missing`). Nur `docker compose pull --policy always` (also das Herunterladen einer neuen Version) braucht Internet. Ein Rechner, der nie verbunden war, nutzt Abschnitt 14.

## 16. Daten, Netz und Sicherheit

### Daten: benanntes Volume oder Ordner auf dem Rechner

Standard: ein benanntes Volume (`scattafrase_scattafrase-data`) im Speicherbereich von Docker, mit Berechtigungen, die von selbst stimmen. Alternative: ein Ordner auf dem Rechner, indem du in `compose.yaml` die Volume-Zeile durch `- ./daten:/data` ersetzt und `user: "<uid>:<gid>"` gleich dem Eigentümer des Ordners ergänzt (`id -u`, `id -g`). Der Ordner muss existieren, nur für ScattaFrase da sein und für diesen Benutzer beschreibbar sein; das Spiel lehnt einen nicht beschreibbaren Ordner oder einen mit fremdem Inhalt ab, ohne ihn zu ändern.

**NFS und SMB (Netzwerkfreigaben) werden für `/data` NICHT unterstützt.** SQLite im WAL-Modus braucht zuverlässige POSIX-Sperren und konsistenten gemeinsamen Speicher (`-shm`): auf NFS/SMB können Sperren fehlen oder ignoriert werden und die Datenbank kann unbemerkt beschädigt werden; auch die Sperre „ein Server pro Ordner“ verliert ihren Sinn: auf einem erkannten Netzwerkdateisystem (Linux: NFS, SMB/CIFS, Ceph, 9p, AFS) vergibt die Sperre einen freien Ordner, holt einen Rest aber nie automatisch zurück. Verwende immer ein lokales Dateisystem (ext4, xfs, btrfs, APFS, lokales NTFS/WSL2-ext4). Binde `/data` nie von einem anderen Rechner ein.

### Netz, QR-Code und Editor

- **Links und QR-Codes** sind immer `SCATTAFRASE_PUBLIC_URL/join?code=…`: nie die Container-Adresse oder der Name `scattafrase` (getestet in der Spielleitung, auf dem Board und in der über `localhost` geöffneten Spielleitung). Auf dem Rechner selbst funktioniert `http://localhost:8080` auch mit falscher öffentlicher URL; Handys kommen nur über die LAN-IP hinein.
- **Herkunft.** Anfragen mit fremdem `Host` oder `Origin` werden abgelehnt (403), über HTTP wie über die Echtzeitverbindung (Schutz vor DNS-Rebinding). Akzeptiert werden die öffentliche URL, Loopback, die Container-Adressen und sein Name, wenn sie zu `Host` passen.
- **Frequenzgrenzen.** Hinter dem Docker-NAT kommen alle Handys von derselben Adresse: getestet mit Board, Spielleitung und 10 Spielern, die beitreten und sich zweimal neu verbinden, mit den normalen Grenzen, ohne `RATE_LIMITED`.
- **Editor `/contenuti`.** Ohne Passwort akzeptiert er nur Anfragen vom Server-Rechner; hinter Docker ist das keine, also bleibt er für alle geschlossen, auch von `localhost` und auch mit `X-Forwarded-For: 127.0.0.1`. Mit `SCATTAFRASE_EDITOR_PASSWORD` verlangt er eine Anmeldung; falsches Passwort abgelehnt, ablaufende Sitzung, Abmeldung.
- `network_mode: host` wird nicht verwendet und nicht gebraucht (funktioniert nicht mit Docker Desktop und hebt die Isolation auf).

### Sicherheit

Kein Root-Benutzer (uid/gid 1000); schreibgeschütztes Dateisystem mit `/tmp` im Speicher; `cap_drop: ALL`; `no-new-privileges`; kein `privileged`, kein `docker.sock`, keine Einbindung außer dem Datenvolume; Grenzen für Speicher (768 MB) und Prozesse (256); Geheimnisse in `/data/config.env` erzeugt (Rechte 0600), nie in den Protokollen; keine Telemetrie und keine ausgehenden Aufrufe (getestet in einem Docker-Netz mit `--internal`: das Spiel startet und läuft). **Grenzen**: unverschlüsseltes HTTP (Heimnetz, kein TLS); wer `docker` auf dem Rechner nutzen kann, kann die Daten lesen; das Spiel darf nicht ins Internet gestellt werden.

**Bekannte Schwachstellen der Basis.** Die Analyse des Images (Trivy, Datenbank am Testtag aktualisiert) meldet keine kritischen Schwachstellen; eine hohe Schwachstelle bleibt in der C-Bibliothek des Systems (`CVE-2026-146838`, Zeichenumwandlung für die Kodierung CP1255, die nur das jiddische Locale `yi_US` nutzt), für die Debian noch keine Korrektur veröffentlicht hat. Das Image enthält keine Sprachdaten über die Grunddaten hinaus und die Anwendung wählt kein System-Locale: die Auslösebedingung ist nicht erreichbar. Die Basis wird aktualisiert, sobald es eine Korrektur gibt.

## 17. Teststand

- Container-Tests auf nativen GitHub-Runnern für amd64 und arm64: bestanden auf nativen amd64- und arm64-Runnern (31 Prüfungen pro Architektur, dieselben Images wie die Release-Archive).
- Ausführliche Messungen auf Apple Silicon: arm64 nativ, amd64 emuliert (Abschnitt 18).
- **Nicht getestet** auf echten NAS-Geräten, echten Raspberry Pis, echten Windows- oder Linux-PCs und nicht bei einem vollständigen Abend mit echten Fernsehern und Handys. Rückmeldungen von allen, die solche Aufbauten ausprobieren, sind willkommen: [Meldungen](https://github.com/sterzuccio/scattafrase/issues/new/choose).

### Checkliste der Gerätetests (auszuführen; noch nicht ausgeführt)

**Raspberry Pi 4 (4 GB)** — notiere für jeden Punkt Ergebnis, Datum, Image-Version und Bemerkungen:

1. `uname -m` = `aarch64`; `cat /etc/os-release`; `docker version`, `docker compose version`; Modell und Datenträger von `/data` (SD oder SSD).
2. Download aus der Registry (`docker compose pull --policy always`) oder `docker load` des arm64-Archivs mit `sha256sum --check --ignore-missing SHA256SUMS`; `docker image ls`.
3. `docker compose up -d`; Zeit bis *healthy* (auch nach einem Neustart des Raspberry Pi).
4. Vom Handy: QR-Code und Beitritt; Board auf Fernseher oder PC; Spielleitung auf einem Handy.
5. Spiel mit 6 und dann 10 Handys: kein `RATE_LIMITED`, keine Verbindungsabbrüche, gefühlte Verzögerung der Züge.
6. `docker stats` im Leerlauf und im Spiel (RAM, CPU), `vcgencmd measure_temp` und `vcgencmd get_throttled`.
7. WLAN eines Handys aus- und einschalten; den Container mitten im Spiel neu starten; **den Strom ziehen** mitten im Spiel und neu starten: das Spiel geht weiter, kein Datenbankfehler.
8. Sicherung, Kopie aus Docker heraus, Wiederherstellung in ein neues Volume; Wiederherstellung einer auf einem Mac erstellten Sicherung.
9. Stoppen mit `docker stop` (Dauer) und mit einem Systemneustart.
10. Editor: ohne Passwort geschlossen; mit Passwort Anmeldung und Bearbeitung eines Testsatzes.
11. Speicher: bestätigen, dass 768 MB reichen; Spitze notieren.

**NAS** — dieselben Punkte 2‑11 plus: tatsächliche Architektur des NAS; Version von Docker/Container Manager; Unterstützung der Sicherheitsoptionen der Compose-Datei; lokales Volume (nicht NFS/SMB); Erhalt nach einem NAS-Update; stabiler Hostname; Firewall des NAS.

## 18. Technische Details

### Was im Image steckt

- Endgültige Basis **`gcr.io/distroless/nodejs24-debian13`** (Debian 13, glibc 2.41, Node.js 24.24), über den Digest des Multi-Arch-Index festgelegt: `sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55` (geprüft am 23.12.2026; nur nach Prüfung von Kompatibilität und Analyse aktualisieren). Nur Node.js und die unverzichtbaren Systembibliotheken: **keine Shell, kein apt/dpkg/perl, kein npm, corepack oder yarn**. Deshalb gibt es `docker exec <Container> sh` nicht; untersucht wird mit `docker exec <Container> node -e '…'`. Die Build-Stufen nutzen `node:24.21.0-bookworm-slim`, das nicht im Image landet. Alpine wird nicht verwendet (musl für `better-sqlite3` nicht qualifiziert); die Distroless-Basis hat das arm64-Image von 390 MB auf 266 MB verkleinert, mit deutlich weniger bekannten Schwachstellen.
- Offizielle Kataloge: `catalogs/` neben `examples/` (schreibgeschützt, prüfbar mit `catalogs/SHA256SUMS`).
- Anwendung: das offizielle Quellpaket des Commits, mit dem offiziellen Installer installiert (`npm ci` mit `strict-allow-scripts`, `npm run build`). Im Image: `.output`, `bootstrap`, `server`, `shared`, `database`, `examples`, `package.json`, `RELEASE.json`, Lizenz, `NOTICE.md`, `CHANGELOG.md` und ein minimales `node_modules` (`better-sqlite3` mit einem einzigen glibc-Binary für die Architektur, dazu `zod`). Kein Git-Repository, keine Tests, Entwicklungswerkzeuge, Daten, Geheimnisse, Sicherungen oder `.env`-Dateien.
- Start: `node bootstrap/scripts/desktop-cli.mjs serve --detached --data-dir /data --port 3000` (der Desktop-Supervisor ohne Launcher): JSON-Zeilen auf stdout (= `docker logs`), bereitet `/data` vor, erzeugt beim ersten Start die Geheimnisse in `/data/config.env`, wendet Migrationen mit **automatischer Sicherung vor jeder Migration** an, hält einen einzigen Server pro Datenordner (`/data/.server.lock`) und beendet sich bei SIGTERM/SIGINT geordnet. Der Befehl des Containers ist `node bootstrap/scripts/desktop-cli.mjs`: deshalb führt `docker run … <Image> restore-backup …` die Datenbefehle aus.
- Benutzer uid/gid 1000 (ohne Eintrag in `/etc/passwd`, daher `HOME=/tmp`), `VOLUME /data`, `EXPOSE 3000`, `STOPSIGNAL SIGTERM`, OCI-Labels (Lizenz PolyForm-Noncommercial-1.0.0), ein echter `HEALTHCHECK`: `/api/health` muss `status: "ready"` liefern (Datenbank offen, Migrationen angewendet), mit `fetch` und ohne `curl`.
- Feste Variablen: `NITRO_HOST=0.0.0.0`, `HOST=0.0.0.0`, `SCATTAFRASE_ADVERTISE_LAN=0` (die Container-Schnittstellen sind für Handys nicht erreichbar: Links und QR-Codes nennen sie nie).

### Images aus dem Quellcode bauen

Wer die Registry oder das Release-Archiv nutzt, muss **nichts** bauen. Zum Bauen brauchst du Docker mit buildx, Node.js 24 und npm-Zugang nur für den Build:

```sh
git clone https://github.com/sterzuccio/scattafrase.git && cd scattafrase
git checkout v2.3.0-rc.1            # oder der gewünschte Commit
npm ci                              # wird vom Paketierwerkzeug gebraucht
node docker/build-images.mjs --work <arbeitsordner-ausserhalb-des-repositorys> --gzip
# nur eine Architektur (zum Beispiel auf einem nativen arm64- oder amd64-Rechner):
node docker/build-images.mjs --work <ordner> --arches arm64 --gzip
```

Schritte: `release:pack` des Commits → Build-Kontext (`scattafrase-<version>.tar.gz`, `assemble.mjs`, `healthcheck.mjs`, `.dockerignore`) → `docker buildx build` für `linux/arm64` und dann `linux/amd64` nacheinander (Build-Stufe auf der nativen Plattform, ohne Emulation) → `--load` mit den lokalen Tags `scattafrase:<version>-<arch>` → `docker save` pro Architektur (jedes Archiv enthält `scattafrase:<version>-<arch>` und `scattafrase:<version>`) → `SHA256SUMS` und `IMAGES_MANIFEST.json`. Die Tags `scattafrase:*` sind nur lokal. Die Registry-Images haben dieselben Manifeste und Schichten wie die Release-Archive, dazu einen Multi-Architektur-Index.

### Ein Container pro Volume

Der Eigentümer des Datenordners hält während der gesamten Lebensdauer des Prozesses einen lokalen Socket (`/data/.server.sock`) offen; der Kernel schließt ihn selbst, wenn der Prozess auf irgendeine Weise endet (auch `kill -9` oder Stopp des Containers), und hält ihn offen, solange der Prozess lebt, selbst wenn er minutenlang blockiert, angehalten (`SIGSTOP`, `docker pause`) oder die VM pausiert ist. Ein zweiter Container auf demselben Volume verbindet sich mit dem Socket: antwortet er oder lässt sich nichts anderes feststellen, ist der Ordner **belegt** und der zweite verweigert mit `in-use` (für den Benutzer sichtbar: der zweite Container startet immer wieder neu und bleibt bei `health: starting`); nur ein Socket, an dem niemand lauscht, beweist, dass der Eigentümer tot ist, und wird sofort übernommen. Keine Zeitüberschreitung entscheidet je, dass ein Eigentümer tot ist. Neustart, Neuerstellung und `kill -9` starten daher in wenigen Sekunden wieder. Die Ablehnung eines zweiten Containers kommt nach etwa 30 s (arm64) oder 50 s (emuliertes amd64), weil der Supervisor bis zu 20 Mal erneut versucht: in dieser Zeit öffnet und ändert der zweite Container nichts.

Vorsichtige Fälle (der Ordner bleibt belegt, bis jemand `.server.lock` entfernt, nachdem geprüft wurde, dass kein Server läuft): eine Sperre ohne Socket aus einem anderen Prozess-Namespace oder von einer Version 2.0.x; eine unlesbare oder beschädigte Sperre; eine Sperre eines früheren Starts auf einem Ordner, der kein lokales Dateisystem ist (Bind-Mount von macOS in Docker Desktop, FUSE, 9p); jeder Rest auf einem Netzwerkdateisystem. Eine Sperre, die ein anderer Rechner (anderer Hostname) mit inzwischen geschlossenem Socket hinterlassen hat, wird dagegen selbst übernommen (getestet: *healthy* in 4 s); belegt bleibt nur eine Sperre ohne Socket, die mit dem Befehl aus Abschnitt 15 entfernt wird. Wo das Dateisystem keine Sockets aufnehmen kann (manche macOS-Bind-Mounts, FAT/exFAT, SMB) und bei Pfaden über etwa 100 Byte nutzt der Server einen Socket in `/tmp` oder nur die Sperrdatei, mit derselben vorsichtigen Regel. Vorgehen: [OPERATIONS.md](OPERATIONS.md).

### Messungen (Apple Silicon, Docker Desktop 29, Distroless-Image)

Die Tests liegen in `docker/qa-docker.mjs`. **arm64 ist nativ; amd64 ist emuliert**: für amd64 stehen Zeiten und Verbrauch nicht für einen x86-Rechner.

| | arm64 (nativ) | amd64 (emuliert) |
|---|---|---|
| Image (Docker-Engine, unkomprimiert) | 268 MB | 261 MB |
| Start bis *healthy* | 3,1 s | 4,2 s |
| `docker restart` bis *healthy* | 3,4 s | 4,5 s |
| `kill -s KILL` und Neustart bis *healthy* | 4,9 s | 6,0 s |
| Ablehnung eines zweiten Containers auf demselben Volume (`in-use`) | 33 s | 49 s |
| Stopp (`docker stop`) | 0,16 s, Code 0 | 0,16 s, Code 0 |
| RAM im Leerlauf | 122 MiB | 212 MiB |
| RAM im Spiel (12 Clients und eine Anfragewelle) | 166 MiB | 279 MiB |
| Import von 20.000 Lösungen (80.000 Hinweise), Grenze 768 MiB | 5,9 s, Spitze 280 MiB | 8,0 s, Spitze 427 MiB |
| Derselbe Import mit Grenze 1 GiB / 512 MiB | Spitze 291 / 272 MiB | Spitze 433 / 398 MiB |
| Prozesse | 15 | 15 |

Kein `OOMKilled`, auch nicht bei 512 MiB. 768 MiB ist die qualifizierte Grenze: sie garantiert den Import einer Datei mit 20.000 Lösungen und je 4 Hinweisen. Mit niedrigeren Grenzen (Raspberry Pi oder NAS unter etwa 700 MiB eingestellt) gelang der Standardimport in den Tests, ist aber nicht garantiert: eine große Datei mit sehr langen Hinweisen oder Notizen kann den Speicher erschöpfen. Auf solchen Geräten besser kleinere Dateien importieren.

### Bekannte Probleme

- **Behoben: zwei Server auf demselben Volume.** Der alte Herzschlag von 5 s mit Ablauf nach 20 s ließ einen zweiten Container den Datenordner eines lebenden, aber blockierten Eigentümers übernehmen. Mit echten Containern nachgestellt und mit der oben beschriebenen kernelverwalteten Sperre behoben. Nicht geprüft unter Windows (Named Pipes) und nicht auf echtem NFS/SMB; Netzwerkdateisysteme bleiben nicht unterstützt.
- Das `ready`-Protokoll des Supervisors zeigt `urls` mit `localhost:3000`: das ist nur informativ; Links und QR-Codes verwenden die öffentliche URL.
- Docker Desktop (macOS/Windows) macht die Container-IP vom Rechner aus nicht erreichbar: nicht nötig, man nutzt den veröffentlichten Port.
