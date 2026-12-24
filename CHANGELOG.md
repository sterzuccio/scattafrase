# Changelog

Tutte le modifiche rilevanti di ScattaFrase. Il formato segue le sezioni per versione; la versione dell'applicazione ha un'unica sorgente in `package.json` ed è esposta anche da `/api/health`.

## [2.3.0-rc.1]

Prima candidata della serie 2.3. Prima di aggiornare dalla 2.0.0-rc.2, esegui un backup completo della cartella dati.

### Novità

- Classico include 5.800 frasi in italiano, inglese, spagnolo, francese e tedesco. Si può giocare in più lingue nella stessa partita.
- Junior aggiunge 1.500 frasi italiane per tre fasce di età. Famiglia ne seleziona 1.301 e offre la configurazione Compleanno.
- Personalizzato usa le frasi personali. La scheda Cataloghi permette di disattivare i contenuti ufficiali senza cancellare i dati locali.
- L'editor importa fino a 20.000 soluzioni con anteprima e conferma. Le modifiche puntuali trasferiscono meno dati e lo storico delle partite richiede meno letture.
- Avvio semplificato (sperimentale): app per macOS Apple Silicon (DMG e ZIP), ZIP portatile per Windows x64, tar.gz portatile per Linux x64 e archivi di immagini Docker arm64 e amd64 da caricare in locale, senza registro. Non richiedono Node.js. I pacchetti per macOS e Windows non sono firmati né notarizzati. Guida: `docs/DOWNLOADS.md`.
- Le immagini Docker sono disponibili anche nel GitHub Container Registry: `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` (un solo nome per linux/amd64 e linux/arm64, scelta automatica), più il canale facoltativo `rc` per l'ultima release candidate qualificata. Si scaricano senza account e senza login con il file Compose `docker/compose.ghcr.yaml`; non esiste un tag `latest`. Sono le stesse immagini degli archivi allegati alla release, che restano per l'installazione senza Internet. Guida: `docs/DOCKER.md`.
- L'aggiornamento dalla 2.0.0-rc.2 mantiene lo schema 12 e i dati esistenti; fai prima un backup. Un'importazione fino a 20.000 soluzioni è qualificata con 768 MiB di memoria al server; con meno di circa 700 MiB i file molto grandi non sono garantiti.
- Junior e Famiglia sono per ora solo in italiano. Documentazione aggiornata nelle cinque lingue.

### Correzioni e sicurezza dei dati

- Il blocco della cartella dati è più prudente: un nuovo avvio prende il posto di un server precedente solo se può dimostrare che è terminato. Non bastano il tempo trascorso, l'ora registrata o un riavvio non verificabile. Funziona anche dove i socket locali non sono disponibili. Nei rari casi in cui il blocco resta attivo, `docs/OPERATIONS.md` spiega come verificare e sbloccare a mano.
- Esportazione dell'editor: le esclusioni delle frasi ufficiali e le classificazioni Junior e Famiglia restano dopo esportazione e reimportazione. I file esportati dalle versioni precedenti si importano come prima.
- Importazione dei dati nell'app desktop: cartelle di origine e destinazione sovrapposte sono riconosciute anche con maiuscole diverse, forme Unicode o collegamenti simbolici. Una destinazione non vuota è rifiutata prima della copia e i messaggi d'errore sono distinti. Corretto l'errore `EEXIST` con Node.js 24.24.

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
