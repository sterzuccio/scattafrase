# ScattaFrase · Spielanleitung

[Italiano](../USER_GUIDE.md) · [English](../en/USER_GUIDE.md) · [Français](../fr/USER_GUIDE.md) · [Español](../es/USER_GUIDE.md) · **Deutsch**

[Überblick](README.md) · [Installation](INSTALL.md) · [Datensicherung und Updates](OPERATIONS.md) · [Italienische Projektseite](../../README.md)

Version **2.0.0-rc.2**

## Die erste Runde

1. Installiere das Spiel einmal auf einem Rechner. Starte im Spielordner unter macOS, Linux oder Raspberry Pi OS `./bootstrap/start.sh`, unter Windows in der Eingabeaufforderung `bootstrap\start.cmd`. Lass das Terminal offen. Verbinde Fernseher und Smartphones mit demselben lokalen Netzwerk. Zum Spielen brauchst du kein Internet.
2. Öffne auf dem Gerät der **Spielleitung** die im Terminal angezeigte Adresse, zum Beispiel `http://192.168.1.50:3000/host`. Erstelle ein Spiel. Wähle bei mehreren Netzwerken das der Smartphones. Öffne die Tafel nach einem Netzwerkwechsel erneut.
3. Öffne am Fernseher die **Tafel** unter `/board` und gib den sechsstelligen Spielcode ein. An einem per HDMI angeschlossenen Rechner kannst du die Tafel direkt aus der Spielleitung öffnen. Schalte auf Vollbild. Öffne auf dem Desktop des Pi `http://localhost:3000/board`, drücke F11 und schalte den Ruhezustand aus. Halte die Lösung auf dem Gerät der Spielleitung geheim.
4. Zum **Mitspielen** den QR-Code scannen oder `/join` öffnen und den Spielcode eingeben. Alle brauchen unterschiedliche Namen mit 2 bis 20 Zeichen. Groß- und Kleinschreibung allein reicht nicht. Prüfe, ob mindestens eine aktive Person verbunden ist. Lege in der Lobby mit den Pfeilen die Reihenfolge fest.
5. Wähle zum Ausprobieren eine Runde **Klassisch** mit den italienischen Beispielen. Die erste aktive Person dreht das Rad. Bei 500 € und zwei Treffern mit dem gewählten Konsonanten gewinnt sie 1.000 € und bleibt am Zug. Jetzt kann sie einen Vokal kaufen, erneut drehen oder sich zum Lösen melden.
6. Wer sich meldet, sagt die Lösung laut. Die Spielleitung vergleicht sie mit der angezeigten Lösung und entscheidet. Bei richtiger Antwort geht das Rundenguthaben der erfolgreichen Person auf ihr Gesamtkonto. Starte zwischen den Runden die nächste Runde oder bestätige die Abschlusstabelle.

## Menü- und Rätselsprache getrennt wählen

Stelle die **Sprache der Oberfläche** in jedem Browser einzeln ein. Wenn lokaler Speicher verfügbar ist, merkt er sich die Wahl. Die Ersatzsprache ist Italienisch. Ein Wechsel der Menüsprache am Handy lässt das Spiel unverändert. Alle sehen dasselbe Rätsel. Lösungen, Hinweise, eigene Namen und Schlagwörter bleiben im Original.

Wähle unter **Sprachen der Rätsel** die Option **Sprache hinzufügen**, um Quellen zu kombinieren. Beim Zeitspiel zeigen Tafel und Smartphones die erste Sprache erst beim Start der Uhr. Auch nach dem Überspringen kann die Sprache wechseln.

Die mitgelieferten Beispiele sind italienisch. Für ein englisches Spiel musst du unter **Inhalte** erst englische Rätsel anlegen oder importieren. Bei italienischer Oberfläche öffnest du **Lingue delle frasi**.

| Ziel | Auswahl |
|---|---|
| Nur Italienisch | Wähle `it/facile`. |
| Nur Englisch | Wähle deine englische Quelle, etwa `en/easy`. |
| Beide | Wähle `it/facile`, dann **Aggiungi lingua** (Sprache hinzufügen) und `en/easy`. |

Wähle pro Sprache eine Schwierigkeitsstufe und dann alle Kategorien oder ein in allen Quellen identisch geschriebenes Schlagwort. Um die Stufe einer weiteren Sprache zu ändern, entferne die Quelle und füge sie erneut hinzu. Prüfe die Zahl der ungespielten Rätsel insgesamt und je Sprache. Für die nächste Runde kannst du die Auswahl ändern.

Bei 30 verfügbaren italienischen und 10 englischen Rätseln beträgt die Wahrscheinlichkeit für Italienisch im ersten Durchgang 75 %. Die Chancen ändern sich nach jeder Ziehung. Dieselbe Sprache kann mehrmals hintereinander vorkommen. Ist eine Quelle leer, geht es mit den anderen weiter. Erweitere bei Bedarf die Filter oder erlaube ausdrücklich Wiederholungen zwischen Runden. Im selben Zeitspiel kommt kein Rätsel zweimal vor.

Die Rätselsprache bestimmt die Tastatur. Y zählt als Konsonant. Gewöhnliche Akzente teilen sich die Taste mit dem Grundbuchstaben. Spanisches Ñ ist von N getrennt, deutsches ẞ von S. Der Pfeil neben A E I O U öffnet die deutschen Vokale Ä Ö Ü oder die französischen Œ Æ. Jeder hat eine eigene Taste und belegt ein Feld. Wer A kauft, deckt kein Ä auf.

## Ohne Spielleitung spielen

Öffne am Rechner des Fernsehers **Spielleitung** und wähle den Automatikbetrieb. Gib die Rundenzahl für dieselben Einstellungen ein (leer bedeutet eine Runde) oder starte den gesamten Spielplan. Danach zeigt der Rechner die Tafel. Alle tippen ihre Antworten am Handy ein und schicken sie ab. Es gibt keine Spracherkennung. Während der Eingabe läuft die Uhr. Der Server prüft die Antwort beim Eingang. Buchstaben, Sondertasten und Ziffern müssen stimmen. Großschreibung, gewöhnliche Akzente, Leerzeichen und Satzzeichen spielen keine Rolle.

| Bedienung am Rechner | Wirkung |
|---|---|
| Alt + Eingabe (Mac mit Wahltaste + Return) | Außerhalb eines Textfelds aus den Einstellungen starten. |
| Leertaste | Wenn möglich pausieren oder fortsetzen. Eine fokussierte Schaltfläche hat Vorrang. |
| Strg + S oder Befehl + S | Speicherung auf dem Server bestätigen und Uhrzeit anzeigen. Es gibt keinen Datei-Download. |
| Zug weitergeben | Bei Radspielen mit einer weiteren Person die laufende Aktion nach Bestätigung verwerfen. |
| Runde beenden | Vorzeitiges Ende bestätigen. In der Zusammenfassung kannst du das Spiel abschließen. |

Pausiere vor dem Speichern, wenn du wegmusst. Beim Schließen eines Tabs laufen die Uhren weiter. Kehre im selben Browser zurück. Sechs Sekunden nach dem Ergebnis folgt die nächste Runde oder die Abschlusstabelle. Fehlen Rätsel, kann das Spiel früher enden.

- Beim Radspiel geht der Zug einer getrennten Person nach 30 Sekunden weiter, sofern eine andere aktive Person verbunden ist.
- Bei **Aufdecken und raten** beginnt jeder Durchgang nach drei Sekunden. Das erste verdeckte Feld öffnet sich, sofern mindestens ein weiteres verdeckt bleibt. Jede Person hat 20 Sekunden.
- **Blitz** zeigt die Felder dreimal. **Stufenblitz** folgt den eingestellten Stufen. Nach jeder Anzeige bleiben 15 Sekunden zum Absenden. Mit dem letzten Zeitfenster endet die Runde.
- Das **Zeitspiel** beginnt nach drei Sekunden. Plane pro Person eine Runde.

## Spielplan vorbereiten

Wähle Sprachen und Stufen. Sieh dir eine der sechs Vorlagen an oder stelle 1 bis 50 Zeilen zusammen, indem du jeweils die aktuellen Rundeneinstellungen hinzufügst. Du kannst Sprachen und Schwierigkeitsstufen auf alle Zeilen anwenden, einzelne Zeilen laden, bearbeiten und ersetzen. Der Pfeil nach oben ändert die Reihenfolge. Fehlt eine Quelle, ersetze die Zeile durch gültige Einstellungen. Prüfe den Vorrat erneut, besonders bei überlappenden Kategorien.

Kombiniere zum Beispiel eine klassische Runde auf Italienisch, eine Blitzrunde auf Englisch und ein zweisprachiges Zeitspiel. Die Spielleitung lädt und startet jede Zeile einzeln. Im Automatikbetrieb wählst du den ganzen Plan. Die Vorschau bestimmt die Reihenfolge auch ohne Speichern. Zeitspiele in den Vorlagen brauchen drei unterschiedliche Rätsel.

Gib dem Plan vor dem Verlassen einen Namen und speichere ihn. Er bleibt bei einem Wechsel der Spielleitung und in verknüpften Spielen erhalten. Zum Übertragen exportierst du die JSON-Datei, öffnest sie in der neuen Lobby, prüfst und speicherst sie. Ältere lokale Listen kannst du im ursprünglichen Browser wiederherstellen. Alte Beispielvorlagen verwenden italienische Stufen. Ein Plan speichert Verweise. Auf dem Zielserver müssen die passenden Inhalte vorhanden sein.

## Sechs Spielarten mit Spielleitung

### Klassisch

Drehe, solange noch Konsonanten übrig sind. Bei einem Geldbetrag oder Jackpot wählst und bestätigst du genau einen Konsonanten. Jeder Treffer bringt den angezeigten Betrag und du bleibst am Zug. Ein fehlender oder bereits gespielter Konsonant verbraucht den Dreh, bringt null und beendet den Zug. Bereits gespielte Konsonanten bleiben wählbar.

Ein Vokal kostet anfangs 500 €. Die Spielleitung kann 0 bis 100.000 € einstellen. Du brauchst genug Rundenguthaben oder einen Gratisvokal. Auch bei einem Fehlversuch zahlst du. Bei einem Treffer bleibst du ohne Gewinn am Zug, sonst ist die nächste Person dran. Benutzte Vokale kannst du nicht erneut kaufen. Auch nach dem letzten Feld musst du die Lösung nennen. Eine falsche Antwort beendet den Zug. Nur wer löst, übernimmt sein Rundenguthaben in die Gesamtwertung.

### Verdeckte Buchstaben

Nur die Spielleitung sieht die Liste der gespielten Buchstaben. Es gelten die klassischen Regeln. Standardmäßig kostet ein wiederholter Konsonant den Dreh und ein wiederholter Vokal seinen Preis oder einen Gratisvokal. Beides beendet den Zug. Bei aktivierter Warnung wählst du ohne Kosten erneut und behältst einen ausstehenden Dreh.

### Aufdecken und raten

Vor jedem Durchgang kann die Spielleitung alle Vorkommen eines Buchstabens, ein nummeriertes Feld oder einen zufälligen Buchstaben aufdecken. Stelle 3 bis 300 Sekunden pro Person ein (Standard 20) und starte den Durchgang. Wer beginnt, wechselt jedes Mal. Die Meldung zum Lösen hält die Uhr an. Nach Fehler, Abgabe oder Zeitablauf erhält die nächste Person die volle Zeit. Die Spielleitung darf direkt entscheiden oder den Durchgang vorzeitig beenden. Bereite den nächsten manuell vor und starte ihn. Nur die richtige Lösung bringt den Festpreis, anfangs 1.000 €.

### Blitz

Die Spielleitung zeigt beliebig oft dieselben zufälligen Felder kurz an. Wähle 1 bis 20 Felder für 1 bis 15 Sekunden, anfangs fünf für drei Sekunden. Ein Buchstabe bleibt immer verdeckt. Alle aktiven Personen können sich schon vor dem ersten Blitz melden. Die erste akzeptierte Meldung blendet die Felder aus und sichert das Antwortrecht. Wer falsch liegt, wartet bis zum nächsten Blitz. Der Festpreis beträgt anfangs 1.000 €.

### Stufenblitz

Lege 1 bis 6 Stufen mit zusätzlichen Feldern und gleichbleibenden oder sinkenden Preisen fest. Standardmäßig kommen 3, 2 und 1 Feld für 5.000 €, 3.000 € und 1.500 € hinzu. Jeder kurze Blitz enthält die bisherigen Felder. Die Spielleitung startet jede Stufe einmal. Vor der ersten bringt eine Lösung 0 €. Nach der letzten bleibt deren Preis gültig. Nach einem Fehler musst du bis zur nächsten Stufe warten. Beende die Runde, wenn niemand mehr antworten kann.

### Zeitspiel

Eine Person hat 30 bis 600 Sekunden für 1 bis 20 Rätsel, anfangs 90 Sekunden für fünf. Vor dem Start kannst du die Person wechseln. Erst beim Start sehen Tafel und Smartphones das erste Rätsel. Alle 2 bis 30 Sekunden (Standard fünf) öffnet sich ein zufälliges Feld. Eines bleibt verdeckt. Eine Meldung zum Lösen stoppt Uhr und Aufdecken bis zur Entscheidung.

Eine richtige Antwort bringt sofort den Preis (anfangs 1.000 €), fügt den Zeitbonus hinzu (anfangs null) und führt zum nächsten Rätsel. Eine falsche kostet standardmäßig fünf Sekunden beim selben Rätsel. Überspringen kostet, wenn erlaubt, ebenfalls zunächst fünf Sekunden. Das Rätsel zählt mit und kehrt nicht zurück. Jede Zeitänderung lässt sich auf 0 bis 60 Sekunden einstellen. Die Runde endet bei Zeitablauf, am Limit, bei leerem Vorrat, bei Deaktivierung der spielenden Person oder bei Abbruch. Gewinne bleiben erhalten. Ungelöste Rätsel bleiben geheim. Ein Abbruch vor dem Start gibt das reservierte Rätsel frei.

## Rad und Boni

Das Standardrad hat 24 Felder einschließlich eines Jackpots von 2.000 €. Es gibt auch eine Variante mit acht Feldern. Ein Bankrott löscht das Rundenguthaben, ein Totalbankrott zusätzlich das Gesamtguthaben. Beide beenden den Zug, ebenso wie das Feld für Zugverlust.

Jedes aktive Bonusfeld vergibt seinen Bonus einmal pro Runde. Du bleibst am Zug. Deaktivierte oder verbrauchte Felder bleiben sichtbar, können aber nicht gezogen werden. In der nächsten Runde stehen die aktivierten Felder wieder bereit. Gewonnene Boni behältst du auch dann, wenn ihr Feld nicht mehr angeboten wird.

- **Schutzschild** schützt automatisch bei beiden Arten von Bankrott. Du verbrauchst einen Schild und gibst den Zug ab.
- **Joker** öffnet ein nummeriertes verdecktes Feld deiner Wahl. Bestätige am Handy oder lass die Spielleitung die Nummer bestätigen. Alle passenden Buchstaben erscheinen und zählen als gespielt. Du bleibst ohne Kosten oder Gewinn am Zug. Brich vor der Bestätigung ab, um den Joker zu behalten.
- **Gratisvokal** ersetzt die Zahlung auch bei einem Fehlversuch.
- **Verdoppler** wird vor dem Drehen aktiviert. Er verdoppelt den nächsten Treffer auf einem Geldfeld oder Jackpot. Sobald er an einen Geldbetrag gebunden ist, verbrauchst du ihn auch bei Fehlschlag, verlorenem oder verworfenem Dreh. Bei einem Bonus bleibt er aktiv. Bei Bankrott oder Zugverlust vor der Bindung behältst du ihn ungenutzt.

## Spiel leiten

Die Spielleitung kann die private Lösung ausblenden, die Tafelvorschau prüfen und Hinweise verwalten. Aktiviere die Hinweise und wähle manuell, zufällig oder der Reihe nach. Der Reihe nach erscheint der erste aktive ungenutzte Hinweis. Blende ihn aus oder bestätige eine erneute Verwendung. Bei einem neuen Rätsel wird die Auswahl zurückgesetzt.

Schließe vor einer gemeinsamen Pause die Wahl eines Konsonanten, eine Jokerauswahl, eine Entscheidung oder einen Blitz ab. Du kannst Personen umbenennen, vorübergehend deaktivieren, reaktivieren oder endgültig ausschließen. Korrigiere Runden- und Gesamtguthaben getrennt. Rückgängig machen lassen sich nur bestimmte letzte Korrekturen, Einstellungen und Zugwechsel in Radspielen.

- Öffne für Nachzügler zwischen den Runden den Zugang erneut. Sie kommen ohne Punkte und Boni ans Ende der Reihenfolge.
- Öffne für einen Gerätewechsel dieselbe Rolle auf dem neuen Gerät und fordere mit dem Spielcode einen Übertragungscode an. Prüfe am bisherigen Gerät der Spielleitung die Identität, wähle die genaue Rolle und genehmige den Wechsel. Schließe ihn binnen zwei Minuten am neuen Gerät ab. Die alte Sitzung verliert den Zugriff.
- Funktioniert der QR-Code nicht, prüfe die Netzwerkadresse, die Firewall und die Geräteisolierung im Gast-WLAN. Nur der Server kann sich selbst unter `localhost` erreichen. Kehre im selben Browser zurück und behalte die Cookies. Ist niemand am Zug, reaktiviere jemanden und weise den Zug auf Aufforderung zu.
- Ein Ende ohne richtige Antwort deckt nichts auf. Prüfe zwischen den Runden die Gesamtstände und bestätige die Abschlusstabelle. Bei Gleichstand teilen sich die Beteiligten den Rang (1, 1, 3). Deaktivierte behalten ihren Platz, Ausgeschiedene erscheinen getrennt. Lade Berechtigte zur Revanche ein oder starte ein offenes Spiel mit neuem Code. Die Revanche setzt Punkte und Boni zurück. Die Spielleitung kann die letzten 50 abgeschlossenen Spiele der Serie ansehen.

## Inhalte verwalten und Server beenden

Öffne `/contenuti` am Serverrechner. Wenn du im Datenordner in `config.env` die Variable `SCATTAFRASE_EDITOR_PASSWORD` setzt, starte den Server neu. Dann braucht jedes Gerät eine eigene Anmeldung im Editor. Halte die Lösungen vor Mitspielenden geheim.

1. Wähle Sprache und Stufe. Gib eine Lösung (bis 200 Zeichen, vier Zeilen mit je 20 Feldern ohne Worttrennung), mindestens ein Schlagwort und bis zu zehn zunehmend hilfreiche Hinweise ein. Deaktivierte Rätsel werden nicht gezogen. Beim Verschieben bleibt die ID erhalten.
2. Erstelle oder bearbeite Räder mit bis zu 64 Feldern. Das Standardrad und das letzte verwendbare Rad sind geschützt.
3. Exportiere zuerst deine Bibliothek. Prüfe die Vorschau eines versionierten Pakets, einer Rätseldatei oder eines Rads. Gib bei einer Rätseldatei Zielsprache und Stufe an. Korrigiere fehlerhafte Einträge und rufe die Vorschau erneut auf. Behalte vorhandene Einträge, um eigene Änderungen zu schützen. Prüfe Konflikte vor dem Ersetzen. Bestätige zum Speichern. Das laufende Rätsel bleibt unverändert. Spätere Ziehungen können die Änderungen nutzen.
4. Der Editor behält die letzten 20 Inhaltssicherungen. Vor einer Wiederherstellung sichert er die aktuelle Bibliothek. Verwende für Spiele und Punktestände eine vollständige Datensicherung und stoppe den Server vor der Wiederherstellung.

Die Datei `scattafrase-content.json` enthält Rätsel, Hinweise und Räder. Spiele und Passwörter bleiben außen vor. Die Importstrategie gilt für alle Konflikte in der Datei. Beim Löschen musst du bestätigen. Die ID wird gesperrt. Deaktiviere das Rätsel, wenn du es später wiederverwenden möchtest.

Beende den Server mit Strg+C im Terminal. Informationen zu Diensten und Wiederherstellung stehen im [Betriebshandbuch](OPERATIONS.md).

## Fehlerbehebung

| Problem | Was zu prüfen ist |
|---|---|
| Ein Smartphone öffnet die Join-Seite oder den QR-Code nicht | Das Smartphone muss im **selben WLAN** wie der Server sein (nicht im Mobilfunknetz, nicht in einem Gastnetz, das Geräte isoliert). Öffnen Sie die beim Start ausgegebene **Join**-Adresse von Hand und geben Sie den Spielcode ein. |
| Das Board verbindet sich nicht | Prüfen Sie den 6-stelligen Code über dem QR-Code im Host-Panel. „Spiel nicht gefunden“ bedeutet einen falschen Code. Auch der Fernseher muss die Serveradresse erreichen. |
| „Server nicht erreichbar“ oder „Verbindung verloren: Neuverbindung …“ | Der Server wurde beendet oder das Gerät hat das Netzwerk verlassen. Starten Sie das Spiel auf dem Server neu; die Seiten verbinden sich selbst wieder. |
| Ein Spieler hat die Seite neu geladen oder das Smartphone gewechselt | Neu laden im selben Browser führt mit demselben Punktestand zurück ins Spiel. Auf einem neuen Smartphone nutzen Sie **Auf diesem Gerät fortsetzen** und bitten die Spielleitung, den Platz zu übertragen. |
| Der Editor meldet, er sei nur vom Spielrechner aus verfügbar | Ohne Passwort öffnet sich der Editor nur auf dem Server unter `http://localhost:3000/contenuti`. Für andere Geräte legen Sie das Editor-Passwort fest. |
| Kein Ton | Aktivieren Sie die Effekte auf dem Board und prüfen Sie die Lautstärke von Board und Fernseher. Blockiert der Browser den Ton, können Sie trotzdem weiterspielen. |
| „Mit den aktuellen Filtern ist kein neuer Satz verfügbar“ | Die Sätze dieser Gruppe sind in diesem Spiel aufgebraucht: Filter erweitern, Wiederholungen erlauben oder Sätze unter Inhalte hinzufügen. |

Zu Installation, Start, belegtem Port und Datenordner siehe [INSTALL.md](INSTALL.md). Zu Sicherung, Wiederherstellung und Updates siehe [OPERATIONS.md](OPERATIONS.md).

## Glossar

**Spielleitung (Host)**: wer das Spiel leitet; sieht die Lösung und bewertet Antworten. **Board**: die schreibgeschützte Anzeige auf dem Fernseher. **Spieler (Player)**: wer vom eigenen Smartphone aus spielt. **Server**: der Computer oder Raspberry Pi, auf dem ScattaFrase läuft. **Lobby**: die Phase vor dem Start, in der Spieler beitreten. **Spielcode**: die 6 Zeichen, die mit dem QR-Code angezeigt werden. **Runde**: ein Satz in einem Modus. **Datenordner**: der Serverordner mit Spielen, Inhalten, Einstellungen und Sicherungen.

## Wie viele Spielende?

ScattaFrase begrenzt die Zahl der Spielenden nicht. Getestet wurden 2 bis 32 Spielende auf demselben Computer (sowie ein durchgehendes 30-Minuten-Spiel mit 16 Spielenden ohne Verluste oder Verlangsamung): der Server kommt problemlos zurecht.

Die praktische Grenze ist die Tafel: auf einem Full-HD-Fernseher bleiben Namen bis **16 Spielende** lesbar (empfohlen); von 17 bis 20 werden Namen gekürzt, darüber ist die Tafel nicht mehr lesbar (auf 4K-Bildschirmen etwa 20).

Für den Beitritt gilt ein Limit pro Netzwerkadresse: 40 auf einmal, danach 1 pro Sekunde. Telefone hinter demselben Router oder Repeater zählen als eine Adresse, eine große Gruppe muss daher einige Sekunden warten. Die Tests liefen auf dem Computer selbst, nicht mit echten Telefonen im WLAN: ein schwaches oder überfülltes Netz kann Telefone ausbremsen, auch wenn der Server frei ist.
