# ScattaFrase

[Italiano](../../README.md) · [English](../en/README.md) · [Français](../fr/README.md) · [Español](../es/README.md) · **Deutsch**

> Dreh das Rad. Deck die Buchstaben auf. Errate den Satz.

Ein Offline-Mehrspieler-Wortspiel für Fernseher, Computer und Smartphone, gespielt im lokalen Netzwerk.

![Das Board während einer Runde](../images/board-round.png)

[![Release](https://img.shields.io/github/v/release/sterzuccio/scattafrase?include_prereleases&sort=semver&label=release)](https://github.com/sterzuccio/scattafrase/releases) [![CI](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml) [![CodeQL](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml) [![Node.js 24](https://img.shields.io/badge/node-24%20LTS-339933)](https://nodejs.org/) [![Lizenz: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/lizenz-PolyForm%20Noncommercial%201.0.0-blue)](../../LICENSE) ![5 languages](https://img.shields.io/badge/UI-it%20%7C%20en%20%7C%20fr%20%7C%20es%20%7C%20de-informational) [![GHCR](https://img.shields.io/badge/ghcr.io-2.3.0--rc.1-2496ED?logo=docker&logoColor=white)](https://github.com/sterzuccio/scattafrase/pkgs/container/scattafrase)

> **Vorabversion 2.3.0-rc.1 zum Testen** — [von der Release-Seite herunterladen](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1). Sie ist nicht die stabile Version; die portablen Pakete und die Docker-Images sind experimentell.

ScattaFrase ist ein unabhängiges Projekt mit eigenem Design. Es gibt keine Verbindung zu Fernsehsendungen, Sendern oder Markeninhabern und keine Förderung oder Billigung durch diese. Der Name bleibt in allen Sprachen Italienisch.

[Download](#download) · [Docker](#schnellstart-mit-docker) · [Installation](#installation) · [So wird gespielt](#so-wird-gespielt) · [Dokumentation](#dokumentation) · [Meldungen](#meldungen-und-vorschläge) · [Lizenz](#lizenz)

## Hauptfunktionen

- Mehrspieler im lokalen Netzwerk (WLAN oder Kabel), ohne Konten und ohne Internet während des Spiels.
- **Board** für den Fernseher: schreibgeschützte 16:9-Rätseltafel, aus der Ferne lesbar.
- **Host** (Spielleitung): Steuerpanel für Smartphone oder Computer (Spiel, Runden, Hinweise, Spieler, Bewertung der Antworten) oder Spiel **ohne Spielleitung**.
- **Spieler** treten im Browser des Smartphones bei, ohne App: per QR-Code auf dem Board oder mit dem Spielcode.
- Sechs Spielmodi, Oberfläche in fünf Sprachen (Italienisch, Englisch, Französisch, Spanisch, Deutsch) und synthetisierte Soundeffekte, die offline funktionieren.
- Der Spielzustand liegt beim Server: Rad, Buchstaben und Punkte hängen nicht von den Handys ab, und die Lösung erreicht Board und Spieler erst, wenn sie erraten wurde.
- Dauerhafte Spiele und Sitzungen: Nach einem Neuladen der Seite oder einem Neustart des Servers kehrt derselbe Spieler zurück.
- **Offline-Kataloge**: Klassik in fünf Sprachen, Junior und Familie auf Italienisch, Eigene für deine eigenen Rätsel (7.300 Rätsel und 29.200 Hinweise).
- **Inhalte**-Editor für Rätsel, Hinweise und Räder mit Import, Export, Sicherung und Wiederherstellung.
- Daten getrennt von der Anwendung, vollständige Sicherung, Update und Rollback; optionaler systemd-Dienst unter Linux.

## So wird gespielt

1. Der Servercomputer führt das Spiel aus; Fernseher, Spielleitung und Spieler öffnen im Browser eine Seite des Servers, alle im selben lokalen Netzwerk.
2. Die Spielleitung erstellt das Spiel; das Board zeigt Code und QR, und die Spieler treten per Handy mit einem Namen bei.
3. Jede Runde zeigt eine Kategorie und einen verdeckten Satz. Man dreht das Rad, nennt Buchstaben und löst den Satz; der Server verwaltet Züge, Zeiten und Punkte.
4. Nur die Spielleitung sieht die Lösung und bewertet die Antworten, oder der Server bewertet sie selbst in Spielen ohne Spielleitung.

Vollständige Regeln: [**Spielanleitung**](USER_GUIDE.md).

## Spielmodi

| Modus | Kurz gesagt |
|---|---|
| **Classic** | Man dreht das Rad (24 Felder mit Boni und Strafen), nennt Konsonanten, kauft Vokale und antwortet. |
| **Verdeckte Buchstaben** | Wie Classic, aber bereits genannte Buchstaben werden nicht angezeigt: Man muss sie sich merken. |
| **Aufdecken und raten** | Die Spielleitung deckt Buchstaben auf, dann hat jeder Spieler einige Sekunden zum Antworten; fester Preis, kein Rad. |
| **Flash** | Einige Felder erscheinen kurz; antworten darf, wer sich zuerst meldet. |
| **Progressiver Flash** | Flash in Schritten: Jeder Schritt zeigt mehr Felder, aber der Preis sinkt. |
| **Auf Zeit** | Ein Spieler rennt gegen die Uhr durch mehrere Sätze, mit automatischem Aufdecken, Boni und Strafen. |

## Screenshots

Echte Screenshots mit Beispieldaten (italienische Oberfläche).

![Startseite](../images/home.png)
![Board in der Lobby: Code und QR zum Beitreten](../images/board-lobby.png)
![Spielleitung während einer Runde](../images/host-round.png)
![Spieler: der Zug auf dem Smartphone](../images/player-turn.png)
![Inhaltseditor](../images/editor.png)

## Download

**Wie installieren** (Version **2.3.0-rc.1**). Fernseher und Handys brauchen nur einen Browser: Die Wahl betrifft den Computer, der als Server dient.

| Methode | Voraussetzungen | Architekturen | Download | Teststand und Grenzen |
|---|---|---|---|---|
| macOS-App | Mac mit Apple-Chip, macOS 14 oder neuer | arm64 | [`.dmg`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-macos-arm64.dmg) / `.zip` | automatische Tests; nicht signiert oder notarisiert |
| Windows-Paket | 64-Bit-PC mit Windows 10/11 | x64 | [`windows-x64.zip`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-windows-x64.zip) | gehosteter Windows-Server-Runner; nicht signiert; nicht auf einem physischen PC |
| Linux-Paket | 64-Bit-Linux-PC (glibc 2.28 oder neuer) | x64 | [`linux-x64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-linux-x64.tar.gz) | gehosteter Ubuntu-Runner; nicht auf einem physischen PC |
| **Docker aus der Registry** (NAS, Mini-PC, Raspberry Pi 4/5, Computer mit Docker) | Docker mit Compose v2; kein Konto, Git, Node.js oder npm | amd64 und arm64, automatisch gewählt | `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` — [Schnellstart](#schnellstart-mit-docker) | Getestet auf nativen amd64- und arm64-Runnern; nicht auf physischen NAS oder Raspberry Pi; nur 64 Bit |
| Docker offline (Archiv) | Docker; keine Verbindung auf dem Rechner | amd64 oder arm64, selbst wählen | [`docker-amd64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-amd64.tar.gz) / [`docker-arm64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-arm64.tar.gz) | in einem Container getestet; nicht auf echten NAS |
| Quellpaket | Node.js 24 LTS, Erfahrung mit dem Terminal | 64 Bit | [`scattafrase-2.3.0-rc.1.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1.tar.gz) | siehe [Plattformen](#plattformen-und-bekannte-grenzen) |

- **Was wirklich verfügbar ist.** Die genannten Dateien sind dem [Release 2.3.0-rc.1](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1) angehängt; es gibt nur, was in der Liste der Release-Seite steht. Das Docker-Image lädt ohne Anmeldung aus der GitHub Container Registry.
- Die portablen Pakete und die Docker-Images sind **experimentell**; die Pakete für macOS und Windows sind **weder signiert noch notarisiert**, das System zeigt beim ersten Start eine Warnung. Anleitung, Prüfsummenprüfung und Hinweise: [Download-Anleitung](DOWNLOADS.md).
- Die automatischen „Source code“-Downloads von GitHub enthalten das ganze Repository und sind **nicht** das offizielle Paket.
- Dateien prüfen: `sha256sum --check --ignore-missing SHA256SUMS` (macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`).

Dies ist eine Vorabversion zum Testen: Melde Probleme und Vorschläge über die [Formulare](https://github.com/sterzuccio/scattafrase/issues/new/choose).

## Schnellstart mit Docker

Du brauchst nur Docker mit Compose v2 auf einem 64-Bit-System. Docker wählt die amd64- oder arm64-Version selbst. Nimm einen leeren Ordner und statt `192.168.1.20` die lokale Netzwerkadresse des Rechners mit Docker (macOS: `ipconfig getifaddr en0`; Linux: `hostname -I`; Windows: `ipconfig`).

macOS und Linux:

```sh
mkdir scattafrase && cd scattafrase
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml
echo "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" > .env
docker compose up -d
```

Windows (PowerShell):

```powershell
mkdir scattafrase; cd scattafrase
Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml -OutFile compose.yaml
Set-Content -Path .env -Value "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" -Encoding ascii
docker compose up -d
```

Danach:

- `docker compose ps` zeigt `healthy`, sobald das Spiel bereit ist; `docker compose logs -f` zeigt die Protokolle.
- Öffne die Spielleitung unter `http://192.168.1.20:8080/host` und das Board auf dem Fernseher unter `http://192.168.1.20:8080/board`; die Handys scannen den QR-Code (selbes WLAN).
- Stoppen: `docker compose stop`; wieder starten: `docker compose start`. Die Daten bleiben in einem Docker-Volume.
- Aktualisieren: Sicherung erstellen, neue Version angeben, dann `docker compose pull --policy always` und `docker compose up -d`. Die festgelegte Version ändert sich nie von selbst; ein `latest`-Tag gibt es nicht.
- Sicherung, Wiederherstellung, NAS, Raspberry Pi, Installation ohne Internet und Fehlerbehebung: [Docker-Anleitung](DOCKER.md). `docker compose down -v` **löscht die Daten**: weder für ein Update noch zum Deinstallieren nötig.

## Installation

Dieser Abschnitt betrifft das **Quellpaket** (Node.js nötig). Für die macOS-App und die Windows- und Linux-Pakete, die kein Node.js brauchen, siehe die [Download-Anleitung](DOWNLOADS.md); für Docker den [Schnellstart](#schnellstart-mit-docker) und die [Docker-Anleitung](DOCKER.md).

Installiere das Spiel **nur auf dem Computer, der als Server dient**: Fernseher und Handys brauchen nur einen Browser.

### Voraussetzungen

- [Node.js](https://nodejs.org/en/download) **24 LTS, 64 Bit** (mindestens 24.15 in der 24er-Reihe) mit npm 11.
- Etwa 600 MB für das Spiel plus Platz für die Daten. Internet wird nur bei der Installation benötigt, um Abhängigkeiten herunterzuladen.
- Ein aktueller Browser auf Fernseher, Spielleitung und Handys sowie ein gemeinsames lokales Netzwerk.

### Aus einem Release-Archiv

Mit Archiv und `SHA256SUMS` im selben Ordner (Linux; unter macOS `shasum -a 256 --check --ignore-missing SHA256SUMS`):

```bash
sha256sum --check --ignore-missing SHA256SUMS &&
  mkdir -p "$HOME/scattafrase" &&
  tar -xzf scattafrase-<Version>.tar.gz -C "$HOME/scattafrase" &&
  cd "$HOME/scattafrase/scattafrase-<Version>" &&
  ./bootstrap/install.sh &&
  ./bootstrap/start.sh
```

Für spätere Starts genügt `./bootstrap/start.sh` im selben Ordner. Für Windows, Datenordner, Konfiguration und Fehlersuche siehe [Installation](INSTALL.md).

### Aus dem Quellcode

```bash
git clone https://github.com/sterzuccio/scattafrase.git
cd scattafrase
npm ci --omit=dev --no-audit --no-fund
npm run release:pack
npm run release:verify -- dist/scattafrase-<Version>.tar.gz
cd dist
```

Du befindest dich jetzt im Ordner mit Archiv und Prüfdatei: Fahre mit den Befehlen des vorigen Abschnitts fort. Unter Windows `npm.cmd` statt `npm` verwenden.

## Lokales Netzwerk und Verbinden der Geräte

Nach dem Start zeigt der Server die zu verwendenden Adressen an. Mit dem Standardport:

- **Board** (Fernseher): `http://<Serveradresse>:3000/board`, dann der Spielcode;
- **Host**: `http://<Serveradresse>:3000/host`, privat halten, weil er die Lösungen zeigt;
- **Spieler**: scannen den QR-Code auf dem Board oder öffnen `/join` und geben den Code ein.

Auf dem Servercomputer funktioniert `localhost`; andere Geräte brauchen die beim Start angezeigte Adresse des lokalen Netzwerks (zum Beispiel `192.168.1.50`). Meide Gastnetze, die Geräte trennen, und erlaube Node.js Verbindungen im privaten Netzwerk. Der Serverstatus steht unter `/api/health` (`"status":"ready"`, Version und Schema).

## Verfügbarer Katalog

7.300 Rätsel und 29.200 Hinweise (vier pro Rätsel), alle enthalten und offline verfügbar:

- **Klassik**: 5.800 Rätsel in fünf Sprachen (Italienisch 3.000, Englisch 1.000, Spanisch, Französisch und Deutsch je 600).
- **Junior**: 1.500 Rätsel, **nur Italienisch**, in drei Altersstufen.
- **Familie**: 1.301 geeignete italienische Rätsel (aus Junior ausgewählt), mit der Vorlage Geburtstag.
- **Eigene**: nur Inhalte, die du selbst erstellst oder importierst.

Die **Sprache der Oberfläche** (fünf Sprachen) ist unabhängig von der **Sprache der Rätsel**; Junior und Familie gibt es vorerst nur auf Italienisch. Informationen und Rechteumfang: [Katalog](https://github.com/sterzuccio/scattafrase/blob/main/docs/content/README.md).

## Dokumentation

Die Dokumentation gibt es in fünf Sprachen.

| Sprache | Überblick | Installation | Betrieb | Spielanleitung |
|---|---|---|---|---|
| Italiano | [README](../../README.md) | [INSTALL](../INSTALL.md) | [OPERATIONS](../OPERATIONS.md) | [USER_GUIDE](../USER_GUIDE.md) |
| English | [README](../en/README.md) | [INSTALL](../en/INSTALL.md) | [OPERATIONS](../en/OPERATIONS.md) | [USER_GUIDE](../en/USER_GUIDE.md) |
| Français | [README](../fr/README.md) | [INSTALL](../fr/INSTALL.md) | [OPERATIONS](../fr/OPERATIONS.md) | [USER_GUIDE](../fr/USER_GUIDE.md) |
| Español | [README](../es/README.md) | [INSTALL](../es/INSTALL.md) | [OPERATIONS](../es/OPERATIONS.md) | [USER_GUIDE](../es/USER_GUIDE.md) |
| Deutsch | diese Datei | [INSTALL](INSTALL.md) | [OPERATIONS](OPERATIONS.md) | [USER_GUIDE](USER_GUIDE.md) |

Weitere Dokumente: [Welchen Download wählen](DOWNLOADS.md) · [Docker](DOCKER.md) · [Abhängigkeiten](../DEPENDENCIES.md) · [Drittanbieter-Lizenzen](../THIRD_PARTY_LICENSES.md) · [Changelog](../../CHANGELOG.md).

## Plattformen und bekannte Grenzen

| Plattform | Wie | Teststand |
|---|---|---|
| macOS Apple Silicon | App (DMG oder ZIP) | automatische Tests; nicht signiert oder notarisiert; nicht auf anderen physischen Macs ausprobiert |
| Windows 10/11 x64 | portables ZIP oder Quellpaket | nativer Test auf einem gehosteten Windows-Server-Runner; nicht signiert; **nicht auf einem physischen Windows-10/11-PC** |
| Linux x64 | portables tar.gz oder Quellpaket | auf einem gehosteten Ubuntu-Runner getestet; nicht auf einem physischen Linux-PC |
| Docker amd64 und arm64 | Image aus der GitHub Container Registry oder lokal geladenes Archiv | Container-Tests (siehe [Download](#download)); nicht auf echten NAS |
| Raspberry Pi 4 und 5 (64 Bit) | Docker (arm64, automatisch gewählt) oder Quellpaket | **nicht auf physischer Hardware getestet** |
| macOS auf Intel | Quellpaket | **noch nicht validiert** auf einem physischen Mac |
| 32-Bit-Raspberry-Pi-OS, armv7, Pi 3 oder älter | — | nicht unterstützt |

Eine Datei ist nur verfügbar, wenn sie in der dem Release angehängten Liste steht. Ein ganzer Abend mit echtem Fernseher und echten Handys wurde noch nicht validiert: Rückmeldungen von allen, die diese Konfigurationen testen, sind willkommen. Große Importe: bis zu 20.000 Lösungen mit 768 MiB Speicher für den Server; mit weniger als etwa 700 MiB sind sehr große Dateien nicht garantiert (das Spiel lehnt sie ab, bevor es beginnt).

## Meldungen und Vorschläge

Für eine Störung, einen Vorschlag, einen Katalogfehler oder einen Dokumentationsfehler öffne ein [Issue](https://github.com/sterzuccio/scattafrase/issues/new/choose) mit dem passenden Formular. Gib Version (aus `/api/health`), System, Browser, Gerät und Spielmodus an. Hänge keine Passwörter, Tokens, Datenbanken, Sicherungen, `config.env` oder private Adressen an.

## Sicherheit

- Nutze ScattaFrase nur in einem **vertrauenswürdigen lokalen Netzwerk**. Es ist nicht dafür gedacht, im Internet erreichbar zu sein: keine Portweiterleitung am Router, keine Tunnel, kein Fernzugriff.
- Es gibt keine Konten: Wer im Netzwerk die Adresse kennt, kann Board und Lobby öffnen; die Identität von Spielleitung und Spielern bestimmt der Server über Browser-Sitzungen.
- Ohne `SCATTAFRASE_EDITOR_PASSWORD` öffnet sich der Inhaltseditor nur auf dem Servercomputer; mit dem Passwort (mindestens 10 Zeichen) verlangt jeder Zugriff es. Bei einem lokalen Reverse-Proxy zuerst das Passwort setzen.
- `config.env` enthält das Sitzungsgeheimnis und Sicherungen enthalten Spieldaten: nicht veröffentlichen.

Eine Sicherheitslücke melde über die private Meldung von GitHub, niemals über ein öffentliches Issue: siehe [SECURITY.md](https://github.com/sterzuccio/scattafrase/blob/main/SECURITY.md).

## Mitwirken

In dieser ersten Phase sind Meldungen, Vorschläge und Anregungen willkommen. Externe Beiträge zu Code, Katalog und Übersetzungen werden üblicherweise nicht angenommen. Einzelheiten in [CONTRIBUTING.md](https://github.com/sterzuccio/scattafrase/blob/main/CONTRIBUTING.md).

## Entwicklung

Stack: Node.js 24 LTS, Nuxt 4, Vue 3, TypeScript, Socket.IO, SQLite (`better-sqlite3`), Vitest, Playwright. npm ist der einzige Paketmanager, Abhängigkeiten werden nur aus der Lockdatei installiert (`npm ci`); Installationsskripte von Abhängigkeiten sind gesperrt, sofern nicht ausdrücklich freigegeben ([Abhängigkeiten](../DEPENDENCIES.md)).

```bash
npm run setup        # .env mit erzeugtem Geheimnis, npm ci, Chromium für Tests, Prüfungen, Migrationen
npm run dev          # Entwicklungsserver auf 0.0.0.0:3000, aus dem LAN erreichbar
npm run test:gate    # Prüfungen, Katalog, Typecheck, Unit- und Integrationstests, Build, E2E
```

Den Entwicklungsserver nicht außerhalb des lokalen Netzwerks bereitstellen.

## Lizenz

ScattaFrase ist **source-available für nichtkommerzielle Nutzung** unter der **PolyForm Noncommercial License 1.0.0** (keine von der OSI anerkannte Open-Source-Lizenz). Kommerzielle Nutzung erfordert eine gesonderte Erlaubnis des Rechteinhabers. Volltext: [`LICENSE`](../../LICENSE); Einzelheiten und Umfang: [`NOTICE.md`](../../NOTICE.md). Abhängigkeiten von Dritten behalten ihre eigenen Lizenzen: [Drittanbieter-Lizenzen](../THIRD_PARTY_LICENSES.md).

Der originale Katalog aus Sätzen und Hinweisen und die übrigen originalen Bestandteile werden unter derselben Lizenz angeboten, im Rahmen der tatsächlich vom Rechteinhaber gehaltenen Rechte; dieser kann gesonderte kommerzielle Lizenzen erteilen. Ausgenommen sind Fakten, gemeinfreies Material, traditionelle Sprichwörter, Titel und Eigennamen, Material Dritter, Schriften und Icons. Es wird keine Markenlizenz erteilt.

## Changelog

Versionsverlauf: [`CHANGELOG.md`](../../CHANGELOG.md).

Copyright © 2026 Stefano Foresta.
