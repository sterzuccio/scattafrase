# Changelog

Tutte le modifiche rilevanti di ScattaFrase. Il formato segue le sezioni per versione; la versione dell'applicazione ha un'unica sorgente in `package.json` ed è esposta anche da `/api/health`.

## [2.0.0-rc.2]

Seconda release candidate. Corregge l'installazione su Windows e i difetti emersi dalla qualificazione della 2.0.0-rc.1.

### Correzioni

- **Windows**: `install.cmd` e `install.ps1` non terminano più con errore al controllo di salute finale (il lock lasciato dal server temporaneo veniva considerato un errore). Non serve più `--no-check`.
- L'avvio mostra gli indirizzi solo dopo che il server è pronto; un rifiuto (lock, porta occupata, directory dati) mostra solo l'errore. Con `HOST=127.0.0.1` non compaiono indirizzi di rete locale e il QR dell'Host non punta a un indirizzo non raggiungibile.
- Messaggi di ripristino e verifica dei backup in italiano con i dettagli tecnici; pulizia sicura dei residui di un ripristino interrotto; la conservazione dei backup è per tipo (10 manuali e 10 pre-ripristino): i backup manuali non cancellano più le copie di sicurezza pre-ripristino.
- Editor: errore specifico per importazioni troppo grandi (413, limite indicato) e messaggio di attesa con il tempo reale (`Retry-After`) quando si superano i tentativi.
- Interfaccia: il nome della lingua delle frasi ha maiuscole coerenti in ogni browser; il marchio e la lobby dell'Host non escono dallo schermo a larghezze molto ridotte (195 px).
- Pacchetto: il `package.json` distribuito non contiene più script che puntano a file non inclusi; la build del server usa il target Node 24 (nessun avviso BigInt); l'installatore su Windows non usa più una shell per npm.

### Qualità

- Test E2E eseguibili sul pacchetto installato (`E2E_TARGET=package`), copertura completa delle sei modalità (acquisto vocale in Lettere nascoste, partite automatiche fino al podio, resilienza), matrice dei test generata automaticamente.

## [2.0.0-rc.1]

Primo candidato per la distribuzione pubblica dei sorgenti di ScattaFrase.

### Gioco

- Sei modalità di gioco: Classic, Lettere nascoste, Scopri e indovina, Flash, Flash Progressive e A tempo.
- Partite con presentatore o senza presentatore (giudizio delle risposte da parte del server).
- Gioco in rete locale senza account e senza Internet durante la partita: Board per la TV, Host per la conduzione, giocatori dal browser dello smartphone con QR o codice.
- Stato del gioco deciso dal server; sessioni persistenti che sopravvivono a ricaricamenti e riavvii del server.
- Scalette di manche, rivincita, storico delle ultime partite, effetti sonori sintetizzati disponibili offline.

### Lingue e contenuti

- Interfaccia e documentazione in cinque lingue: italiano, inglese, francese, spagnolo, tedesco. La lingua dello schermo è indipendente da quella delle frasi.
- Catalogo italiano incluso: 3.000 frasi, 12.000 suggerimenti (quattro per frase), 30 categorie, tre livelli di difficoltà.
- Editor **Contenuti** per frasi, suggerimenti e ruote, con import ed export, backup automatici e ripristino.

### Installazione e gestione

- Installazione da archivio di release o dai sorgenti, con dati in una directory separata dall'applicazione.
- Backup completo dei dati, verifica, ripristino, aggiornamento e rollback; servizio systemd opzionale su Linux.
- Strumenti di packaging con checksum e SBOM (CycloneDX) generato dal lockfile.

### Sicurezza e licenza

- Identità di Host e giocatori decisa dal server con sessioni nel browser; installazione delle dipendenze solo dal lockfile con gli install script bloccati salvo decisione esplicita.
- Licenza PolyForm Noncommercial 1.0.0 (source-available per uso non commerciale).

### Limiti noti

- Raspberry Pi 4/5 fisico, Windows nativo, macOS su Intel e una serata completa con TV e telefoni reali non sono ancora stati validati.
- Il catalogo distribuito è solo italiano. Non sono disponibili installer né immagini Docker.
