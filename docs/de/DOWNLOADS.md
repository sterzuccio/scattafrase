# ScattaFrase — Welchen Download wählen

[Italiano](../DOWNLOADS.md) · [English](../en/DOWNLOADS.md) · [Français](../fr/DOWNLOADS.md) · [Español](../es/DOWNLOADS.md) · **Deutsch**

Diese Anleitung gilt für Version **2.3.0-rc.1** (Vorabversion zum Testen). Sie erklärt, welche Datei du herunterlädst, wie du sie prüfst und wie du das Spiel mit den Desktop-Paketen und mit Docker startest. Zum Quellpaket siehe [INSTALL.md](INSTALL.md); zu täglicher Nutzung, Sicherungen und Updates siehe [OPERATIONS.md](OPERATIONS.md); zum Spielen siehe [USER_GUIDE.md](USER_GUIDE.md).

Fernseher und Handys brauchen nur einen Browser: Die Wahl betrifft den Computer, der als Server dient.

## Welchen Download wählen

| Du hast… | Lade herunter | Node.js nötig? |
|---|---|---|
| Einen Mac mit Apple-Chip (M1 oder neuer), macOS 14 oder neuer | [`scattafrase-2.3.0-rc.1-macos-arm64.dmg`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-macos-arm64.dmg) (oder `.zip`) | Nein |
| Einen 64-Bit-Windows-PC | [`scattafrase-2.3.0-rc.1-windows-x64.zip`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-windows-x64.zip) | Nein |
| Einen 64-Bit-Linux-PC | [`scattafrase-2.3.0-rc.1-linux-x64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-linux-x64.tar.gz) | Nein |
| Ein NAS, einen Mini-PC, einen 64-Bit-Raspberry-Pi 4/5 oder einen Computer mit Docker | keine Datei: Docker lädt das Image `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` (siehe [Docker](#docker)) | Nein (Docker nötig) |
| Einen Rechner mit Docker, aber ohne Internet | [`scattafrase-2.3.0-rc.1-docker-amd64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-amd64.tar.gz) (Intel/AMD) oder [`scattafrase-2.3.0-rc.1-docker-arm64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-arm64.tar.gz) (ARM) | Nein (Docker nötig) |
| Erfahrung mit dem Terminal oder ein oben nicht genanntes System | [`scattafrase-2.3.0-rc.1.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1.tar.gz) (Quellpaket) | Ja, Node.js 24 LTS |

Die Seite jedes Releases listet die Dateien auf, die **wirklich angehängt** sind: Eine Datei, die nicht in der Liste steht, gibt es für dieses Release nicht. Die automatischen „Source code“-Downloads von GitHub sind keine offiziellen Pakete.

**Teststand.** Die portablen Pakete und die Docker-Images sind **experimentell**. Sie wurden automatisch getestet, auf von GitHub gehosteten Runnern oder in Containern. Sie wurden **noch nicht auf physischen Geräten ausprobiert**: Windows-10/11-PCs, Linux-PCs, Intel-Macs, Raspberry Pi, NAS und ein ganzer Abend mit echtem Fernseher und echten Handys. Rückmeldungen von allen, die sie testen, sind willkommen.

**Signatur.** Die Pakete für macOS und Windows sind **weder signiert noch notarisiert** (kein kostenpflichtiges Zertifikat): Das System zeigt beim ersten Start eine Warnung. Prüfe immer die Prüfsumme, bevor du sie öffnest.

## Sprachen und Zielgruppen in den Paketen

Jedes Paket enthält dieselben Kataloge, offline verfügbar: **Klassik** in fünf Sprachen (Italienisch, Englisch, Spanisch, Französisch, Deutsch; 5.800 Rätsel), **Junior** (1.500 italienische Rätsel) und **Familie** (1.301 geeignete italienische Rätsel), dazu **Eigene** für deine eigenen Rätsel. Die Sprache der Oberfläche (fünf Sprachen) ist unabhängig von der Sprache der Rätsel. **Junior und Familie gibt es vorerst nur auf Italienisch.** Einzelheiten in [USER_GUIDE.md](USER_GUIDE.md).

## Download prüfen

Lege die Datei und die `SHA256SUMS` desselben Releases in einen Ordner.

- Linux: `sha256sum --check --ignore-missing SHA256SUMS`
- macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`
- Windows PowerShell: `Get-FileHash .\scattafrase-2.3.0-rc.1-windows-x64.zip -Algorithm SHA256` und vergleiche das Ergebnis mit der passenden Zeile in `SHA256SUMS`.

**Stimmt die Prüfsumme nicht, öffne die Datei nicht.** Die `scattafrase-*`-Dateien des Releases haben außerdem eine Herkunftsbescheinigung (die Datei `SHA256SUMS` nicht): `gh attestation verify <Datei> --repo sterzuccio/scattafrase`.

## macOS (Apple Silicon)

1. Öffne die `.dmg` und ziehe ScattaFrase in Programme (bei der `.zip`: entpacken und die App verschieben).
2. Beim ersten Start kann macOS melden, dass es den Entwickler nicht prüfen kann. Öffne *Systemeinstellungen → Datenschutz & Sicherheit* und drücke **Trotzdem öffnen**.
3. Erlaube eingehende Verbindungen, wenn danach gefragt wird: Sonst kommen die Handys nicht hinein.
4. Drücke **Neues Spiel**: Die Spielleitung öffnet sich im Browser. Das Menü **Netzwerk** wählt das Netz der Handys.

Deine Daten (Spiele, Rätsel, Sicherungen) liegen in `~/Library/Application Support/ScattaFrase Desktop/`, getrennt von der App: Zum Aktualisieren ersetzt du die App, zum Deinstallieren ziehst du sie in den Papierkorb (die Daten bleiben). Erstelle vor dem Update im Fenster **Daten verwalten** eine Sicherung.

## Windows (x64)

1. **Entpacke den ganzen Ordner** des ZIP (starte das Programm nicht aus dem ZIP heraus) an einen Ort, an den du schreiben darfst, zum Beispiel Dokumente.
2. Öffne `ScattaFrase.exe`. Erscheint „Der Computer wurde durch Windows geschützt“, drücke *Weitere Informationen → Trotzdem ausführen*.
3. Erlaube in der Firewall-Abfrage den Zugriff im **privaten Netzwerk**: Sonst kommen die Handys nicht hinein (ein Standardkonto darf das eventuell nicht; das Spiel auf dem PC selbst funktioniert trotzdem).
4. Das Bedienfeld öffnet sich im Browser. Zum Beenden des Spiels nutze **ScattaFrase beenden**.

Deine Daten liegen in `%LOCALAPPDATA%\ScattaFrase Desktop`. Zum Aktualisieren ersetzt du den Programmordner; die Daten bleiben.

## Linux (x64)

1. `mkdir -p ~/scattafrase-desktop && tar -xzf scattafrase-2.3.0-rc.1-linux-x64.tar.gz -C ~/scattafrase-desktop`
2. Starte `ScattaFrase` aus dem entpackten Ordner (oder `ScattaFrase.desktop`: Manche Dateimanager fragen zuerst nach der Erlaubnis zum Ausführen).
3. Das Bedienfeld öffnet sich im Browser. Nötig ist glibc 2.28 oder neuer. Es gibt kein AppImage.

Deine Daten liegen in `~/.local/share/scattafrase-desktop` (oder `$XDG_DATA_HOME/scattafrase-desktop`).

## Docker

**Aus der Registry (empfohlen).** Das Image `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` liegt in der GitHub Container Registry: es lädt ohne Konto und ohne Anmeldung, und Docker wählt die amd64- oder arm64-Version selbst. Nötig sind Docker Engine oder Docker Desktop mit Compose v2 und ein 64-Bit-System (Raspberry Pi: 64-Bit-System; 32 Bit wird nicht unterstützt). In einem leeren Ordner, mit der lokalen Netzwerkadresse des Rechners statt `192.168.1.20`:

```sh
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml
echo "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" > .env
docker compose up -d
```

Befehle für Windows PowerShell, NAS, Raspberry Pi, Updates, Sicherungen und Fehlerbehebung: [Docker-Anleitung](DOCKER.md).

**Ohne Internet (Archiv).** Für einen Offline-Rechner lädst du das Archiv seiner Architektur herunter (siehe Tabelle oben) und lädst es mit `docker load`; dann startest du mit `docker/compose.yaml`, das nie etwas herunterlädt. Die Schritte stehen in der [Docker-Anleitung](DOCKER.md#14-offline-installation-ohne-registry).

- `SCATTAFRASE_PUBLIC_URL` ist Pflicht: das ist die Adresse in Links und im QR-Code (zum Beispiel `http://192.168.1.20:8080`).
- Öffne das Board unter `…/board`, die Moderation unter `…/host`, Spieler unter `…/join`.
- Der Editor **Inhalte** bleibt geschlossen, bis du `SCATTAFRASE_EDITOR_PASSWORD` setzt (mindestens 10 Zeichen).
- Die Daten liegen in einem benannten Docker-Volume (dasselbe für Registry und Archiv). Nutze für die Daten keine Netzwerkordner (NFS, SMB).
- Stoppen ohne Datenverlust: `docker compose stop`. Der Befehl `docker compose down -v` **löscht auch die Daten**: für ein Update nicht nötig.
- Gib den Port nie ins Internet frei.

## Aktualisieren und sichern

Deine Daten liegen außerhalb des Spiels: Das Spiel zu ersetzen berührt sie nicht. **Erstelle vor dem Aktualisieren eine Sicherung** und kopiere sie samt `.sha256`-Datei auf einen anderen Datenträger. Von 2.0.0-rc.2 aus bleibt das Datenschema gleich, und die offiziellen Kataloge erscheinen beim ersten Start, ohne deine Rätsel anzutasten. Eine ältere Version öffnet keine neueren Daten: Sie stoppt mit einer Meldung und ändert nichts.

## Wenn etwas nicht klappt

- **Handys kommen nicht hinein**: Sie müssen im selben Netz wie der Computer sein (nicht mobile Daten, nicht ein Gastnetz, das Geräte isoliert). Erlaube die eingehende Verbindung in der Firewall und schalte VPNs aus.
- **Der QR zeigt die falsche Adresse**: Wähle im Menü **Netzwerk** das richtige Netz (bei Docker korrigiere `SCATTAFRASE_PUBLIC_URL`) und öffne das Board neu.
- **Das System blockiert die App** (macOS oder Windows): Das ist zu erwarten, die Pakete sind nicht signiert; oben steht, wie man sie nach der Prüfsummenprüfung öffnet.
- **Port belegt** oder andere Startfehler: Das Paket zeigt eine Meldung; für das Quellpaket siehe [INSTALL.md](INSTALL.md).

Ein Problem melden: [Meldungen](https://github.com/sterzuccio/scattafrase/issues/new/choose) (Version, System, Browser; ohne Passwörter, Tokens, Datenbanken oder Sicherungen).
