# ScattaFrase

[Italiano](../../README.md) · [English](../en/README.md) · [Français](../fr/README.md) · [Español](../es/README.md) · **Deutsch**

> Dreh das Rad. Deck die Buchstaben auf. Errate den Satz.

Ein Offline-Mehrspieler-Wortspiel für Fernseher, Computer und Smartphone, gespielt im lokalen Netzwerk.

![Das Board während einer Runde](../images/board-round.png)

[![Release](https://img.shields.io/github/v/release/sterzuccio/scattafrase?include_prereleases&sort=semver&label=release)](https://github.com/sterzuccio/scattafrase/releases) [![CI](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml) [![CodeQL](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml) [![Node.js 24](https://img.shields.io/badge/node-24%20LTS-339933)](https://nodejs.org/) [![Lizenz: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/lizenz-PolyForm%20Noncommercial%201.0.0-blue)](../../LICENSE) ![5 languages](https://img.shields.io/badge/UI-it%20%7C%20en%20%7C%20fr%20%7C%20es%20%7C%20de-informational)

> **Release Candidate 2.0.0-rc.2** — [Vorabversion herunterladen](https://github.com/sterzuccio/scattafrase/releases/tag/v2.0.0-rc.2). Noch nicht die stabile Version.

ScattaFrase ist ein unabhängiges Projekt mit eigenem Design. Es gibt keine Verbindung zu Fernsehsendungen, Sendern oder Markeninhabern und keine Förderung oder Billigung durch diese. Der Name bleibt in allen Sprachen Italienisch.

[Download](#download) · [Installation](#installation) · [So wird gespielt](#so-wird-gespielt) · [Dokumentation](#dokumentation) · [Meldungen](#meldungen-und-vorschläge) · [Lizenz](#lizenz)

## Hauptfunktionen

- Mehrspieler im lokalen Netzwerk (WLAN oder Kabel), ohne Konten und ohne Internet während des Spiels.
- **Board** für den Fernseher: schreibgeschützte 16:9-Rätseltafel, aus der Ferne lesbar.
- **Host** (Spielleitung): Steuerpanel für Smartphone oder Computer (Spiel, Runden, Hinweise, Spieler, Bewertung der Antworten) oder Spiel **ohne Spielleitung**.
- **Spieler** treten im Browser des Smartphones bei, ohne App: per QR-Code auf dem Board oder mit dem Spielcode.
- Sechs Spielmodi, Oberfläche in fünf Sprachen (Italienisch, Englisch, Französisch, Spanisch, Deutsch) und synthetisierte Soundeffekte, die offline funktionieren.
- Der Spielzustand liegt beim Server: Rad, Buchstaben und Punkte hängen nicht von den Handys ab, und die Lösung erreicht Board und Spieler erst, wenn sie erraten wurde.
- Dauerhafte Spiele und Sitzungen: Nach einem Neuladen der Seite oder einem Neustart des Servers kehrt derselbe Spieler zurück.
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

**Der zweite öffentliche Release Candidate ist verfügbar: [ScattaFrase 2.0.0-rc.2](https://github.com/sterzuccio/scattafrase/releases/tag/v2.0.0-rc.2)** (Vorabversion, noch nicht die stabile Version).

- Offizielles Paket: [`scattafrase-2.0.0-rc.2.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0-rc.2/scattafrase-2.0.0-rc.2.tar.gz) und [`SHA256SUMS`](https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0-rc.2/SHA256SUMS). Es ist ein Quellpaket, das mit den enthaltenen Skripten installiert wird, kein ausführbarer Installer.
- Die automatischen »Source code«-Downloads von GitHub enthalten das ganze Repository und sind **nicht** das offizielle Paket.
- Prüfen: `sha256sum --check --ignore-missing SHA256SUMS` (macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`).
- Installation: Archiv entpacken, dann `./bootstrap/install.sh` und `./bootstrap/start.sh` (siehe [Installation](#installation)).

Dies ist ein Release Candidate: Probleme und Vorschläge bitte über die [Formulare](https://github.com/sterzuccio/scattafrase/issues/new/choose) melden.

## Installation

Installiere das Spiel **nur auf dem Computer, der als Server dient**: Fernseher und Handys brauchen nur einen Browser.

### Voraussetzungen

- [Node.js](https://nodejs.org/en/download) **24 LTS, 64 Bit** (mindestens 24.15 in der 24er-Reihe) mit npm 11.
- Etwa 600 MB für das Spiel plus Platz für die Daten. Internet wird nur bei der Installation benötigt, um Abhängigkeiten herunterzuladen.
- Ein aktueller Browser auf Fernseher, Spielleitung und Handys sowie ein gemeinsames lokales Netzwerk.

### Aus einem Release-Archiv

Mit Archiv und `SHA256SUMS` im selben Ordner (Linux; unter macOS `shasum -a 256 -c SHA256SUMS`):

```bash
sha256sum -c SHA256SUMS &&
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

Der mitgelieferte Katalog ist **nur Italienisch**: 3.000 Sätze mit je vier Hinweisen in 30 Kategorien und drei Schwierigkeitsstufen. Auf der Seite **Inhalte** lassen sich eigene Sätze und Räder ergänzen, auch in anderen Sprachen; der italienische Katalog ist der einzige, der verteilt wird. Informationen und Umfang der Rechte: [Katalog](https://github.com/sterzuccio/scattafrase/blob/main/docs/content/README.md).

## Dokumentation

Die Dokumentation gibt es in fünf Sprachen.

| Sprache | Überblick | Installation | Betrieb | Spielanleitung |
|---|---|---|---|---|
| Italiano | [README](../../README.md) | [INSTALL](../INSTALL.md) | [OPERATIONS](../OPERATIONS.md) | [USER_GUIDE](../USER_GUIDE.md) |
| English | [README](../en/README.md) | [INSTALL](../en/INSTALL.md) | [OPERATIONS](../en/OPERATIONS.md) | [USER_GUIDE](../en/USER_GUIDE.md) |
| Français | [README](../fr/README.md) | [INSTALL](../fr/INSTALL.md) | [OPERATIONS](../fr/OPERATIONS.md) | [USER_GUIDE](../fr/USER_GUIDE.md) |
| Español | [README](../es/README.md) | [INSTALL](../es/INSTALL.md) | [OPERATIONS](../es/OPERATIONS.md) | [USER_GUIDE](../es/USER_GUIDE.md) |
| Deutsch | diese Datei | [INSTALL](INSTALL.md) | [OPERATIONS](OPERATIONS.md) | [USER_GUIDE](USER_GUIDE.md) |

Weitere Dokumente: [Abhängigkeiten](../DEPENDENCIES.md) · [Drittanbieter-Lizenzen](../THIRD_PARTY_LICENSES.md) · [Changelog](../../CHANGELOG.md).

## Plattformen und bekannte Grenzen

| Plattform | Stand |
|---|---|
| macOS auf Apple Silicon (arm64) | im Betrieb geprüft |
| Linux x64 (Container) | im Betrieb geprüft |
| Raspberry Pi 4 und 5 mit 64-Bit-Raspberry-Pi-OS | auf dem Papier unterstützt, auf echter Hardware **noch nicht validiert** |
| Natives Windows 10/11 | `.cmd`- und PowerShell-Skripte auf einem gehosteten Windows-Server-Runner ausgeführt, **nicht auf einem Windows-10/11-Desktop oder in einem physischen Netzwerk**; `--no-check` ist ab 2.0.0-rc.2 nicht mehr nötig (2.0.0-rc.1 verlangte es) |
| macOS auf Intel | **noch nicht validiert** |
| 32-Bit-Raspberry-Pi-OS, armv7, Pi 3 oder älter | nicht unterstützt |

Ein vollständiger Abend mit echtem Fernseher und echten Handys wurde noch nicht validiert. Meldungen von Menschen, die diese Konfigurationen ausprobieren, sind willkommen. Es gibt keine Installer und keine Docker-Images.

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
