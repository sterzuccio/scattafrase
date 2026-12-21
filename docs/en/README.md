# ScattaFrase

[Italiano](../../README.md) · **English** · [Français](../fr/README.md) · [Español](../es/README.md) · [Deutsch](../de/README.md)

> Spin the wheel. Reveal the letters. Guess the phrase.

An offline multiplayer word game for TV, computers and smartphones, played on your local network.

![The Board during a round](../images/board-round.png)

[![Release](https://img.shields.io/github/v/release/sterzuccio/scattafrase?include_prereleases&sort=semver&label=release)](https://github.com/sterzuccio/scattafrase/releases) [![CI](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/ci.yml) [![CodeQL](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml/badge.svg)](https://github.com/sterzuccio/scattafrase/actions/workflows/codeql.yml) [![Node.js 24](https://img.shields.io/badge/node-24%20LTS-339933)](https://nodejs.org/) [![Licence: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/licence-PolyForm%20Noncommercial%201.0.0-blue)](../../LICENSE) ![5 languages](https://img.shields.io/badge/UI-it%20%7C%20en%20%7C%20fr%20%7C%20es%20%7C%20de-informational)

> **Release candidate 2.0.0-rc.2** — [download the pre-release](https://github.com/sterzuccio/scattafrase/releases/tag/v2.0.0-rc.2). It is not the stable version yet.

ScattaFrase is an independent project with its own design. It is not affiliated with, sponsored or endorsed by any TV show, broadcaster or trademark owner. The name stays Italian in every language.

[Download](#download) · [Installation](#installation) · [How to play](#how-to-play) · [Documentation](#documentation) · [Reports](#reports-and-suggestions) · [License](#license)

## Features

- Local-network multiplayer (Wi-Fi or cable), no accounts and no Internet needed during play.
- **Board** for the TV: a read-only 16:9 puzzle board readable from a distance.
- **Host**: a control panel for phone or computer (game, rounds, hints, players, judging answers), or play **without a host**.
- **Players** join from their smartphone browser, with no app to install, via the QR code on the Board or the game code.
- Six game modes, interface in five languages (Italian, English, French, Spanish, German) and synthesised sound effects that work offline.
- The server owns the game state: wheel, letters and scores never depend on the phones, and the solution reaches Board and players only once it has been solved.
- Persistent games and sessions: reload a page or restart the server and the same player rejoins.
- **Content** editor for phrases, hints and wheels, with import, export, backup and restore.
- Data kept apart from the application, full backup, upgrade and rollback, optional systemd service on Linux.

## How to play

1. The server computer runs the game; the TV, the Host and the players open a page of the server in a browser, all on the same local network.
2. The Host creates a game; the Board shows a code and a QR, and players join from their phones and pick a name.
3. Each round shows a category and a masked phrase. Spin the wheel, call letters, solve the phrase; the server keeps turns, timers and scores.
4. Only the Host sees the solution and judges answers, or the server judges them itself in games without a host.

Full rules: [**User guide**](USER_GUIDE.md).

## Game modes

| Mode | In short |
|---|---|
| **Classic** | Spin the wheel (24 sectors with bonuses and penalties), call consonants, buy vowels and solve. |
| **Hidden used letters** | Like Classic, but letters already called are not shown: remember them. |
| **Reveal and guess** | The Host uncovers letters, then each player gets a few seconds to answer; fixed prize, no wheel. |
| **Flash** | A few tiles appear for a moment; the first player to buzz answers. |
| **Progressive Flash** | Flash in steps: each step shows more tiles but the prize drops. |
| **Timed** | One player races the clock across several phrases, with automatic reveals, bonuses and penalties. |

## Screenshots

Real screenshots with sample data (Italian interface).

![Home](../images/home.png)
![Board in the lobby: code and QR to join](../images/board-lobby.png)
![Host during a round](../images/host-round.png)
![Player: the turn on the phone](../images/player-turn.png)
![Content editor](../images/editor.png)

## Download

**The second public release candidate is available: [ScattaFrase 2.0.0-rc.2](https://github.com/sterzuccio/scattafrase/releases/tag/v2.0.0-rc.2)** (a pre-release, not the stable version yet).

- Official package: [`scattafrase-2.0.0-rc.2.tar.gz`](https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0-rc.2/scattafrase-2.0.0-rc.2.tar.gz) and [`SHA256SUMS`](https://github.com/sterzuccio/scattafrase/releases/download/v2.0.0-rc.2/SHA256SUMS). It is a source package installed with the included scripts, not an executable installer.
- GitHub's automatic "Source code" downloads contain the whole repository and are **not** the official package.
- Verify: `sha256sum --check --ignore-missing SHA256SUMS` (macOS: `shasum -a 256 --check --ignore-missing SHA256SUMS`).
- Install: extract the archive, then `./bootstrap/install.sh` and `./bootstrap/start.sh` (see [Installation](#installation)).

This is a release candidate: please report problems and suggestions through the [issue forms](https://github.com/sterzuccio/scattafrase/issues/new/choose).

## Installation

Install the game **only on the computer that will act as the server**: the TV and the phones only need a browser.

### Requirements

- [Node.js](https://nodejs.org/en/download) **24 LTS, 64-bit** (24.15 or later in the 24 series) with npm 11.
- About 600 MB for the game plus space for your data. Internet access is needed only during installation, to download dependencies.
- A modern browser on the TV, the Host and the phones, and a shared local network.

### From a release archive

With the archive and `SHA256SUMS` in the same folder (Linux; on macOS use `shasum -a 256 -c SHA256SUMS`):

```bash
sha256sum -c SHA256SUMS &&
  mkdir -p "$HOME/scattafrase" &&
  tar -xzf scattafrase-<version>.tar.gz -C "$HOME/scattafrase" &&
  cd "$HOME/scattafrase/scattafrase-<version>" &&
  ./bootstrap/install.sh &&
  ./bootstrap/start.sh
```

To start again later, run `./bootstrap/start.sh` from the same folder. For Windows, the data directory, configuration and troubleshooting see [Installation](INSTALL.md).

### From source

```bash
git clone https://github.com/sterzuccio/scattafrase.git
cd scattafrase
npm ci --omit=dev --no-audit --no-fund
npm run release:pack
npm run release:verify -- dist/scattafrase-<version>.tar.gz
cd dist
```

You are now in the folder with the archive and the checksum file: continue with the commands of the previous section. On Windows use `npm.cmd` instead of `npm`.

## Local network and connecting devices

After startup the server prints the addresses to use. With the default port:

- **Board** (TV): `http://<server-address>:3000/board`, then the game code;
- **Host**: `http://<server-address>:3000/host`, kept private because it shows the solutions;
- **Players**: scan the QR code on the Board, or open `/join` and type the code.

On the server computer you can use `localhost`; other devices need the local network address printed at startup (for example `192.168.1.50`). Avoid guest networks that isolate devices and allow Node.js to accept connections on the private network. Server status is at `/api/health` (`"status":"ready"`, version and schema).

## Available catalogue

The bundled catalogue is **Italian only**: 3,000 phrases with four hints each, in 30 categories and three difficulty levels. The **Content** page lets you add your own phrases and wheels, including in other languages; the Italian catalogue is the only one distributed. Information and rights scope: [catalogue](https://github.com/sterzuccio/scattafrase/blob/main/docs/content/README.md).

## Documentation

Documentation is available in five languages.

| Language | Overview | Installation | Operations | User guide |
|---|---|---|---|---|
| Italiano | [README](../../README.md) | [INSTALL](../INSTALL.md) | [OPERATIONS](../OPERATIONS.md) | [USER_GUIDE](../USER_GUIDE.md) |
| English | this file | [INSTALL](INSTALL.md) | [OPERATIONS](OPERATIONS.md) | [USER_GUIDE](USER_GUIDE.md) |
| Français | [README](../fr/README.md) | [INSTALL](../fr/INSTALL.md) | [OPERATIONS](../fr/OPERATIONS.md) | [USER_GUIDE](../fr/USER_GUIDE.md) |
| Español | [README](../es/README.md) | [INSTALL](../es/INSTALL.md) | [OPERATIONS](../es/OPERATIONS.md) | [USER_GUIDE](../es/USER_GUIDE.md) |
| Deutsch | [README](../de/README.md) | [INSTALL](../de/INSTALL.md) | [OPERATIONS](../de/OPERATIONS.md) | [USER_GUIDE](../de/USER_GUIDE.md) |

Other documents: [Dependencies](../DEPENDENCIES.md) · [Third-party licenses](../THIRD_PARTY_LICENSES.md) · [Changelog](../../CHANGELOG.md).

## Platforms and known limits

| Platform | Status |
|---|---|
| macOS on Apple Silicon (arm64) | verified in execution |
| Linux x64 (container) | verified in execution |
| Raspberry Pi 4 and 5 with 64-bit Raspberry Pi OS | supported on paper, **not yet validated** on physical hardware |
| Native Windows 10/11 | `.cmd` and PowerShell scripts run on a hosted Windows Server runner, **not on a Windows 10/11 desktop or a physical network**; `--no-check` is no longer needed from 2.0.0-rc.2 (2.0.0-rc.1 required it) |
| macOS on Intel | **not yet validated** |
| 32-bit Raspberry Pi OS, armv7, Pi 3 or earlier | not supported |

A full evening on a real TV and real phones has not yet been validated. Reports from people trying these setups are welcome. No installers or Docker images are available.

## Reports and suggestions

For a malfunction, a proposal, a suggestion, a catalogue error or a documentation error, open an [issue](https://github.com/sterzuccio/scattafrase/issues/new/choose) with the matching form. Include the version (from `/api/health`), system, browser, device and game mode. Do not attach passwords, tokens, databases, backups, `config.env` or private addresses.

## Security

- Use ScattaFrase only on a **trusted local network**. It is not designed to be exposed to the Internet: no port forwarding on your router, tunnels or remote access.
- There are no accounts: anyone on the network who knows the address can open the Board and the lobby; Host and player identity is decided by the server through browser sessions.
- Without `SCATTAFRASE_EDITOR_PASSWORD` the content editor opens only from the server computer; with the password (at least 10 characters) every access requires it. With a local reverse proxy, set the password first.
- `config.env` holds the session secret and backups contain game data: do not publish them.

To report a vulnerability use GitHub private vulnerability reporting, never a public issue: see [SECURITY.md](https://github.com/sterzuccio/scattafrase/blob/main/SECURITY.md).

## Contributing

In this first phase, reports, proposals and suggestions are welcome. External code, catalogue and translation contributions are not ordinarily accepted. Details in [CONTRIBUTING.md](https://github.com/sterzuccio/scattafrase/blob/main/CONTRIBUTING.md).

## Development

Stack: Node.js 24 LTS, Nuxt 4, Vue 3, TypeScript, Socket.IO, SQLite (`better-sqlite3`), Vitest, Playwright. npm is the only package manager and dependencies are installed only from the lockfile (`npm ci`); dependency install scripts are blocked unless explicitly approved ([Dependencies](../DEPENDENCIES.md)).

```bash
npm run setup        # .env with a generated secret, npm ci, Chromium for tests, checks, migrations
npm run dev          # development server on 0.0.0.0:3000, reachable from the LAN
npm run test:gate    # checks, catalogue, typecheck, unit and integration tests, build, E2E
```

Do not expose the development server outside your local network.

## License

ScattaFrase is **source-available for non-commercial use** under the **PolyForm Noncommercial License 1.0.0** (it is not an OSI-approved open-source license). Commercial use requires separate permission from the copyright holder. Full text: [`LICENSE`](../../LICENSE); details and scope: [`NOTICE.md`](../../NOTICE.md). Third-party dependencies keep their own licenses: [third-party licenses](../THIRD_PARTY_LICENSES.md).

The original catalogue of phrases and hints and the other original components are offered under the same license, within the rights actually held by the copyright holder, who may grant separate commercial licenses. Facts, public-domain material, traditional proverbs, titles and proper names, third-party material, fonts and icons stay outside it. No trademark license is granted.

## Changelog

Version history: [`CHANGELOG.md`](../../CHANGELOG.md).

Copyright © 2026 Stefano Foresta.
