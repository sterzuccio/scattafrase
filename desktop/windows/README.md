# ScattaFrase per Windows x64 - launcher nativo (nota tecnica)

`ScattaFrase.exe` e un piccolo launcher Win32 in C (nessun .NET, nessun runtime esterno). E solo l'adattatore di piattaforma:
la vera interfaccia (QR, scelta della rete, backup/ripristino...) e il pannello locale che il processo Node "app host"
(`app\bootstrap\scripts\desktop-app.mjs`) serve nel browser predefinito.

## Layout atteso nello ZIP portabile

```
ScattaFrase.exe
runtime\node.exe
app\bootstrap\scripts\desktop-app.mjs   (e il resto dell'applicazione)
```

Comando avviato: `"<dir>\runtime\node.exe" "<dir>\app\bootstrap\scripts\desktop-app.mjs" --launcher windows --lang <it|en|fr|es|de>`,
cartella di lavoro `<dir>\app`. Percorso assoluto in `lpApplicationName`: niente cmd.exe, PowerShell o ricerca nel PATH.
Il processo e assegnato (prima di `ResumeThread`) a un Job Object `KILL_ON_JOB_CLOSE`: se il launcher muore, muore tutto l'albero.

Contratto (JSON per riga, UTF-8): eventi `panel`, `handoff`, `state`, `open-path`, `fatal`, `exit`; comandi su stdin
`{"cmd":"open-panel"}` e `{"cmd":"quit"}` (la chiusura di stdin significa quit). Solo URL `http://127.0.0.1:<porta>/...` vengono aperti.
Righe oltre 64 KiB e eventi sconosciuti sono ignorati. L'exe accetta `--lang xx` (test/assistenza).

## Build (macOS o Linux con Docker)

```
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
node desktop/windows/build-launcher.mjs --out <cartella fuori dal repo>
node desktop/windows/check-exe.mjs <cartella>/ScattaFrase.exe
```

Servono Docker e Node.js 24 (l'icona è il file `desktop/assets/ScattaFrase.ico`, rigenerabile su macOS con `desktop/assets/make-assets.mjs`). Il compilatore e mingw-w64
(GCC 12, thread model win32, link statico) in un'immagine `debian:bookworm-slim` fissata per digest; il passo di compilazione
gira senza rete. Flag: `-O2 -s -static -municode -mwindows -Wall -Wextra -Werror -fstack-protector-strong -D_FORTIFY_SOURCE=2`,
`--no-insert-timestamp`, `--dynamicbase --nxcompat --high-entropy-va`. La build e riproducibile (due build indipendenti: stesso SHA-256).
Il pacchetto `apt` del compilatore non e bloccato per versione: l'immagine `scattafrase-win-builder:1` va conservata/registrata
(le versioni sono scritte in `launcher-build.json`).

`check-exe.mjs` verifica da PE: AMD64, sottosistema GUI, ASLR/DEP/HIGH_ENTROPY_VA, solo DLL di sistema importate
(niente libgcc/libwinpthread), manifest `asInvoker`, PerMonitorV2, Common Controls 6, longPathAware, icone e VERSIONINFO.

## Test

`desktop/windows/test/wine-smoke.sh <exe> <cartella evidenze>`: test di comportamento sotto Wine (amd64 emulato in Docker,
Xvfb) con un finto `node.exe` (`stub-node.c`). E **emulazione Wine, non qualifica Windows**. Copre avvio con percorso
con spazi e accenti, riga di comando, apertura del pannello via ShellExecute (browser finto), rifiuto di URL esterni,
istanza singola, conferma di chiusura, quit via stdin, uccisione dell'albero con il Job Object, file mancanti, handoff,
fatal, uscita imprevista con "Riprova".

## Cosa NON e verificato (nessun Windows reale disponibile)

- Windows 10/11 reale: rendering DPI misto, tastiera/lettore di schermo, comportamento reale di `ShellExecute` e del browser.
- **SmartScreen**: l'exe non e firmato (nessun certificato): l'utente vedra "Windows ha protetto il PC" e dovra scegliere
  "Maggiori informazioni" > "Esegui comunque".
- **Mark-of-the-Web**: uno ZIP scaricato marca i file estratti; Explorer lo propaga all'estrazione, cio puo
  attivare SmartScreen anche su `node.exe`. Proprieta del file > "Sblocca" sullo ZIP prima di estrarre lo evita.
- **Windows Defender** (analisi cloud/euristica su exe non firmati).
- **Windows Firewall**: alla prima apertura di una porta in ascolto per i telefoni, Windows chiede di consentire `node.exe`.
  Un account **standard** di solito non puo approvare la richiesta (serve un amministratore): i telefoni possono restare
  bloccati finche un amministratore non consente `runtime\node.exe` sulle reti private. Il gioco sul PC stesso funziona comunque.
- Percorsi oltre MAX_PATH: `CreateProcess` con `lpApplicationName` resta limitato a 260 caratteri; il manifest `longPathAware`
  copre le altre API. Consigliare cartelle brevi (es. `C:\Giochi\ScattaFrase`).
- Caricamento DLL: `SetDefaultDllDirectories(SYSTEM32)` e `SetDllDirectory("")` sono chiamati all'avvio, ma le DLL importate
  staticamente sono risolte dal loader prima di `wWinMain` (tutte DLL "known" di sistema, tranne comctl32 via manifest/WinSxS).
- Account senza privilegi, profili con redirezione, utenti con nome non Latin-1 (testato solo sotto Wine).
