# Installazione di ScattaFrase

**Italiano** · [English](en/INSTALL.md) · [Français](fr/INSTALL.md) · [Español](es/INSTALL.md) · [Deutsch](de/INSTALL.md)

Questa guida è per chi **usa** il gioco da un pacchetto di release (`scattafrase-<versione>.tar.gz`). Per sviluppare sul codice si usa invece il repository con `npm run setup` e `npm run dev` (vedi `README.md`).

Versione: **2.3.0-rc.1**. Per usare il gioco una volta installato: [`USER_GUIDE.md`](USER_GUIDE.md).

Le operazioni quotidiane (avvio e arresto, backup, ripristino, aggiornamento, rollback, avvio automatico, Board a schermo intero) sono in [`OPERATIONS.md`](OPERATIONS.md).

> Non vuoi installare Node.js? I pacchetti per computer e le immagini Docker non lo richiedono: vedi [DOWNLOADS.md](DOWNLOADS.md) e, per Docker, [DOCKER.md](DOCKER.md) (l'immagine si scarica dal registro senza account).

## 1. Cosa serve

- **Node.js 24 LTS** (24.15 o successiva della linea 24) con **npm 11** in una versione che applica la politica sugli script di installazione (`strict-allow-scripts`; provata la 11.19, quella installata con Node.js 24.21): il controllo iniziale rifiuta le versioni di npm che non la applicano. Le versioni di Node.js 22, 25, 26 non sono accettate.
- **Internet solo durante l'installazione**: `npm ci` scarica le dipendenze esatte di `package-lock.json`. Dopo, il gioco funziona senza Internet: server, telefoni e TV parlano solo nella rete locale.
- Circa 600 MB liberi per applicazione, dipendenze e build, più lo spazio dei dati.
- Una rete locale (Wi-Fi o cavo) a cui si collegano il computer del gioco e i telefoni.

### Piattaforme

| Sistema | Supporto | Verifica eseguita |
|---|---|---|
| macOS (Apple Silicon e Intel) | supportato | eseguita su un Mac Apple Silicon e su runner macOS ospitati (arm64 e Intel nativo); non su un Mac Intel fisico |
| Linux x64 | supportato | eseguita su un runner Ubuntu x64 ospitato (non in container) e in un container Debian 12 emulato (QEMU) |
| Linux arm64 | supportato | eseguita in un container Debian 12 pulito e su un runner Ubuntu arm64 ospitato |
| Raspberry Pi 4 e Pi 5 con Raspberry Pi OS **64 bit** | previsto, non ancora provato | **non provata su un Raspberry Pi fisico**; il pacchetto Linux arm64 è provato su un runner ospitato |
| Windows 10/11 | provato su runner ospitato | script `.cmd` e PowerShell eseguiti su un runner Windows Server di GitHub (installazione, avvio, partita, riavvio, backup e ripristino); non provato su Windows 10/11 desktop né in una rete locale fisica. La 2.0.0-rc.1 terminava `install` con un errore al controllo finale su Windows (si usava `--no-check`); corretto dalla 2.0.0-rc.2 |
| Raspberry Pi OS 32 bit, armv7, Pi 3 o precedenti | **non supportato** | — |

Le piattaforme indicate come non provate non sono ancora state validate: le segnalazioni di chi le prova sono benvenute.

Il database usa il modulo nativo `better-sqlite3`, che arriva già compilato per macOS, Linux e Windows a 64 bit (x64 e arm64). Per i sistemi a 32 bit non esiste un modulo compilato e l'installazione non prova mai a compilarlo: il controllo iniziale si ferma con `architettura non supportata`.

## 2. Controllare il pacchetto

Tenere il pacchetto e il file `SHA256SUMS` nella stessa cartella e controllare l'impronta:

```bash
shasum -a 256 --check --ignore-missing SHA256SUMS      # macOS
sha256sum --check --ignore-missing SHA256SUMS          # Linux, Raspberry Pi OS
```

Su Windows (PowerShell) confrontare a vista il valore con la riga di `SHA256SUMS`:

```powershell
Get-FileHash .\scattafrase-2.3.0-rc.1.tar.gz -Algorithm SHA256
```

Se l'impronta non coincide, non installare: il file è danneggiato o modificato.

## 3. Estrarre

L'archivio contiene una sola cartella, `scattafrase-<versione>/`. Conviene una cartella per ogni versione, una accanto all'altra, così la precedente resta disponibile per un rollback:

```bash
mkdir -p ~/scattafrase
tar -xzf scattafrase-2.3.0-rc.1.tar.gz -C ~/scattafrase
cd ~/scattafrase/scattafrase-2.3.0-rc.1
```

Su Windows 10/11 `tar` è già presente nel prompt dei comandi e in PowerShell (`tar -xzf ...`).

La cartella dell'applicazione è **sostituibile**: non contiene mai i dati del gioco.

## 4. Installare

```bash
./bootstrap/install.sh                     # macOS, Linux, Raspberry Pi OS
```

```powershell
bootstrap\install.cmd                      # Windows prompt dei comandi (provato solo su Windows Server ospitato)
powershell -ExecutionPolicy Bypass -File .\bootstrap\install.ps1   # Windows PowerShell (provato solo su Windows Server ospitato)
```

Su Windows la politica di esecuzione predefinita di PowerShell blocca gli script non firmati: usare il file `.cmd`, oppure l'opzione `-ExecutionPolicy Bypass` solo per questo comando.

L'installazione, nell'ordine:

1. controlla Node.js, npm, `package-lock.json` e la politica sugli script di installazione delle dipendenze (`.npmrc`, `strict-allow-scripts=true`);
2. prepara la **directory dati** (vedi sotto) con permessi riservati al proprio utente;
3. crea `config.env` nella directory dati con un segreto di sessione generato sul posto, solo se manca: un file esistente non viene mai modificato;
4. installa le dipendenze con `npm ci --omit=dev`: versioni esatte del lockfile, nessun browser di test, nessuno script di installazione delle dipendenze;
5. costruisce l'applicazione (`.output/`);
6. crea o aggiorna il database: se esiste già ed è da migrare, prima fa un **backup completo automatico**; se il backup non riesce, si ferma senza migrare;
7. avvia un server temporaneo su `127.0.0.1`, controlla `/api/health` (versione, schema, database), lo ferma con SIGTERM.

Non avvia il gioco e non installa servizi. Si ferma se un server ScattaFrase sta già usando la stessa directory dati.

Opzioni: `--data-dir <cartella>` per scegliere la directory dati; `--no-check` salta il punto 7.

## 5. La directory dati

Tutto ciò che il gioco crea e conserva sta in **una sola directory dati**, fuori dalla cartella dell'applicazione:

| Sistema | Directory dati predefinita |
|---|---|
| Linux, Raspberry Pi OS | `~/.local/share/scattafrase` (oppure `$XDG_DATA_HOME/scattafrase`) |
| macOS | `~/Library/Application Support/scattafrase` |
| Windows | `%APPDATA%\scattafrase` |

Contiene:

| Elemento | Contenuto |
|---|---|
| `config.env` | configurazione con il segreto di sessione (e l'eventuale password dell'editor) |
| `scattafrase.sqlite` (+ `-wal`, `-shm` mentre il server gira) | partite, giocatori, sessioni, manche |
| `phrases/`, `wheels/`, `games/`, `presets/` | contenuti creati o importati dall'editor **Contenuti** |
| `.editor/` | metadati e journal dell'editor |
| `backups/content/` | backup automatici dell'editor dei contenuti |
| `backups/data/` | backup completi dei dati (manuali, prima delle migrazioni, prima dei ripristini) |
| `.server.lock` | presente solo mentre un server usa la directory |

La directory dati può stare anche su un disco esterno, purché sempre collegato quando il gioco è avviato. Su dischi formattati exFAT o FAT32 il gioco funziona (provato con exFAT su macOS), ma questi file system non hanno permessi per utente: gli script lo segnalano con un avviso e chiunque usi il computer può leggere i dati.

Per usare un'altra cartella: `--data-dir <percorso assoluto>` su ogni comando, oppure la variabile `SCATTAFRASE_DATA_DIR` con un percorso assoluto. La cartella deve stare fuori da quella dell'applicazione (anche passando da collegamenti simbolici) e deve essere vuota o già una directory dati di ScattaFrase: gli script lo verificano e rifiutano percorsi non validi. Gli script avvisano se la cartella o `config.env` sono accessibili ad altri utenti. Usare sempre la stessa directory per installazione, avvio, backup, ripristino e servizio.

`config.env` (creato una volta, mai sovrascritto da installazioni o aggiornamenti):

| Variabile | Uso |
|---|---|
| `NUXT_SESSION_SECRET` | segreto di firma delle sessioni, generato localmente. Non condividerlo. |
| `SCATTAFRASE_EDITOR_PASSWORD` | facoltativa, almeno 10 caratteri: con la password l'editor **Contenuti** si apre anche dalla LAN; senza, solo da questo computer |
| `PORT`, `HOST` | porta (predefinita 3000) e interfaccia; senza `HOST` il server ascolta su tutte le interfacce, come serve per giocare in LAN |
| `SCATTAFRASE_PUBLIC_URL` | facoltativa: indirizzo per link e QR di accesso, se i telefoni raggiungono il computer con un nome diverso dal suo IP |
| `SCATTAFRASE_LOG_LEVEL` | `debug`, `info` (predefinito), `warn`, `error` |

`SCATTAFRASE_DATA_DIR` e `SCATTAFRASE_DB` non vanno messi in `config.env`: la directory dati è la cartella che contiene il file.

Formato: una riga `NOME=valore` per variabile, senza virgolette, senza spazi, senza `#` e senza `\` nei valori (le righe che iniziano con `#` sono commenti). Così il file è letto allo stesso modo dall'avvio in primo piano e dal servizio systemd; un valore con quei caratteri viene rifiutato con un messaggio chiaro. Per la password dell'editor usare lettere, cifre e simboli come `-_.,:;!?@%+=`.

## 6. Avviare

```bash
./bootstrap/start.sh                       # macOS, Linux, Raspberry Pi OS
```

```powershell
bootstrap\start.cmd                        # Windows prompt dei comandi (provato solo su Windows Server ospitato)
powershell -ExecutionPolicy Bypass -File .\bootstrap\start.ps1     # Windows PowerShell (provato solo su Windows Server ospitato)
```

Il server resta in primo piano e stampa gli indirizzi:

```text
ScattaFrase 2.3.0-rc.1
  Host (regia):      http://192.168.1.50:3000/host
  Board (schermo):   http://192.168.1.50:3000/board
  Join (giocatori):  http://192.168.1.50:3000/join
  Contenuti:         http://localhost:3000/contenuti (solo da questo computer)
```

- L'Host apre l'indirizzo **Host** dal telefono e preme **CREA PARTITA**; il Board si apre con **Apri il Board**; i giocatori inquadrano il QR. Vedi `docs/USER_GUIDE.md`.
- **Ctrl+C** ferma il server in modo ordinato (database chiuso, directory dati liberata).
- Se mancano dipendenze, configurazione o build, `start` li prepara prima di avviare.

Per l'avvio automatico all'accensione su Linux e Raspberry Pi c'è un servizio systemd **opzionale**: vedi `OPERATIONS.md`.

### Firewall e rete

- **macOS**: al primo avvio può comparire la richiesta di accettare connessioni in entrata per `node`: rispondere **Consenti**.
- **Linux / Raspberry Pi OS**: se è attivo un firewall (per esempio `ufw`), aprire la porta del gioco solo alla rete locale, per esempio `sudo ufw allow from 192.168.1.0/24 to any port 3000 proto tcp` (adattare la rete).
- **Windows**: consentire Node.js sulle reti **private**, non su quelle pubbliche.
- I telefoni devono essere nella **stessa rete** del computer; alcune reti Wi-Fi per ospiti isolano i dispositivi e impediscono il gioco.
- Non esporre la porta del gioco su Internet (nessun port forwarding sul router).

## 7. Raspberry Pi (Pi 4, Pi 5)

- Solo **Raspberry Pi OS a 64 bit**. Verifica: `uname -m` deve rispondere `aarch64` e `getconf LONG_BIT` deve rispondere `64`.
- Node.js 24 LTS per arm64: il pacchetto ufficiale `linux-arm64` di nodejs.org, oppure un gestore di versioni come `nvm`. `node -v` deve mostrare `v24.x` (24.15 o successiva).
- Poi i passi 2–6 come su Linux. La prima installazione e la build sul Pi richiedono qualche minuto.
- Board a schermo intero sull'uscita HDMI del Pi: vedi `OPERATIONS.md`.
- La 2.3.0-rc.1 **non è stata provata su un Raspberry Pi fisico**: la piattaforma Linux arm64 è stata qualificata in container.

## 8. Windows

Gli script `install.ps1`, `install.cmd`, `start.ps1` e `start.cmd` sono stati eseguiti su un runner Windows Server ospitato da GitHub (installazione, avvio, partita, riavvio, backup e ripristino); non sono stati provati su un PC Windows 10/11 fisico. La directory dati predefinita è `%APPDATA%\scattafrase`. Il servizio systemd non esiste su Windows: avviare il gioco con `start` quando serve.

## 9. Risoluzione dei problemi

| Messaggio o sintomo | Cosa fare |
|---|---|
| `Node.js 24 LTS (>= 24.15.0) richiesto` | installare Node.js 24 LTS e riaprire il terminale |
| `Un server ScattaFrase sta usando questa directory dati` | un altro server è già avviato sulla stessa directory: fermarlo (Ctrl+C o `systemctl stop`) o usare l'altro. Se si è sicuri che nessun server ScattaFrase sia in esecuzione (per esempio dopo un'interruzione di corrente con un processo che ha ripreso lo stesso numero), cancellare il file `.server.lock` nella directory dati e riprovare, seguendo i controlli descritti in [OPERATIONS.md](OPERATIONS.md) (blocco che resta attivo) |
| `An interrupted data restore was found` all'avvio | un ripristino si è fermato a metà (per esempio per mancanza di corrente): seguire `OPERATIONS.md`, sezione 3, "Se il ripristino non riesce" |
| `config.env: valore non ammesso per ...` | togliere virgolette, spazi, `#` o `\` dal valore indicato |
| `La directory dati deve stare fuori dalla cartella dell'applicazione` | scegliere una cartella esterna con `--data-dir` |
| `non è vuota e non contiene dati di ScattaFrase` | la cartella indicata con `--data-dir` contiene altro: usare una cartella vuota o dedicata (per esempio una sottocartella `scattafrase`) |
| `Release installation: start the server with bootstrap/start` | in un'installazione di release il server non si avvia con `npm run start` o `node .output/...`: usare `bootstrap/start` o il servizio systemd |
| `config.env non deve impostare SCATTAFRASE_DATA_DIR` | togliere quella riga da `config.env` |
| `NUXT_SESSION_SECRET ... production requires` | `config.env` è stato modificato male: rimettere un valore casuale di almeno 32 caratteri |
| porta occupata (`EADDRINUSE`) | un altro programma usa la porta: impostare `PORT` in `config.env` |
| i telefoni non si collegano | stessa rete Wi-Fi, firewall (sopra), indirizzo stampato da `start`; provare `SCATTAFRASE_PUBLIC_URL` |
| `architettura non supportata`, oppure errore su `better-sqlite3` durante `npm ci` o all'avvio | sistema non supportato (32 bit, armv7) o Node.js non 24: vedi la tabella delle piattaforme |
| l'installazione si ferma prima della migrazione | il backup automatico non è riuscito (spazio su disco, permessi): risolvere e ripetere; il database non è stato toccato |

## Prima partita con i cataloghi ufficiali

Il pacchetto 2.3.0-rc.1 include i cataloghi ufficiali offline: Classico in cinque lingue (5.800 frasi), Junior (1.500 frasi italiane) e Famiglia (1.301 frasi italiane idonee). Su dati nuovi scegli pubblico, lingua e livello in Host. Per dati esistenti consulta [Gestione del catalogo](OPERATIONS.md#catalogo-italiano-v4) prima di importare.

Per scegliere la lingua degli indirizzi di avvio, imposta la variabile di ambiente `SCATTAFRASE_CLI_LANG` su `it` (predefinita), `en`, `fr`, `es` o `de`. I messaggi di manutenzione restano in italiano. Ogni schermo ha la propria preferenza.
