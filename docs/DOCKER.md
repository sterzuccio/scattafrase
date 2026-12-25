# ScattaFrase con Docker

**Italiano** · [English](en/DOCKER.md) · [Français](fr/DOCKER.md) · [Español](es/DOCKER.md) · [Deutsch](de/DOCKER.md)

> **Pre-release di collaudo 2.3.0-rc.1.** Non è la versione stabile. Lo stato reale delle prove è nella [sezione 17](#17-stato-delle-prove).

Con Docker ScattaFrase gira su un PC, un mini PC, un NAS o un Raspberry Pi 4/5 e i telefoni giocano dalla rete di casa. TV, Presentatore e telefoni usano solo il browser.

**Cosa serve**

- Docker Engine o Docker Desktop con Compose v2 (`docker compose version` deve rispondere).
- Un sistema a **64 bit**: Intel/AMD (`linux/amd64`) oppure ARM (`linux/arm64`). Raspberry Pi 4/5: sistema a 64 bit; i sistemi a 32 bit non sono supportati.
- Internet **solo** per scaricare l'immagine la prima volta. Dopo, il gioco funziona senza Internet.
- **Non servono** un account GitHub, un login, Git, Node.js, npm o una compilazione.

**L'immagine**

| Nome | Uso |
|---|---|
| `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` | **consigliato**: versione fissa, non cambia da sola |
| `ghcr.io/sterzuccio/scattafrase:rc` | facoltativo: segue l'ultima release candidate qualificata; esiste solo mentre c'è una release candidate in corso |
| `ghcr.io/sterzuccio/scattafrase@sha256:d50718210a21128d953a5a41dcaf7daac16c39aac63d07a795f162238ebd80d2` | avanzato: impronta immutabile della 2.3.0-rc.1 |

Un solo nome vale per amd64 e arm64: Docker sceglie da solo l'architettura giusta. Non esiste un tag `latest`, per scelta: le versioni stabili avranno un tag proprio con il loro numero. Non esiste ancora una versione stabile. Le immagini sono pubblicate nel GitHub Container Registry dagli stessi archivi Docker allegati alla [release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1), senza ricostruirle.

Indice: [1. Installazione rapida](#1-installazione-rapida) · [2. Configurazione](#2-configurazione-env) · [3. NAS](#3-nas) · [4. Raspberry Pi](#4-raspberry-pi-45) · [5. docker run](#5-senza-compose-docker-run) · [6. Uso quotidiano](#6-uso-quotidiano) · [7. Versioni e canali](#7-versioni-e-canali) · [8. Versione installata](#8-versione-installata-e-aggiornamenti-disponibili) · [9. Backup e ripristino](#9-backup-e-ripristino) · [10. Aggiornare](#10-aggiornare) · [11. Tornare indietro](#11-tornare-alla-versione-precedente) · [12. Cambiare computer](#12-spostare-il-gioco-su-un-altro-computer-o-architettura) · [13. Rimuovere](#13-rimuovere-il-gioco-senza-perdere-i-dati) · [14. Offline](#14-installazione-offline-senza-registro) · [15. Problemi](#15-risoluzione-dei-problemi) · [16. Dati, rete e sicurezza](#16-dati-rete-e-sicurezza) · [17. Stato delle prove](#17-stato-delle-prove) · [18. Dettagli tecnici](#18-dettagli-tecnici)

## 1. Installazione rapida

Tutti i comandi si danno in una cartella vuota dedicata a ScattaFrase. Il file Compose ufficiale si salva con il nome `compose.yaml`.

**Prima trova l'indirizzo di rete locale (IP LAN) del computer che esegue Docker:**

- macOS: `ipconfig getifaddr en0`
- Linux, Raspberry Pi, NAS via SSH: `hostname -I` (il primo indirizzo, di solito `192.168.…` o `10.…`)
- Windows: `ipconfig` (riga «Indirizzo IPv4» della scheda Wi‑Fi o Ethernet)

Negli esempi l'indirizzo è `192.168.1.20`: **sostituiscilo con il tuo**.

### macOS e Linux

```sh
mkdir scattafrase && cd scattafrase
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml
echo "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" > .env
docker compose up -d
docker compose ps
```

### Windows (PowerShell)

```powershell
mkdir scattafrase; cd scattafrase
Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml -OutFile compose.yaml
Set-Content -Path .env -Value "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" -Encoding ascii
docker compose up -d
docker compose ps
```

La prima volta Docker scarica l'immagine (circa 200 MB per arm64, circa 65 MB per amd64). Quando `docker compose ps` mostra `healthy`, il gioco è pronto. Per seguire l'avvio: `docker compose logs -f` (Ctrl+C esce dai registri, il gioco continua).

### Aprire il gioco e collegare TV e telefoni

- **Presentatore**: `http://192.168.1.20:8080/host` (tienilo per te: mostra le soluzioni).
- **Tabellone** sulla TV o su un monitor: `http://192.168.1.20:8080/board`.
- **Giocatori**: inquadrano il QR sul Tabellone, oppure aprono `http://192.168.1.20:8080/join` e scrivono il codice.
- **Stato**: `http://192.168.1.20:8080/api/health` mostra stato e versione.

TV e telefoni devono essere sulla **stessa rete** del computer (non i dati mobili, non una rete ospiti che isola i dispositivi).

## 2. Configurazione (`.env`)

Il file `.env` sta accanto a `compose.yaml`, una variabile per riga. Dopo una modifica: `docker compose up -d` (ricrea il contenitore, i dati restano).

| Variabile | Obbligatoria | Significato |
|---|---|---|
| `SCATTAFRASE_PUBLIC_URL` | **sì** | `http://<IP LAN del computer con Docker>:<porta>`. È l'indirizzo scritto nei link e nel QR. Il contenitore non può indovinarlo: senza, Compose si rifiuta di partire con un messaggio. |
| `SCATTAFRASE_PORT` | no | Porta sul computer, predefinita `8080` (nel contenitore il gioco ascolta sempre su 3000). Se la cambi, cambia anche la porta in `SCATTAFRASE_PUBLIC_URL`. |
| `SCATTAFRASE_BIND` | no | Predefinito `0.0.0.0` (tutte le reti del computer: serve ai telefoni). Un solo IP LAN, per esempio `192.168.1.20`, limita l'accesso a quella rete; `127.0.0.1` = solo questo computer (i telefoni non entrano). |
| `SCATTAFRASE_EDITOR_PASSWORD` | no | Almeno 10 caratteri. Senza password l'editor dei contenuti (`/contenuti`) resta **chiuso**. Con la password si apre dalla rete di casa, con login. Una password più corta impedisce l'avvio. |
| `SCATTAFRASE_IMAGE` | no | Per usare un'altra immagine: `ghcr.io/sterzuccio/scattafrase:rc`, una versione precisa o `ghcr.io/sterzuccio/scattafrase@sha256:…` (sezione 7). |
| `TZ` | no | Fuso orario dei registri, predefinito `Europe/Rome`. |

Esempio completo:

```sh
SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080
SCATTAFRASE_PORT=8080
TZ=Europe/Rome
```

Il file `.env` può contenere la password dell'editor: non condividerlo. Non inoltrare mai la porta sul router verso Internet: il gioco è pensato per la rete di casa.

## 3. NAS

Serve un NAS a 64 bit (Intel/AMD o ARM) con Docker o Container Manager e Compose. **Non è stato provato su NAS fisici.**

Il modo consigliato è il terminale (SSH) del NAS, con gli stessi comandi della [sezione 1](#macos-e-linux), in una cartella dedicata, per esempio `/volume1/docker/scattafrase`. L'indirizzo da usare è quello del NAS.

Con l'interfaccia grafica (per esempio i progetti Compose di Container Manager o le applicazioni di Container Station): crea un progetto nella cartella dedicata, usa il contenuto di `compose.yaml` e imposta `SCATTAFRASE_PUBLIC_URL` (file `.env` nella stessa cartella o variabili dell'interfaccia). Le interfacce cambiano da un modello all'altro e non sono state provate.

- I dati stanno nel volume Docker con nome, sul disco locale del NAS. **Non** usare una cartella condivisa di rete (NFS, SMB) per i dati.
- Se l'interfaccia non accetta un'opzione del file (`read_only`, `cap_drop`, `init`), non toglierla di nascosto: usa il terminale.
- Controlla che il firewall del NAS lasci passare la porta 8080 dalla rete locale.

## 4. Raspberry Pi 4/5

- Serve un sistema **a 64 bit** (Raspberry Pi OS 64‑bit o Ubuntu Server arm64). Controlla con `uname -m`: deve rispondere `aarch64`. Con `armv7l` il sistema è a 32 bit e non è supportato.
- Installa Docker Engine con il plugin Compose, poi usa i comandi della [sezione 1](#macos-e-linux). Docker scarica da solo la versione arm64.
- Consigliato un Raspberry Pi 4 con 4 GB o più. Il gioco è limitato a 768 MB di memoria.
- La scheda SD è lenta e si consuma: per i dati è meglio un SSD USB (vedi [sezione 16](#dati-volume-con-nome-o-cartella-del-computer)).
- **Non è stato provato su un Raspberry Pi fisico.**

## 5. Senza Compose: `docker run`

Compose è consigliato. Se preferisci un solo comando, usa **tutte** queste opzioni (sono le stesse di `compose.yaml`; cambia solo l'indirizzo):

Il volume dei dati si chiama `scattafrase_scattafrase-data` quando il progetto Compose si chiama `scattafrase` (il caso normale). Un'interfaccia grafica del NAS o `docker compose -p` possono cambiarlo: **trova il nome del tuo volume** con `docker volume ls` (finisce con `_scattafrase-data`) e usalo al posto di `scattafrase_scattafrase-data` in tutti i comandi di questa guida.

```sh
docker run -d --name scattafrase \
  --hostname scattafrase --init --read-only \
  --tmpfs /tmp:size=64m,mode=1777 \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --memory 768m --pids-limit 256 \
  -p 8080:3000 \
  -v scattafrase_scattafrase-data:/data \
  -e SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080 \
  --restart unless-stopped \
  ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1
```

Il volume `scattafrase_scattafrase-data` è lo stesso usato da Compose: puoi passare da un modo all'altro senza perdere i dati, ma **mai** con due contenitori accesi insieme (il secondo non parte davvero: vedi «Cartella dati in uso» nella sezione 15). `--hostname scattafrase` è necessario: il blocco della cartella dati ricorda il nome della macchina.

## 6. Uso quotidiano

Dalla cartella con `compose.yaml`:

| Operazione | Comando |
|---|---|
| Stato (`healthy` = pronto) | `docker compose ps` |
| Registri | `docker compose logs -f` (oppure `docker compose logs --tail 100`) |
| Fermare (dati intatti) | `docker compose stop` |
| Riavviare dopo uno stop | `docker compose start` |
| Riavviare | `docker compose restart` |
| Ricreare dopo una modifica di `.env` | `docker compose up -d` |

Con `restart: unless-stopped` il gioco riparte da solo quando il computer si riaccende (se non lo avevi fermato tu).

## 7. Versioni e canali

**A. Versione fissa (consigliata).** `compose.yaml` usa `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`. `docker compose pull` non passa mai a un'altra versione: aggiorni solo quando decidi tu (sezione 10).

**B. Canale `rc` (facoltativo).** Segue l'ultima release candidate qualificata. Aggiungi a `.env`:

```sh
SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase:rc
```

Ogni `docker compose pull --policy always && docker compose up -d` porta all'ultima release candidate. `--policy always` è necessario: il file Compose scarica un'immagine solo se manca, quindi un semplice `docker compose pull` salta un tag già presente (`Skipped … already present locally`). Il canale `rc` esiste solo mentre c'è una release candidate in corso. Fai comunque un backup prima.

**C. Impronta immutabile (avanzato).** Garantisce byte per byte la stessa immagine:

```sh
SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase@sha256:d50718210a21128d953a5a41dcaf7daac16c39aac63d07a795f162238ebd80d2
```

Non c'è `latest`, per scelta: nessuna installazione cambia versione per sbaglio. Le versioni stabili avranno un tag con il loro numero.

## 8. Versione installata e aggiornamenti disponibili

- Versione in uso: apri `http://<indirizzo>:8080/api/health` (mostra la versione), oppure `docker compose images`.
- Versioni disponibili: [pagina delle release](https://github.com/sterzuccio/scattafrase/releases). Ogni versione ha un tag con lo stesso numero, per esempio `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`.
- Con il canale `rc`, `docker compose pull --policy always` scarica una release candidate più recente solo se esiste.

## 9. Backup e ripristino

Un backup contiene partite, cataloghi personali, frasi, ruote e impostazioni del gioco (non i segreti di `config.env`). Formato e regole sono gli stessi di [OPERATIONS.md](OPERATIONS.md#2-backup-completo-dei-dati).

**Creare un backup** (con il gioco acceso):

```sh
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-create --data-dir /data
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backups --data-dir /data
docker compose exec scattafrase node bootstrap/scripts/desktop-cli.mjs backup-verify --id <id> --data-dir /data
```

Il secondo comando elenca i backup con il loro `id`; il terzo ne controlla uno.

**Copiare i backup fuori da Docker** (archivi e file `.sha256` insieme; la cartella `backup-scattafrase` non deve esistere già):

```sh
docker compose cp scattafrase:/data/backups/data ./backup-scattafrase
```

Copia poi la cartella `backup-scattafrase` su una chiavetta o un altro computer.

**Ripristinare un backup che è ancora nel volume** (solo con il gioco fermo: con il gioco acceso il comando si rifiuta con `in-use`). Prima trova il nome del tuo volume con `docker volume ls` (finisce con `_scattafrase-data`; di solito è `scattafrase_scattafrase-data`, come nei comandi):

```sh
docker compose stop
docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 restore-backup --id <id> --yes --data-dir /data
docker compose up -d
```

**Ripristinare da un file** (per esempio dalla cartella `backup-scattafrase`, con il file `.sha256` accanto):

```sh
docker compose stop
chmod -R a+rX backup-scattafrase
docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data -v "$PWD/backup-scattafrase":/in:ro ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 restore-backup --archive /in/<nome>.tar.gz --yes --data-dir /data
docker compose up -d
```

`docker compose cp` crea la cartella leggibile solo dal tuo utente, mentre il contenitore usa l'utente 1000: per questo `chmod -R a+rX` la rende leggibile prima del ripristino (macOS, Linux, NAS). In PowerShell salta la riga `chmod` (non serve) e scrivi `-v "${PWD}\backup-scattafrase:/in:ro"`. Senza `--yes` il comando controlla soltanto il backup e non cambia nulla.

Nel ripristino usa la stessa versione dell'immagine in uso (o una più recente). Il ripristino salva prima lo stato attuale in un backup `pre-restore` e sostituisce i dati in modo atomico. A ogni migrazione del database il gioco crea da solo un backup `pre-migration`, che non viene mai cancellato automaticamente.

## 10. Aggiornare

Le partite e i cataloghi personali stanno nel volume e restano. La versione fissa non cambia da sola:

1. Fai un backup e copialo fuori (sezione 9).
2. Indica la nuova versione: in `.env` aggiungi o cambia la riga

   ```sh
   SCATTAFRASE_IMAGE=ghcr.io/sterzuccio/scattafrase:<nuova-versione>
   ```

   oppure scarica il `compose.yaml` della nuova versione al posto del vecchio.
3. Scarica e riavvia:

   ```sh
   docker compose pull --policy always
   docker compose up -d
   ```

4. Controlla `docker compose ps` (`healthy`) e la versione su `/api/health`.

Con il canale `rc` bastano `docker compose pull --policy always` e `docker compose up -d`, sempre dopo un backup.

## 11. Tornare alla versione precedente

1. Rimetti in `.env` la versione (o l'impronta `@sha256:…`) che usavi prima e avvia: `docker compose up -d`.
2. Se la versione precedente parte, hai finito.
3. Se si ferma con un messaggio sui dati più recenti, è normale: una versione più vecchia **rifiuta** dati più nuovi e non cambia nulla. Ripristina il backup fatto **prima** dell'aggiornamento usando l'immagine precedente nel comando `docker run` della sezione 9, poi `docker compose up -d`.

Per evitare problemi: non tornare indietro senza un backup fatto con la versione precedente, e conserva quel backup finché la nuova versione funziona bene.

## 12. Spostare il gioco su un altro computer o architettura

I backup funzionano fra amd64 e arm64 (provato: backup creato su arm64 e ripristinato su amd64, con la stessa partita e gli stessi punteggi).

1. Sul vecchio computer: backup e copia della cartella `backup-scattafrase` (sezione 9).
2. Sul nuovo computer: installazione rapida (sezione 1) con il **nuovo** indirizzo in `SCATTAFRASE_PUBLIC_URL`.
3. Ripristino da file (sezione 9), poi `docker compose up -d`.

Il backup dell'app per Mac ha lo stesso formato, ma il ripristino in Docker di un backup creato dall'app per Mac non è ancora stato provato.

## 13. Rimuovere il gioco senza perdere i dati

- `docker compose down` rimuove il contenitore e **tiene i dati** nel volume. Un nuovo `docker compose up -d` riparte con le stesse partite.
- `docker image rm ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` (dopo `down`) libera lo spazio dell'immagine; i dati restano.

**Questi comandi cancellano i dati per sempre** (partite, cataloghi personali, backup interni):

- `docker compose down -v`
- `docker volume rm scattafrase_scattafrase-data`
- `docker volume prune -a` e `docker system prune --volumes`, quando il contenitore non esiste (dalla versione 23 di Docker, `docker volume prune` senza `-a` cancella solo i volumi anonimi, non questo)

Non servono né per aggiornare né per una disinstallazione normale. Usali solo dopo aver copiato fuori un backup.

## 14. Installazione offline (senza registro)

Per una macchina senza Internet. L'immagine si carica da un archivio allegato alla [release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1) e non viene mai scaricata da un registro.

1. Su un computer con Internet scarica `SHA256SUMS` e l'archivio per l'architettura della macchina di destinazione: `scattafrase-2.3.0-rc.1-docker-amd64.tar.gz` (`uname -m` = `x86_64`) oppure `scattafrase-2.3.0-rc.1-docker-arm64.tar.gz` (`aarch64` o `arm64`). L'archivio dell'altra architettura non funziona.
2. Scarica anche i file Compose dell'installazione offline in una cartella `docker` (per le varianti della tabella sotto, scarica allo stesso modo `docker/compose.raspberry-pi.yaml` o `docker/compose.nas-amd64.yaml`/`docker/compose.nas-arm64.yaml`):

   ```sh
   mkdir docker
   curl -fsSL -o docker/compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.yaml
   curl -fsSL -o docker/.env.example https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/.env.example
   ```

   In PowerShell:

   ```powershell
   mkdir docker
   Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.yaml -OutFile docker/compose.yaml
   Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/.env.example -OutFile docker/.env.example
   ```

3. Porta i file sulla macchina (chiavetta USB, cartella condivisa) e carica l'immagine:

   ```sh
   sha256sum --check --ignore-missing SHA256SUMS      # macOS: shasum -a 256 --check --ignore-missing SHA256SUMS
   docker load -i scattafrase-2.3.0-rc.1-docker-amd64.tar.gz   # oppure ...-docker-arm64.tar.gz
   docker image ls scattafrase                                 # deve comparire scattafrase:2.3.0-rc.1
   ```

4. Configura e avvia:

   ```sh
   cp docker/.env.example docker/.env
   # modifica docker/.env: SCATTAFRASE_PUBLIC_URL=http://<IP-LAN-del-computer>:8080
   docker compose -f docker/compose.yaml --env-file docker/.env up -d
   ```

`docker/compose.yaml` usa `pull_policy: never`: non tenta mai di scaricare nulla. Il volume dei dati è lo stesso della versione dal registro (`scattafrase_scattafrase-data`), quindi passare dall'archivio al registro o viceversa conserva i dati. Per aggiornare carica il nuovo archivio con `docker load`, indica la nuova immagine in `docker/.env` (`SCATTAFRASE_IMAGE=scattafrase:<versione>`) e ricrea il contenitore. Per backup e ripristino usa i comandi della sezione 9 aggiungendo `-f docker/compose.yaml` e l'immagine `scattafrase:<versione>`. Tieni sempre l'archivio della versione che funziona.

**Varianti di esempio** (solo per l'immagine caricata dall'archivio; sintassi verificata con `docker compose config`, **non provate su dispositivi veri**):

| Dispositivo | Comando |
|---|---|
| PC, mini‑PC (amd64 o arm64) | `docker compose -f docker/compose.yaml --env-file docker/.env up -d` |
| Raspberry Pi 4/5, sistema a 64 bit | `docker compose -f docker/compose.yaml -f docker/compose.raspberry-pi.yaml --env-file docker/.env up -d` |
| NAS ARM a 64 bit | `docker compose -f docker/compose.yaml -f docker/compose.nas-arm64.yaml --env-file docker/.env up -d` |
| NAS Intel/AMD a 64 bit | `docker compose -f docker/compose.yaml -f docker/compose.nas-amd64.yaml --env-file docker/.env up -d` |

`compose.raspberry-pi.yaml`: piattaforma arm64, 768 MB senza swap, 2 CPU, registri ridotti, esempio per i dati su SSD USB. `compose.nas-*.yaml`: cartella dati locale del NAS con `user` uguale al proprietario, nessuna opzione di sicurezza rimossa.

## 15. Risoluzione dei problemi

Prima guarda sempre `docker compose ps` e `docker compose logs --tail 100`.

- **Porta occupata** (`port is already allocated`, `address already in use`): un altro programma usa la porta 8080. Metti in `.env` `SCATTAFRASE_PORT=8081` **e** cambia la porta anche in `SCATTAFRASE_PUBLIC_URL`, poi `docker compose up -d`.
- **Firewall**: i telefoni non raggiungono la pagina ma il computer sì. Consenti le connessioni in arrivo sulla porta (8080) dalla rete privata, nel firewall del computer o del NAS.
- **Il QR non funziona o porta a una pagina irraggiungibile**: il QR contiene esattamente `SCATTAFRASE_PUBLIC_URL`. Controlla che indirizzo e porta siano quelli del computer con Docker, correggi `.env`, `docker compose up -d` e ricarica il Tabellone.
- **Indirizzo LAN sbagliato o cambiato**: non usare l'indirizzo del contenitore (`172.…`) né `localhost`. Se il router assegna un indirizzo nuovo a ogni accensione, riserva un indirizzo fisso al computer nelle impostazioni del router (DHCP statico) e aggiorna `.env`.
- **Il telefono non entra**: stessa rete del computer, niente dati mobili, niente rete ospiti che isola i dispositivi, VPN disattivata.
- **Errore durante il download** (`pull`): controlla la connessione e il nome dell'immagine (`ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1`; `latest` non esiste). Non serve fare login: se compare `denied` o `unauthorized`, esegui `docker logout ghcr.io` e riprova. Senza Internet usa l'installazione offline (sezione 14).
- **Architettura non supportata** (`no matching manifest`, per esempio per `linux/arm/v7`): il sistema è a 32 bit. Serve un sistema a 64 bit (`uname -m` = `x86_64` o `aarch64`).
- **Permessi dei dati**: con il volume con nome i permessi sono corretti da soli. Con una cartella del computer, la cartella deve esistere, essere dedicata a ScattaFrase e appartenere all'utente indicato in `user:` (sezione 16); altrimenti il gioco si rifiuta senza toccarla.
- **I dati non restano dopo un aggiornamento**: controlla che il volume sia sempre lo stesso (`docker volume ls` deve mostrare il volume che finisce con `_scattafrase-data`, normalmente `scattafrase_scattafrase-data`) e che il file abbia ancora `name: scattafrase`. Un file Compose con un altro `name` usa un altro volume, vuoto.
- **Contenitore `unhealthy` o che si riavvia**: leggi i registri. Cause tipiche: `SCATTAFRASE_PUBLIC_URL` mancante o non valida, password dell'editor più corta di 10 caratteri, cartella dati in uso (punto seguente), dati di una versione più recente (sezione 11).
- **`backup-invalid` («archivio non trovato») o `data-dir-unwritable` durante un ripristino da file**: il contenitore (utente 1000) non riesce a leggere la cartella `backup-scattafrase`, che `docker compose cp` crea con permessi riservati al tuo utente. Esegui `chmod -R a+rX backup-scattafrase` e ripeti il ripristino (sezione 9).
- **Cartella dati in uso** (`in-use`): il contenitore, con `restart: unless-stopped`, continua a riavviarsi e resta `health: starting`; i registri dicono che la cartella dati è in uso (codice `in-use`). A volte compare anche un messaggio «non compatibile con questa versione» anche se la versione è la stessa: è un messaggio fuorviante noto. I dati del primo contenitore non vengono toccati. La causa: un altro contenitore usa lo stesso volume, per esempio un `docker run` lanciato a mano o un ripristino ancora in corso. Cercalo con `docker ps -a` e fermalo. Lo stato del blocco si legge, a gioco fermo, con

  ```sh
  docker run --rm --hostname scattafrase -v scattafrase_scattafrase-data:/data ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 status --data-dir /data
  ```

  Se il rifiuto resta anche se nessun contenitore usa il volume, fai i controlli di [OPERATIONS.md](OPERATIONS.md#1-avvio-arresto-stato) («Quando il blocco resta attivo e va rimosso a mano») e solo dopo rimuovi il blocco, a gioco fermo:

  ```sh
  docker run --rm -v scattafrase_scattafrase-data:/data --entrypoint node ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1 -e "require('node:fs').rmSync('/data/.server.lock',{force:true});require('node:fs').rmSync('/data/.server.sock',{force:true})"
  ```

- **Aggiornamento non riuscito**: rimetti la versione precedente (sezione 11). Le migrazioni creano prima un backup `pre-migration`; se il backup non riesce, la migrazione non parte.
- **Recupero da un backup**: ferma il gioco, ripristina (sezione 9), riavvia. Se il ripristino si interrompe, leggi il messaggio e vedi [OPERATIONS.md](OPERATIONS.md#se-il-ripristino-non-riesce).
- **Nessuna connessione a Internet**: dopo il primo download il gioco parte e funziona senza Internet (`pull_policy: missing`). Solo `docker compose pull --policy always` (cioè scaricare una versione nuova) richiede Internet. Una macchina mai collegata usa la sezione 14.

## 16. Dati, rete e sicurezza

### Dati: volume con nome o cartella del computer

Predefinito: volume con nome (`scattafrase_scattafrase-data`), dentro lo spazio di Docker, con permessi corretti da soli. Alternativa: una cartella del computer, sostituendo in `compose.yaml` la riga del volume con `- ./dati:/data` e aggiungendo `user: "<uid>:<gid>"` uguali al proprietario della cartella (`id -u`, `id -g`). La cartella deve esistere, essere dedicata a ScattaFrase e scrivibile da quell'utente; il gioco rifiuta una cartella non scrivibile o con altro contenuto, senza modificarla.

**NFS e SMB (condivisioni di rete) NON sono supportate per `/data`.** SQLite in modalità WAL ha bisogno di blocchi POSIX affidabili e di memoria condivisa (`-shm`) coerente: su NFS/SMB i blocchi possono mancare o non essere rispettati e il database si può corrompere in silenzio; anche il blocco «un server per cartella» perde significato: su un file system di rete riconosciuto (Linux: NFS, SMB/CIFS, Ceph, 9p, AFS) il blocco concede una cartella libera ma non recupera mai automaticamente un residuo. Usare sempre un file system locale (ext4, xfs, btrfs, APFS, NTFS locale/WSL2 ext4). Non montare `/data` da un altro computer.

### Rete, QR ed editor

- **Link e QR** sono sempre `SCATTAFRASE_PUBLIC_URL/join?code=…`: mai l'indirizzo del contenitore né il nome `scattafrase` (provato sul Presentatore, sul Tabellone e sul Presentatore aperto da `localhost`). Dal computer stesso `http://localhost:8080` funziona anche con un URL pubblico sbagliato; i telefoni entrano solo dall'IP LAN.
- **Origine.** Richieste con `Host` o `Origin` estranei sono rifiutate (403), sia in HTTP sia nella connessione in tempo reale (difesa dal DNS rebinding). Sono accettati l'URL pubblico, loopback, gli indirizzi del contenitore e il suo nome quando coincidono con `Host`.
- **Limiti di frequenza.** Dietro la NAT di Docker tutti i telefoni arrivano dallo stesso indirizzo: provato con Tabellone, Presentatore e 10 giocatori che entrano e si riconnettono due volte, con i limiti ordinari, senza `RATE_LIMITED`.
- **Editor `/contenuti`.** Senza password accetta solo richieste dalla macchina del server; dietro Docker nessuna richiesta lo è, quindi resta chiuso a tutti, anche da `localhost` e anche con `X-Forwarded-For: 127.0.0.1`. Con `SCATTAFRASE_EDITOR_PASSWORD` chiede il login; password errata rifiutata, sessione che scade, logout.
- `network_mode: host` non è usato e non serve (non funziona su Docker Desktop e toglie l'isolamento).

### Sicurezza

Utente non root (uid/gid 1000); file system in sola lettura con `/tmp` in memoria; `cap_drop: ALL`; `no-new-privileges`; nessun `privileged`, nessun `docker.sock`, nessun montaggio oltre al volume dati; limiti di memoria (768 MB) e processi (256); segreti generati in `/data/config.env` (permessi 0600), mai nei registri; nessuna telemetria né chiamata in uscita (provato su una rete Docker `--internal`: il gioco parte e funziona). **Limiti**: HTTP in chiaro (rete di casa, nessun TLS); chi può usare `docker` sul computer può leggere i dati; il gioco non va esposto a Internet.

**Vulnerabilità note della base.** L'analisi dell'immagine (Trivy, banca dati aggiornata al giorno della prova) non segnala vulnerabilità critiche; resta una vulnerabilità alta della libreria C di sistema (`CVE-2026-146838`, conversione di caratteri per la codifica CP1255 usata dalla sola lingua yiddish `yi_US`), per la quale Debian non ha ancora pubblicato una correzione. Nell'immagine non ci sono dati di lingua oltre a quelli di base e l'applicazione non seleziona locale di sistema: la condizione di attivazione non è raggiungibile. La base si aggiornerà appena esisterà una correzione.

## 17. Stato delle prove

- Prove dei contenitori su runner GitHub nativi amd64 e arm64: superate su runner nativi amd64 e arm64 (31 controlli per architettura, stesse immagini degli archivi della release).
- Misure dettagliate su Apple Silicon: arm64 nativo, amd64 emulato (sezione 18).
- **Non provato** su NAS fisici, Raspberry Pi fisici, PC Windows o Linux fisici, né in una serata completa con TV e telefoni reali. Le segnalazioni di chi prova queste configurazioni sono benvenute: [segnalazioni](https://github.com/sterzuccio/scattafrase/issues/new/choose).

### Checklist delle prove fisiche (da eseguire; non ancora eseguite)

**Raspberry Pi 4 (4 GB)** — annotare per ogni voce esito, data, versione dell'immagine e note:

1. `uname -m` = `aarch64`; `cat /etc/os-release`; `docker version`, `docker compose version`; modello e supporto di `/data` (SD o SSD).
2. Download dal registro (`docker compose pull --policy always`) oppure `docker load` dell'archivio arm64 con `sha256sum --check --ignore-missing SHA256SUMS`; `docker image ls`.
3. `docker compose up -d`; tempo fino a *healthy* (anche dopo il riavvio del Raspberry Pi).
4. Da un telefono: QR e ingresso; Tabellone su TV o PC; Presentatore su telefono.
5. Partita con 6 e poi 10 telefoni: nessun `RATE_LIMITED`, nessuna disconnessione, latenza percepita dei giri.
6. `docker stats` a riposo e in partita (RAM, CPU), `vcgencmd measure_temp` e `vcgencmd get_throttled`.
7. Staccare e riattaccare il Wi‑Fi di un telefono; riavviare il contenitore a metà partita; **staccare l'alimentazione** a metà partita e ripartire: la partita riprende, nessun errore di database.
8. Backup, copia fuori da Docker, ripristino in un volume nuovo; ripristino di un backup creato su Mac.
9. Arresto con `docker stop` (tempo) e con riavvio del sistema.
10. Editor: chiuso senza password; con password login e modifica di una frase di prova.
11. Memoria: confermare che 768 MB bastano; registrare il picco.

**NAS** — stesse voci 2‑11 più: architettura reale del NAS; versione di Docker/Container Manager; supporto delle opzioni di sicurezza del file Compose; volume locale (non NFS/SMB); persistenza dopo l'aggiornamento del NAS; nome host stabile; firewall del NAS.

## 18. Dettagli tecnici

### Cosa c'è nell'immagine

- Base finale **`gcr.io/distroless/nodejs24-debian13`** (Debian 13, glibc 2.41, Node.js 24.24), bloccata per digest dell'indice multi‑arch `sha256:51e7a46572a894c9c7be64145d557fc3f9ae167d52b86aa9dcf8daea99d06e55` (controllato il 23/12/2026; da aggiornare solo dopo verifica di compatibilità e scansione). Solo Node.js e le librerie di sistema indispensabili: **nessuna shell, nessun apt/dpkg/perl, nessun npm, corepack o yarn**. Per questo `docker exec <contenitore> sh` non esiste; si ispeziona con `docker exec <contenitore> node -e '…'`. Gli stadi di build usano `node:24.21.0-bookworm-slim`, che non finisce nell'immagine. Alpine non è adottata (musl non qualificato per `better-sqlite3`); la base distroless ha portato l'immagine arm64 da 390 MB a 266 MB, con molte meno vulnerabilità note.
- Cataloghi ufficiali: `catalogs/` accanto a `examples/` (sola lettura, verificabile con `catalogs/SHA256SUMS`).
- Applicazione: il pacchetto sorgente ufficiale del commit, installato con l'installatore ufficiale (`npm ci` con `strict-allow-scripts`, `npm run build`). Nell'immagine: `.output`, `bootstrap`, `server`, `shared`, `database`, `examples`, `package.json`, `RELEASE.json`, licenza, `NOTICE.md`, `CHANGELOG.md` e un `node_modules` minimo (`better-sqlite3` con un solo binario glibc per l'architettura, più `zod`). Nessun repository git, test, strumenti di sviluppo, dati, segreti, backup o file `.env`.
- Avvio: `node bootstrap/scripts/desktop-cli.mjs serve --detached --data-dir /data --port 3000` (il supervisore del desktop senza launcher): righe JSON su stdout (= `docker logs`), prepara `/data`, genera i segreti in `/data/config.env` al primo avvio, applica le migrazioni con **backup automatico prima di ogni migrazione**, tiene un solo server per cartella dati (`/data/.server.lock`) e su SIGTERM/SIGINT si ferma in ordine. Il comando del contenitore è `node bootstrap/scripts/desktop-cli.mjs`: per questo `docker run … <immagine> restore-backup …` esegue i comandi dei dati.
- Utente uid/gid 1000 (senza voce in `/etc/passwd`, quindi `HOME=/tmp`), `VOLUME /data`, `EXPOSE 3000`, `STOPSIGNAL SIGTERM`, etichette OCI (licenza PolyForm‑Noncommercial‑1.0.0), `HEALTHCHECK` reale: `/api/health` deve rispondere `status: "ready"` (database aperto, migrazioni applicate), con `fetch` e senza `curl`.
- Variabili fissate: `NITRO_HOST=0.0.0.0`, `HOST=0.0.0.0`, `SCATTAFRASE_ADVERTISE_LAN=0` (le interfacce del contenitore non sono raggiungibili dai telefoni: link e QR non le annunciano mai).

### Costruire le immagini da sorgente

Chi usa il registro o l'archivio della release **non** deve costruire nulla. Per costruire servono Docker con buildx, Node.js 24 e accesso a npm solo per il build:

```sh
git clone https://github.com/sterzuccio/scattafrase.git && cd scattafrase
git checkout v2.3.0-rc.1            # oppure il commit desiderato
npm ci                              # serve allo strumento di impacchettamento
node docker/build-images.mjs --work <cartella-di-lavoro-fuori-dal-repository> --gzip
# una sola architettura (per esempio su un computer arm64 o amd64 nativo):
node docker/build-images.mjs --work <cartella> --arches arm64 --gzip
```

Passi: `release:pack` del commit → contesto di build (`scattafrase-<versione>.tar.gz`, `assemble.mjs`, `healthcheck.mjs`, `.dockerignore`) → `docker buildx build` per `linux/arm64` e poi `linux/amd64` in sequenza (stadio builder sulla piattaforma nativa, senza emulazione) → `--load` con i tag locali `scattafrase:<versione>-<arch>` → `docker save` per architettura (ogni archivio contiene `scattafrase:<versione>-<arch>` e `scattafrase:<versione>`) → `SHA256SUMS` e `IMAGES_MANIFEST.json`. I tag `scattafrase:*` sono solo locali. Le immagini del registro hanno gli stessi manifesti e livelli degli archivi della release, con in più un indice multi‑architettura.

### Un solo contenitore per volume

Il proprietario della cartella dati tiene aperto per tutta la vita del processo un socket locale (`/data/.server.sock`); il kernel lo chiude da solo quando il processo termina in qualunque modo (anche `kill -9` o arresto del contenitore) e lo tiene aperto finché il processo vive, anche se è bloccato per minuti, sospeso (`SIGSTOP`, `docker pause`) o con la VM in pausa. Un secondo contenitore sullo stesso volume si connette al socket: se risponde, o non si riesce a stabilire altro, la cartella è **occupata** e il secondo si rifiuta con `in-use` (per l'utente: il secondo contenitore si riavvia di continuo e resta `health: starting`); solo un socket che nessuno ascolta prova che il proprietario è morto e viene recuperato subito. Nessun timeout decide mai che un proprietario è morto. Riavvio, ricreazione e `kill -9` ripartono quindi in pochi secondi. Il rifiuto di un secondo contenitore arriva dopo circa 30 s (arm64) o 50 s (amd64 emulato) perché il supervisore riprova fino a 20 volte: in quel tempo il secondo contenitore non apre né modifica nulla.

Casi conservativi (la cartella resta occupata finché qualcuno non rimuove `.server.lock` dopo aver verificato che nessun server giri): blocco senza socket lasciato da un altro spazio dei processi o da una versione 2.0.x; blocco illeggibile o corrotto; blocco di un avvio precedente su una cartella che non è un file system locale (bind mount da macOS in Docker Desktop, FUSE, 9p); qualunque residuo su un file system di rete. Un blocco lasciato da un'altra macchina (altro nome host) con il socket ormai chiuso viene invece recuperato da solo (provato: *healthy* in 4 s); resta occupato solo un blocco senza socket, che si rimuove con il comando della sezione 15. Dove il file system non può contenere socket (alcuni bind mount da macOS, FAT/exFAT, SMB) e per percorsi più lunghi di circa 100 byte il server usa un socket in `/tmp` o il solo file di blocco, con la stessa regola conservativa. Procedura: [OPERATIONS.md](OPERATIONS.md).

### Misure (Apple Silicon, Docker Desktop 29, immagine distroless)

Le prove sono in `docker/qa-docker.mjs`. **arm64 è nativo; amd64 è emulato**: per amd64 tempi e consumi non rappresentano una macchina x86.

| | arm64 (nativo) | amd64 (emulato) |
|---|---|---|
| Immagine (motore Docker, non compressa) | 268 MB | 261 MB |
| Avvio fino a *healthy* | 3,1 s | 4,2 s |
| `docker restart` fino a *healthy* | 3,4 s | 4,5 s |
| `kill -s KILL` e riavvio fino a *healthy* | 4,9 s | 6,0 s |
| Rifiuto di un secondo contenitore sullo stesso volume (`in-use`) | 33 s | 49 s |
| Arresto (`docker stop`) | 0,16 s, codice 0 | 0,16 s, codice 0 |
| RAM a riposo | 122 MiB | 212 MiB |
| RAM in partita (12 client e raffica di richieste) | 166 MiB | 279 MiB |
| Importazione di 20.000 soluzioni (80.000 indizi), limite 768 MiB | 5,9 s, picco 280 MiB | 8,0 s, picco 427 MiB |
| Stessa importazione con limite 1 GiB / 512 MiB | picco 291 / 272 MiB | picco 433 / 398 MiB |
| Processi | 15 | 15 |

Nessun `OOMKilled`, nemmeno a 512 MiB. 768 MiB è il limite qualificato: garantisce l'importazione di un file di 20.000 soluzioni con 4 indizi. Con limiti più bassi (Raspberry Pi o NAS configurati sotto circa 700 MiB) l'importazione standard è riuscita nelle prove ma non è garantita: un file grande, con indizi o note molto lunghi, può esaurire la memoria. Su questi dispositivi conviene importare file più piccoli.

### Problemi noti

- **Corretto: due server sullo stesso volume.** Il vecchio battito a 5 s con scadenza a 20 s permetteva a un secondo contenitore di prendere la cartella dati di un proprietario vivo ma bloccato. Riprodotto con contenitori veri e chiuso con il blocco gestito dal kernel descritto sopra. Non verificato su Windows (named pipe) né su NFS/SMB reali; i file system di rete restano non supportati.
- Il registro `ready` del supervisore mostra `urls` con `localhost:3000`: è solo informativo; link e QR usano l'URL pubblico.
- Docker Desktop (macOS/Windows) non rende raggiungibile l'IP del contenitore dal computer: non serve, si usa la porta pubblicata.
