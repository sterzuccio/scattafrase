# Bootstrap

Requires **Node.js 24 LTS (>= 24.15.0)** and **npm >= 11**. The Nuxt application lives at the repository root.

## Production install and start (release package)

Operator entry points of a release installation (see `docs/INSTALL.md` and `docs/OPERATIONS.md`). They work from any directory and only call `scripts/scattafrase.mjs`.

| Platform | Install / upgrade | Foreground start |
|---|---|---|
| macOS / Linux / Raspberry Pi OS 64-bit | `./bootstrap/install.sh` | `./bootstrap/start.sh` |
| Windows PowerShell (static only) | `.\bootstrap\install.ps1` | `.\bootstrap\start.ps1` |
| Windows cmd.exe (static only) | `bootstrap\install.cmd` | `bootstrap\start.cmd` |

Both accept `--data-dir <dir>`. The data directory is `--data-dir`, else `SCATTAFRASE_DATA_DIR`, else the per-OS default in a release installation (recognised by `RELEASE.json`; always outside the application folder), or `./data` in a development checkout. It holds `config.env` (created once with a generated secret, never overwritten), the database, the managed content, editor metadata and all backups.

- **install**: toolchain check, data directory (mode 0700), `config.env`, `npm ci --omit=dev` (no Playwright browsers, dependency install scripts still denied), `npm run build`, migrations preceded by a full data backup when an existing database has pending migrations, then a health check on a temporary `127.0.0.1` server stopped with SIGTERM. Refuses to run while a server owns the data directory. Never starts the game or installs services.
- **start**: prepares what is missing (config, dependencies, build when `.output` is missing or does not match: the release stamp in a release installation, the source times in a development checkout), prints the LAN Host/Board/Join addresses, runs `.output/server/index.mjs` in the foreground and forwards Ctrl+C/SIGTERM for an orderly stop.

## Development startup scripts

Run from any directory; they move to the repository root first.

| Platform | Command |
|---|---|
| macOS / Linux | `./bootstrap/startup.sh` |
| Windows PowerShell | `.\bootstrap\startup.ps1` |
| Windows cmd.exe | `bootstrap\startup.cmd` |

Each script checks the toolchain (`verify-env.mjs`), runs `npm run setup` only when `node_modules/` is missing, then starts the development server with `npm run dev` on `0.0.0.0` (reachable from the LAN).

## Scripts

| Script | Purpose |
|---|---|
| `scripts/verify-env.mjs` | Node 24 LTS (>= 24.15), 64-bit x64/arm64 macOS/Linux/Windows, npm >= 11 that knows and applies `strict-allow-scripts`, `package-lock.json` present and no foreign lockfiles, lockfile root entry in sync with `package.json`, strict install-script policy (`.npmrc` + an explicit `allowScripts` decision for every locked package with install scripts; logic in `scripts/package-policy.mjs`). Needs no dependencies. |
| `scripts/setup.mjs` (`npm run setup`) | Idempotent setup: toolchain check, `.env` from `.env.example` with a locally generated session secret (only if `.env` is missing; never overwritten), `npm ci` (exact install from the lockfile, recreates `node_modules/`; dependency install scripts follow the strict repository policy), Playwright Chromium (`--no-browsers` skips it), `npm run verify`, `npm run db:migrate`. |
| `scripts/validate-data.mjs` | Validates content JSON in `examples/` and `data/` with the application Zod schemas, the design tokens (`shared/design-tokens.json`) and migration files. |
| `scripts/db.mjs` + `scripts/db-cli.mjs` (`npm run db:migrate`, `npm run db:status`) | Creates the SQLite database if needed and applies pending migrations, after a full data backup when an existing database has pending ones (refused while a server owns the data directory); `status` is read-only. Paths come from `.env`/environment; in a release installation, the external data directory (`SCATTAFRASE_DATA_DIR` or the per-OS default). |
| `scripts/scattafrase.mjs` + `scripts/operator-cli.mjs` | Operator CLI. The entry `scattafrase.mjs` is plain JavaScript: it refuses an unsupported Node.js or platform with a clear message before any TypeScript is loaded, then loads `operator-cli.mjs`. Commands: `install`, `start`, `check` (`npm run check`), `backup` (`npm run backup`), `backups` (`npm run backup:list`), `verify` (`npm run backup:verify`), `restore` (`npm run restore`, dry run unless `--yes`, server stopped), `service` (prints the optional systemd unit; never installs, enables or starts it). |
| `scripts/test-gate.mjs` (`npm run test:gate`) | verify → typecheck → unit + integration → production build → production tooling (`npm run test:production`) → E2E; prints `TEST_GATE=PASS\|FAIL`. |

`validate-data.mjs`, `db.mjs` and `operator-cli.mjs` (loaded by the plain-JavaScript entry `scattafrase.mjs`) import the application TypeScript modules directly through Node 24 type stripping, so the CLI and the server share one implementation.

## Notes

- Linux: `npx playwright install chromium` may require system libraries; install them with your distribution tools (`npx playwright install-deps chromium` needs administrator rights) or use `npm run setup -- --no-browsers` on machines that only run the game.
- Windows scripts run in CI on a hosted Windows Server runner; they have not been tried on a physical Windows 10/11 PC.
- The release package excludes the development-only `startup.*`, `scripts/setup.mjs` and `scripts/test-gate.mjs` (`packaging/release-manifest.json`).
