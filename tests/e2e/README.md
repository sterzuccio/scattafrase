# End-to-end tests (Playwright)

The tests always come from this checkout. What changes is the product under test (`E2E_TARGET`).
Use `npx playwright ...` directly: no npm script is needed.

## Targets

| `E2E_TARGET` | Product under test | Report label |
|---|---|---|
| `source` (default) | the production build of this checkout (`npm run build` first), started from `.output/server/index.mjs` | `SOURCE_E2E` |
| `package` | an **installed official package** (a directory that already ran `bootstrap/install.sh`), started through its own operator CLI | `RELEASE_PACKAGE_E2E` |

`playwright.config.ts` prints the label at start (`[e2e] SOURCE_E2E ...`) and stores it in the report
metadata (`config.metadata.e2eTarget`).

### Source mode

```sh
npm run build
npx playwright test                       # all projects (server, desktop, mobile, flows, editor-content)
npx playwright test --project=flows tests/e2e/flows/modes-complete.spec.ts
```

The editor specs that import, restore backups or switch catalogs (`content-editor`, `editor-audience`) form the
`editor-content` project: it runs after `flows`, one test at a time, because it changes the content the other flows read.
Run it alone with `npx playwright test --project=editor-content --no-deps`.

### Package mode

```sh
# 1. install the official archive anywhere (the path may contain spaces) and run its installer
tar xzf scattafrase-2.0.0-rc.2.tar.gz -C /some/dir
/some/dir/scattafrase-2.0.0-rc.2/bootstrap/install.sh --data-dir /some/data

# 2. run the tests of this checkout against it
E2E_TARGET=package E2E_PACKAGE_DIR=/some/dir/scattafrase-2.0.0-rc.2 \
E2E_PORT_RANGE=3560-3579 \
npx playwright test
```

What the harness (`tests/e2e/support/start-server.mjs`) does in package mode, exactly as a user would:

* creates a per-run temporary data directory (`scattafrase-e2e-*`, deleted on exit) and writes the
  `config.env` the installer would write (random session secret, mode 0600), which also marks the
  directory as a dedicated ScattaFrase data directory;
* copies the E2E fixtures into it (example wheels of the **package**, `tests/e2e/fixtures/wheels`, the
  legacy Italian phrases of `tests/fixtures/legacy`);
* starts `node bootstrap/scripts/scattafrase.mjs start --data-dir <tmp>` with `cwd` = the package, `HOST=127.0.0.1`
  and a free port. A release refuses `SCATTAFRASE_DB`, so the database is `<data dir>/scattafrase.sqlite`
  (tests open it through `E2E_DB_FILE`, set by the config);
* readiness is Playwright's real wait on `/api/health`;
* the whole process tree is stopped on SIGTERM, SIGINT, SIGHUP and when the parent dies without a signal
  (the child runs in its own process group; the group is killed after 5 s if anything is left);
* two servers run, as in source mode: the main one and the password-protected one for the editor login tests.

Ports: `E2E_PORT` / `E2E_LOCKED_PORT` when set, otherwise (package mode) free ports are chosen once
by the runner: random, or the first free ones of `E2E_PORT_RANGE=<from>-<to>`. Servers listen on 127.0.0.1 only.
`E2E_WORKERS=2` limits the concurrent browsers.

`server/startup-failure.spec.ts` checks the same three behaviours in both layouts (refuses to start, exit code 1, a
message naming the cause). In package mode it uses the release layout's real start path and messages (the secret lives
in `config.env`, a bad data directory is refused by the CLI with `ERRORE ...`) and adds a fourth test: the release
server entry started directly, without the operator tooling, refuses to run.

## Other browsers

`tests/e2e/browsers.config.ts` runs the `flows` and `ui` specs on Firefox and WebKit with the same servers:

```sh
npx playwright install chromium firefox webkit
E2E_ENGINE=firefox npx playwright test -c tests/e2e/browsers.config.ts --project=firefox
E2E_ENGINE=webkit  npx playwright test -c tests/e2e/browsers.config.ts --project=webkit
```

Firefox has no mobile emulation: with `E2E_ENGINE=firefox` the `PHONE` helper is the Pixel 7 viewport without
`isMobile` (`support/lobby.ts`). Tests that need a phone of a given width create the context at that size
(`phoneAt(width, height)`) instead of resizing it.

## Real catalogs and accessibility (extended qualification, outside the ordinary gate)

`tests/e2e/real-catalogs/` is run only by its own config, never by `npx playwright test`. It starts two servers with the
**official shipped catalogs enabled** (the ordinary suite switches the five Classic catalogs off on purpose and uses small
fixtures): instance A has no personal content (Custom is empty), instance B has a few synthetic personal phrases and
classifications. The catalog files are read by the test itself and the phrase the Host shows is looked up in them; the
product has no debug endpoint.

```sh
npm run build
npx playwright test -c tests/e2e/real-catalogs.config.ts                       # everything below
npx playwright test -c tests/e2e/real-catalogs.config.ts classic-matrix        # Classic IT/EN/ES/FR/DE x six modes (30)
npx playwright test -c tests/e2e/real-catalogs.config.ts audiences scenarios   # Junior, Family, Custom, plans, Timed 5/10/15/20, exhaustion, automatic
npx playwright test -c tests/e2e/real-catalogs.config.ts board-players         # Board with 1..20 players, screenshots
E2E_AXE_PATH=<abs path of axe.min.js> npx playwright test -c tests/e2e/real-catalogs.config.ts a11y   # axe-core sweep, 5 languages
```

`E2E_REAL_EVIDENCE_DIR=<dir>` receives `REAL-CATALOG-E2E.csv` and `AUDIENCE-MATRIX.csv` (one PASS row per combination that
passed every assertion), the `board/` screenshots and `a11y-results.jsonl`. `E2E_REAL_PORT` (default 3310) and the next
port are the two servers. axe-core is not a dependency of the repository: install it in a temporary folder
(`npm install axe-core`) and point `E2E_AXE_PATH` at its `axe.min.js`.

## Coverage matrix

`support/matrix.mjs` computes the mode x scenario matrix from Playwright JSON reports. Nothing is typed by hand.

```sh
E2E_JSON=/tmp/chromium.json npx playwright test --project=flows
node tests/e2e/support/matrix.mjs /tmp/chromium.json /tmp/firefox.json --out detail.csv --cells cells.csv
```

* Tag a test by tokens in its title: `[mode:<id>]` and `[scn:<id>]`, for example
  `test('[mode:flash][mode:flash_progressive][scn:reload][scn:no-leak] ...')`. Every combination of the
  tokens of one test is a covered cell. Modes: `classic`, `hidden_used_letters`, `flash`, `flash_progressive`,
  `reveal_rounds`, `timed`. Scenarios: `round`, `vowel`, `automatic`, `reload`, `resume`, `offline`,
  `expiry-offline`, `double-click`, `no-leak` (the list, with their meaning, is `SCENARIOS` in `matrix.mjs`).
  Tests without tokens are reported as untagged and are not part of the matrix.
* Detail CSV columns: `mode,scenario,test title,project,status,target,reason`, one row per (cell, test, project),
  plus one row for each cell no test covers.
* Cell CSV (`--cells`): exactly modes x scenarios rows (6 x 9 = 54) with one status each: `PASS`, `FAIL`, `PARTIAL`,
  `NOT_RUN`, `NOT_APPLICABLE`. A cell is `NOT_APPLICABLE` only through the explicit `NOT_APPLICABLE` table in
  `matrix.mjs`, which carries the reason (for example, no vowel purchase in Flash). The script exits non-zero when a tag
  names an unknown mode/scenario or a not-applicable cell is also tagged.
* Several reports (browsers, targets) can be passed together: a cell is `FAIL` if any run failed, `PASS` if all runs
  passed, `PARTIAL` if some passed and others did not run, `NOT_RUN` if nothing ran.
