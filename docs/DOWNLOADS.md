# ScattaFrase — Quale download scegliere

**Italiano** · [English](en/DOWNLOADS.md) · [Français](fr/DOWNLOADS.md) · [Español](es/DOWNLOADS.md) · [Deutsch](de/DOWNLOADS.md)

Questa guida riguarda la versione **2.3.0-rc.1** (pre-release di collaudo). Spiega quale file scaricare, come verificarlo e come avviare il gioco con i pacchetti per computer e con Docker. Per il pacchetto sorgente vedi [INSTALL.md](INSTALL.md); per l'uso quotidiano, i backup e gli aggiornamenti vedi [OPERATIONS.md](OPERATIONS.md); per giocare vedi [USER_GUIDE.md](USER_GUIDE.md).

TV e telefoni usano solo il browser: la scelta riguarda il computer che fa da server.

## Quale download scegliere

| Hai… | Scarica | Serve Node.js? |
|---|---|---|
| Un Mac con chip Apple (M1 o successivo), macOS 14 o successivo | [`scattafrase-2.3.0-rc.1-macos-arm64.dmg`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-macos-arm64.dmg) (oppure `.zip`) | No |
| Un PC Windows a 64 bit | [`scattafrase-2.3.0-rc.1-windows-x64.zip`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-windows-x64.zip) | No |
| Un PC Linux a 64 bit | [`scattafrase-2.3.0-rc.1-linux-x64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-linux-x64.tar.gz) | No |
| Un NAS, un mini PC, un Raspberry Pi 4/5 a 64 bit o un computer con Docker | nessun file: l'immagine `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` si scarica con Docker (vedi [Docker](#docker)) | No (serve Docker) |
| Una macchina con Docker ma senza Internet | [`scattafrase-2.3.0-rc.1-docker-amd64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-amd64.tar.gz) (Intel/AMD) o [`scattafrase-2.3.0-rc.1-docker-arm64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-arm64.tar.gz) (ARM) | No (serve Docker) |
| Familiarità con il terminale, o un sistema non elencato sopra | [`scattafrase-2.3.0-rc.1.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1.tar.gz) (pacchetto sorgente) | Sì, Node.js 24 LTS |

Ogni release elenca nella sua pagina i file **realmente allegati**: se un file non compare nell'elenco, non è disponibile per quella release. I download automatici «Source code» di GitHub non sono pacchetti ufficiali.

**Stato delle prove.** I pacchetti portatili e le immagini Docker sono **sperimentali**. Sono stati provati con test automatici, su runner ospitati di GitHub o in contenitori. **Non sono ancora stati provati su dispositivi fisici**: PC Windows 10/11, PC Linux, Mac Intel, Raspberry Pi, NAS e una serata completa con TV e telefoni reali. Le segnalazioni di chi li prova sono benvenute.

**Firma.** I pacchetti per macOS e Windows **non sono firmati né notarizzati** (nessun certificato a pagamento): il sistema mostrerà un avviso al primo avvio. Verifica sempre il checksum prima di aprirli.

## Lingue e pubblici nei pacchetti

Tutti i pacchetti contengono gli stessi cataloghi, già disponibili offline: **Classico** in cinque lingue (italiano, inglese, spagnolo, francese, tedesco; 5.800 frasi), **Junior** (1.500 frasi italiane) e **Famiglia** (1.301 frasi italiane idonee), più **Personalizzato** per le tue frasi. La lingua dell'interfaccia (cinque lingue) è indipendente dalla lingua delle frasi. **Junior e Famiglia sono per ora solo in italiano.** Dettagli in [USER_GUIDE.md](USER_GUIDE.md#pubblico-cataloghi-e-contenuti-personali).

## Verificare il download

Metti il file e `SHA256SUMS` della stessa release nella stessa cartella.

- Linux: `sha256sum --check --ignore-missing SHA256SUMS`
- macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`
- Windows PowerShell: `Get-FileHash .\scattafrase-2.3.0-rc.1-windows-x64.zip -Algorithm SHA256` e confronta il risultato con la riga corrispondente di `SHA256SUMS`.

**Se l'impronta non coincide, non aprire il file.** I file `scattafrase-*` della release hanno anche un'attestazione di provenienza (il file `SHA256SUMS` no): `gh attestation verify <file> --repo sterzuccio/scattafrase`.

## macOS (Apple Silicon)

1. Apri il `.dmg` e trascina ScattaFrase in Applicazioni (con lo `.zip`: decomprimi e sposta l'app).
2. Al primo avvio macOS può dire che non può verificare lo sviluppatore. Apri *Impostazioni di Sistema → Privacy e sicurezza* e premi **Apri comunque**.
3. Consenti le connessioni in arrivo quando richiesto: senza, i telefoni non entrano.
4. Premi **Nuova partita**: l'Host si apre nel browser. Il menu **Rete** sceglie la rete dei telefoni.

I dati (partite, frasi, backup) stanno in `~/Library/Application Support/ScattaFrase Desktop/`, separati dall'app: per aggiornare sostituisci l'app, per disinstallare trascinala nel Cestino (i dati restano). Prima di aggiornare fai un backup dalla finestra **Gestione dati**.

## Windows (x64)

1. **Estrai tutta la cartella** dello ZIP (non avviare il programma dall'interno dello ZIP) in un percorso che puoi scrivere, per esempio in Documenti.
2. Apri `ScattaFrase.exe`. Se compare «PC protetto da Windows», premi *Ulteriori informazioni → Esegui comunque*.
3. Nel messaggio del firewall consenti l'accesso alla **rete privata**: senza, i telefoni non entrano (un account standard può non poterlo concedere; il gioco sul PC funziona comunque).
4. Si apre il pannello di controllo nel browser. Per fermare il gioco usa **Esci da ScattaFrase**.

I dati stanno in `%LOCALAPPDATA%\ScattaFrase Desktop`. Per aggiornare sostituisci la cartella del programma; i dati restano.

## Linux (x64)

1. `mkdir -p ~/scattafrase-desktop && tar -xzf scattafrase-2.3.0-rc.1-linux-x64.tar.gz -C ~/scattafrase-desktop`
2. Avvia `ScattaFrase` dalla cartella estratta (oppure `ScattaFrase.desktop`: alcuni file manager chiedono prima il permesso di eseguirlo).
3. Si apre il pannello di controllo nel browser. Serve glibc 2.28 o successiva. Non c'è AppImage.

I dati stanno in `~/.local/share/scattafrase-desktop` (o `$XDG_DATA_HOME/scattafrase-desktop`).

## Docker

**Dal registro (consigliato).** L'immagine `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` è nel GitHub Container Registry: si scarica senza account e senza login, e Docker sceglie da solo la versione amd64 o arm64. Servono Docker Engine o Docker Desktop con Compose v2 e un sistema a 64 bit (Raspberry Pi: sistema a 64 bit; a 32 bit non è supportato). In una cartella vuota, con l'indirizzo di rete locale del computer al posto di `192.168.1.20`:

```sh
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml
echo "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" > .env
docker compose up -d
```

Comandi per Windows PowerShell, NAS, Raspberry Pi, aggiornamenti, backup e problemi: [guida Docker](DOCKER.md).

**Senza Internet (archivio).** Per una macchina offline scarica l'archivio della sua architettura (vedi la tabella sopra) e caricalo con `docker load`; poi avvia con `docker/compose.yaml`, che non scarica mai nulla. I passi sono nella [guida Docker](DOCKER.md#14-installazione-offline-senza-registro).

- `SCATTAFRASE_PUBLIC_URL` è obbligatoria: è l'indirizzo che compare nei link e nel QR (per esempio `http://192.168.1.20:8080`).
- Apri Tabellone `…/board`, Presentatore `…/host`, giocatori `…/join`.
- L'editor **Contenuti** resta chiuso finché non imposti `SCATTAFRASE_EDITOR_PASSWORD` (almeno 10 caratteri).
- I dati stanno in un volume Docker con nome (lo stesso per registro e archivio). Non usare cartelle di rete (NFS, SMB) per i dati.
- Fermare senza perdere i dati: `docker compose stop`. Il comando `docker compose down -v` **cancella anche i dati**: non serve per aggiornare.
- Non esporre mai la porta a Internet.

## Aggiornare e fare i backup

I tuoi dati stanno fuori dal gioco: sostituire il gioco non li tocca. **Prima di aggiornare fai un backup** e copialo, insieme al suo file `.sha256`, su un'altra memoria. Passando dalla 2.0.0-rc.2 lo schema dei dati resta lo stesso e i cataloghi ufficiali compaiono al primo avvio senza toccare le tue frasi. Una versione più vecchia non apre dati più nuovi: si ferma con un messaggio e non cambia nulla.

## Se qualcosa non va

- **I telefoni non entrano**: devono essere sulla stessa rete del computer (non dati mobili, non una rete ospiti che isola i dispositivi). Consenti la connessione in arrivo al firewall e disattiva le VPN.
- **Il QR mostra l'indirizzo sbagliato**: scegli la rete giusta dal menu **Rete** (o, con Docker, correggi `SCATTAFRASE_PUBLIC_URL`) e riapri il Board.
- **Il sistema blocca l'app** (macOS o Windows): è atteso, i pacchetti non sono firmati; vedi sopra come aprirli dopo aver verificato il checksum.
- **Porta occupata** o altri errori di avvio: il pacchetto mostra un messaggio; per il pacchetto sorgente vedi [INSTALL.md](INSTALL.md#9-risoluzione-dei-problemi).

Per segnalare un problema: [segnalazioni](https://github.com/sterzuccio/scattafrase/issues/new/choose) (versione, sistema, browser; senza password, token, database o backup).
