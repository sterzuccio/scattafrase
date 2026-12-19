# Changelog

Tutte le modifiche rilevanti di Caccia alla Frase. Il formato segue le sezioni per versione; la versione dell'applicazione ha un'unica sorgente in `package.json` ed è esposta anche da `/api/health`.

## [2.0.0-rc.1]

Primo candidato per la distribuzione pubblica dei sorgenti di Caccia alla Frase.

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
