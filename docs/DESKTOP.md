# ScattaFrase Desktop

> **Stato: pre-release sperimentale.** I pacchetti desktop non hanno firma Developer ID, notarizzazione né firma Authenticode: il sistema operativo può mostrare avvisi all'apertura (vedi «Firma, Gatekeeper e limiti»). La distribuzione sorgente è indipendente e non cambia.

## Decisione architetturale

Obiettivo: un'app da aprire con un doppio clic, senza Node.js, npm, Homebrew, Docker o terminale, che riusa **il server, l'interfaccia, il database e il realtime esistenti** (nessuna seconda implementazione).

| | A. Launcher nativo leggero + runtime Node incorporato + browser di sistema | B. Launcher multipiattaforma leggero | C. Electron |
|---|---|---|---|
| Scelta | **sì, per macOS** | contratto riusabile per Windows/Linux (stesso supervisore) | scartato |
| Download (misurato / documentato) | ZIP 46,5 MB, DMG 54,8 MB (app completa: launcher, Node.js, server, catalogo) | simile (runtime Node + launcher) | solo il runtime Electron 45.8.2 per macOS arm64 è uno ZIP da 115,6 MB (asset ufficiale), prima di server e dati |
| Installato | 160,8 MB (Node.js 116,5 MB) | idem | > 250 MB stimati: Chromium incorporato in più del runtime Node necessario al server |
| RAM a riposo (misurata) | launcher 93 MB, server 135 MB, supervisore 134 MB | idem | un processo Chromium per finestra in più |
| CPU a riposo | 0,00 % | 0,00 % | non nulla (renderer/GPU) |
| Offline al primo avvio | sì (misurato in sandbox senza rete) | sì | sì |
| Dipendenze di compilazione | Xcode command line tools (già presenti) | dipendono dal toolkit | Node + toolchain Electron |
| Accessibilità / multilingua | controlli AppKit nativi, 5 lingue | dipende dal toolkit | web |
| Sicurezza | macOS: nessuna porta di controllo, il launcher parla col supervisore solo via pipe | Windows/Linux: pannello locale su `127.0.0.1` con chiave casuale (vedi sotto) | superficie IPC e Chromium da aggiornare |
| Aggiornamenti | manuali (sostituzione del bundle); nessun auto-update | idem | tipicamente auto-update (non voluto) |
| Licenze | Node.js (MIT), software già in uso | n/d | MIT, ma Chromium e dipendenze in più da elencare |
| Costi | 0 | 0 | 0 |

Tauri non è stato valutato in pratica: non c'è una toolchain Rust (`cargo` assente) e D3 chiede di evitare toolchain invasive.
Motivo della scelta A: soddisfa D2 (launcher leggero + browser di sistema), D4 (runtime incorporato) e D5 (offline) con il minimo di codice nuovo (circa 800 righe Swift, stringhe comprese, e 600 di supervisore e logica pura), riusa il server esistente e lascia a Windows e Linux lo stesso contratto.

## Caratteristiche

- **Rete.** Il supervisore elenca le interfacce IPv4 (`classifyInterfaces`), le classifica (Wi‑Fi, cavo, rete locale, altra, virtuale, VPN) usando `networksetup -listallhardwareports` e la route predefinita (`route -n get default`), scarta loopback e link‑local, e sceglie in automatico la migliore **mai** una VPN o un'interfaccia virtuale. L'utente può scegliere a mano dal menu *Rete* (salvato in `desktop-network.json`, solo un nome valido o `auto`). Se la rete scelta sparisce si torna ad automatico con un avviso. Cambi di rete a runtime: l'indirizzo e il QR si aggiornano entro ~1,5 s **senza riavviare il server**; il server legge lo stesso file a ogni richiesta (`SCATTAFRASE_NETWORK_PREFERENCE_FILE`, `server/lib/lobby/network-preference.ts`) così anche il QR dell'interfaccia web (Host/Board) segue la scelta. Il firewall, le VPN e le impostazioni di rete non vengono mai modificati; nessuna porta pubblica, nessun UPnP.
- **Rete: coerenza.** Il supervisore scrive in `desktop-network-effective.json` l'interfaccia risolta (scelta dell'utente o automatica); il server la usa solo per gli indirizzi che **annuncia** (link e QR), non per la politica di origine, che continua ad accettare tutte le interfacce (un telefono con un QR vecchio non viene respinto).
- **QR doppio.** *Giocatori* (`/join`) e *Presentatore (telefono)* (`/host`): contengono solo l'indirizzo, nessun token, cookie, percorso o soluzione (verificato decodificando l'immagine mostrata).
- **Un solo pulsante principale.** `/host` continua la partita del browser se esiste e propone «crea» altrimenti: Nuova partita, Riprendi e Presentatore erano la stessa destinazione. Ora c'è un pulsante che dice **Nuova partita** o **Riprendi partita** secondo lo stato reale (lettura SQLite), più Tabellone e Contenuti.
- **Gestione dati.** Finestra con elenco dei backup, crea, verifica, ripristina (con conferma, avviso se c'è una partita in corso, copia `pre-restore` automatica, arresto e riavvio del servizio), scelta di un archivio da file, apertura delle cartelle. Usa gli strumenti esistenti (`data-backup.ts`): stesso formato, verifica di checksum/manifesto/integrità/schema, applicazione atomica con rollback; mai un ripristino mentre un server scrive (rifiutato con codice `in-use`, anche se il gioco è stato avviato da un'altra copia dell'app).
- **Provenienza del runtime.** `desktop/verify-node-release.mjs` verifica la firma OpenPGP (EdDSA/RSA) di `SHASUMS256.txt` senza `gpg`, poi il digest dell'archivio. Ancore di fiducia: i fingerprint dei rilasciatori devono essere **sia** nel README del tag `nodejs/node` della stessa versione **sia** fissati in `desktop/runtime-pins.json`; firma accettata solo dalla **chiave primaria** (le sottochiavi servite dal keyserver sono rifiutate perché le firme di legame non sono valutate). Limiti dichiarati: scadenza e revoca delle chiavi non valutate; il materiale della chiave arriva da keys.openpgp.org. Controllo negativo: un archivio alterato fallisce.
- **Gate E2E parallelo.** Cause dimostrate: (1) i limiti di frequenza per IP (60 connessioni Socket.IO, 40 ingressi…) sono condivisi da tutti i browser di una run parallela perché arrivano da `127.0.0.1`; sotto carico le riconnessioni li esauriscono («Connessione persa…», `RATE_LIMITED`); (2) le fixture facevano `SELECT` poi `UPDATE` in una transazione differita sullo stesso database del server: se il server committa nel mezzo SQLite WAL risponde subito `SQLITE_BUSY_SNAPSHOT` («database is locked»). Correzioni: transazioni `IMMEDIATE` nelle fixture e `SCATTAFRASE_RATE_LIMIT_SCALE` (1–50, predefinito 1, mai oltre) impostato a 10 solo dal runner E2E; il limitatore resta coperto dai test di integrazione con i limiti reali.

## Contratto del supervisore (valido per macOS, Windows, Linux)

Il launcher avvia, con il Node.js incorporato, `bootstrap/scripts/desktop-cli.mjs serve [--data-dir DIR] [--port N]` e legge righe JSON su stdout:

| Evento | Significato |
|---|---|
| `phase` (`prepare`, `migrate`, `start`) | avanzamento |
| `ready` (`adopted`, `pid`, `port`, `urls`, `localNet`, `dataDir`, `version`) | gioco pronto; `adopted: true` se il server era già avviato da un altro supervisore |
| `game` (`resumable`, `playing`) | c'è una partita da riprendere / in corso (lettura SQLite in sola lettura, mai in scrittura) |
| `network` (`localNet`: interfacce, selezione, modalità, `urls`) | rete cambiata o scelta dall'utente |
| `warning` `port-moved` | la porta preferita era occupata |
| `error` (`code`, `detail`) | codici stabili localizzati dal launcher: `data-newer`, `data-incompatible`, `data-dir-invalid`, `data-dir-not-dedicated`, `data-dir-unwritable`, `config-invalid`, `backup-failed`, `disk-full`, `db-corrupt`, `db-unavailable`, `missing-files`, `migration-failed`, `restore-in-progress`, `in-use`, `port-unavailable`, `start-timeout`, `server-exited`, `unknown` |
| `stopped` | arresto concluso |

Arresto: SIGTERM al supervisore **oppure chiusura del suo stdin** (se il launcher muore, il server non resta orfano). Comandi dal launcher su stdin (una riga JSON): `select-network`, `refresh-network`. Altri comandi: `detect-source`, `import-source --from DIR`, `status`, `diagnostics`, `backups`, `backup-create`, `backup-verify`, `restore-backup`. Backup, verifica e ripristino riusano `scattafrase.mjs backup|verify|restore` (nessun formato nuovo).

Ciclo di vita: preparazione runtime (nessun `npm`, nessun download) → cartella dati sicura (`0700`, `config.env` `0600`, segreto generato localmente) → migrazioni con backup completo prima di ogni migrazione → porta (3000, altrimenti la prima libera fino a 3099; una porta è libera solo se lo sono `127.0.0.1`, `0.0.0.0` e `::`) → server → readiness reale (`/api/health` + lock con il pid del figlio) → monitoraggio. Istanza unica per cartella dati (lock del server): un secondo supervisore **adotta** il server esistente e non lo ferma mai. Un servizio estraneo sulla porta non viene mai toccato. Nessuna telemetria, nessuna chiamata di rete in uscita; il supervisore non apre porte di controllo (su Windows e Linux il pannello locale è dell'app host, vedi sotto).

## Dati e primo avvio

- Cartella dati predefinita: `~/Library/Application Support/ScattaFrase Desktop/` (`SCATTAFRASE_DATA_DIR` prevale). È **separata** da quella della distribuzione sorgente (`…/scattafrase/`): su un volume APFS senza distinzione di maiuscole le due cartelle sarebbero la stessa, quindi il nome è diverso. Le installazioni esistenti vengono solo *rilevate* (lettura): il launcher propone una **copia** (`import-source`); l'originale non viene mai modificato e non c'è importazione automatica.
- L'app (`.app`) è sostituibile senza toccare i dati. Disinstallare = trascinare l'app nel Cestino: i dati restano (nessuna cancellazione automatica).
- Dati più recenti dell'app, archivio danneggiato, cartella non scrivibile, ripristino interrotto: l'avvio si ferma con un messaggio localizzato e **non modifica né ricrea** i dati.
- Vedi [`docs/OPERATIONS.md`](OPERATIONS.md) per backup, verifica e ripristino.

## Compatibilità e aggiornamenti

| Scenario | Esito |
|---|---|
| Nuova installazione | cartella dati nuova, segreto generato, nessuna rete |
| Sopra una build desktop precedente | sostituire l'app: dati, segreto e partite invariati |
| Dati della distribuzione sorgente 2.0.0-rc.2 (schema 12) | copia tramite *Altro… → Importa*, nessuna migrazione |
| Dati più vecchi (schema 11) | migrazione con backup `pre-migration` automatico; ripristino del backup riporta allo schema 11 |
| Dati di una versione più recente | rifiuto `data-newer`, dati intatti |
| Aggiornamento interrotto o fallito | la migrazione è transazionale e preceduta da backup; in caso di errore i dati restano come prima |
| Ripristino di un backup | `scattafrase.mjs restore` con il runtime incorporato, con copia `pre-restore` |
| Rollback del binario | si riapre la versione precedente dell'app; se lo schema è cambiato si ripristina prima la copia `pre-migration` |


## Costruire dal sorgente (macOS arm64)

Servono, **solo sulla macchina di build** (Mac Apple Silicon): Node.js 24 con npm 11, gli strumenti da riga di comando di Xcode e l'accesso a Internet per npm e per il runtime Node.js. La versione viene da `package.json`; gli artefatti si chiamano `scattafrase-<versione>-macos-arm64.dmg` e `.zip`.

```sh
git clone https://github.com/sterzuccio/scattafrase.git && cd scattafrase
git checkout v2.3.0-rc.1                 # oppure il commit desiderato (albero pulito)
npm ci
node desktop/macos/build-app.mjs --out <cartella fuori dal repository>   # app, DMG, ZIP, SHA256SUMS, PACKAGE_MANIFEST.json
node desktop/macos/qa-package.mjs  --dir <cartella di output> --out <cartella prove>        # archivi finiti: checksum, DMG, ZIP, contenuto, avvio
node --experimental-strip-types desktop/macos/qa-app.mjs      --app <…/ScattaFrase.app> --out <cartella prove>   # ciclo di vita e dati (24 scenari)
node desktop/macos/qa-launcher.mjs --app <…/ScattaFrase.app> --out <cartella prove>        # launcher: stringhe, accessibilità, rete
```

`--label <nome>` serve solo per build di prova: aggiunge il nome ai file e alla descrizione. L'identificativo dell'app è `io.scattafrase.desktop`: lega solo le preferenze dell'interfaccia (lingua scelta e la risposta «non importare» all'offerta di importazione). I dati di gioco stanno in `~/Library/Application Support/ScattaFrase Desktop/`, indipendenti dall'identificativo. Chi proviene da una build di prova con un altro identificativo ritrova i dati e deve solo scegliere di nuovo la lingua.

Il runtime (Node.js 24.21.0 darwin-arm64) viene scaricato da nodejs.org, confrontato con lo SHA-256 fissato in `desktop/runtime-pins.json` e con la firma OpenPGP di `SHASUMS256.txt` (`desktop/verify-node-release.mjs`, senza `gpg`). Il binario Node.js conserva la firma originale Developer ID della Node.js Foundation; il launcher e il bundle sono firmati ad hoc.

## Firma, Gatekeeper e limiti

- Firma **ad hoc** (nessun certificato a pagamento). Non è una firma Developer ID, non c'è notarizzazione. `spctl --assess` rifiuta l'app (atteso).
- Su un Mac che riceve l'app da download (quarantena) macOS la bloccherà finché l'utente non la autorizza da *Impostazioni di Sistema → Privacy e sicurezza → Apri comunque*. La prova su un download reale **non è stata eseguita** (NOT_RUN): vedi `GATEKEEPER_STATUS` nel rapporto.
- macOS può chiedere di consentire le connessioni in arrivo al Node.js incorporato (necessario perché i telefoni entrino).
- macOS: solo Apple Silicon (arm64), macOS 14 o successivo. Windows e Linux: sezione seguente; Docker: [`docs/DOCKER.md`](DOCKER.md).

## Windows x64 e Linux x64

**Architettura.** Stesso supervisore, stesso server, stessi dati e strumenti di backup di macOS. Cambia solo la parte visibile: al posto della finestra AppKit c'è un **app host** JavaScript (`bootstrap/scripts/desktop-app.mjs`, eseguito dal Node.js incorporato) che parla al supervisore con lo stesso contratto del launcher macOS e mostra un **pannello di controllo** nel browser predefinito.

| | Windows x64 | Linux x64 |
|---|---|---|
| Pacchetto | ZIP portabile `ScattaFrase/` (nessun installatore, nessun admin) | `tar.gz` portabile (nessun root); AppImage **non** prodotta (vedi limiti) |
| Avvio | `ScattaFrase.exe`: launcher Win32 nativo (C, mingw-w64, statico, solo DLL di sistema, ~130 KB) | `ScattaFrase` (script POSIX) o `ScattaFrase.desktop`; voce di menu opzionale dal pannello |
| Runtime | `runtime\node.exe` (Node.js 24.21.0 win-x64 ufficiale) | `runtime/bin/node` (Node.js 24.21.0 linux-x64 ufficiale, glibc ≥ 2.28) |
| Dati | `%LOCALAPPDATA%\ScattaFrase Desktop` (non roaming) | `$XDG_DATA_HOME/scattafrase-desktop` (predefinito `~/.local/share/…`) |
| File di istanza | `%TEMP%\scattafrase-desktop` | `$XDG_RUNTIME_DIR/scattafrase-desktop`, altrimenti `~/.cache/…` (mai `/tmp` condiviso) |
| Arresto ordinato | chiusura dello stdin (Windows non ha segnali): il launcher → app host → supervisore → server | SIGTERM o chiusura dello stdin |
| Albero dei processi | Job Object `KILL_ON_JOB_CLOSE`: chiudere il launcher termina tutto | il supervisore esce se l'app host muore (stdin chiuso) |

**Contratto launcher Windows ↔ app host.** Il launcher avvia per percorso assoluto `"<dir>\runtime\node.exe" "<dir>\app\bootstrap\scripts\desktop-app.mjs" --launcher windows --lang <it|en|fr|es|de>` (cartella di lavoro `<dir>\app`; mai `cmd.exe`, `ComSpec`, ricerca nel `PATH`; eredita solo le proprie pipe). Eventi su stdout (una riga JSON): `panel` (URL da aprire), `handoff` (un'altra istanza è già attiva: apri il suo pannello ed esci), `state` (`starting|ready|restoring|stopping|error|stopped`, `playing`, `code`), `open-path` (cartella da aprire), `fatal`, `exit`. Comandi su stdin: `open-panel`, `quit`; la fine dello stdin equivale a `quit`. Il launcher apre solo URL `http://127.0.0.1:<porta>/…` e solo cartelle esistenti.

**Pannello di controllo (sicurezza).** Ascolta **solo** su `127.0.0.1`, porta casuale. Una chiave casuale da 256 bit arriva nel *frammento* dell'URL (`#k=…`, mai inviato in rete né nei log), viene scambiata con un cookie `HttpOnly; SameSite=Strict` e cancellata dalla barra degli indirizzi. Ogni richiesta deve avere `Host: 127.0.0.1:<porta>` (contro il DNS rebinding, altrimenti 421); ogni modifica richiede `Origin` identica (403) e corpo JSON (o binario solo per il caricamento di un backup; 415 per i form). CSP rigida, nessuno script inline. Il pannello non espone token di sessione del gioco, segreti, cookie o soluzioni; i QR contengono solo l'indirizzo LAN (`/join`, `/host`). Istanza unica per cartella dati: un secondo avvio consegna il pannello dell'istanza attiva (`handoff`) e non avvia un secondo server.

**Pannello (funzioni).** Nuova partita / Riprendi, Tabellone, Contenuti; QR Giocatori / Presentatore con scelta della rete; backup (crea, verifica, ripristina con copia `pre-restore`, ripristina da un archivio e dal suo file `.sha256`), apertura delle cartelle, diagnostica copiabile, voce di menu Linux; cinque lingue. Primo avvio: proposta di importare una **copia** dei dati della distribuzione sorgente, come su macOS.

**Rete.** Linux: tipo di interfaccia da `/sys/class/net` (wireless, tun, wireguard, bridge) e route predefinita da `/proc/net/route`. Windows: nomi degli adattatori (Wi‑Fi, Ethernet, vEthernet/Hyper‑V/VirtualBox/VMware/WSL esclusi) e route predefinita da `%SystemRoot%\System32\ROUTE.EXE print -4` (percorso assoluto, senza shell). VPN e interfacce virtuali non vengono mai scelte in automatico.

**Limiti di frequenza.** Un pacchetto (presenza di `RELEASE.json`) **ignora** `SCATTAFRASE_RATE_LIMIT_SCALE` e lo segnala nel log; il supervisore non passa mai al server le variabili di QA (`SCATTAFRASE_TEST_*`, `SCATTAFRASE_QA_*`, `E2E_*`, …). La scala resta solo per il checkout di sviluppo (E2E paralleli). Test dedicati con i limiti ordinari: `tests/integration/rate-limits-ordinary.test.ts` (12 giocatori + Host + Tabellone dietro un solo IP con due giri di riconnessione, sessione editor, flood fermato a 60 handshake).

**Costruire dal sorgente.** Da un clone pulito con `npm ci`, su macOS o Linux (con Node.js 24, npm 11, Docker per il launcher Windows):

```sh
node desktop/windows/build-launcher.mjs --out <dir>              # ScattaFrase.exe riproducibile (container Debian fissato per digest)
node desktop/windows/check-exe.mjs <dir>/ScattaFrase.exe         # PE: AMD64, GUI, ASLR/NX/HighEntropyVA, solo DLL di sistema
node desktop/portable/build-portable.mjs --out <dir2> --target linux-x64 --target win32-x64 --launcher-exe <dir>/ScattaFrase.exe
# produce <dir2>/linux/scattafrase-<versione>-linux-x64.tar.gz e <dir2>/windows/scattafrase-<versione>-windows-x64.zip
```

**Prova nativa dei pacchetti.** Lo stesso collaudo, senza Node.js di sistema per il pacchetto, su Windows (PowerShell) e su Linux x64, da un clone con `npm ci` (il Node.js della macchina fa solo da client di prova, come un browser):

```sh
pwsh -File desktop/qa/windows-package-smoke.ps1 -Zip <scattafrase-<versione>-windows-x64.zip>
desktop/qa/linux-package-smoke.sh <scattafrase-<versione>-linux-x64.tar.gz>
```

Verificano: estrazione in un percorso con spazi e accenti, runtime incluso, `PATH` privo di `node`, porta, `/api/health` con la versione attesa, pagine, cataloghi, creazione di una stanza e una partita con Tabellone, Presentatore e giocatori, backup, verifica e ripristino dal pannello, arresto ordinato, secondo avvio sugli stessi dati (partita e sessioni intatte); su Windows anche l'avvio di `ScattaFrase.exe` e la fine dell'intero albero di processi alla sua chiusura. Su Linux, `desktop/linux/qa-linux.sh <tar.gz> <immagine> <prove> [offline|lan]` ripete la prova in un contenitore pulito (Ubuntu 22.04/24.04, Debian 12).

**Limiti noti.** Nessuna firma Authenticode: SmartScreen mostra «PC protetto da Windows» (*Ulteriori informazioni → Esegui comunque*); lo ZIP scaricato porta il Mark‑of‑the‑Web. Il firewall di Windows chiede il consenso per `node.exe` quando i telefoni si collegano: un account standard può non poterlo concedere (il gioco sul PC funziona comunque). Linux: alcuni file manager (GNOME Files) non eseguono script con doppio clic finché l'utente non lo consente; serve glibc ≥ 2.28; nessuna AppImage (richiede FUSE o `--appimage-extract-and-run`, e un runtime AppImage di terze parti: rinviata). Qualifiche: Windows e Linux **non** sono stati provati su un PC fisico. Linux x64 è provato in contenitori Ubuntu 22.04 (glibc 2.35), Ubuntu 24.04 (glibc 2.39) e Debian 12 (glibc 2.36) come utente senza privilegi, senza rete e senza interfaccia grafica (server headless, non desktop grafico), e sul runner GitHub standard; Windows sul runner GitHub standard Windows Server (prova nativa automatizzata, distinta da Windows 10/11 fisico).
