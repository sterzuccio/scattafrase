# ScattaFrase betreiben

[Italiano](../OPERATIONS.md) · [English](../en/OPERATIONS.md) · [Français](../fr/OPERATIONS.md) · [Español](../es/OPERATIONS.md) · **Deutsch**

[Überblick](README.md) · [Installation](INSTALL.md) · [Spielanleitung](USER_GUIDE.md)

Führe die Befehle im Installationsordner aus. Nutze in PowerShell `npm.cmd`. Für einen eigenen Datenordner setze `SCATTAFRASE_DATA_DIR` oder ergänze jeden Befehl um `--data-dir` mit dem absoluten Pfad. Bei npm folgen die Optionen nach `--`, etwa `npm run backup -- --data-dir "/srv/scattafrase-data"`.

## 1. Start, Status und Beenden

- Linux / macOS / Raspberry Pi OS — `./bootstrap/start.sh`
- Windows — `.\bootstrap\start.cmd`
- `npm run check` — `/api/health`
- Ctrl+C / SIGTERM

Die Prüfung ermittelt Version, Schema und Datenbankzustand. Bei gestopptem Server startet sie vorübergehend einen Server auf `127.0.0.1`, prüft und beendet ihn. **Dabei kann die Datenbank migriert werden.** Prüfe beim Versionsrückwechsel aus dem alten Ordner. Reguläres Beenden übernimmt das SQLite-WAL und gibt die Sperre frei. `SCATTAFRASE_LOG_LEVEL` bestimmt die Protokollstufe im Terminal und in systemd.

Pro Datenordner ist ein Server erlaubt. Nach einem Absturz übernimmt der nächste Start normalerweise `.server.lock`. Entferne eine verbleibende Sperre nur, wenn weder Server noch Installation, Migration oder Wiederherstellung laufen. Wurde die Übernahme unterbrochen, prüfe dieselben Punkte und führe im Datenordner `rmdir .server.lock.reclaim` aus. Ist der Unterordner nicht leer, halte an und prüfe den Inhalt.

## 2. Vollsicherung

Ersetze `BACKUP_ID` durch eine aufgelistete ID oder den Archivpfad.

```bash
npm run backup
npm run backup:list
npm run backup:verify -- BACKUP_ID
```

Auch im laufenden Betrieb entsteht eine konsistente und geprüfte SQLite-Kopie einschließlich Rundenplänen ab Schema 11, verwalteten Inhalten, Editormetadaten und Inhaltssicherungen. Ein Manifest enthält Versionen und Prüfsummen. `config.env`, Sperren, temporäre Dateien und frühere Vollsicherungen bleiben außen vor. Verwahre die Geheimnisse getrennt. Bleibt ein Speichervorgang des Editors trotz Wiederholungen offen, starte den Server vor dem nächsten Versuch neu.

Kopiere wichtige Archive aus `backups/data/` **mit der passenden `.sha256`** auf einen geschützten externen Speicher. Dateinamen beginnen mit `scattafrase-data-` und enthalten eine UTC-Kennung sowie den Anlass. Die Aufbewahrung gilt je Typ: die letzten zehn `manual`- und getrennt davon die letzten zehn `pre-restore`-Sicherungen bleiben erhalten; zehn manuelle Sicherungen löschen also nie eine `pre-restore`-Sicherung, ein Typ unter dem Limit verliert nichts, und es wird nur beim Anlegen einer neuen Sicherung desselben Typs bereinigt. `pre-migration` wird nie automatisch gelöscht. Scheitert eine vorgeschriebene Sicherung, wird die Migration blockiert.

## 3. Wiederherstellung bei gestopptem Server

Beende den Server mit Strg+C oder `sudo systemctl stop scattafrase`. Starte zuerst die Vorschau ohne Schreibzugriff. Prüfe die Änderungen vor der gesonderten Bestätigung.

```bash
npm run restore -- BACKUP_ID
```

```bash
npm run restore -- BACKUP_ID --yes
```

Das Werkzeug prüft Prüfsummen, sichere Pfade, Linkfreiheit, Manifest, Datenbank und Schema. Verschiebe gemeldete Fremddateien aus den verwalteten Ordnern. Ein neueres Schema benötigt eine neuere Anwendung. Ältere Schemata werden beim nächsten Start migriert. Eine Sicherung vom Typ `pre-restore` schützt den bisherigen Zustand. `config.env` bleibt erhalten. Installiere auf einem neuen Rechner zuerst die Anwendung, übertrage Archiv und Prüfsumme, stelle per Pfad wieder her und starte.

Die Wiederherstellung verschiebt Dateien schrittweise. Behebe bei `annullato (rolled back): i dati sono invariati` Platz- oder Rechteprobleme und versuche es erneut. Nach Stromausfall oder `could not be fully rolled back` blockiert `.restore-in-progress` Start, Sicherung, Installation und Migration. Lass die Markierung stehen und stelle bei gestopptem Server das ursprüngliche Archiv oder die ausdrücklich genannte `pre-restore`-Sicherung erneut her. Eine erfolgreiche Wiederherstellung entfernt die Markierung und löscht automatisch die Reste der unterbrochenen (`.restore-staging-*`, `.restore-previous-*`, `.restore-*.sqlite`, nur exakte Namen, jede Löschung wird protokolliert); `.restore-previous-*` bleibt, wenn die genannte `pre-restore`-Sicherung nicht prüfbar ist.

## 4. Aktualisieren

Erstelle eine Sicherung und kopiere Archiv und Prüfsumme auf einen externen Speicher. Stoppe den Server. Entpacke die neue Version neben der alten. Folge der [Installation](INSTALL.md) mit **demselben Datenordner**. Sichere auch `pre-migration` extern. Starte die neue Version, führe `npm run check` aus und erzeuge gegebenenfalls die Dienstdatei neu.

### Von 2.0.0-rc.1 auf 2.0.0-rc.2

Das Datenbankschema ändert sich nicht (12): das Update wendet keine Migration an und erstellt daher keine `pre-migration`-Sicherung. Folge dem Verfahren oben; die Installation meldet „keine Migration anzuwenden“ und lässt `config.env`, Sitzungen, Spiele sowie eigene Sätze und Räder unberührt. Unter Windows braucht rc.2 kein `--no-check` mehr. Um zur rc.1 zurückzukehren, starte die rc.1 aus ihrem Ordner auf demselben Datenverzeichnis (möglich, weil das Schema gleich ist; Änderungen mit der rc.2 bleiben) oder stelle die vor dem Update erstellte Sicherung mit `npm run restore -- <Sicherung> --yes` aus dem rc.1-Ordner wieder her. Ein Datenbank-Downgrade ist weder vorgesehen noch zugesagt: der sichere Weg zurück ist immer das Wiederherstellen einer Sicherung.

## 5. Zur alten Version zurückkehren

Stoppe den neuen Server. Führe in dessen Ordner `npm run backup:list` aus und stelle die passende `pre-migration`-Sicherung gemäß Abschnitt 3 wieder her. **Wechsle vor dem Start oder vor `npm run check` in den alten Programmordner.** Erzeuge bei Bedarf den alten Dienst neu. Spätere Änderungen verbleiben nur in der `pre-restore`-Sicherung, die die neuere Version benötigt.

## 6. Optionaler Autostart für Linux und Pi

Installiere das Spiel zuerst regulär und stoppe den Vordergrundserver. Erzeuge die Dienstdatei im Programmordner als normaler Eigentümer der Daten. Setze bei Bedarf `--user` und `--data-dir` vor die Umleitung.

```bash
node bootstrap/scripts/scattafrase.mjs service > scattafrase.service
```

Prüfe den absoluten Node-Pfad und das Benutzerkonto. Geheimnisse stammen aus `config.env`. Der Dienst darf nur im Datenordner schreiben, beendet sich per SIGTERM und startet nur nach Fehlern neu. Aktiviere ihn bei Bedarf wie folgt.

```bash
sudo install -m 0644 scattafrase.service /etc/systemd/system/scattafrase.service
sudo systemctl daemon-reload
sudo systemctl enable scattafrase
sudo systemctl start scattafrase
systemctl status scattafrase
```

Zeige Protokolle mit `journalctl -u scattafrase -f` an. Behebe nach fünf Fehlern in zehn Minuten die Ursache, führe `sudo systemctl reset-failed scattafrase` aus und starte erneut. Erzeuge die Datei bei geänderten Programm-, Node- oder Datenpfaden neu. So entfernst du nur den Dienst.

```bash
sudo systemctl disable --now scattafrase
sudo rm /etc/systemd/system/scattafrase.service
sudo systemctl daemon-reload
```

## 7. Pi über HDMI

Der Dienst startet nur den Server. Erstelle auf dem Smartphone der Spielleitung ein Spiel. Öffne auf dem Pi-Desktop `http://localhost:3000/board`, gib den Code ein und wechsle mit F11 ins Vollbild. Deaktiviere die Bildschirmabschaltung in den Anzeigeeinstellungen. Das Schließen der schreibgeschützten Tafel beendet das Spiel nicht.

## 8. Datenumzug und privater Zugriff

Stoppe den Server und verschiebe den gesamten Ordner einschließlich `config.env` und `backups/`. Verwende den neuen Pfad überall und erzeuge gegebenenfalls die systemd-Datei neu. Bleibe im vertrauenswürdigen Heimnetz und schütze die Konfiguration. Vermeide ohne Editorpasswort einen lokalen Reverse-Proxy. Erscheinen nur lokale Adressen, prüfe Netzwerk und `SCATTAFRASE_PUBLIC_URL`. Auf dem Smartphone verweist `localhost` auf das Smartphone selbst.

## Aktualisieren mit eigenem Katalog

Sichere und exportiere deinen eigenen Katalog vor dem Update. Importiere die Dateien aus `examples/phrases/it` einzeln nach Schwierigkeitsgrad. Prüfe Konflikte und behalte vorhandene Einträge, damit deine Änderungen erhalten bleiben. Eine Importdatei darf höchstens 4 MB groß sein (der vollständige Katalog mit etwa 2,6 MB passt); größere Dateien werden mit HTTP 413 `IMPORT_TOO_LARGE` abgelehnt. Nach fünf falschen Passwörtern erlaubt der Editor alle 30 Sekunden einen Versuch pro Adresse und nennt die echte Wartezeit (`Retry-After`).
