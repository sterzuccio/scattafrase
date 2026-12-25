# ScattaFrase · How to play

[Italiano](../USER_GUIDE.md) · **English** · [Français](../fr/USER_GUIDE.md) · [Español](../es/USER_GUIDE.md) · [Deutsch](../de/USER_GUIDE.md)

[Overview](README.md) · [Installation](INSTALL.md) · [Backups and updates](OPERATIONS.md) · [Italian README](../../README.md)

Version **2.3.0-rc.1**

## The simplest way to start

Pick the row for the computer that will act as the server. The TV and phones install nothing: they open a page in the browser, on the same Wi‑Fi or wired network. The desktop packages (macOS, Windows, Linux) and Docker are experimental: which one to download and how to open it is explained in [DOWNLOADS.md](DOWNLOADS.md).

- **Mac with an Apple chip**: open the `.dmg` file, drag ScattaFrase to Applications and open it. If macOS says it cannot verify the developer, open *System Settings → Privacy & Security* and press **Open Anyway**. Allow incoming connections when asked, otherwise phones cannot join.
- **64-bit Windows**: extract the ZIP folder and open `ScattaFrase.exe`. If "Windows protected your PC" appears, press *More info → Run anyway*. In the firewall prompt allow private-network access.
- **64-bit Linux**: extract the archive and start `ScattaFrase` (or `ScattaFrase.desktop`). A control panel opens in the browser.
- **NAS, mini PC or Raspberry Pi 4/5**: use Docker: the image downloads without an account and Docker picks the right version by itself. Step by step: [DOCKER.md](DOCKER.md).
- **Source package** (needs Node.js 24): see [INSTALL.md](INSTALL.md).

**The simplest sequence to try it on a TV and phones**

1. Connect the computer, TV and phones to the same network.
2. Start ScattaFrase and press **New game**: the host opens in the browser.
3. Press **Open the board** and move the window to the TV (or open the Board address from the TV's browser).
4. Each player scans the QR with their phone and types a name.
5. Choose audience, language and mode, then press **START GAME**.

Closing the browser does not stop the game: to stop it use **Quit ScattaFrase** (or Ctrl+C in the terminal).

## Play your first round

1. Install the game once on a computer. From the game folder, run `./bootstrap/start.sh` on macOS, Linux or Raspberry Pi OS, or `bootstrap\start.cmd` in Windows Command Prompt. Keep the terminal open. Connect the TV and phones to the same local network. You can play without Internet access.
2. On the host's device, open the printed **Host** address, for example `http://192.168.1.50:3000/host`. Create a game. Select the network the phones are on if several are listed. Reopen the board if you change networks.
3. On the TV, open **Board** at `/board` and enter the six-character code. Alternatively, open the board directly from the host panel on an HDMI-connected computer. Use the browser’s full-screen mode. On a Pi, open `http://localhost:3000/board` on its desktop, press F11 and disable screen sleep. Keep the host's solution screen private.
4. Players scan the QR code or open **Join** at `/join`, enter the game code and choose different names of 2–20 characters. Case alone does not distinguish names. Check that at least one active player is connected. Use the arrows in the lobby to set the order before starting.
5. For a first test, choose Classic, the official Italian catalog and one round. The first active player spins. If the wheel stops on €500 and the chosen consonant occurs twice, the player earns €1,000 and keeps the turn. Buy a vowel, spin again or request a chance to solve.
6. In a hosted game, say the answer aloud. The host checks the solution and accepts or rejects it. A correct answer transfers the solver's round balance to their total. Between rounds, start another round or confirm the final standings.

## Choose screen and phrase languages separately

Set **Interface language** on each browser. It remembers your choice when local storage is available. Italian is the fallback. Changing a phone’s menus during play leaves the game untouched. All screens use the same puzzle. Solutions, clues, custom names and tags keep their original wording.

Under **Phrase languages**, choose **Add language** to mix sources. In Timed, the board and phones only learn the first language when the clock starts. Skipping may change language too.

The official Italian, English, Spanish, French and German catalogs are included: you only add or import content for your own phrases. With Italian menus, set **Lingue delle frasi** as follows.

| Goal | Selection |
|---|---|
| Italian only | Choose `it/facile`. |
| English only | Choose your English source, for example `en/easy`. |
| Both | Choose `it/facile`, then **Aggiungi lingua** (Add language) and `en/easy`. |

Choose one level per language. Use all categories or an identical tag shared by all sources. Remove and add a secondary source again to change its level. Check the fresh phrase counts for each language and in total before starting. Change the selection for the next round.

With 30 eligible Italian and 10 English phrases, the first draw has a 75% chance of Italian. The odds change as phrases are used. You may get several rounds in one language. If one pool runs out, the others continue. Widen your filters or explicitly allow repeats between rounds when needed. A timed run never reuses a phrase.

The puzzle language determines the keys. Y is a consonant. Ordinary accents share the base letter. Spanish Ñ differs from N and German ẞ from S. Use the arrow beside A E I O U for German Ä Ö Ü or French Œ Æ. Each is a separate vowel and occupies one tile. Buying A does not uncover Ä.

## Let everyone play

Open **Host** on the computer connected to the TV. Select automatic play without a host. Set the number of rounds for a repeated configuration (blank means one), or run the entire plan. After starting, the computer becomes the board. Players type and submit answers on their phones. There is no speech recognition. The clock runs while you type. The server checks the answer when it arrives. Match letters, special keys and digits exactly. Case, ordinary accents, spaces and punctuation do not matter.

| Computer control | Effect |
|---|---|
| Alt + Enter (Option + Return on Mac) | Start from setup, outside text fields. |
| Space | Pause or resume when allowed. A focused button takes precedence. |
| Ctrl + S or Command + S | Confirm the server save and show its time. No downloadable snapshot is created. |
| Pass turn | In wheel modes with another player, confirm to discard the current action. |
| End round | Confirm to stop early. During the summary you can finish the game. |

Pause before saving if you need to leave. Closing a tab alone leaves timers running. Return in the same browser. After a result, allow six seconds for the next round or the final table. Running out of content can end the game early.

- In wheel modes, a disconnected player's turn passes after 30 seconds if another active player is connected.
- In the reveal game, each cycle starts after three seconds. The first hidden tile opens if at least one will remain hidden. Each player gets 20 seconds.
- Flash uses three showings. Progressive Flash follows your steps. Each showing is followed by 15 seconds to submit an answer. The round closes after the last window.
- A timed run starts after three seconds. Plan one round per runner.

## Prepare a plan

Choose the languages and levels, then preview one of the six templates or build 1–50 rows. Add the current configuration for each round. You can apply the selected languages and levels to every row, then load individual rows, edit and replace them. Use the up arrow to reorder. If a source is missing, choose a valid configuration and replace that row. Check the counts again, especially for overlapping tags.

For example, prepare an Italian Classic round, an English Flash round and a bilingual timed run. With a host, load and start each row individually. In automatic play, choose the entire plan. The preview determines the sequence even if unsaved. Timed runs in the templates call for three distinct phrases.

Name and save your plan before leaving setup. It follows the host transfer and linked games. Export JSON to take it elsewhere. Open the JSON in the new lobby, review and save. Older browser lists can be recovered in the original browser. Legacy sample presets refer to Italian levels. A plan stores references, so the receiving server needs the corresponding content.

## Six ways to play with a host

### Classic

Spin while consonants remain. A cash amount or jackpot requires exactly one consonant. Select it and confirm. A hit pays per tile and keeps the turn. A miss or repeated consonant spends the spin, awards zero and passes the turn. Previously called consonants remain selectable.

Vowels cost €500 initially. The host can set €0–100,000. You need enough round credit unless using a free vowel. A purchase costs the same on a miss. A hit keeps the turn without earning money. A miss passes it. You cannot buy an already used vowel again. After the last tile appears, you must still solve. A wrong solution passes the turn. Only the solver banks their round balance.

### Hidden used letters

Classic rules apply, but only the host sees the list of used letters. Under the default penalty, repeating a consonant wastes the spin and repeating a vowel costs the price or a free vowel. Both pass the turn. In warning mode, choose again with no charge and keep any pending spin.

### Reveal and guess

Before each cycle, the host may reveal all copies of a letter, one numbered tile or a random letter. Choose 3–300 seconds per player (20 by default) and start the cycle. The opener rotates. Requesting an answer freezes the player's clock. A wrong answer, pass or timeout gives the next player a full timer. The host can also judge directly or finish a cycle early. Prepare and start the next cycle manually. Only the solver receives the fixed prize, initially €1,000.

### Flash

The host briefly displays the same random tiles as often as needed. Set 1–20 tiles for 1–15 seconds, initially five for three seconds. One letter always stays hidden. Anyone active can buzz, even before the first flash. The first accepted request hides the flash and reserves the answer. A wrong answer locks that player out until the next showing. The solver receives the fixed prize, initially €1,000.

### Progressive Flash

Set 1–6 steps with additional tiles and prizes that cannot increase. The default adds 3, 2 and 1 tiles at €5,000, €3,000 and €1,500. Each temporary flash includes earlier tiles. The host advances each step once. Before step one, solving earns €0. After the final step the last prize remains. A wrong answer locks the player out until the next step. If nobody can answer, end the round.

### Timed

One runner has a single clock for 1–20 phrases. Set 30–600 seconds, initially 90 for five phrases. Change the runner before starting if needed. The board and phones receive the first puzzle only when the timer starts. A random tile opens every 2–30 seconds (default five), leaving one hidden. Asking to answer freezes the clock and reveals during judgement.

A correct answer immediately adds the configured points (initially €1,000), any time bonus (initially zero) and advances. A wrong answer costs five seconds by default and keeps the puzzle. Skipping, if allowed, costs five seconds by default and counts towards the limit. Each time adjustment can be set to 0–60 seconds. A skipped phrase never returns. Time expiry, the limit, no more phrases, an inactive runner or an early stop ends the run. Earned points stay. Unsolved phrases remain private. Ending before the clock starts releases the reserved phrase.

## Wheel and bonuses

The standard wheel has 24 sectors including a €2,000 jackpot. An eight-sector variant is also available. Bankruptcy clears the round balance. Total bankruptcy also clears the game total. Both pass the turn, as does a lose-turn sector.

Each active bonus sector awards once per round and lets you continue. Disabled and spent sectors stay visible but cannot be drawn. Availability resets next round. Your inventory carries over even if a bonus is no longer on offer.

- **Shield** automatically protects both balances against either bankruptcy. It costs one shield and still passes the turn.
- **Joker** lets you choose a numbered hidden tile. Confirm it on the phone or ask the host to confirm your number. All matching letters appear and count as used. You keep the turn without earning or paying. Cancel before confirming to keep the Joker.
- **Free vowel** replaces payment, even on a miss.
- **×2** must be armed before spinning. It doubles the next cash or jackpot hit. A miss, lost spin or discarded committed spin still consumes it. A bonus keeps it armed. Bankruptcy or losing the turn before commitment returns it unused.

## Run the room

The host can hide the private solution, check the board preview and manage hints, players and settings. Enable hints, then select one manually, randomly or in order. The ordered option takes the first enabled unused hint. Hide it or confirm reuse. The selection clears on a new phrase.

Pause for everyone when allowed. Finish any pending consonant, Joker choice, judgement or flash first. You can rename, temporarily disable, reactivate or permanently eliminate a player. Correct round and total scores separately. Undo applies only to eligible recent corrections, settings and wheel-mode passes. It cannot rewind play.

- For a late arrival, reopen entry between rounds. The newcomer joins at the end with no points or bonuses.
- To switch devices, open the same role on the new device and request a transfer code using the game code. On the original host device, check the identity, select the exact role and approve the transfer. Complete it on the new device within two minutes. The old session loses access.
- If the QR link fails, check the printed LAN address, firewall and guest Wi-Fi isolation. Only the server can use its own `localhost` address. Reconnect in the same browser without clearing cookies. If no one has a turn, reactivate a player and assign the turn when prompted.
- Ending a round without a solver reveals nothing. Between rounds check totals and confirm the final standings. Tied scores share rank (1, 1, 3). Disabled players keep their place. Eliminated players appear separately. Invite eligible players to a rematch or start an open game with a new code. A rematch resets points and bonuses. The host can review the latest 50 completed games in the series.

## Manage content and stop safely

Open `/contenuti` on the server computer. With `SCATTAFRASE_EDITOR_PASSWORD` configured in the data folder's `config.env`, every device needs a separate editor login. Restart after setting the password. Keep the editor away from players because it contains answers.

1. Choose a language and difficulty, enter a solution (up to 200 characters, four rows of 20 tiles without splitting words), at least one tag and up to ten hints in increasing order of help. Disable a phrase to keep it out of draws. Moving it retains its ID.
2. Add or edit wheels of up to 64 sectors. The standard wheel and last usable wheel are protected.
3. Export your current library first. Preview a versioned bundle, a single phrase file or a wheel. For a phrase file specify the target language and level. If any record fails, fix the file and preview again. Keep existing IDs to preserve personal edits. Replace only after reviewing conflicts. Confirm to write. A running puzzle stays unchanged. Later draws can use the edits.
4. The editor keeps the last 20 content backups. Restoring one first saves the current library. For games and scores, use a full data backup and stop the server before restoring it.

The file `scattafrase-content.json` includes puzzles, hints and wheels. It excludes games and passwords. The import strategy applies to every conflict in the file. Deleting content requires confirmation and retires the ID. Disable a phrase instead if you want to use it later.

When finished, press Ctrl+C in the server terminal. See [Operations](OPERATIONS.md) for service installations and recovery.

## Troubleshooting

| Problem | What to check |
|---|---|
| A phone cannot open the Join page or the QR | The phone must be on the **same Wi-Fi** as the server (not mobile data, not a guest network that isolates devices). Open the **Join** address printed at startup by hand and type the game code. |
| The Board does not connect | Check the 6-character code above the QR in the Host panel. "Game not found" means the code is wrong. The TV must reach the server address too. |
| "Server unreachable" or "Connection lost: reconnecting…" | The server stopped or the device left the network. Start the game again on the server; pages reconnect on their own. |
| A player reloaded the page or changed phone | Reloading in the same browser returns to the game with the same score. On a new phone use **Resume on this device** and ask the host to transfer the seat. |
| The content editor says it is only available from the game computer | Without a password the editor opens only on the server at `http://localhost:3000/contenuti`. To use it from other devices set the editor password (see above). |
| No sound | Turn on effects on the Board and check the Board's volume and the TV volume. If the browser blocks audio you can keep playing. |
| "No new phrase available with the current filters" | The phrases of that group are used up in this game: widen the filters, allow repeats or add phrases in Content. |

For installation, start-up, busy port and data folder problems see [INSTALL.md](INSTALL.md). For backup, restore and upgrades see [OPERATIONS.md](OPERATIONS.md).

## Glossary

**Host**: whoever runs the game; sees the solution and judges answers. **Board**: the read-only TV display. **Player**: someone playing from their phone. **Server**: the computer or Raspberry Pi running ScattaFrase. **Lobby**: the phase before the start where players join. **Game code**: the 6 characters shown with the QR. **Round**: one phrase in one mode. **Data folder**: the server folder holding games, content, settings and backups.

## Audience, catalogs and your own content

Before the game choose the **audience**:

- **Classic**: official catalogs in Italian, English, Spanish, French and German (5,800 solutions), available offline from the first start. Choose one or more languages, several categories and several difficulties per language.
- **Junior**: 1,500 Italian solutions for children and teens. Choose a band: Little ones (6–8), Junior (9–11), Teens (12–14) or All. Bands are indicative. The game never asks for children's ages, names or other data.
- **Family**: the 1,301 Junior cards suited to adults and children playing together, plus your own content explicitly classified as Family. The **Birthday** preset prepares a ready evening that you can edit.
- **Custom**: only the content you created or imported.

For now Junior and Family are in Italian only, whatever the interface language. This applies to your own phrases too: in the editor a phrase in another language cannot be classified Junior or Family, and a Junior phrase cannot change language while it stays Junior. If a saved phrase is classified Junior but is not in Italian, the editor flags it: it is kept and can be played in Custom, but it never appears in Junior or Family. The game shows how many phrases are still usable after each filter. If a **Timed** length (5, 10, 15 or 20 phrases) is not possible, it is disabled with the reason and some suggestions: the setup never changes by itself.

In the editor each phrase shows whether it is **official**, **modified** or **personal**. You can edit an official phrase (your version is kept across updates), restore the official version, hide and show a phrase, switch a whole catalog off and classify your own content by audience. Unclassified personal content stays in Classic and never appears in Junior or Family. To import, choose a single file (up to 20,000 solutions): the game shows a preview, makes a backup and applies everything with one confirmation, or nothing at all.

## Update from an earlier version

Your data (games, phrases, edits, hidden phrases, history) lives in a folder separate from the game: replacing the game does not touch it. **Always make a backup before updating** (see below): from 2.0.0-rc.2 to 2.3.0-rc.1 the database format does not change, so the game does **not** make an automatic copy. An automatic copy is made only when a new version has to adapt the database; if the adaptation fails, the data stays as it was. In every case phrases, hidden phrases, history and customisations are kept. An older version does not open newer data: the game stops with a message and changes nothing.

## Backup and restore for everyone

- **Mac app**: press **More…** then **Create a backup**; **Manage data…** shows the copies. **Windows and Linux**: the control panel has a backup section (create, verify, restore). **Docker**: commands in [DOCKER.md](DOCKER.md#9-backup-and-restore). **Source package**: commands in [OPERATIONS.md](OPERATIONS.md#2-full-backup).
- Always copy a backup **together with its `.sha256` file**, to a USB stick or another computer.
- Restore with the game stopped. A restore first saves the current state as a safety copy.
- The **Content** editor also keeps automatic backups of phrases and wheels only (see "Manage content" above).

## What has been checked and what has not

- **Tested automatically**: the official catalogs (5,800 Classic solutions and 1,500 Junior, 1,301 of them Family) in all six modes, with the screen in the five languages; all-or-nothing import; backup and restore; updating from 2.0.0-rc.2 data.
- **Tested automatically on computers hosted by GitHub, not on physical devices**: the packages for macOS (Apple Silicon), Windows (Windows Server) and Linux, and the Docker images for amd64 and arm64.
- **Not yet tested on real devices**: Windows and Linux on physical PCs, Docker on a NAS and Raspberry Pi, the app on other Macs, VoiceOver and other screen readers, Safari on iPhone and iPad. Until then treat these combinations as experimental.
- **Not yet reviewed by people**: the English, Spanish, French and German phrases and hints have not had a native-speaker review yet; the Junior and Family cards have had no educational assessment and no trials with children. If you find a text to correct, please report it.
- The apps have no paid signature: the operating system may ask for consent on first launch (see above).

## If installation goes wrong

- **Phones cannot join**: they must be on the same network as the computer (not mobile data, not a guest network that isolates devices). Allow the incoming connection if the system asks, and turn VPNs off.
- **The QR shows the wrong address**: choose the right network from the **Network** menu of the app or panel, then reopen the board.
- **The system blocks the app** (macOS or Windows): expected, since there is no paid signature; see above for how to allow it.
- **"Port in use"** or other start-up errors: [INSTALL.md](INSTALL.md).

## How many players?

ScattaFrase does not enforce a maximum number of players. 2 to 32 players were tried on the same computer (plus a continuous 30-minute game with 16 players, with no losses or slowdowns): the server copes easily.

The practical limit is the Board: on a Full HD TV names stay readable up to **16 players** (recommended); from 17 to 20 the player cards take three rows and the phrase gets smaller, and above 20 the Board is no longer readable (on 4K screens about 20 fit).

Joining has a per-network-address limit: 40 at once, then 1 per second. Phones behind the same router, extender or shared network count as one address, so a large group may have to wait a few seconds. The tests ran on the computer itself, not with real phones on Wi-Fi: a weak or crowded network can slow phones down even when the server is idle.
