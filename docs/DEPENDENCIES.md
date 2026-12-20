# Dipendenze

Versioni delle dipendenze principali, allineate al lockfile alla data 2026-12-19.

- Node.js: 24 LTS
- Nuxt: 4.7.1
- `@nuxtjs/i18n`: 10.8.0 (Vue I18n 11.5.2), per le cinque lingue offline
- Nuxt UI: 4.11.3
- Socket.IO: 4.8.4 (engine.io 6.6.13)
- spin-wheel: 5.0.2
- qrcode.vue: 3.11.0
- motion-v: solo transitiva (richiesta da `@nuxt/ui`), 2.6.0
- Zod: 4.6.7
- better-sqlite3: 13.0.3
- Vitest: 5.0.3
- Playwright: 1.63.0
- @lucide/vue: usare la nuova package line, non `lucide-vue-next` deprecato.

Le versioni si aggiornano in modo mirato, rieseguendo tutta la suite di test. L'elenco completo con le licenze è in [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).

## Runtime e package manager

- Node.js **>= 24.15.0 sulla linea 24** (verificato con 24.21.0). La versione è imposta da `engines`, da `devEngines` (npm blocca `npm ci` e `npm run` con altre versioni) e da `bootstrap/scripts/verify-env.mjs`; `.nvmrc` = `24`.
- **npm >= 11** è l'unico package manager; `package-lock.json` è versionato e non esiste nessun altro lockfile. `npm run setup` usa `npm ci`.
- `package-lock.json` deve restare allineato alla radice di `package.json` (`name`, `version`, `engines`, dipendenze, `hasInstallScript`): `npm run verify` fallisce in caso di discordanza (si rigenera con `npm install --package-lock-only`).

## Policy sugli install script (fail-closed)

Con la configurazione predefinita di npm 11 gli install script delle dipendenze non coperti da `allowScripts` vengono eseguiti con un semplice avviso. Per questo il repository abilita la modalità strict:

- `.npmrc`: `strict-allow-scripts=true`. `npm ci` e `npm install` falliscono (`ESTRICTALLOWSCRIPTS`) se una dipendenza ha un install script senza decisione esplicita;
- `allowScripts` in `package.json` contiene solo decisioni motivate; nessuna approvazione generalizzata e nessun bypass (`--dangerously-allow-all-scripts`, `--ignore-scripts`);
- `npm run verify` controlla che `.npmrc` sia strict e che ogni pacchetto del lockfile con `hasInstallScript` abbia una decisione.

| Pacchetto | Script | Decisione | Motivo |
|---|---|---|---|
| `better-sqlite3` | `node-gyp rebuild` implicito | negato | Il pacchetto include binari precompilati per macOS, Linux e Windows (x64, arm64); la compilazione richiederebbe Python e un toolchain C++. |
| `esbuild` | postinstall `node install.js` | negato | Il binario arriva dalle dipendenze opzionali `@esbuild/<piattaforma>`. |
| `vue-demi` | postinstall (selezione Vue 2/3) | negato | I file predefiniti puntano già a Vue 3. |
| `fsevents` (opzionale, macOS) | `node-gyp rebuild` | negato | Il pacchetto include il binario precompilato. |
| `canvas` (opzionale, via `spin-wheel`) | `node-pre-gyp install --fallback-to-build` | negato | Serve solo all'uso Node di `spin-wheel`, che il progetto non usa. |

Nessuno script di dipendenza viene eseguito. Una nuova dipendenza con install script richiede una decisione `allowScripts` motivata e documentata qui.

## Installazione di release

`npm ci --omit=dev` dal lockfile. Non installa le `devDependencies` (Playwright e i suoi browser, Vitest, TypeScript, `vue-tsc`, tipi). La build usa `nuxt` e Vite, che sono dipendenze dirette. Il controllo della toolchain verifica che la versione di npm in uso conosca e applichi `strict-allow-scripts`.

`better-sqlite3` usa il binario precompilato incluso per macOS, Linux e Windows a 64 bit (x64, arm64); i sistemi a 32 bit e armv7 sono rifiutati dal controllo iniziale, senza compilazione di ripiego. Il modulo nativo è stato verificato in esecuzione su macOS arm64, Linux arm64 e Linux x64.

Il pacchetto di release contiene solo file del progetto: le dipendenze si scaricano con `npm ci` dal registro npm. L'archivio non contiene né richiede Docker.

## Librerie visuali e audio

- `spin-wheel` disegna la ruota (`app/components/game/GameWheel.vue`, import dinamico lato client). La sua dipendenza opzionale `canvas` serve solo all'uso Node e non viene mai caricata.
- `motion-v` non è usata dal codice del progetto; resta installata solo perché richiesta da `@nuxt/ui`.
- Gli effetti sonori sono sintetizzati a runtime con la Web Audio API (`BoardSound.vue`): nessun file audio, nessun campione.

## Audit di sicurezza

Metodo: `npm ci` in modalità strict, poi `npm audit --json` e `npm audit --omit=dev --json`. Il perimetro delle segnalazioni si valuta confrontandole con l'albero realmente presente in `.output/server/node_modules` dopo `npm run build` (49 pacchetti, elencati in [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md)), perché `nuxt` e i suoi strumenti di build sono dichiarati come dipendenze di produzione.

Risultato al 2026-12-20 (dopo l'aggiornamento compatibile delle dipendenze e i due override descritti sotto): **0 critical, 0 high**, 5 moderate, 0 low (prima: 14 moderate, 1 low). Nessuna segnalazione riguarda pacchetti presenti nel server costruito (49 pacchetti in `.output/server/node_modules`, senza `glob`, `minimatch`, `esbuild`, `canvas`). Le 5 segnalazioni residue sono un'unica catena (`spin-wheel` -> `canvas` opzionale -> `@mapbox/node-pre-gyp` 1.x -> `rimraf` 3 -> `glob` 7.2.3, GHSA-c6wh-w8c3-cv3g): `canvas` è una dipendenza opzionale di `spin-wheel`, il suo script di installazione è negato da `allowScripts` e nessun pacchetto della catena è nel server distribuito né viene eseguito. I numeri cambiano nel tempo perché il database degli advisory cresce: rieseguire l'audit a ogni aggiornamento.

### Override `esbuild` e `readdir-glob` -> `minimatch`

- `esbuild` `^0.28.2` (GHSA-g7r4-m6w7-qqqr, dev server su Windows): `vite`, `unplugin` e gli altri consumatori dichiarano un intervallo che include 0.28 (`^0.27.0 || ^0.28.0` o `*`); `nitropack` usa già 0.28.2. Strumento di sola build/sviluppo, non distribuito.
- `readdir-glob` -> `minimatch` 11.0.19 (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4): `archiver` 8 -> `readdir-glob` 3 dichiara `minimatch` `^10.2.2`, corretto solo dalla 11.x; `readdir-glob` 4 (che richiede 11) non è ancora adottato da `archiver`/`nitropack`. L'override è limitato a `readdir-glob`, usa la stessa API e richiede Node `20 || >=22`. `archiver` serve solo ai preset di deploy zip di Nitro, non alla build `node-server` del progetto. Rimuovere l'override quando `archiver` adotterà `readdir-glob` 4.
- `glob` 7.2.3 non è corretto con un override: `rimraf` 3 usa l'API a callback di `glob` 7, incompatibile con `glob` >= 9, e l'unico percorso che lo carica è lo script di installazione di `canvas`, negato. Il limite è documentato, non aggirato. Si chiude quando `spin-wheel` abbandona `canvas` o aggiorna `node-pre-gyp`.

### Catena `tar` e override limitato

`tar` è vulnerabile in tutte le versioni precedenti alla 8.0.2. Compare in due catene: `nuxt` -> `nitropack` -> `@vercel/nft` -> `@mapbox/node-pre-gyp` -> `tar` ^7, e `spin-wheel` -> `canvas` (opzionale, inerte) -> `@mapbox/node-pre-gyp` 1.x -> `tar` ^6. Nessuna versione compatibile a monte porta a `tar` 8. È applicato un `overrides` **limitato** a `@mapbox/node-pre-gyp` -> `tar` 8.1.10.

`tar` 8 ha un'API diversa da `tar` 6/7: i comandi `node-pre-gyp install`, `package` e `testpackage` non funzionerebbero con questo override. Non sono raggiungibili nel progetto: `@vercel/nft` carica solo `lib/node-pre-gyp.js`, che carica i comandi in modo pigro; nel server distribuito non ci sono né `tar` né `node-pre-gyp`; l'unico altro percorso è lo script di installazione di `canvas`, negato da `allowScripts`. L'incompatibilità è quindi **latente**: non abilitare lo script di installazione di `canvas` finché l'override è presente, e riverificare a ogni aggiornamento di `nitropack`, `@vercel/nft`, `node-pre-gyp` o `canvas`. A lungo termine l'override va tolto adottando un `node-pre-gyp` compatibile con `tar` 8 o eliminando il percorso opzionale `canvas`.

### Come riprodurre

`npm ci && npm audit --json && npm audit --omit=dev --json`; `npm ls <pacchetto> --all` per la catena; `npm run build` e l'elenco di `.output/server/node_modules` per il perimetro runtime.

## SBOM

`docs/sbom/scattafrase.cdx.json` (CycloneDX 1.5, 907 componenti) è generato con `npm run sbom` dal lockfile ed è verificato da `npm run sbom:check` e da `tests/unit/sbom.test.ts`. Dettagli in [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md). L'SBOM non è incluso nell'archivio di release.
