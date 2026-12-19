# Database
SQLite è il persistence layer locale (`better-sqlite3`).

Regole:
- WAL;
- FK ON;
- migrazioni versionate;
- transazioni per mutazioni;
- mai modificare JSON di contenuto per contatori runtime.

## Struttura
| Percorso | Ruolo |
|---|---|
| `migrations/NNNN_nome.sql` | Migrazioni versionate, applicate in ordine. Fonte dello schema a runtime. |
| `schema.sql` | Snapshot di riferimento dello schema completo dopo tutte le migrazioni. Non viene eseguito a runtime. |

Codice: `server/lib/db/connection.ts` (apertura, PRAGMA, `withTransaction`) e `server/lib/db/migrations.ts` (runner).

## Migrazioni
- Nome file `NNNN_snake_case.sql`, versioni contigue da `0001`.
- Ogni migrazione gira in una transazione propria; se fallisce viene annullata per intero e l'avvio si ferma.
- I file non contengono `PRAGMA` né controllo transazioni (`BEGIN`, `COMMIT`, ...): li gestisce il runner (controllo per singola istruzione, commenti esclusi; se una migrazione chiudesse comunque la transazione l'applicazione fallisce).
- Ogni migrazione è ricontrollata sotto il lock di scrittura del database; inoltre `db:migrate` rifiuta di partire mentre un server possiede la directory dati (`.server.lock`).
- `schema_migrations(version, name, checksum, applied_at)` registra le migrazioni applicate; il checksum SHA-256 (con fine riga normalizzate) impedisce di modificare una migrazione già applicata.
- Una migrazione applicata non si modifica mai: si aggiunge una nuova migrazione e si aggiorna `schema.sql` nello stesso commit. `tests/integration/db-schema.test.ts` fallisce se snapshot e migrazioni divergono (colonne, chiavi, indici e DDL normalizzato, quindi anche CHECK e default).
- Un database migrato da una build più recente viene rifiutato.

## Backup prima delle migrazioni
- Prima di applicare migrazioni a un database **già esistente** (con almeno una migrazione applicata), server e `db:migrate` creano un backup completo dei dati (`server/lib/ops/migrate.ts`, `reason: pre-migration`) in `<directory dati>/backups/data/`. Un database nuovo e vuoto non ha nulla da salvare.
- Se il backup non riesce, nessuna migrazione viene applicata: il server non si avvia (`Pre-migration backup failed, the database was NOT migrated`) e il database resta alla versione precedente.
- Lo snapshot del database usa `VACUUM INTO` su una connessione propria (una sola transazione di lettura, coerente anche con WAL e server avviato; mai la copia dei file `-wal`/`-shm`) seguito da `PRAGMA integrity_check` sulla copia. È uno snapshot online consistente, sincrono perché l'avvio del server è sincrono.
- I backup `pre-migration` non sono mai cancellati automaticamente; un avvio che ritenta le stesse migrazioni su dati invariati (per esempio dopo una migrazione fallita) riusa il backup esistente invece di crearne un altro.
- Le migrazioni restano solo in avanti: il rollback è la release precedente più il ripristino del backup `pre-migration` (`docs/OPERATIONS.md`).

## Comandi
- `npm run db:migrate`: crea il database se manca e applica le migrazioni pendenti (idempotente), con il backup completo descritto sopra.
- `npm run db:status`: mostra migrazioni applicate e pendenti; apre il database in sola lettura e non lo crea.
- Il server applica comunque le migrazioni pendenti all'avvio.

Percorso: `SCATTAFRASE_DB` oppure `<SCATTAFRASE_DATA_DIR>/scattafrase.sqlite` (default `./data/scattafrase.sqlite`). I file runtime (`*.sqlite`, `-wal`, `-shm`) sono ignorati da Git. I test usano database temporanei isolati, rimossi a fine test.

## Stato
- Base: infrastruttura (connessione, migrazioni, transazioni) e baseline `0001_baseline` = schema canonico della foundation (`games`, `players`, `rounds`, `phrase_usage`, `hint_usage`, `actions`).
- `0002_lobby_sessions`:
  - `games.lobby_code` (6 caratteri dall'alfabeto senza `0 O 1 I L`, CHECK) con indice unico parziale `idx_games_open_lobby_code` tra le partite con `ended_at IS NULL`;
  - `host_sessions` e `player_sessions` con `token_hash` (SHA-256 esadecimale, UNIQUE, mai il token in chiaro), `created_at`, `last_seen_at`, `revoked_at`;
  - indice unico `idx_players_id_game` come chiave della FK composita `player_sessions(player_id, game_id) → players(id, game_id)`;
  - indici `idx_host_sessions_game`, `idx_player_sessions_player`.

  `ALTER TABLE ... ADD COLUMN` accoda la colonna al DDL della tabella `games`: per questo in `schema.sql` `lobby_code` compare dopo `ended_at` con la virgola iniziale.
- `0003_round_presentation` (stato della manche letto dalla proiezione Board):
  - `games.current_round_id` (FK → `rounds`, `ON DELETE SET NULL`) e `games.planned_rounds` (NULL o ≥ 1);
  - `rounds.phrase_text` (snapshot server della soluzione, mai inviato a Board/Player), `category`, `hints_json` (snapshot dei suggerimenti, CHECK `json_valid`), `selected_hint_id`, `current_player_id` (FK → `players`, `SET NULL`), `revealed_json` (indici delle tessere rivelate nel testo normalizzato, CHECK `json_valid`), `used_letters`, `timer_duration_ms` (> 0), `timer_ends_at_ms`, `timer_remaining_ms` (≥ 0).

  In `schema.sql` le colonne `0003` di `games` seguono `lobby_code`; quelle di `rounds` seguono `ended_at` e precedono il vincolo `UNIQUE(game_id, ordinal)`, come le registra SQLite.

- Piano di controllo Host (nessuna migrazione). Il piano di controllo Host (`server/lib/game/host-service.ts`) scrive `rounds` (avvio/fine manche, `selected_hint_id`, `current_player_id`), `games.status`/`current_round_id`/`planned_rounds`/`vowel_cost`/`show_hints`, `players.score`/`round_score`, `phrase_usage` e `hint_usage` (contatori per partita, globali per aggregazione) e `actions` (audit; `reversible` + `payload_json { type, before, after }` e `undone_by_action_id` per l'annullamento, ordinati per `rowid`).

- `0004_player_bonuses` (inventario bonus del Player): `game_id`, `player_id`, `bonus_type` (CHECK `joker`, `shield`, `free_vowel`, `double`), `quantity` (≥ 0), `updated_at`; PK `(player_id, bonus_type)`, FK composita `(player_id, game_id) → players(id, game_id)` `ON DELETE CASCADE`, indice `idx_player_bonuses_game`. Letta dal read model di gioco; scritta dai motori, nei test da `setBonus` in `tests/support/game-fixtures.ts`. Il CHECK sui quattro tipi è sostituito dalla `0005` con un formato generico.

- `0005_classic_engine` (motore Classic):
  - in `rounds` lo stato del turno della manche (stato critico, mai solo in memoria): `wheel_json` (snapshot della ruota della manche, `json_valid`), `duplicate_rule` (`avviso`/`perdi_turno`, default `perdi_turno`), `turn_phase` (`awaiting_action`, `awaiting_consonant`, `awaiting_judgement`, `joker_select_tile`, `round_ended`), `double_armed`, lo spin in sospeso `pending_sector_id`, `pending_sector_index`, `pending_sector_type` (`money`/`jackpot`), `pending_value`, `pending_double` (Double impegnato), `winner_player_id` (FK → `players`, `SET NULL`), `last_event_json` (ultimo evento con numero di sequenza, solo presentazione); la coerenza fra colonne (spin in sospeso solo in `awaiting_consonant`) è garantita dal codice che scrive in una transazione e verificata dal read model;
  - `round_active_bonuses (round_id, bonus_type)`: insieme dei tipi bonus attivi della manche, scritto all'avvio e mai modificato durante la manche;
  - `round_bonus_awards (round_id, sector_id, bonus_type, player_id, awarded_at)` con PK `(round_id, sector_id)`: istanze di settore bonus che hanno già assegnato il proprio bonus nella manche (al massimo una volta per istanza e manche; una nuova manche parte senza righe);
  - `player_bonuses` ricostruita (rinomina della tabella `0004`, nuova tabella, copia dei dati, eliminazione, indice ricreato) con un CHECK di formato generico (`[a-z][a-z0-9_]*`, 1–32 caratteri) al posto dei quattro tipi: un bonus aggiunto al registro (`shared/game/bonuses.ts`) non richiede migrazioni; l'appartenenza al registro è verificata dall'applicazione.

  Le colonne `0005` di `rounds` seguono quelle della `0003` in `schema.sql`. Nessuna colonna per singolo bonus.

- `0006_reveal_rounds` (Reveal Rounds): in `rounds` `reveal_phase` (`between_cycles`, `player_turn`, `awaiting_judgement`, `round_ended`; NULL per le altre modalità), `reveal_cycle` (giri avviati), `reveal_turn_seconds` (secondi del giro, 1–600, riproposti), `reveal_queue_json` + `reveal_queue_pos` (ordine e posizione del giro), `reveal_prize` (premio fisso della manche, 0–100.000). Il timer del turno usa le colonne `0003` (`timer_ends_at_ms` in corsa, `timer_remaining_ms` congelato durante la risposta); giocatore di turno e vincitore in `current_player_id` e `winner_player_id`. Le colonne seguono quelle della `0005` in `schema.sql`. La migrazione converte le manche `reveal_rounds` create prima di questa migrazione: attive → `between_cycles` senza giocatore di turno né timer, premio 1.000; concluse → `round_ended`.

- `0007_time_modes` (Flash, Flash Progressive, Timed): in `rounds` `flash_phase` (`open`, `flashing`, `awaiting_judgement`, `round_ended`; NULL per le altre modalità), `flash_count` (flash mostrati o passo corrente), `flash_tiles_json` (caselle estratte dal server), `flash_seconds` (1–15), `flash_prize` (Flash, 0–100.000), `flash_steps_json` (passi di Flash Progressive), `flash_lockouts_json` (Player esclusi fino al prossimo flash/passo), `timed_phase` (`ready`, `running`, `awaiting_judgement`, `round_ended`), `timed_config_json` (regole e filtro frasi della corsa), `timed_phrase_index`, `timed_next_reveal_at_ms`, `timed_reveal_remaining_ms`, `tick_base_revision` e `tick_revision` (catena dei tick autonomi del server, fine della finestra del flash e rivelazioni automatiche: prenotazioni e risposte dei Player non diventano stale per questi soli tick; NULL fino al primo tick), `timed_started_at_ms` (istante di `AVVIA TEMPO`, NULL prima: fino ad allora Board e Player non ricevono frase, struttura né categoria); tabella `round_phrases (round_id, seq, phrase_id, phrase_text, outcome, points, ended_at)` con PK `(round_id, seq)` per le frasi già giocate in una corsa Timed (solo server: le proiezioni espongono il testo delle sole frasi risolte). La finestra del flash e il tempo Timed usano le colonne timer della `0003`. Le colonne seguono quelle della `0006` in `schema.sql`. La migrazione converte le manche di queste modalità create prima di questa migrazione: Flash attive → `open` senza chi risponde né timer, valori predefiniti (caselle estratte al primo flash); Timed attive → `ready` con il corridore, regole predefinite e il filtro frasi dell'avvio registrato in `actions`; concluse → `round_ended`. Nessuna colonna nuova per la restituzione dell'uso: una corsa Timed terminata prima di `AVVIA TEMPO` (`timed_started_at_ms` NULL) decrementa nella stessa transazione `phrase_usage` della frase corrente di 1 e `hint_usage` di un uso per ogni `hint:select` della manche registrato in `actions` (mai sotto zero; una riga a zero viene eliminata).

- `0008_content_changes` (registro modifiche dell'editor dei contenuti): tabella `content_changes` (`id` AUTOINCREMENT, `at`, `operation` tra le otto operazioni dell'editor, `kind` `phrase`/`wheel`/`content`, `item_id`, `backup_id`, `actor` `local`/`session`, `details_json` con CHECK `json_valid`) e indice `idx_content_changes_at`. Solo metadati: mai testo di frasi, soluzioni o suggerimenti. I contenuti restano nei file JSON della directory dati; backup e ripristino del database restano agli strumenti operativi (`docs/OPERATIONS.md`).

Accesso funzionale: il service lobby (`server/lib/lobby/service.ts`: partite, giocatori, sessioni, presenza, audit in `actions`; mutazioni di lobby solo con `status = 'lobby'`) e il read model di gioco in sola lettura (`server/lib/game/state.ts`: partita, roster con punteggi, manche corrente); il piano di controllo Host. Lettere, rivelazioni, punteggi di gioco, inventari e stato del turno di `classic`/`hidden_used_letters` sono scritti dal motore Classic (`server/lib/game/classic-engine.ts`, `engine-store.ts`) in transazioni IMMEDIATE; rivelazioni, giri, timer di turno, premio e vincitore di `reveal_rounds` dal motore Reveal Rounds (`reveal-engine.ts`, `reveal-store.ts`); flash, prenotazioni, esclusioni, premio e vincitore di `flash`/`flash_progressive` dal motore Flash (`flash-engine.ts`, `flash-store.ts`); corsa, frasi, rivelazioni automatiche, tempo, punti e storico di `timed` dal motore Timed (`timed-engine.ts`, `timed-store.ts`, `phrase-draw.ts`); i test Board simulano lo stato con `tests/support/game-fixtures.ts`. L'eliminazione di un Player è logica (`eliminated = 1`), la riga resta per storico/audit. `players.connected` viene azzerato a ogni avvio del server; le sessioni restano valide finché la partita non termina.

### 0009_round_controls

Stato facoltativo per manche. Una riga assente equivale a gioco in corso e ingressi chiusi. In pausa, i millisecondi residui del timer e della prossima tessera hanno precedenza sulle precedenti scadenze. Nessuna conversione dei dati esistenti.

## Regia automatica

`0010_automatic_games.sql` aggiunge una riga per partita automatica con configurazione, fase pianificata, scadenza, residuo in pausa e ultimo salvataggio esplicito. Le partite precedenti restano manuali. Nessun testo delle risposte memorizzato. Il backup offline e quello prima della migrazione restano invariati.

## Scaletta Host

`0011_host_plans.sql` crea la raccolta privata della serie di partite. La riga segue il passaggio a nuova partita o rivincita nella stessa transazione. Una partita senza salvataggi legge una lista vuota. Nessuna riscrittura delle partite esistenti. Il backup completo SQLite include raccolta e piano automatico in corso. L’export Contenuti resta separato.

## Multilingua

La migrazione 0012 aggiunge `rounds.phrase_language` e `rounds.sources_json`. Recupera la vecchia fonte singola dagli eventi di avvio, quando presenti. Senza metadati il lettore usa it e nessuna lista salvata. Gli indici delle frasi pregresse non vengono riscritti. In A tempo il cambio di frase aggiorna anche la lingua nella stessa transazione.
