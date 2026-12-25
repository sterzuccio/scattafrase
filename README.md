# ScattaFrase

**Italiano** · [English](docs/en/README.md) · [Français](docs/fr/README.md) · [Español](docs/es/README.md) · [Deutsch](docs/de/README.md)

> Gira la ruota. Scopri le lettere. Indovina la frase.

Gioco di parole multigiocatore offline per TV, computer e smartphone, da giocare in rete locale.

![Il Board durante una manche](docs/images/board-round.png)

[![Release](https://img.shields.io/github/v/release/sterzuccio/scattafrase?include_prereleases&sort=semver&label=release)](https://github.com/sterzuccio/scattafrase/releases) [![CI](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml) [![CodeQL](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml) [![Node.js 24](https://img.shields.io/badge/node-24%20LTS-339933)](https://nodejs.org/) [![Licenza: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/licenza-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE) ![5 languages](https://img.shields.io/badge/UI-it%20%7C%20en%20%7C%20fr%20%7C%20es%20%7C%20de-informational) [![GHCR](https://img.shields.io/badge/ghcr.io-2.3.0--rc.1-2496ED?logo=docker&logoColor=white)](https://github.com/sterzuccio/scattafrase/pkgs/container/scattafrase)

> **Pre-release di collaudo 2.3.0-rc.1** — [scarica dalla pagina della release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1). Non è la versione stabile; i pacchetti portatili e le immagini Docker sono sperimentali.

ScattaFrase è un progetto indipendente con un proprio design: non è affiliato, sponsorizzato o approvato da programmi televisivi, emittenti o titolari di marchi.

[Download](#download) · [Docker](#avvio-rapido-con-docker) · [Installazione](#installazione) · [Come si gioca](#come-si-gioca) · [Documentazione](#documentazione) · [Segnalazioni](#segnalazioni-e-suggerimenti) · [Licenza](#licenza)

## Funzioni principali

- Multigiocatore in rete locale (Wi-Fi o cavo), senza account e senza Internet durante il gioco.
- **Board** per la TV: tabellone 16:9 leggibile a distanza, in sola lettura.
- **Host**: pannello di conduzione da telefono o computer (partita, manche, suggerimenti, giocatori, giudizio delle risposte), oppure partita **senza presentatore**.
- **Giocatori** dallo smartphone, nel browser, senza installare app: si entra con il QR sul Board o con il codice della partita.
- Sei modalità di gioco, interfaccia in cinque lingue (italiano, inglese, francese, spagnolo, tedesco), effetti sonori sintetizzati e funzionanti offline.
- Stato del gioco deciso dal server: ruota, lettere e punteggi non dipendono dai telefoni e la soluzione arriva a Board e giocatori solo quando è stata indovinata.
- Partite e sessioni persistenti: chi ricarica la pagina o ritrova il server riavviato rientra come lo stesso giocatore.
- **Cataloghi offline**: Classico in cinque lingue, Junior e Famiglia in italiano, Personalizzato per le tue frasi (7.300 frasi e 29.200 indizi).
- Editor **Contenuti** per frasi, suggerimenti e ruote, con import ed export, backup e ripristino.
- Dati separati dall'applicazione, backup completo, aggiornamento e rollback; servizio systemd opzionale su Linux.

## Come si gioca

```text
                  RETE LOCALE (Wi-Fi o cavo)

                         SERVER
                computer o Raspberry Pi
                 con ScattaFrase avviato
                            |
          +-----------------+-----------------+
          |                 |                 |
        BOARD              HOST           GIOCATORI
    TV o monitor     telefono, tablet    smartphone o
    (tabellone)       o computer         tablet, uno a testa
```

1. Il computer che fa da server avvia il gioco; TV, Host e giocatori aprono nel browser una pagina del server, tutti nella stessa rete locale.
2. L'Host crea la partita; il Board mostra codice e QR e i giocatori entrano dal telefono scegliendo un nome.
3. A ogni manche compare una categoria e la frase mascherata. Si gira la ruota, si chiamano lettere, si risolve la frase; il server tiene turni, tempi e punteggi.
4. L'Host è l'unico a vedere la soluzione e giudica le risposte, oppure il server le giudica da solo nelle partite senza presentatore.

Regole complete: [**Guida utente**](docs/USER_GUIDE.md).

## Modalità di gioco

| Modalità | In breve |
|---|---|
| **Classic** | A turno si gira la ruota (24 settori con bonus e penalità), si chiamano consonanti, si comprano vocali e si risponde. |
| **Lettere nascoste** | Come Classic, ma le lettere già chiamate non vengono mostrate: bisogna ricordarle. |
| **Scopri e indovina** | L'Host scopre lettere, poi ogni giocatore a turno ha qualche secondo per rispondere; premio fisso, niente ruota. |
| **Flash** | Alcune caselle compaiono per pochi secondi; risponde chi si prenota per primo. |
| **Flash Progressive** | Flash a passi: ogni passo mostra più caselle ma il premio scende. |
| **A tempo** | Un giocatore corre contro il tempo su più frasi, con rivelazioni automatiche, bonus e penalità. |

## Schermate

Schermate reali con dati di esempio (interfaccia in italiano).

![Home](docs/images/home.png)
![Board in lobby: codice e QR per entrare](docs/images/board-lobby.png)
![Host durante una manche](docs/images/host-round.png)
![Player: il turno sul telefono](docs/images/player-turn.png)
![Editor dei contenuti](docs/images/editor.png)

## Download

**Come installare** (versione **2.3.0-rc.1**). TV e telefoni usano solo il browser: la scelta riguarda il computer che fa da server.

| Metodo | Requisiti | Architetture | Download | Stato delle prove e limiti |
|---|---|---|---|---|
| App per macOS | Mac con chip Apple, macOS 14 o successivo | arm64 | [`.dmg`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-macos-arm64.dmg) / `.zip` | prove automatiche; non firmata né notarizzata |
| Pacchetto Windows | PC Windows 10/11 a 64 bit | x64 | [`windows-x64.zip`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-windows-x64.zip) | runner Windows Server ospitato; non firmato; non su un PC fisico |
| Pacchetto Linux | PC Linux a 64 bit (glibc 2.28 o successiva) | x64 | [`linux-x64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-linux-x64.tar.gz) | runner Ubuntu ospitato; non su un PC fisico |
| **Docker dal registro** (NAS, mini PC, Raspberry Pi 4/5, computer con Docker) | Docker con Compose v2; nessun account, Git, Node.js o npm | amd64 e arm64, scelta automatica | `ghcr.io/sterzuccio/scattafrase:2.3.0-rc.1` — [avvio rapido](#avvio-rapido-con-docker) | Provato su runner nativi amd64 e arm64; non su NAS o Raspberry Pi fisici; solo 64 bit |
| Docker offline (archivio) | Docker; nessuna connessione sulla macchina | amd64 o arm64, da scegliere | [`docker-amd64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-amd64.tar.gz) / [`docker-arm64.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1-docker-arm64.tar.gz) | provato in un contenitore; non su NAS reali |
| Pacchetto sorgente | Node.js 24 LTS, familiarità con il terminale | 64 bit | [`scattafrase-2.3.0-rc.1.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.3.0-rc.1/scattafrase-2.3.0-rc.1.tar.gz) | vedi [Piattaforme](#piattaforme-e-limiti-noti) |

- **Disponibilità reale.** I file elencati sono allegati alla [release 2.3.0-rc.1](https://github.com/sterzuccio/scattafrase/releases/tag/v2.3.0-rc.1); esiste solo ciò che compare nell'elenco della pagina della release. L'immagine Docker si scarica senza login dal GitHub Container Registry.
- I pacchetti portatili e le immagini Docker sono **sperimentali**; i pacchetti per macOS e Windows **non sono firmati né notarizzati** e il sistema mostra un avviso al primo avvio. Istruzioni, verifica del checksum e avvertenze: [guida ai download](docs/DOWNLOADS.md).
- I download automatici «Source code» di GitHub contengono l'intero repository e **non** sono il pacchetto ufficiale.
- Verifica dei file: `sha256sum --check --ignore-missing SHA256SUMS` (macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`).

È una pre-release di collaudo: segnala problemi e suggerimenti con le [segnalazioni](https://github.com/sterzuccio/scattafrase/issues/new/choose).

## Avvio rapido con Docker

Serve solo Docker con Compose v2, su un sistema a 64 bit. Docker sceglie da solo la versione amd64 o arm64. Usa una cartella vuota e, al posto di `192.168.1.20`, l'indirizzo di rete locale del computer con Docker (macOS: `ipconfig getifaddr en0`; Linux: `hostname -I`; Windows: `ipconfig`).

macOS e Linux:

```sh
mkdir scattafrase && cd scattafrase
curl -fsSL -o compose.yaml https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml
echo "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" > .env
docker compose up -d
```

Windows (PowerShell):

```powershell
mkdir scattafrase; cd scattafrase
Invoke-WebRequest -Uri https://raw.githubusercontent.com/sterzuccio/scattafrase/main/docker/compose.ghcr.yaml -OutFile compose.yaml
Set-Content -Path .env -Value "SCATTAFRASE_PUBLIC_URL=http://192.168.1.20:8080" -Encoding ascii
docker compose up -d
```

Poi:

- `docker compose ps` mostra `healthy` quando il gioco è pronto; `docker compose logs -f` mostra i registri.
- Apri il Presentatore su `http://192.168.1.20:8080/host` e il Tabellone sulla TV su `http://192.168.1.20:8080/board`; i telefoni inquadrano il QR (stessa rete Wi‑Fi).
- Fermare: `docker compose stop`; riavviare: `docker compose start`. I dati restano in un volume Docker.
- Aggiornare: fai un backup, indica la nuova versione e poi `docker compose pull --policy always` e `docker compose up -d`. La versione fissata non cambia mai da sola; non esiste un tag `latest`.
- Backup, ripristino, NAS, Raspberry Pi, installazione senza Internet e problemi: [guida Docker](docs/DOCKER.md). `docker compose down -v` **cancella i dati**: non serve per aggiornare né per disinstallare.

## Installazione

Questa sezione riguarda il **pacchetto sorgente** (serve Node.js). Per le app macOS e i pacchetti Windows e Linux, che non richiedono Node.js, vedi la [guida ai download](docs/DOWNLOADS.md); per Docker l'[avvio rapido](#avvio-rapido-con-docker) e la [guida Docker](docs/DOCKER.md).

Installa il gioco **solo sul computer che farà da server**: su TV e telefoni basta un browser.

### Requisiti

- [Node.js](https://nodejs.org/en/download) **24 LTS a 64 bit** (da 24.15 in poi, serie 24) con npm 11.
- Circa 600 MB per il gioco, più spazio per i dati. Serve Internet solo durante l'installazione, per scaricare le dipendenze.
- Un browser moderno su TV, Host e telefoni, e una rete locale condivisa.

### Da un archivio di release

Con l'archivio e `SHA256SUMS` nella stessa cartella (Linux; su macOS usa `shasum -a 256 --check --ignore-missing SHA256SUMS`):

```bash
sha256sum --check --ignore-missing SHA256SUMS &&
  mkdir -p "$HOME/scattafrase" &&
  tar -xzf scattafrase-<versione>.tar.gz -C "$HOME/scattafrase" &&
  cd "$HOME/scattafrase/scattafrase-<versione>" &&
  ./bootstrap/install.sh &&
  ./bootstrap/start.sh
```

Per gli avvii successivi basta `./bootstrap/start.sh` dalla stessa cartella. Per Windows, directory dati, configurazione e risoluzione dei problemi vedi [Installazione](docs/INSTALL.md).

### Dai sorgenti

```bash
git clone https://github.com/sterzuccio/scattafrase.git
cd scattafrase
npm ci --omit=dev --no-audit --no-fund
npm run release:pack
npm run release:verify -- dist/scattafrase-<versione>.tar.gz
cd dist
```

Ora sei nella cartella con l'archivio e il file di controllo: prosegui con i comandi della sezione precedente. Su Windows usa `npm.cmd` al posto di `npm`.

## Rete locale e collegamento dei dispositivi

Dopo l'avvio il server stampa gli indirizzi da usare. Con la porta predefinita:

- **Board** (TV): `http://<indirizzo-del-server>:3000/board`, poi il codice della partita;
- **Host**: `http://<indirizzo-del-server>:3000/host`, tenuto privato perché mostra le soluzioni;
- **Giocatori**: inquadrano il QR sul Board o aprono `/join` e digitano il codice.

Sul computer del server si può usare `localhost`; sugli altri dispositivi serve l'indirizzo di rete locale stampato all'avvio (per esempio `192.168.1.50`). Evita reti ospiti che isolano i dispositivi e consenti a Node.js di ricevere connessioni sulla rete privata. Lo stato del server è su `/api/health` (`"status":"ready"`, versione e schema).

## Catalogo disponibile

7.300 frasi e 29.200 indizi (quattro per frase), tutti inclusi e disponibili offline:

- **Classico**: 5.800 frasi in cinque lingue (italiano 3.000, inglese 1.000, spagnolo, francese e tedesco 600 ciascuna).
- **Junior**: 1.500 frasi **solo italiane**, in tre fasce d'età.
- **Famiglia**: 1.301 frasi italiane idonee (selezionate tra quelle Junior), con il preset Compleanno.
- **Personalizzato**: solo i contenuti che crei o importi tu.

La **lingua dell'interfaccia** (cinque lingue) è indipendente dalla **lingua delle frasi**; Junior e Famiglia sono per ora solo in italiano. Informazioni e perimetro dei diritti: [catalogo](https://github.com/sterzuccio/scattafrase/blob/main/docs/content/README.md).

## Documentazione

La documentazione è disponibile in cinque lingue.

| Lingua | Panoramica | Installazione | Gestione | Guida utente |
|---|---|---|---|---|
| Italiano | questo file | [INSTALL](docs/INSTALL.md) | [OPERATIONS](docs/OPERATIONS.md) | [USER_GUIDE](docs/USER_GUIDE.md) |
| English | [README](docs/en/README.md) | [INSTALL](docs/en/INSTALL.md) | [OPERATIONS](docs/en/OPERATIONS.md) | [USER_GUIDE](docs/en/USER_GUIDE.md) |
| Français | [README](docs/fr/README.md) | [INSTALL](docs/fr/INSTALL.md) | [OPERATIONS](docs/fr/OPERATIONS.md) | [USER_GUIDE](docs/fr/USER_GUIDE.md) |
| Español | [README](docs/es/README.md) | [INSTALL](docs/es/INSTALL.md) | [OPERATIONS](docs/es/OPERATIONS.md) | [USER_GUIDE](docs/es/USER_GUIDE.md) |
| Deutsch | [README](docs/de/README.md) | [INSTALL](docs/de/INSTALL.md) | [OPERATIONS](docs/de/OPERATIONS.md) | [USER_GUIDE](docs/de/USER_GUIDE.md) |

Altri documenti: [Quale download scegliere](docs/DOWNLOADS.md) · [Docker](docs/DOCKER.md) · [Dipendenze](docs/DEPENDENCIES.md) · [Licenze di terze parti](docs/THIRD_PARTY_LICENSES.md) · [Changelog](CHANGELOG.md).

## Piattaforme e limiti noti

| Piattaforma | Come | Stato delle prove |
|---|---|---|
| macOS Apple Silicon | app (DMG o ZIP) | prove automatiche; non firmata né notarizzata; nessuna prova su altri Mac fisici |
| Windows 10/11 x64 | ZIP portatile, oppure pacchetto sorgente | prova nativa su un runner Windows Server ospitato; non firmato; **non su un PC Windows 10/11 fisico** |
| Linux x64 | tar.gz portatile, oppure pacchetto sorgente | prova su runner Ubuntu ospitato; non su un PC Linux fisico |
| Docker amd64 e arm64 | immagine dal GitHub Container Registry, oppure archivio caricato in locale | prove in contenitore (vedi [Download](#download)); non su NAS reali |
| Raspberry Pi 4 e 5 (64 bit) | Docker (arm64, scelto da solo), oppure pacchetto sorgente | **non provato su hardware fisico** |
| macOS su Intel | pacchetto sorgente | **non ancora validato** su un Mac fisico |
| Raspberry Pi OS a 32 bit, armv7, Pi 3 o precedenti | — | non supportati |

Un file è disponibile solo se compare nell'elenco allegato alla release. Una serata completa con TV e telefoni reali non è ancora stata validata: le segnalazioni di chi prova queste configurazioni sono benvenute. Importazioni grandi: fino a 20.000 soluzioni con 768 MiB di memoria al server; con meno di circa 700 MiB i file molto grandi non sono garantiti (il gioco li rifiuta prima di iniziare).

## Segnalazioni e suggerimenti

Per un malfunzionamento, una proposta, un suggerimento, un errore nel catalogo o nella documentazione apri una [segnalazione](https://github.com/sterzuccio/scattafrase/issues/new/choose) con il modulo adatto. Indica versione (da `/api/health`), sistema, browser, dispositivo e modalità di gioco. Non allegare password, token, database, backup, `config.env` o indirizzi privati.

## Sicurezza

- Usa ScattaFrase solo in una **rete locale fidata**. Non è pensato per essere esposto a Internet: niente inoltro delle porte sul router, tunnel o accessi remoti.
- Non ci sono account: chi è nella rete e conosce l'indirizzo può aprire Board e lobby; l'identità di Host e giocatori è decisa dal server con sessioni nel browser.
- L'editor dei contenuti senza `SCATTAFRASE_EDITOR_PASSWORD` si apre solo dal computer del server; con la password (almeno 10 caratteri) serve l'accesso ovunque. Con un proxy inverso locale imposta prima la password.
- `config.env` contiene il segreto delle sessioni e i backup contengono dati di gioco: non pubblicarli.

Per segnalare una vulnerabilità usa la segnalazione privata di GitHub (Private Vulnerability Reporting), senza aprire una segnalazione pubblica: vedi [SECURITY.md](https://github.com/sterzuccio/scattafrase/blob/main/SECURITY.md).

## Contribuire

In questa prima fase sono benvenute segnalazioni, proposte e suggerimenti. I contributi esterni di codice, catalogo e traduzioni non sono ordinariamente accettati. Dettagli in [CONTRIBUTING.md](https://github.com/sterzuccio/scattafrase/blob/main/CONTRIBUTING.md).

## Sviluppo

Stack: Node.js 24 LTS, Nuxt 4, Vue 3, TypeScript, Socket.IO, SQLite (`better-sqlite3`), Vitest, Playwright. npm è l'unico gestore di pacchetti e le dipendenze si installano solo dal lockfile (`npm ci`); gli script di installazione delle dipendenze sono bloccati salvo decisioni esplicite ([Dipendenze](docs/DEPENDENCIES.md)).

```bash
npm run setup        # .env con segreto generato, npm ci, Chromium per i test, verifica, migrazioni
npm run dev          # server di sviluppo su 0.0.0.0:3000, raggiungibile dalla LAN
npm run test:gate    # verifica, catalogo, typecheck, test unitari e di integrazione, build, E2E
```

Il server di sviluppo non va esposto fuori dalla rete locale.

## Licenza

ScattaFrase è **source-available per uso non commerciale** con la licenza **PolyForm Noncommercial 1.0.0** (non è una licenza open source approvata OSI). L'uso commerciale richiede un'autorizzazione separata del titolare. Testo completo: [`LICENSE`](LICENSE); dettagli e perimetro: [`NOTICE.md`](NOTICE.md). Le dipendenze di terze parti mantengono le proprie licenze: [`docs/THIRD_PARTY_LICENSES.md`](docs/THIRD_PARTY_LICENSES.md).

Il catalogo originale di frasi e indizi e gli altri componenti originali sono offerti con la stessa licenza, entro i diritti effettivamente detenuti dal titolare, che può concedere licenze commerciali separate. Restano fuori fatti, materiale di pubblico dominio, proverbi tradizionali, titoli e nomi propri, materiali di terzi, font e icone. Nessuna licenza sui marchi è concessa.

## Changelog

Storia delle versioni: [`CHANGELOG.md`](CHANGELOG.md).

Copyright © 2026 Stefano Foresta.
