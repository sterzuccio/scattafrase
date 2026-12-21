# Gestione di un'installazione di ScattaFrase

**Italiano** · [English](en/OPERATIONS.md) · [Français](fr/OPERATIONS.md) · [Español](es/OPERATIONS.md) · [Deutsch](de/OPERATIONS.md)

Operazioni su un'installazione da pacchetto di release (vedi [`INSTALL.md`](INSTALL.md)). Tutti i comandi si danno dalla cartella dell'applicazione, per esempio `~/scattafrase/scattafrase-2.0.0-rc.2`. Per l'uso del gioco (partite, modalità, Contenuti) vedi [`USER_GUIDE.md`](USER_GUIDE.md).

Se la directory dati non è quella predefinita, aggiungere `--data-dir <percorso>` a ogni comando (con `npm run`, dopo `--`: `npm run backup -- --data-dir <percorso>`), oppure impostare `SCATTAFRASE_DATA_DIR`.

## 1. Avvio, arresto, stato

| Operazione | Comando |
|---|---|
| Avvio in primo piano | `./bootstrap/start.sh` (Windows: `bootstrap\start.cmd`) |
| Arresto | **Ctrl+C** nel terminale del server, oppure SIGTERM al processo |
| Stato e salute | `npm run check` |

`npm run check` interroga il server in esecuzione (`/api/health`, sulla porta e sull'indirizzo che il server ha registrato all'avvio) e controlla versione, schema e database. Se nessun server è in esecuzione, ne avvia uno temporaneo su `127.0.0.1`, lo verifica e lo ferma.

L'arresto con Ctrl+C o SIGTERM è ordinato: il server chiude il database (il file `-wal` viene riassorbito) e libera la directory dati.

Un solo server per directory dati: mentre il server gira, la directory contiene il file `.server.lock` e un secondo avvio, un'installazione o un ripristino sulla stessa directory vengono rifiutati. Dopo un arresto improvviso (crash, mancanza di corrente) il file resta, ma viene riconosciuto e sostituito al successivo avvio. Se il rifiuto persiste e si è sicuri che nessun server ScattaFrase sia in esecuzione (per esempio perché il nome del computer è cambiato), verificare anche che non siano attivi installazione, migrazione o ripristino prima di rimuovere manualmente il lock. Il ramo post-1.0 usa una directory temporanea `.server.lock.reclaim` per serializzare il recupero. Se un arresto la lascia sul disco, solo dopo questi controlli a server fermo rimuoverla con `rmdir .server.lock.reclaim` dalla directory dati. Se non è vuota, fermarsi e verificare il contenuto.

I log vanno sul terminale (o nel journal con systemd). Livello con `SCATTAFRASE_LOG_LEVEL` in `config.env`. I log non contengono segreti né le soluzioni delle frasi.

## 2. Backup completo dei dati

```bash
npm run backup
```

Crea in `<directory dati>/backups/data/` un archivio `scattafrase-data-<id>-<motivo>.tar.gz` (motivo `manual`, `pre-migration` o `pre-restore`; l'id inizia con data e ora UTC) e il suo `.sha256`. Contiene:

- una copia consistente del database, incluse le scalette Host salvate dallo schema 11 (presa con una sola transazione di lettura, anche a server avviato, e verificata con `PRAGMA integrity_check`);
- tutti i contenuti gestiti: frasi, ruote, partite, preset, metadati dell'editor e backup dell'editor;
- un manifest con versione dell'applicazione, versione dello schema e SHA-256 di ogni file.

**Non** contiene `config.env` (segreti), il lock del server, file temporanei o altri backup dei dati. Ogni archivio viene riletto e verificato prima di essere dichiarato creato.

Il backup si può fare anche a gioco avviato. Se in quel momento l'editor **Contenuti** sta salvando, il backup riprova; se un salvataggio dell'editor è rimasto in sospeso, chiede di riavviare il server.

| Operazione | Comando |
|---|---|
| Elenco dei backup | `npm run backup:list` |
| Verifica completa di un backup | `npm run backup:verify -- <id o file .tar.gz>` |

Backup automatici:

- prima di ogni **migrazione** del database (installazione, aggiornamento, avvio con una versione più recente); se questo backup non riesce, la migrazione non parte. Se l'avvio fallisce e viene ripetuto sugli stessi dati, il backup già fatto viene riusato;
- prima di ogni **ripristino**, con lo stato che viene sostituito.

Conservazione:

- per ogni tipo, `manual` e `pre-restore` **separatamente**, restano gli ultimi **10** (i più vecchi *dello stesso tipo* vengono cancellati; mai l'archivio appena creato, quello che si sta ripristinando né il `pre-restore` indicato da un ripristino interrotto). Dieci backup `manual` non cancellano quindi mai i `pre-restore`, e un tipo con meno di 10 archivi non perde nulla; i vecchi archivi vengono potati con questa stessa regola solo quando si crea un nuovo archivio dello stesso tipo;
- i backup `pre-migration` non vengono **mai** cancellati automaticamente, perché servono a tornare alla versione precedente: dopo un aggiornamento riuscito e verificato, quelli vecchi si possono copiare altrove e cancellare a mano (archivio e `.sha256`).

Copiare i backup importanti fuori dal computer, **sempre insieme al loro `.sha256`**. I backup contengono i contenuti e lo storico delle partite: conservarli con cura.

## 3. Ripristino (a server fermo)

1. Fermare il server (Ctrl+C, oppure `sudo systemctl stop scattafrase`).
2. Controllare il backup senza modificare nulla:

   ```bash
   npm run restore -- <id o file .tar.gz>
   ```

3. Ripristinare:

   ```bash
   npm run restore -- <id o file .tar.gz> --yes
   ```

4. Avviare il server.

Il ripristino:

- è rifiutato se un server sta usando la directory dati e, per tutta la sua durata, impedisce a un server di partire sulla stessa directory;
- prima di toccare qualcosa verifica checksum, archivio (nessun percorso esterno, nessun collegamento simbolico), manifest, impronte dei file, integrità del database e compatibilità dello schema;
- è rifiutato se nelle cartelle dei contenuti (`phrases/`, `wheels/`, `games/`, `presets/`, `backups/content/`) ci sono file che non sono contenuti di ScattaFrase: il messaggio li elenca, vanno spostati fuori dalla directory dati;
- rifiuta i backup di una versione dello schema **più recente** di quella dell'applicazione (usare la stessa versione dell'applicazione o una più recente); un backup **più vecchio** viene migrato al successivo avvio, con un nuovo backup automatico;
- salva lo stato corrente in un backup `pre-restore` e lo indica a fine operazione;
- sostituisce solo database e contenuti gestiti; **non** tocca mai `config.env`. Tra i backup dei dati aggiunge solo il `pre-restore` (che può far uscire dalla conservazione il `pre-restore` più vecchio, mai un `manual`, quello ripristinato o un `pre-migration`).

Su un computer nuovo: installare (`./bootstrap/install.sh`), copiare archivio e `.sha256` in qualunque cartella, ripristinare indicando il percorso del file, avviare.

### Se il ripristino non riesce

Il ripristino non è un'unica operazione atomica: sposta più file uno dopo l'altro, annulla gli spostamenti a qualunque errore e segna l'operazione in corso con il file `.restore-in-progress` nella directory dati. Finché quel file esiste, il server **non parte** e lo dice («interrupted data restore», con il nome del backup `pre-restore` che contiene lo stato di prima); anche `npm run backup`, `npm run db:migrate` e l'installazione si rifiutano, per non salvare o migrare uno stato a metà.

- Messaggio **«annullato (rolled back): i dati sono invariati»**: la directory dati è com'era prima. Correggere la causa (spazio, permessi) e ripetere.
- Messaggio **«non annullato del tutto (could not be fully rolled back)»**, oppure il server che non parte per un ripristino interrotto (per esempio dopo una mancanza di corrente): con il server fermo, ripetere il ripristino. Si può ripristinare lo stesso backup oppure il backup `pre-restore` **citato nel messaggio**, che contiene lo stato di prima del ripristino interrotto (il nuovo ripristino non ne crea un altro dallo stato a metà: conserva quello). Un ripristino riuscito toglie `.restore-in-progress` e il server riparte.
- Dopo un ripristino **riuscito**, i residui di un'interruzione precedente (cartelle `.restore-previous-<codice>` e `.restore-staging-<codice>`, file `.restore-<codice>.sqlite` e `.restore-previous-<codice>.sqlite` con eventuali `-wal`/`-shm`, dove `<codice>` è di 12 cifre esadecimali) vengono **rimossi automaticamente** e ogni rimozione è scritta nell'output («Pulizia ripristino: rimosso …»). Si toccano solo nomi esattamente di questa forma, mai file con altri nomi; finché il ripristino non è completato (marcatore presente, archivio rifiutato, server avviato) non si cancella nulla. Se il backup `pre-restore` dell'interruzione non è verificabile, le cartelle `.restore-previous-*` restano (sono l'unica copia dello stato di prima) e l'output lo segnala: copiarle altrove prima di cancellarle a mano.

## 4. Aggiornamento

La directory dati resta; si sostituisce solo l'applicazione.

1. (Consigliato) `npm run backup` dalla versione in uso, e copia dell'archivio fuori dal computer. Dopo l'installazione conviene copiare fuori dal computer anche il nuovo backup `pre-migration`.
2. Fermare il server (Ctrl+C, oppure `sudo systemctl stop scattafrase`).
3. Estrarre la nuova versione **accanto** alla precedente, senza cancellarla:

   ```bash
   tar -xzf scattafrase-<nuova>.tar.gz -C ~/scattafrase
   cd ~/scattafrase/scattafrase-<nuova>
   ```

4. Installare con la **stessa directory dati**: `./bootstrap/install.sh` (con `--data-dir` se non è quella predefinita). Se il database va migrato, l'installazione crea prima il backup completo `pre-migration`, poi migra e verifica la salute del server.
5. Avviare la nuova versione (`./bootstrap/start.sh`) e controllare con `npm run check`.
6. Con il servizio systemd: rigenerare e reinstallare l'unità dalla nuova cartella (sezione 6).

`config.env` e i dati non vengono mai sovrascritti. Le migrazioni del database vanno solo in avanti: tornare indietro significa usare la versione precedente con il backup fatto prima della migrazione.

### Da 2.0.0-rc.1 a 2.0.0-rc.2

Lo schema del database non cambia (12): l'aggiornamento non applica migrazioni e quindi non crea un backup `pre-migration`. Segui la procedura qui sopra; l'installazione conferma «nessuna migrazione da applicare» e lascia intatti `config.env`, sessioni, partite, frasi e ruote proprie. Su Windows la rc.2 non richiede più `--no-check`. Per tornare alla rc.1 avvia la rc.1 dalla sua cartella con la stessa directory dati (possibile perché lo schema è lo stesso; le modifiche fatte con la rc.2 restano), oppure ripristina il backup fatto prima dell'aggiornamento con `npm run restore -- <backup> --yes` dalla cartella della rc.1. Non è previsto né promesso alcun downgrade del database: il ritorno sicuro è sempre il ripristino di un backup.

## 5. Rollback a una versione precedente

1. Fermare il server della nuova versione.
2. Dalla cartella della **nuova** versione, trovare il backup `pre-migration` di questo aggiornamento, quello con lo **schema della versione precedente** (colonna `schema`; se l'avvio è fallito più volte possono essercene due, uno per schema):

   ```bash
   npm run backup:list
   ```

3. Ripristinarlo, sempre dalla cartella della **nuova** versione (conosce sia il formato vecchio sia quello nuovo):

   ```bash
   npm run restore -- <id del backup pre-migration> --yes
   ```

4. Avviare la versione **precedente** dalla sua cartella, con la stessa directory dati: `./bootstrap/start.sh`, poi `npm run check`.
5. Con il servizio systemd: rigenerare l'unità dalla cartella della versione precedente.

Le modifiche fatte con la nuova versione dopo l'aggiornamento non sono nel backup `pre-migration`: restano nel backup `pre-restore` creato al punto 3, che però si può ripristinare solo con la versione nuova.

## 6. Avvio automatico con systemd (opzionale, Linux e Raspberry Pi OS)

Gli script **non** installano, abilitano o avviano mai servizi: ogni passo è un comando dell'operatore. L'avvio in primo piano resta sempre possibile (con il servizio fermo).

1. Installare prima normalmente (sezione 4 di `INSTALL.md`): il servizio avvia la build già presente.
2. Generare l'unità dalla cartella dell'applicazione, per l'utente normale (non root) che possiede la directory dati:

   ```bash
   node bootstrap/scripts/scattafrase.mjs service > scattafrase.service
   ```

   Opzioni: `--user <utente>`, `--data-dir <percorso>`. L'unità usa il percorso assoluto del Node.js con cui si dà il comando.
3. Leggere il file. Non contiene segreti: li carica da `config.env` con `EnvironmentFile=`. Imposta `SCATTAFRASE_DATA_DIR`, utente non privilegiato, `NoNewPrivileges`, `ProtectSystem=strict` con scrittura consentita solo alla directory dati, arresto con SIGTERM (`TimeoutStopSec=20`), riavvio solo in caso di errore.
4. Installare, abilitare, avviare:

   ```bash
   sudo install -m 0644 scattafrase.service /etc/systemd/system/scattafrase.service
   sudo systemctl daemon-reload
   sudo systemctl enable scattafrase      # avvio all'accensione
   sudo systemctl start scattafrase
   ```

| Operazione | Comando |
|---|---|
| Stato | `systemctl status scattafrase` e `npm run check` |
| Log | `journalctl -u scattafrase -f` |
| Arresto | `sudo systemctl stop scattafrase` |
| Disattivare l'avvio all'accensione | `sudo systemctl disable scattafrase` |
| Rimozione | `sudo systemctl disable --now scattafrase`, poi `sudo rm /etc/systemd/system/scattafrase.service` e `sudo systemctl daemon-reload` |

Prima di un ripristino o di un aggiornamento fermare il servizio. Dopo un aggiornamento, un cambio della directory dati o di Node.js, rigenerare e reinstallare l'unità.

Se il server continua a fallire all'avvio (per esempio per un errore di migrazione), systemd smette di riprovare dopo 5 tentativi in 10 minuti (`StartLimitBurst=5`, `StartLimitIntervalSec=600`): `systemctl status scattafrase` e `journalctl -u scattafrase` mostrano il motivo; dopo la correzione, `sudo systemctl reset-failed scattafrase` e `sudo systemctl start scattafrase`. Il servizio legge `config.env` come l'avvio in primo piano: per questo i valori non possono contenere virgolette, spazi, `#` o `\` (`INSTALL.md`, sezione 5).

## 7. Board a schermo intero sull'HDMI del Raspberry Pi

Il gioco non installa né configura desktop, browser o login automatico: questa sezione descrive solo come usare ciò che c'è già su Raspberry Pi OS con desktop.

1. Avviare il server (in primo piano o con il servizio systemd).
2. Dal telefono dell'Host creare la partita e leggere il codice.
3. Sul desktop del Pi aprire il browser preinstallato su `http://localhost:3000/board`, inserire il codice (oppure aprire direttamente `http://localhost:3000/board?code=CODICE`).
4. Schermo intero: **F11**. Per uscire: di nuovo **F11** (oppure chiudere la finestra con **Ctrl+W** o **Alt+F4**).
5. Per evitare che lo schermo si spenga durante la partita: impostazioni di Raspberry Pi OS → Display → disattivare lo spegnimento dello schermo (screen blanking).

Il servizio systemd avvia solo il server, non il browser: dopo l'accensione, l'operatore entra nel desktop e apre il Board come sopra. Il Board è in sola lettura: si può chiudere e riaprire in qualunque momento senza effetti sulla partita.

## 8. Spostare la directory dati

1. Fermare il server.
2. Spostare l'intera cartella (con `config.env` e `backups/`).
3. Usare il nuovo percorso con `--data-dir` (o `SCATTAFRASE_DATA_DIR`) per tutti i comandi; rigenerare l'unità systemd.

## 9. Sicurezza

- Il gioco è pensato per una **rete locale fidata**: non esporlo su Internet, non configurare l'inoltro delle porte sul router e non usare tunnel o servizi di accesso remoto.
- `config.env` è leggibile solo dal proprio utente: non condividerlo e non metterlo nei backup copiati altrove.
- La password dell'editor (`SCATTAFRASE_EDITOR_PASSWORD`) serve se l'editor deve aprirsi dalla LAN; senza password si apre solo dal computer del gioco.
- **Proxy inverso**: senza password dell'editor evita un proxy locale, perché le richieste sembrerebbero arrivare dal computer del server; se ne usi uno, imposta prima la password.
- **Backup**: i backup contengono dati di gioco e contenuti: non pubblicarli e non allegarli a segnalazioni.

### Se compaiono solo indirizzi locali

Se il sistema operativo impedisce di elencare le interfacce di rete, l’avvio può comunque mostrare gli indirizzi locali. Aprili sul computer che ospita il gioco. Per collegare i telefoni verifica la rete, gli indirizzi e la configurazione di SCATTAFRASE_PUBLIC_URL descritta nella guida di installazione. Un indirizzo di loopback sul telefono punta al telefono stesso.

## Catalogo italiano V4

La 2.0.0-rc.2 distribuisce tre file in `examples/phrases/it`. L’archivio personale in data ha precedenza. Anche un archivio gestito e svuotato intenzionalmente può restare vuoto. Aggiornare i sorgenti non aggiorna automaticamente le frasi personali. Dopo il backup puoi anche importare i singoli file JSON per livello. Controlla ogni anteprima e mantieni le frasi personalizzate.

A server fermo conserva una copia completa dei dati e prova su una copia separata. Esporta da Contenuti. Dal checkout di sviluppo con dipendenze installate esegui `npm run content:bundle` e porta `dist/content/scattafrase-content.it.json` in Import/Export. Usa l’anteprima: su un'installazione vuota il catalogo integra 3.000 frasi, su un archivio con frasi proprie compaiono i conflitti con gli ID del catalogo. Mantieni i record esistenti in presenza di modifiche locali. Sostituisci solo se tutti i conflitti sono stati verificati. Non forzare gli ID ritirati. Dopo il riavvio confronta export, ruote, note e ordine degli indizi. Il bundle contiene solo frasi. Un file di import può pesare al massimo **4 MB** (il catalogo completo, circa 2,6 MB, rientra): oltre, l'editor risponde «File troppo grande: il limite per un import è 4 MB» (HTTP 413, codice `IMPORT_TOO_LARGE`); le altre richieste dell'editor hanno un limite di 64 KB (`PAYLOAD_TOO_LARGE`). Dopo 5 password sbagliate l'editor concede un nuovo tentativo ogni 30 secondi per indirizzo e indica l'attesa reale («riprova tra N secondi», intestazione `Retry-After`).
