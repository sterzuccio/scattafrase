# ScattaFrase

**Italiano** · [English](docs/en/README.md) · [Français](docs/fr/README.md) · [Español](docs/es/README.md) · [Deutsch](docs/de/README.md)

> Gira la ruota. Scopri le lettere. Indovina la frase.

Gioco di parole multigiocatore offline per TV, computer e smartphone, da giocare in rete locale.

![Il Board durante una manche](docs/images/board-round.png)

[![Release](https://img.shields.io/github/v/release/sterzuccio/scattafrase?include_prereleases&sort=semver&label=release)](https://github.com/sterzuccio/scattafrase/releases) [![CI](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml) [![CodeQL](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml) [![Node.js 24](https://img.shields.io/badge/node-24%20LTS-339933)](https://nodejs.org/) [![Licenza: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/licenza-PolyForm%20Noncommercial%201.0.0-blue)](LICENSE) ![5 languages](https://img.shields.io/badge/UI-it%20%7C%20en%20%7C%20fr%20%7C%20es%20%7C%20de-informational)

> **Release candidate 2.0.0-rc.2** — [scarica la pre-release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.0.0-rc.2). Non è ancora la versione stabile.

ScattaFrase è un progetto indipendente con un proprio design: non è affiliato, sponsorizzato o approvato da programmi televisivi, emittenti o titolari di marchi.

[Download](#download) · [Installazione](#installazione) · [Come si gioca](#come-si-gioca) · [Documentazione](#documentazione) · [Segnalazioni](#segnalazioni-e-suggerimenti) · [Licenza](#licenza)

## Funzioni principali

- Multigiocatore in rete locale (Wi-Fi o cavo), senza account e senza Internet durante il gioco.
- **Board** per la TV: tabellone 16:9 leggibile a distanza, in sola lettura.
- **Host**: pannello di conduzione da telefono o computer (partita, manche, suggerimenti, giocatori, giudizio delle risposte), oppure partita **senza presentatore**.
- **Giocatori** dallo smartphone, nel browser, senza installare app: si entra con il QR sul Board o con il codice della partita.
- Sei modalità di gioco, interfaccia in cinque lingue (italiano, inglese, francese, spagnolo, tedesco), effetti sonori sintetizzati e funzionanti offline.
- Stato del gioco deciso dal server: ruota, lettere e punteggi non dipendono dai telefoni e la soluzione arriva a Board e giocatori solo quando è stata indovinata.
- Partite e sessioni persistenti: chi ricarica la pagina o ritrova il server riavviato rientra come lo stesso giocatore.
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

**Disponibile la seconda release candidate pubblica: [ScattaFrase 2.0.0-rc.2](https://github.com/sterzuccio/scattafrase/releases/tag/v2.0.0-rc.2)** (pre-release, non ancora la versione stabile).

- Pacchetto ufficiale: [`scattafrase-2.0.0-rc.2.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0-rc.2/scattafrase-2.0.0-rc.2.tar.gz) e [`SHA256SUMS`](https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0-rc.2/SHA256SUMS). È un pacchetto sorgente da installare con gli script inclusi, non un installer eseguibile.
- I download automatici «Source code» di GitHub contengono l'intero repository e **non** sono il pacchetto ufficiale.
- Verifica: `sha256sum --check --ignore-missing SHA256SUMS` (macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`).
- Installazione: estrai l'archivio, poi `./bootstrap/install.sh` e `./bootstrap/start.sh` (vedi [Installazione](#installazione)).

È una release candidate: segnala problemi e suggerimenti con le [segnalazioni](https://github.com/sterzuccio/scattafrase/issues/new/choose).

## Installazione

Installa il gioco **solo sul computer che farà da server**: su TV e telefoni basta un browser.

### Requisiti

- [Node.js](https://nodejs.org/en/download) **24 LTS a 64 bit** (da 24.15 in poi, serie 24) con npm 11.
- Circa 600 MB per il gioco, più spazio per i dati. Serve Internet solo durante l'installazione, per scaricare le dipendenze.
- Un browser moderno su TV, Host e telefoni, e una rete locale condivisa.

### Da un archivio di release

Con l'archivio e `SHA256SUMS` nella stessa cartella (Linux; su macOS usa `shasum -a 256 -c SHA256SUMS`):

```bash
sha256sum -c SHA256SUMS &&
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

Il catalogo fornito è **solo italiano**: 3.000 frasi, ciascuna con quattro suggerimenti, in 30 categorie e tre livelli di difficoltà. Con la pagina **Contenuti** si possono aggiungere frasi e ruote proprie, in altre lingue comprese; il catalogo italiano è l'unico distribuito. Informazioni e perimetro dei diritti: [catalogo](https://github.com/sterzuccio/scattafrase/blob/main/docs/content/README.md).

## Documentazione

La documentazione è disponibile in cinque lingue.

| Lingua | Panoramica | Installazione | Gestione | Guida utente |
|---|---|---|---|---|
| Italiano | questo file | [INSTALL](docs/INSTALL.md) | [OPERATIONS](docs/OPERATIONS.md) | [USER_GUIDE](docs/USER_GUIDE.md) |
| English | [README](docs/en/README.md) | [INSTALL](docs/en/INSTALL.md) | [OPERATIONS](docs/en/OPERATIONS.md) | [USER_GUIDE](docs/en/USER_GUIDE.md) |
| Français | [README](docs/fr/README.md) | [INSTALL](docs/fr/INSTALL.md) | [OPERATIONS](docs/fr/OPERATIONS.md) | [USER_GUIDE](docs/fr/USER_GUIDE.md) |
| Español | [README](docs/es/README.md) | [INSTALL](docs/es/INSTALL.md) | [OPERATIONS](docs/es/OPERATIONS.md) | [USER_GUIDE](docs/es/USER_GUIDE.md) |
| Deutsch | [README](docs/de/README.md) | [INSTALL](docs/de/INSTALL.md) | [OPERATIONS](docs/de/OPERATIONS.md) | [USER_GUIDE](docs/de/USER_GUIDE.md) |

Altri documenti: [Dipendenze](docs/DEPENDENCIES.md) · [Licenze di terze parti](docs/THIRD_PARTY_LICENSES.md) · [Changelog](CHANGELOG.md).

## Piattaforme e limiti noti

| Piattaforma | Stato |
|---|---|
| macOS su Apple Silicon (arm64) | verificata in esecuzione |
| Linux x64 (container) | verificata in esecuzione |
| Raspberry Pi 4 e 5 con Raspberry Pi OS a 64 bit | supportata sulla carta, **non ancora validata** su hardware fisico |
| Windows 10/11 nativo | script `.cmd` e PowerShell provati su un runner Windows Server ospitato, **non su desktop Windows 10/11 né in rete fisica**; dalla 2.0.0-rc.2 non serve più `--no-check` (la 2.0.0-rc.1 lo richiedeva) |
| macOS su Intel | **non ancora validato** |
| Raspberry Pi OS a 32 bit, armv7, Pi 3 o precedenti | non supportati |

Una serata completa con TV e telefoni reali non è ancora stata validata. Le segnalazioni di chi prova queste configurazioni sono benvenute. Non sono disponibili installer né immagini Docker.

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
