import { z } from 'zod'
import type { HostCatalog, HostSettings, UndoView } from '../game/contract.ts'

/**
 * Lobby contract shared by server and clients.
 */

export const LOBBY_ERROR_CODES = [
  'INVALID_PAYLOAD',
  'INVALID_CODE',
  'GAME_NOT_FOUND',
  'USERNAME_INVALID',
  'USERNAME_TAKEN',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'FORBIDDEN_ORIGIN',
  'STALE_REVISION',
  'PLAYER_NOT_FOUND',
  'PLAYER_ELIMINATED',
  'INVALID_STATE',
  'GAME_STARTED',
  'RATE_LIMITED',
  'NOT_READY',
  'INTERNAL_ERROR',
  // Host control plane
  'NO_PHRASES',
  'PHRASES_EXHAUSTED',
  'NO_ACTIVE_PLAYERS',
  'ROUND_ACTIVE',
  'NO_ACTIVE_ROUND',
  'HINTS_DISABLED',
  'HINT_NOT_FOUND',
  'HINT_ALREADY_USED',
  'HINTS_EXHAUSTED',
  'NOTHING_TO_UNDO',
  'UNDO_NOT_APPLICABLE',
  // Player action boundary
  'PLAYER_DISABLED',
  'NOT_YOUR_TURN',
  'ACTION_NOT_IN_MODE',
  'SPIN_REQUIRED',
  'LETTER_ALREADY_USED',
  'INSUFFICIENT_CREDIT',
  'NO_FREE_VOWEL',
  'ENGINE_PENDING',
  // Classic engine
  'CONSONANT_REQUIRED',
  'AWAITING_JUDGEMENT',
  'JOKER_SELECTION_PENDING',
  'NO_JOKER_SELECTION',
  'DOUBLE_ARMED',
  'DOUBLE_ALREADY_ARMED',
  'NO_CONSONANTS_LEFT',
  'NO_HIDDEN_LETTERS',
  'NO_JOKER',
  'NO_DOUBLE',
  'INVALID_TILE',
  'NO_PENDING_SOLUTION',
  'WHEEL_UNAVAILABLE',
  'WHEEL_NOT_FOUND',
  'BONUS_NOT_ON_WHEEL',
  // Reveal Rounds
  'CYCLE_ACTIVE',
  'NO_ACTIVE_CYCLE',
  'TIME_EXPIRED',
  'REVEAL_NOTHING',
  // Flash modes and Timed
  'FLASH_ACTIVE',
  'NO_MORE_STEPS',
  'LOCKED_OUT',
  'RUN_NOT_STARTED',
  'RUN_ACTIVE',
  'SKIP_NOT_ALLOWED'
] as const

export type LobbyErrorCode = (typeof LOBBY_ERROR_CODES)[number]

export type LobbyErrorBody = { error: { code: LobbyErrorCode; message: string } }

/** `lobby` until the game starts; `playing` once in-game snapshots (`game:snapshot`) take over for the Board. */
export type GameStatus = 'lobby' | 'playing' | 'finished'

export type FinishedGame = Pick<FinalResult, 'standings' | 'eliminated'> & {
  endedAt: string
  rounds: number
}

export type FinalResult = {
  view: 'host' | 'board' | 'player'
  gameId?: string
  revision: number
  standings: { username: string; score: number; rank: number }[]
  eliminated: { username: string; score: number }[]
  nextCode: string | null
  myName: string | null
}

/** Administrative state; presence (`connected`) is tracked separately. */
export type PlayerStatus = 'active' | 'disabled' | 'eliminated'

export type BoardLobbySnapshot = {
  view: 'board'
  code: string
  status: 'lobby'
  revision: number
  joinUrl: string
  hostConnected: boolean
  /** Non-eliminated players in join order; usernames are unique per game. */
  players: Array<{ username: string; connected: boolean; disabled: boolean }>
}

export type HostLobbySnapshot = {
  lanAddresses?: string[]
  view: 'host'
  gameId: string
  code: string
  status: GameStatus
  revision: number
  joinUrl: string
  /** How joinUrl was chosen; `loopback` means phones cannot reach it. */
  joinUrlSource: 'configured' | 'request' | 'lan' | 'loopback'
  boardUrl: string
  players: Array<{ id: string; username: string; connected: boolean; status: PlayerStatus; joinedAt: string }>
  /** Game settings, phrase catalog summary and undo availability for the setup panel. */
  settings: HostSettings
  catalog: HostCatalog
  undo: UndoView
}

export type PlayerLobbySnapshot = {
  view: 'player'
  gameId: string
  code: string
  status: GameStatus
  revision: number
  me: { username: string; status: PlayerStatus }
  /** Public roster (non-eliminated players), for the waiting screen. */
  roster: Array<{ username: string; connected: boolean; disabled: boolean; isMe: boolean }>
}

export type LobbySnapshot = BoardLobbySnapshot | HostLobbySnapshot | PlayerLobbySnapshot

/** `socket.handshake.auth`; Host and Player identities come only from HttpOnly cookies. */
export type LobbyHandshakeAuth = { view: 'board'; code: string } | { view: 'host' } | { view: 'player' }

/** `connect_error` payload (`error.data`). */
export type LobbyConnectErrorData = { code: LobbyErrorCode }

export const HOST_PLAYER_INTENTS = ['player:rename', 'player:disable', 'player:reactivate', 'player:eliminate'] as const
export type HostPlayerIntent = (typeof HOST_PLAYER_INTENTS)[number]

export const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

/** Strict `ClientIntent` envelope around an intent payload schema. */
export const intentEnvelope = <T extends z.ZodType>(payload: T) =>
  z.strictObject({
    gameId: z.string().min(1).max(64),
    requestId: z.string().regex(REQUEST_ID_PATTERN),
    expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    payload
  })

const playerTarget = z.strictObject({ playerId: z.string().min(1).max(64) })

export const IntentSchemas = {
  'player:rename': intentEnvelope(z.strictObject({ playerId: z.string().min(1).max(64), username: z.string().max(200) })),
  'player:disable': intentEnvelope(playerTarget),
  'player:reactivate': intentEnvelope(playerTarget),
  'player:eliminate': intentEnvelope(playerTarget)
} as const

export type RenamePlayerIntent = z.infer<(typeof IntentSchemas)['player:rename']>
export type PlayerTargetIntent = z.infer<(typeof IntentSchemas)['player:disable']>

/** HTTP bootstrap bodies. */
export const JoinRequestSchema = z.strictObject({ code: z.string().max(32), username: z.string().max(200) })

export type CreateGameResponse = { gameId: string; code: string }
export type HostSessionResponse = { game: { gameId: string; code: string } | null }
export type LobbyLookupResponse = { code: string }
export type JoinResponse = { gameId: string; code: string; rejoined: boolean }
export type PlayerSessionResponse = { session: { gameId: string; code: string; status: PlayerStatus } | null }

export const LOBBY_ERROR_MESSAGES: Record<LobbyErrorCode, string> = {
  INVALID_PAYLOAD: 'Richiesta non valida.',
  INVALID_CODE: 'Il codice partita deve avere 6 caratteri.',
  GAME_NOT_FOUND: 'Partita non trovata o non più disponibile.',
  USERNAME_INVALID: 'Nome non valido.',
  USERNAME_TAKEN: 'Questo nome è già usato in questa partita.',
  UNAUTHORIZED: 'Sessione assente o scaduta.',
  FORBIDDEN: 'Operazione non consentita.',
  FORBIDDEN_ORIGIN: 'Origine della richiesta non consentita.',
  STALE_REVISION: 'Lo stato della lobby è cambiato: controlla e riprova.',
  PLAYER_NOT_FOUND: 'Giocatore non trovato.',
  PLAYER_ELIMINATED: 'Il giocatore è stato eliminato dalla partita.',
  INVALID_STATE: 'Operazione non disponibile in questo stato.',
  GAME_STARTED: 'La partita è già iniziata.',
  RATE_LIMITED: 'Troppe richieste: attendi qualche secondo.',
  NOT_READY: 'Il server non è pronto.',
  INTERNAL_ERROR: 'Errore interno.',
  NO_PHRASES: 'Nessuna frase disponibile con questi filtri.',
  PHRASES_EXHAUSTED: 'Nessuna nuova frase disponibile con i filtri correnti: allarga i filtri o consenti le ripetizioni.',
  NO_ACTIVE_PLAYERS: 'Serve almeno un giocatore attivo.',
  ROUND_ACTIVE: 'C\'è già una manche in corso: terminala prima di avviarne un\'altra.',
  NO_ACTIVE_ROUND: 'Nessuna manche in corso.',
  HINTS_DISABLED: 'Attiva i suggerimenti per sceglierne uno.',
  HINT_NOT_FOUND: 'Suggerimento non disponibile per questa frase.',
  HINT_ALREADY_USED: 'Questo suggerimento è già stato usato: conferma per mostrarlo di nuovo.',
  HINTS_EXHAUSTED: 'Tutti i suggerimenti sono stati usati: consenti il riuso per sceglierne di nuovo.',
  NOTHING_TO_UNDO: 'Nessuna azione da annullare.',
  UNDO_NOT_APPLICABLE: 'L\'ultima azione non può più essere annullata.',
  PLAYER_DISABLED: 'Sei disabilitato: l\'Host ti ha messo in pausa.',
  NOT_YOUR_TURN: 'Non è il tuo turno.',
  ACTION_NOT_IN_MODE: 'Azione non prevista in questa modalità.',
  SPIN_REQUIRED: 'Prima gira la ruota.',
  LETTER_ALREADY_USED: 'Questa lettera è già stata usata.',
  INSUFFICIENT_CREDIT: 'Credito insufficiente.',
  NO_FREE_VOWEL: 'Non hai una vocale gratis.',
  ENGINE_PENDING: 'Richiesta valida: il motore di gioco arriva con la prossima versione.',
  CONSONANT_REQUIRED: 'Scegli prima una consonante per lo spin in sospeso.',
  AWAITING_JUDGEMENT: 'Risposta in attesa del giudizio dell\'Host.',
  JOKER_SELECTION_PENDING: 'Scegli prima la tessera del Jolly, oppure annulla.',
  NO_JOKER_SELECTION: 'Nessuna selezione del Jolly in corso.',
  DOUBLE_ARMED: 'Moltiplicatore x2 attivo: ora devi girare la ruota.',
  DOUBLE_ALREADY_ARMED: 'Il Moltiplicatore x2 è già attivo.',
  NO_CONSONANTS_LEFT: 'Non ci sono più consonanti da scoprire: la ruota non si gira.',
  NO_HIDDEN_LETTERS: 'Tutte le lettere sono già scoperte: puoi solo rispondere.',
  NO_JOKER: 'Non hai un Jolly.',
  NO_DOUBLE: 'Non hai un Moltiplicatore x2.',
  INVALID_TILE: 'Numero di tessera non valido.',
  NO_PENDING_SOLUTION: 'Nessuna risposta da giudicare.',
  WHEEL_UNAVAILABLE: 'Ruota non disponibile per questa manche.',
  WHEEL_NOT_FOUND: 'Ruota non trovata: scegline un\'altra.',
  BONUS_NOT_ON_WHEEL: 'Questo bonus non è presente sulla ruota scelta.',
  CYCLE_ACTIVE: 'C\'è un giro in corso: aspetta la fine del giro o terminalo.',
  NO_ACTIVE_CYCLE: 'Nessun giro in corso: l\'Host deve avviare il giro.',
  TIME_EXPIRED: 'Tempo scaduto.',
  REVEAL_NOTHING: 'Nessuna tessera nascosta da scoprire con questa scelta.',
  FLASH_ACTIVE: 'C\'è già un flash sullo schermo: aspetta che finisca.',
  NO_MORE_STEPS: 'Tutti i passi sono già stati mostrati.',
  LOCKED_OUT: 'Hai già sbagliato: puoi rispondere di nuovo dal prossimo flash.',
  RUN_NOT_STARTED: 'Il tempo non è ancora partito: l\'Host deve avviarlo.',
  RUN_ACTIVE: 'La corsa a tempo è in corso.',
  SKIP_NOT_ALLOWED: 'In questa manche non si può passare la frase.'
}
