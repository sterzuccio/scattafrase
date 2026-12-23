# ScattaFrase su Docker

> **Stato: pre-release.** Nessuna immagine esiste in un registro (nessun `docker pull`, nessun `docker push`). L'immagine si carica da un archivio scaricato dalla release (`docker load`) oppure si costruisce in locale. Le piattaforme fisiche non provate sono elencate nella sezione 11.

Obiettivo: far girare lo **stesso** server di ScattaFrase (stesso supervisore, stesso database, stesso realtime) in un contenitore Docker su **linux/amd64** e **linux/arm64** (PC, mini‑PC, NAS con Docker, Raspberry Pi 4/5 con sistema a 64 bit). I telefoni giocano dalla rete locale, Tabellone e Presentatore da un browser. Offline dopo il build: il contenitore non ha bisogno di Internet.

Requisiti sull'ospite: Docker Engine o Docker Desktop con Compose v2. Nient'altro (niente Node.js, npm, strumenti di sviluppo).

## 1. Cosa c'è nell'immagine

- Base dell'immagine finale: **`gcr.io/distroless/nodejs24-debian13`** (Debian 13, glibc 2.41, Node.js 24.24), bloccata per **digest dell'indice multi‑arch** `sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55` (controllato il 23/12/2026: `latest` punta ancora a questo digest, non esiste una base più recente da adottare; aggiornarlo solo dopo aver verificato compatibilità e scansione). Contiene solo Node.js e le librerie di sistema indispensabili: **nessuna shell, nessun apt/dpkg/perl, nessun npm, corepack o yarn**. Gli stadi di build usano ancora `node:24.21.0-bookworm-slim` (digest `sha256:d6aa754f…`), ma non finiscono nell'immagine. Conseguenza: `docker exec <contenitore> sh` non esiste; per ispezionare si usa `docker exec <contenitore> node -e '…'`. Lo stato delle vulnerabilità note della base (compresa la libreria C di sistema) è riportato nelle note di sicurezza della release.
- Cataloghi ufficiali: la cartella `catalogs/` è copiata nell'immagine accanto a `examples/` (sola lettura, verificabile con `catalogs/SHA256SUMS`).
- Applicazione: il **pacchetto sorgente ufficiale** del commit (`packaging/release.mjs pack`), installato e costruito con l'installatore ufficiale (`npm ci` con `strict-allow-scripts`, `npm run build`). Nell'immagine finale: `.output`, `bootstrap`, `server`, `shared`, `database`, `examples`, `package.json`, `RELEASE.json`, licenza, `NOTICE.md`, `CHANGELOG.md` e un `node_modules` minimo (`better-sqlite3` con **un solo** binario glibc per l'architettura, più `zod`). Nessun repository git, test, strumenti di sviluppo, documenti privati, istruzioni per agenti, dati, segreti, backup o file `.env`; `bootstrap/scripts/desktop-legacy.mjs` non è nel pacchetto sorgente e non è nell'immagine.
- Avvio: `node bootstrap/scripts/desktop-cli.mjs serve --detached --data-dir /data --port 3000` (è il supervisore del desktop in modalità senza launcher): scrive righe JSON su stdout (= `docker logs`), prepara `/data`, genera i segreti in `/data/config.env` (0600) al primo avvio, applica le migrazioni con **backup automatico prima di ogni migrazione**, tiene un solo server per cartella dati (`/data/.server.lock`) e su SIGTERM/SIGINT ferma il server in ordine.
- Utente con uid/gid 1000 (non root; senza voce in `/etc/passwd`, per questo l'immagine imposta `HOME=/tmp`), `VOLUME /data`, `EXPOSE 3000`, `STOPSIGNAL SIGTERM`, etichette OCI (licenza PolyForm‑Noncommercial‑1.0.0), `HEALTHCHECK` reale: `/api/health` deve rispondere `status: "ready"` (database aperto, migrazioni applicate). Nessun `curl`: lo script `docker-healthcheck.mjs` usa `fetch`.
- Variabili fissate nell'immagine: `NITRO_HOST=0.0.0.0`, `HOST=0.0.0.0`, `SCATTAFRASE_ADVERTISE_LAN=0` (dentro il contenitore le interfacce non sono raggiungibili dai telefoni: link e QR non le annunciano mai). `SCATTAFRASE_RATE_LIMIT_SCALE` non esiste né nell'immagine né nel compose (e un'installazione da pacchetto la ignora comunque).

### Alpine, Debian slim o distroless?

La base finale è **distroless Debian 13** (vedi sopra, al posto della precedente slim): immagine finale arm64 390 MB → 266 MB, con molte meno vulnerabilità note. Alpine resta non adottata (musl non qualificato per `better-sqlite3`). Il testo seguente è la motivazione originale della scelta glibc, ancora valida per glibc contro musl.

Entrambe le basi sono ufficiali e `better-sqlite3` pubblica prebuild sia glibc sia musl (`linux-*` e `linuxmusl-*`). Misure (stesso Dockerfile, solo base diversa nelle dimensioni; applicazione 34 MB + `node_modules` 11 MB in entrambi i casi): vedi sezione 12. Scelta: **Debian slim (glibc)**, perché è la configurazione usata e provata ovunque da Node.js, il binario glibc è quello su cui poggiano le prove (ELF verificato: macchina corretta, glibc ≤ 2.36, nessun riferimento musl), la risoluzione DNS e i locale non hanno le differenze musl, e il risparmio di Alpine (circa un terzo del peso dell'immagine) non cambia l'esperienza su una rete locale. Alpine resta un'ottimizzazione futura da qualificare a parte.

## 2. Costruire le immagini (macchina di build)

Chi scarica l'archivio dalla release **non** deve costruire nulla: salta alla sezione 3. Questa sezione serve per costruire da sorgente.

Serve Docker con buildx, Node.js 24 e accesso a npm **solo per il build**. Il contesto di build non è il repository: lo prepara `docker/build-images.mjs`. Da un clone pulito del repository, alla versione da impacchettare:

```sh
git clone https://github.com/sterzuccio/scattafrase.git && cd scattafrase
git checkout v2.3.0-rc.1            # oppure il commit desiderato
npm ci                              # serve allo strumento di impacchettamento
node docker/build-images.mjs --work <cartella-di-lavoro-fuori-dal-repository> --gzip
# una sola architettura (per esempio su un computer arm64 o amd64 nativo):
node docker/build-images.mjs --work <cartella> --arches arm64 --gzip
```

Passi: `release:pack` del commit → contesto (`scattafrase-<versione>.tar.gz`, `assemble.mjs`, `healthcheck.mjs`, `.dockerignore`) → `docker buildx build` per `linux/arm64` e poi `linux/amd64` **in sequenza** (stadio builder sulla piattaforma nativa dell'ospite di build, senza emulazione; lo stadio finale non esegue comandi) → `--load` nel motore locale con i tag `scattafrase:<versione>-arm64` e `scattafrase:<versione>-amd64` → `docker save` per architettura (ogni archivio contiene sia `scattafrase:<versione>-<arch>` sia `scattafrase:<versione>`) → `SHA256SUMS` e `IMAGES_MANIFEST.json` (id immagine, base, dimensioni, livelli, commit, tree). Gli archivi si chiamano `scattafrase-<versione>-docker-<arch>.tar.gz`. I tag `scattafrase:*` sono **solo locali**: non sono nomi di registro.

## 3. Trasferire l'immagine senza registry (NAS, Raspberry, altro PC)

```sh
# sulla macchina di build: archivio per l'architettura di destinazione (amd64 per PC/NAS x86, arm64 per Raspberry Pi 4/5)
sha256sum -c SHA256SUMS            # (macOS: shasum -a 256 -c SHA256SUMS)
# copiare scattafrase-<versione>-docker-<arch>.tar.gz, SHA256SUMS, docker/compose*.yaml e docker/.env.example (chiavetta USB, scp, cartella condivisa)

# sulla destinazione
docker load -i scattafrase-<versione>-docker-<arch>.tar.gz   # accetta direttamente il .tar.gz compresso
docker image ls scattafrase                                  # <versione> e <versione>-<arch>
```

Come scegliere l'archivio: `uname -m` sull'ospite. `x86_64` = amd64; `aarch64` o `arm64` = arm64.

L'archivio dell'altra architettura non si può eseguire (Docker lo segnala). Nessun accesso a Internet è necessario dopo il trasferimento.

## 4. Avvio con Docker Compose

```sh
cp docker/.env.example docker/.env
# modificare docker/.env: SCATTAFRASE_PUBLIC_URL=http://<IP-LAN-del-computer-con-Docker>:<porta>
docker compose -f docker/compose.yaml --env-file docker/.env up -d
```

- `SCATTAFRASE_PUBLIC_URL` è **obbligatoria** (Compose si rifiuta di partire senza, con un messaggio). Dentro il contenitore l'indirizzo LAN dell'ospite non è noto; ci vuole per due motivi: è l'indirizzo scritto nei **link e nel QR** (mai l'IP del contenitore) ed è l'**origine fidata** della protezione contro il DNS rebinding. Esempio: ospite `192.168.1.20`, porta 8080 → `http://192.168.1.20:8080`. Se la porta pubblicata cambia, cambiare anche l'URL.
- Dall'ospite stesso `http://localhost:8080` funziona anche senza URL corretto; ma i telefoni entrano dall'IP LAN.
- Porta: `SCATTAFRASE_PORT` (predefinita 8080 sull'ospite; nel contenitore sempre 3000).
- Esposizione: `SCATTAFRASE_BIND=0.0.0.0` (predefinito: tutte le interfacce, serve ai telefoni). Per pubblicare solo su un indirizzo LAN usare quell'indirizzo (`192.168.1.20`); per il solo computer stesso `127.0.0.1`. Non esporre mai la porta a Internet (nessun port‑forwarding sul router): il gioco è pensato per la rete di casa. `network_mode: host` non è usato (non funziona su Docker Desktop e toglie l'isolamento); non è necessario.
- Aprire: Tabellone `…/board`, Presentatore `…/host`, giocatori `…/join` (QR), Contenuti `…/contenuti`.

| Operazione | Comando |
|---|---|
| Stato | `docker compose -f docker/compose.yaml ps` (colonna *healthy*); `docker logs scattafrase-scattafrase-1` (righe JSON: `phase`, `ready`, `game`…) |
| Fermare (dati intatti) | `docker compose -f docker/compose.yaml stop` |
| Riavviare | `docker compose -f docker/compose.yaml restart` |
| Rimuovere il contenitore **tenendo i dati** | `docker compose -f docker/compose.yaml down` (senza `-v`) |
| Cancellare **anche i dati** | `docker compose -f docker/compose.yaml down -v` (irreversibile: fare prima un backup, sezione 6) |

Con `restart: unless-stopped` il gioco riparte da solo al riavvio dell'ospite. Con `docker run` (senza Compose) passare sempre `--hostname scattafrase --init -v scattafrase-data:/data` e le stesse opzioni di sicurezza del compose.

**Un solo contenitore per volume, garantito dal kernel.** Il proprietario della cartella dati tiene aperto per tutta la vita del processo un socket locale in ascolto (`/data/.server.sock`); il kernel lo chiude da solo quando il processo termina in qualunque modo (anche `kill -9`, arresto del contenitore) e lo tiene aperto finché il processo vive, anche se è bloccato in lavoro sincrono per minuti, sospeso (`SIGSTOP`, `docker pause`) o con la VM in pausa. Un secondo contenitore (stesso volume, stesso o altro nome host, altro PID namespace) si connette al socket: se risponde, o non si riesce a stabilire altro, la cartella è **occupata** e il secondo si rifiuta con `in-use`; solo un socket che nessuno ascolta (`ECONNREFUSED`) prova che il proprietario è morto e viene recuperato subito, senza attese. Nessun timeout o battito decide mai che un proprietario è morto: la data del file di blocco si aggiorna ancora ogni 5 s solo per compatibilità con le versioni precedenti, ma non è mai la prova che il proprietario sia vivo o morto. Riavvio, ricreazione e `kill -9` ripartono quindi in pochi secondi. Il rifiuto di un secondo contenitore avviene dopo circa 30 s (arm64) o 50 s (amd64 emulato) perché il supervisore riprova fino a 20 volte prima di arrendersi: è un ritardo, non un periodo di sorpasso possibile (in quel tempo il secondo contenitore non apre né modifica nulla). Le prove di blocco (`docker/qa-int.mjs`) non usano attese stimate: ogni passo aspetta un segnale osservabile (riga di log, stato del contenitore, `healthy`); il proprietario "bloccato" segnala quando il suo thread si ferma (`BLOCKING`) e viene terminato dalla prova, mai da un timer.

Casi conservativi (la cartella resta occupata finché un operatore non rimuove `.server.lock` dopo aver verificato che nessun server giri): blocco senza socket lasciato da un altro PID namespace o da una versione 2.0.x che non indica il proprio contenitore; blocco illeggibile o corrotto; blocco di un'altra macchina; blocco di un avvio precedente su una cartella che non è un file system locale (bind mount da macOS in Docker Desktop, FUSE, 9p): il riavvio della VM non prova che l'altro proprietario sia terminato; qualunque residuo su un file system di rete. Un file `.server.sock` cancellato mentre il server è attivo non permette a un secondo contenitore di subentrare: decide il processo registrato, e nel dubbio la cartella resta occupata. Procedura di verifica e rimozione: [OPERATIONS.md](OPERATIONS.md). Dove il file system non può contenere socket (alcuni bind mount da host macOS, FAT/exFAT, SMB) il server usa un socket locale all'ospite in `/tmp` oppure il solo file di blocco, con la stessa regola conservativa dopo un arresto brusco. Percorsi della cartella dati più lunghi di ~100 byte usano un socket in `/tmp`, valido solo per i processi dello stesso ospite/contenitore: un secondo contenitore sullo stesso volume non lo vede e resta rifiutato in modo conservativo (provato con un percorso di 136 byte).

## 5. Aggiornare e tornare indietro

Aggiornare: `docker load` della nuova immagine (stesso tag `scattafrase:<versione>`, oppure un tag nuovo e `SCATTAFRASE_IMAGE=…` in `.env`), poi `docker compose … up -d` (ricrea il contenitore, il volume resta). All'avvio le migrazioni creano un **backup completo `pre-migration`** (mai eliminato automaticamente). Prova eseguita: volume con schema 11 → avviato con schema 12, backup `pre-migration` creato e valido.

Tornare indietro (rollback): (1) fermare (`stop`); (2) ripristinare il backup `pre-migration` o l'ultimo backup manuale con la procedura del sezione 6 (un database già migrato **non** si apre con l'immagine più vecchia: i dati più recenti dell'app sono rifiutati senza essere toccati); (3) riavviare l'immagine precedente (tenere sempre l'archivio `.tar.gz` della versione che funziona).

## 6. Backup e ripristino

Stesso formato e stesse regole di [`OPERATIONS.md`](OPERATIONS.md) (checksum, manifesto, integrità, schema).

```sh
# backup a server acceso (resta in /data/backups/data; i manuali recenti sono 10)
docker compose -f docker/compose.yaml exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-create --data-dir /data
docker compose -f docker/compose.yaml exec scattafrase node bootstrap/scripts/desktop-cli.mjs backups --data-dir /data
docker compose -f docker/compose.yaml exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-verify --id <id> --data-dir /data

# copiare l'archivio fuori dal contenitore: SEMPRE archivio e file .sha256 insieme
docker cp scattafrase-scattafrase-1:/data/backups/data/<nome>.tar.gz .
docker cp scattafrase-scattafrase-1:/data/backups/data/<nome>.tar.gz.sha256 .

# ripristino: SOLO a contenitore fermo (con il server acceso il comando si rifiuta con in-use)
docker compose -f docker/compose.yaml stop
docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data scattafrase:<versione> restore-backup --id <id> --yes --data-dir /data
docker compose -f docker/compose.yaml up -d
```

Il ripristino crea prima una copia `pre-restore` e applica i file in modo atomico con rollback. Il nome del volume Compose è `<progetto>_scattafrase-data` (progetto predefinito `scattafrase`: `docker volume ls`).

**Trasferire una partita (Mac → Docker, Docker → altro Docker).** Creare il backup sull'origine (app macOS: *Gestione dati*; Docker: sopra), portare archivio e `.sha256` sulla destinazione e ripristinarli in un volume nuovo e vuoto: `docker run --rm --hostname scattafrase -v <volume>:/data -v <cartella-con-i-file>:/in:ro scattafrase:<versione> restore-backup --archive /in/<nome>.tar.gz --yes --data-dir /data`. Provato: backup creato in un contenitore arm64 e ripristinato in un volume nuovo su amd64 — stessa partita, stesso Presentatore (sessione), stessi punteggi. Il backup di un'app macOS ha lo stesso formato (stesso codice); **non è stato provato in questo blocco un ripristino Mac → Docker con un backup creato dall'app macOS**: va fatto nella checklist del sezione 11.

## 7. Dati: volume con nome o cartella dell'ospite

Predefinito: volume con nome `scattafrase-data` (dentro il disco di Docker, i permessi sono corretti da soli). Alternativa: cartella dell'ospite, `volumes: ["./dati:/data"]` più `user: "<uid>:<gid>"` uguali al proprietario della cartella (`id -u`, `id -g`; la cartella deve esistere, essere dedicata a ScattaFrase e scrivibile da quell'utente). Il supervisore rifiuta una cartella non scrivibile o con altro contenuto, senza modificarla.

**NFS e SMB (condivisioni di rete) NON sono supportate per `/data`.** SQLite in modalità WAL ha bisogno di blocchi POSIX affidabili e di memoria condivisa (`-shm`) coerente: su NFS/SMB i blocchi possono mancare o non essere rispettati e il database si può corrompere in silenzio; anche il blocco "un server per cartella" perde significato: su un file system di rete riconosciuto (Linux: NFS, SMB/CIFS, Ceph, 9p, AFS) il blocco concede una cartella libera ma non recupera mai automaticamente un residuo. Usare sempre un file system locale all'ospite (ext4, xfs, btrfs, APFS, NTFS locale/WSL2 ext4). Non montare `/data` da un altro computer.

## 8. Rete, QR ed editor

- **Link/QR.** Sono sempre `SCATTAFRASE_PUBLIC_URL/join?code=…` (provato: identici sul Presentatore, sul Tabellone e sul Presentatore aperto da `localhost`; mai l'IP del contenitore né il nome `scattafrase`).
- **Politica di origine.** Richieste con `Host`/`Origin` estranei (nome attaccante) sono rifiutate (403) sia in HTTP sia nell'handshake Socket.IO. Sono accettati: l'URL pubblico, loopback, gli indirizzi delle interfacce del contenitore e il suo nome host quando coincidono con `Host`.
- **Limiti di frequenza.** Dietro la NAT di Docker tutti i telefoni arrivano dallo stesso indirizzo sorgente (il gateway del bridge): provato con Tabellone + Presentatore + 10 giocatori che entrano e si riconnettono due volte (36 handshake) con i **limiti ordinari**, senza `RATE_LIMITED`.
- **Editor `/contenuti`.** Senza password l'editor accetta solo richieste dalla macchina del server; dietro Docker nessuna richiesta lo è (arrivano dal gateway del bridge), quindi resta **chiuso a tutti** (`local_only`), anche da `localhost` dell'ospite e anche con `X-Forwarded-For: 127.0.0.1` (le intestazioni proxy non sono fidate). Per usarlo: `SCATTAFRASE_EDITOR_PASSWORD` (almeno 10 caratteri, scelta tua, non riutilizzata) in `docker/.env` e ricreare il contenitore: l'editor chiede il login, password errata rifiutata, sessione che scade, logout. Una password più corta di 10 caratteri impedisce l'avvio (comportamento voluto). Provato.

## 9. Modello di sicurezza

Utente non root; filesystem in sola lettura con `/tmp` in RAM (`tmpfs`); `cap_drop: ALL`; `no-new-privileges`; nessun `privileged`, nessun docker.sock, nessun montaggio dell'ospite oltre al volume dati; limiti di memoria (768 MB) e processi; segreti generati in `/data/config.env` (0600), mai nei log né nell'ambiente dell'immagine; nessuna telemetria né chiamata in uscita (provato su una rete Docker `--internal`: l'uscita verso Internet fallisce e il gioco parte e funziona); porta pubblicata solo come configurato in `SCATTAFRASE_BIND`. **Vulnerabilità note della base.** L'analisi dell'immagine (Trivy, banca dati aggiornata al giorno della prova) non segnala vulnerabilità critiche; resta una vulnerabilità alta della libreria C di sistema (`CVE-2026-146838`, conversione di caratteri per la codifica CP1255 usata dalla sola lingua yiddish `yi_US`), per la quale Debian non ha ancora pubblicato una correzione e la base più recente non la contiene. Nell'immagine non esistono dati di lingua (locale) oltre a quelli di base e l'applicazione non seleziona locale di sistema: la condizione di attivazione non è raggiungibile. Si aggiornerà la base appena sarà disponibile una correzione.

**Limiti**: HTTP in chiaro (rete di casa, nessun TLS); chi ha accesso al comando `docker` sull'ospite ha accesso ai dati; il gioco non va esposto a Internet.

## 10. Raspberry Pi 4 (4 GB) e NAS

Configurazioni d'esempio, tutte per l'immagine **caricata localmente** (`pull_policy: never`: Compose non tenta mai di scaricare nulla; se l'immagine manca o è di un'altra architettura si ferma con un errore). Nome predefinito dell'immagine: `scattafrase:2.3.0-rc.1` (`SCATTAFRASE_IMAGE` in `.env` per cambiarlo).

| Dispositivo | Comando |
|---|---|
| PC, mini‑PC (amd64 o arm64) | `docker compose -f docker/compose.yaml --env-file docker/.env up -d` |
| Raspberry Pi 4/5, sistema a 64 bit | `docker compose -f docker/compose.yaml -f docker/compose.raspberry-pi.yaml --env-file docker/.env up -d` |
| NAS ARM a 64 bit | `docker compose -f docker/compose.yaml -f docker/compose.nas-arm64.yaml --env-file docker/.env up -d` |
| NAS Intel/AMD a 64 bit | `docker compose -f docker/compose.yaml -f docker/compose.nas-amd64.yaml --env-file docker/.env up -d` |

`compose.raspberry-pi.yaml` (piattaforma arm64, 768 MB senza swap, 2 CPU, log ridotti, dati su SSD USB) e i due `compose.nas-*.yaml` (cartella dati locale del NAS con `user` uguale al proprietario, nessuna opzione di sicurezza rimossa). Sono esempi **non provati su dispositivi veri**: la sintassi è verificata con `docker compose config`.

- **Raspberry Pi 4 con 4 GB.** Sistema operativo a **64 bit** obbligatorio (Raspberry Pi OS 64‑bit o Ubuntu Server arm64) e Docker Engine con Compose; **armv7/32 bit non supportato** (l'immagine è solo `linux/arm64`). Scheda SD lenta e usurabile: preferire SSD USB per `/data`. Il consumo misurato su Apple Silicon (arm64 nativo, sezione 12) è circa 150 MB a riposo; con il limite di 768 MB c'è margine sui 4 GB, ma **nessuna prova è stata fatta su un Raspberry Pi vero**: tempi di avvio, CPU con molti telefoni, temperatura e SD sono da misurare (checklist sezione 11). Non dichiarare supporto prima di quelle prove.
- **NAS (Synology, QNAP, altri).** **Non provati e non dichiarati supportati.** Requisiti da verificare: architettura (amd64 o arm64 a 64 bit), Docker/Container Manager con Compose, volume dati su file system locale del NAS (non una condivisione montata via rete), porta libera, accesso dalla LAN, orologio e fuso, aggiornamenti del sistema del NAS. Le interfacce grafiche di alcuni NAS non supportano tutte le opzioni del compose (`read_only`, `cap_drop`, `init`): se mancano, non rimuoverle senza annotarlo nei risultati.

## 11. Checklist delle prove fisiche (da eseguire; non ancora eseguite)

**Raspberry Pi 4 (4 GB)** — annotare per ogni voce esito, data, versione immagine e note:
1. `uname -m` = `aarch64`; `cat /etc/os-release`; `docker version`, `docker compose version`; modello e supporto di `/data` (SD o SSD).
2. `docker load -i scattafrase-<versione>-docker-arm64.tar.gz`; `sha256sum -c`; `docker image ls`.
3. `docker compose up -d`; tempo fino a *healthy* (da 0 a 5 minuti dopo il riavvio dell'ospite).
4. Da un telefono: QR/ingresso; Tabellone su TV o PC; Presentatore su telefono.
5. Partita con 6 e poi 10 telefoni: nessun `RATE_LIMITED`, nessuna disconnessione, latenza percepita dei giri.
6. `docker stats` a riposo e in partita (RAM, CPU), `vcgencmd measure_temp` e `vcgencmd get_throttled`.
7. Staccare e riattaccare il Wi‑Fi di un telefono; riavviare il contenitore a metà partita; **staccare l'alimentazione** a metà partita e ripartire: la partita riprende, nessun errore di database.
8. Backup, `docker cp`, ripristino in un volume nuovo; ripristino di un backup creato su Mac.
9. Fermare con `docker stop` (tempo) e con riavvio dell'ospite.
10. Editor: chiuso senza password; con password login e modifica di una frase di prova.
11. Memoria: confermare che 768 MB bastano; registrare il picco.

**NAS** — stesse voci 2‑11 più: architettura reale del NAS; versione di Docker/Container Manager; supporto delle opzioni di sicurezza del compose; il volume è locale (non NFS/SMB); persistenza dopo l'aggiornamento del NAS; nome host stabile; firewall del NAS.

## 12. Misure (Apple Silicon, Docker Desktop 29)

> Misure sull'immagine distroless (base Debian 13).

Le prove sono in `docker/qa-docker.mjs`; l'evidenza è `qa-<arch>.json/.md`. **arm64 è nativo; amd64 è emulato** (Rosetta/QEMU): per amd64 tempi e consumi non sono rappresentativi di una macchina x86.

| | arm64 (nativo) | amd64 (emulato) |
|---|---|---|
| Immagine (motore Docker, non compressa) | 268 MB | 261 MB |
| Avvio fino a *healthy* | 3,1 s | 4,2 s |
| `docker restart` fino a *healthy* | 3,4 s | 4,5 s |
| `kill -s KILL` e riavvio fino a *healthy* (nessuna attesa) | 4,9 s | 6,0 s |
| Rifiuto di un secondo contenitore sullo stesso volume (`in-use`) | 33 s | 49 s |
| Arresto (`docker stop`) | 0,16 s, codice 0 | 0,16 s, codice 0 |
| RAM a riposo | 122 MiB | 212 MiB |
| RAM in partita (12 client e raffica di richieste) | 166 MiB | 279 MiB |
| Importazione di 20.000 soluzioni (80.000 indizi), limite 768 MiB | 5,9 s, picco 280 MiB | 8,0 s, picco 427 MiB |
| Stessa importazione con limite 1 GiB / 512 MiB | picco 291 / 272 MiB | picco 433 / 398 MiB |
| Processi | 15 | 15 |

Nessun `OOMKilled` in nessuna prova, nemmeno a 512 MiB; il limite di 768 MiB lascia comunque un margine di sicurezza. **Memoria e importazione**: il minimo garantito è un file di 20.000 soluzioni con 4 indizi, e il limite non scende mai sotto questa soglia. 768 MiB è il limite qualificato. Con limiti più bassi (512 MiB, Raspberry Pi o NAS configurati sotto circa 700 MiB) l'importazione standard è riuscita nelle prove ma non è garantita: un file grande, con indizi o note molto lunghi, può esaurire la memoria invece di essere rifiutato. Su questi dispositivi conviene importare file più piccoli. Il rifiuto di un secondo contenitore non è un sorpasso: in quel tempo il supervisore riprova prima di arrendersi, senza aprire né modificare la cartella dati.

Alpine contro Debian slim (arm64, stessa misura del motore Docker): la base `node:24.21.0-alpine` pesa **238 MB**; la base Debian slim equivale a circa **356 MB** (immagine finale 390 MB meno 34 MB di applicazione, deduzione dalla stessa misura). Alpine farebbe risparmiare circa 118 MB (un terzo) ma non è stata costruita né provata: il prebuild `linuxmusl-*` di `better-sqlite3` esiste nel pacchetto, il suo funzionamento a runtime non è verificato. Le misure di dimensione del motore Docker non sono sommabili per livelli (il motore usa lo store containerd): sono confrontabili solo fra loro.

## 13. Problemi noti

- **Corretto: due server sullo stesso volume.** Il battito a 5 s con scadenza a 20 s permetteva a un secondo contenitore di prendere la cartella dati di un titolare vivo ma bloccato (lavoro sincrono > 20 s, `SIGSTOP`, VM in pausa). Riprodotto con contenitori veri sull'immagine vecchia e chiuso con il blocco gestito dal kernel descritto in sezione 4. Limiti: non verificato su Windows (named pipe), non su NFS/SMB reali; i file system di rete restano non supportati.
- Il log `ready` del supervisore mostra `urls` con `localhost:3000` (interfacce non annunciate): è solo informativo; link e QR del gioco usano l'URL pubblico.
- Docker Desktop (macOS/Windows) non rende raggiungibile l'IP del contenitore dall'ospite: è irrilevante per l'uso normale (si usa la porta pubblicata).
- Prove su Raspberry Pi, NAS, Linux fisico e Windows/WSL2 non eseguite.
