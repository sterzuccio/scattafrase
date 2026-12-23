<script setup lang="ts">
import { boardCue, boardEvent, type BoardCue } from '../../composables/boardCues'
import { timerRemainingMs, timerSeconds } from '#shared/game/timer'
import { ChevronRight, Server, Zap } from '@lucide/vue'
import type { BoardGameSnapshot } from '#shared/game/contract'
import type { ConnectionState } from '../../composables/useLobbyConnection'

/**
 * Board during a game (rebuilt with design tokens): read-only 16:9 frame scaled with container units. Hierarchy from
 * design hierarchy: phrase > turn/timer > hint > scores > secondary messages.
 * Everything shown comes from the server snapshot; the phrase is masked by the
 * server, the timer is a display-only countdown of the server timer.
 * Classic engine: status line (phase, last event), Jolly numbers on
 * the hidden tiles, winner and full phrase once a correct answer concludes the
 * round, and the wheel: when a new server spin arrives the frame switches to
 * the spin layout (phrase and players stay visible, design "Stato ruota
 * durante lo spin") and the wheel animates to the persisted sector.
 * Flash panel
 * ("FLASH" + current prize) and the Flash Progressive steps strip; the
 * flashed letters are hidden again at the server deadline even before the
 * next snapshot (same window with reduced motion). Timed: run line (phrase
 * n/N, solved, points), last solved phrase and the run summary.
 */
const { formatPoints } = useGameLocale()
const { t } = useI18n()
const { enginePhaseText, engineEventText } = useEngineText()
const { revealStatusText } = useRevealText()
const { flashStatusText, timedStatusText } = useTimeText()
const props = defineProps<{ game: BoardGameSnapshot; connectionState: ConnectionState; opening: boolean }>()
const emit = defineEmits<{ cue: [BoardCue] }>()

const SPIN_HOLD_MS = 1500
const engine = computed(() => props.game.round?.engine ?? null)
const spinEvent = computed(() => {
  const event = engine.value?.lastEvent
  return event?.event.kind === 'spin' ? { seq: event.seq, sectorIndex: event.event.sectorIndex } : null
})
// The event sequence restarts with every round: spins are tracked per round ordinal.
// Spins already on screen when the Board opened are not replayed.
const ordinal = computed(() => props.game.round?.ordinal ?? 0)
let seen = { ordinal: ordinal.value, seq: engine.value?.lastEvent?.seq ?? 0 }
const spinning = ref(false)
const wheelMoving = ref(false)
const animateFrom = ref(seen.seq)
const beforeSpin = shallowRef<BoardGameSnapshot | null>(null)
const displayed = computed(() => beforeSpin.value ?? props.game)
const accent = ref<BoardCue | null>(null)
const changes = ref(new Map<string, { total: boolean; difference: number }>())
function delta(username: string) {
  const change = changes.value.get(username)
  if (!change) return null
  return (change.total ? t('boardView.total') + ' ' : '') + (change.difference > 0 ? '+' : '') + formatPoints(change.difference) + ' €'
}
let clearEffects: ReturnType<typeof setTimeout> | undefined
function present(cue: BoardCue | null, previous?: BoardGameSnapshot) {
  clearTimeout(clearEffects)
  changes.value = new Map()
  accent.value = cue
  if (cue) emit('cue', cue)
  if (previous?.round && previous.round.ordinal === props.game.round?.ordinal) {
    for (const player of props.game.players) {
      const was = previous.players.find(item => item.username === player.username)
      if (!was) continue
      const total = player.score - was.score
      const difference = total || player.roundScore - was.roundScore
      if (difference) changes.value.set(player.username, { total: !!total, difference })
    }
  }
  clearEffects = setTimeout(() => {
    changes.value = new Map()
    accent.value = null
  }, 2100)
}
let holdTimer: ReturnType<typeof setTimeout> | undefined
watch(() => props.game, (game, previous) => {
  const round = ordinal.value
  const spin = spinEvent.value
  if (!game.round || round !== seen.ordinal || !spin || game.round.status !== 'active') {
    clearTimeout(holdTimer)
    spinning.value = wheelMoving.value = false
    beforeSpin.value = null
    if (round !== seen.ordinal) present(null)
  }
  if (!game.round || round !== seen.ordinal) {
    seen = { ordinal: round, seq: 0 }
    return
  }
  const last = boardEvent(game.round)
  const fresh = last && last.seq > (previous.round ? boardEvent(previous.round)?.seq ?? 0 : 0)
  if (game.round.status === 'ended' && previous.round?.status === 'active') {
    present(game.round.winner ? 'win' : (fresh && last.event.kind === 'timed_judgement' ? boardCue(last.event) : 'end'), previous)
    return
  }
  if (fresh && !spin) present(boardCue(last.event), previous)

  if (!spin || spin.seq <= seen.seq || game.round.status !== 'active' || !game.round.wheel) return
  present(null)
  beforeSpin.value = previous
  if (!spinning.value) animateFrom.value = seen.seq
  seen.seq = spin.seq
  clearTimeout(holdTimer)
  spinning.value = true
  wheelMoving.value = true
})
function onWheelRest(): void {
  if (!wheelMoving.value) return
  const event = engine.value?.lastEvent?.event
  if (event?.kind === 'spin') present(boardCue(event, true), beforeSpin.value ?? undefined)
  beforeSpin.value = null
  wheelMoving.value = false
  clearTimeout(holdTimer)
  holdTimer = setTimeout(() => (spinning.value = false), SPIN_HOLD_MS)
}
onBeforeUnmount(() => {
  clearTimeout(holdTimer)
  clearTimeout(clearEffects)
})

const statusText = computed(() => {
  const round = props.game.round
  // Reveal Rounds: cycle, whose turn, answer in progress, end of cycle, winner.
  if (round?.reveal) return revealStatusText(round.reveal, round.currentTurn, round.winner, props.game.automatic)
  // Flash state (with the local end of the window) and the Timed run.
  if (round?.flash) return flashStatusText(round.flash, round.winner, round.status, clock.now.value, props.game.automatic)
  if (round?.timed) return timedStatusText(round.timed, round.status, props.game.automatic)
  if (!round || !engine.value) return ''
  // The result is told once the wheel stops (design: "La ruota sta girando…").
  if (wheelMoving.value && round.wheel) return t('boardView.spinning')
  if (round.status === 'active') {
    const phase = enginePhaseText(engine.value, round.currentTurn)
    if (phase) return phase
  }
  return engine.value.lastEvent ? engineEventText(engine.value.lastEvent) : ''
})

const round = computed(() => props.game.round)
const clock = useServerClock(() => props.game.serverNow)
const seconds = computed(() => {
  const timer = round.value?.timer
  return timer?.status === 'running' ? timerSeconds(timerRemainingMs(timer, clock.now.value)) : 0
})
watch(seconds, (value, previous) => {
  if (value >= 1 && value <= 5 && previous === value + 1) emit('cue', 'clock')
})
const phrase = useFlashPhrase(() => props.game.round, clock.now)
const flash = computed(() => round.value?.flash ?? null)
const timed = computed(() => round.value?.timed ?? null)
const lastSolved = computed(() => (timed.value ? lastSolvedText(timed.value) : null))
const turnLabel = computed(() => (flash.value ? { label: t('boardView.answer'), empty: flash.value.allLockedOut ? t('boardView.closed') : t('boardView.open') } : timed.value ? { label: t('boardView.racing'), empty: t('boardView.waitingRunner') } : { label: t('boardView.turn'), empty: t('boardView.waitingTurn') }))
const roundLabel = computed(() => {
  const current = round.value
  if (!current) return ''
  return t('boardView.round', { n: current.plannedRounds ? `${current.ordinal}/${current.plannedRounds}` : current.ordinal })
})
</script>

<template>
  <div
    class="round-frame"
    :class="{ 'round-frame-spinning': spinning && round?.wheel }"
    :data-accent="accent"
    data-testid="board-round"
    :data-round-status="round?.status ?? 'none'"
    :data-phase="engine?.phase ?? round?.reveal?.phase ?? 'none'"
  >
    <header class="round-mode" data-testid="board-mode">
      <template v-if="round">
        <p class="round-mode-name">{{ $t('modes.' + round.mode) }}</p>
        <p class="round-mode-round">{{ roundLabel }}<PhraseLanguage :code="round.language" /></p>
      </template>
      <p v-else class="round-brand sf-display"><span class="text-sf-gold">WHEEL</span> GAME</p>
    </header>

    <section v-if="round?.category" :key="ordinal" class="round-category" :class="{ entering: opening }" :aria-label="$t('boardView.category')" data-testid="board-category">
      <p class="round-category-label">{{ $t('boardView.category') }}</p>
      <p class="round-category-value">{{ round.category }}</p>
    </section>

    <div class="round-timer">
      <GameTimer v-if="round?.timer" :timer="round.timer" :server-now="clock.now.value" />
      <p v-if="!game.hostConnected" class="round-host" data-testid="board-host-status">
        <Server class="round-host-icon" aria-hidden="true" /> {{ $t('boardView.offline') }}
      </p>
    </div>

    <section class="round-phrase" :aria-label="$t('boardView.board')">
      <GamePhraseBoard v-if="round" :key="ordinal" :class="{ wave: !round.flash }" :phrase="phrase ?? round.phrase" :numbered="engine?.phase === 'joker_select_tile'" />
      <p v-else class="round-waiting sf-display" role="status" data-testid="board-between-rounds">{{ $t('boardView.next') }}</p>
    </section>

    <section v-if="spinning && round?.wheel" class="round-wheel" :aria-label="$t('boardView.wheel')" data-testid="board-wheel">
      <div class="round-wheel-disc">
        <GameWheel :wheel="displayed.round?.wheel ?? round.wheel" @tick="emit('cue', 'tick')" :spin="spinEvent" :animate-from-seq="animateFrom" @rest="onWheelRest" />
      </div>
    </section>

    <!-- Flash (design "1. FLASH"): FLASH panel and current prize; Flash Progressive ("2. FLASH PROGRESSIVE"): steps with prizes, then the current prize. -->
    <section v-if="flash && round?.status === 'active'" class="round-flash" :class="{ 'round-flash-progressive': flash.steps !== null }" :aria-label="$t('modes.flash')" data-testid="board-flash" :data-phase="flash.phase">
      <ol v-if="flash.steps" class="round-flash-steps" :class="{ 'round-flash-steps-many': flash.steps.length > 3 }" data-testid="board-flash-steps">
        <template v-for="(step, index) in flash.steps" :key="index">
          <ChevronRight v-if="index > 0" class="round-flash-arrow" aria-hidden="true" />
          <li class="round-flash-step" :class="`round-flash-step-${step.state}`" data-testid="board-flash-step" :data-state="step.state">
            <Zap v-if="step.state === 'current'" class="round-flash-step-icon" aria-hidden="true" />
            <span class="round-flash-step-name">{{ $t('boardView.flashNumber', { n: index + 1 }) }}</span>
            <span class="round-flash-step-prize">{{ formatPoints(step.prize) }} €</span>
          </li>
        </template>
      </ol>
      <p v-else class="round-flash-title"><Zap class="round-flash-icon" aria-hidden="true" /> {{ $t('modes.flash').toUpperCase() }}</p>
      <!-- Flash Progressive: the prize of the step the Host activated, 0 € before step 1. -->
      <p class="round-flash-prize" data-testid="board-flash-prize"><span>{{ $t('boardView.prize') }}</span> {{ formatPoints(flash.prize) }} €</p>
    </section>

    <!-- Timed: run line and the last solved phrase (unsolved phrases are never sent). -->
    <section v-else-if="timed" class="round-timed" :aria-label="$t('boardView.timed')" data-testid="board-timed" :data-phase="timed.phase">
      <p v-if="!timed.started && round?.status === 'active'" class="round-timed-line" data-testid="board-timed-prestart">{{ $t('boardView.prestart') }}</p>
      <p v-else-if="timed.started" class="round-timed-line">
        <span>{{ $t('boardView.phraseNumber', { n: timed.phraseIndex, max: timed.rules.phraseLimit }) }}</span>
        <span>{{ $t('boardView.solved', { n: timed.solved }) }}</span>
        <span class="text-sf-gold">+{{ formatPoints(timed.points) }} €</span>
      </p>
      <p v-if="lastSolved" class="round-timed-solved" data-testid="board-timed-solved">{{ $t('boardView.last', { phrase: lastSolved }) }}</p>
    </section>

    <p v-else-if="round?.usedLetters && round.usedLetters.length > 0" class="round-used" data-testid="used-letters">
      <span class="round-used-label">{{ $t('boardView.used') }}</span>
      <span v-for="letter in round.usedLetters" :key="letter" class="round-used-letter">{{ letter }}</span>
    </p>

    <GameHintPanel
      v-if="round"
      class="round-hint"
      :enabled="round.hint.enabled"
      :text="round.hint.text"
      :vowel-cost="round.vowelCost"
    />

    <div class="round-turn">
      <p v-if="round?.status === 'ended'" class="round-ended" role="status" data-testid="board-round-ended">
        {{ $t('boardView.ended') }}<template v-if="round.winner"> · <span data-testid="board-winner">{{ $t('boardView.wins', { who: round.winner }) }}</span></template>
      </p>
      <GameCurrentTurn v-else-if="round" :username="displayed.round?.currentTurn ?? null" :label="turnLabel.label" :empty-label="turnLabel.empty" />
      <p v-if="statusText" class="round-status" role="status" aria-live="polite" data-testid="board-engine-status">
        <span v-if="!wheelMoving && (engine?.doubleArmed || engine?.pendingSpin?.doubled)" class="round-status-x2">x2</span>{{ statusText }}
      </p>
    </div>

    <section class="round-players" :class="{ crowded: displayed.players.length > 8 }" :aria-label="$t('boardView.scores')">
      <GamePlayerScoreCard
        v-for="(player, index) in displayed.players"
        :key="player.username"
        :username="player.username"
        :delta="delta(player.username)"
        :round-score="player.roundScore"
        :score="player.score"
        :index="index"
        :is-current-turn="player.isCurrentTurn"
        :connected="player.connected"
        :disabled="player.disabled"
        class="round-player"
      />
    </section>

    <LobbyConnectionNotice :state="connectionState" class="round-connection" />
  </div>
</template>

<style scoped>
/* 16:9 frame scaled to the viewport; sizes use container units (1cqw = 1% of the frame width). */
.round-frame {
  container-type: inline-size;
  position: relative;
  display: grid;
  width: min(100vw, calc(100dvh * 16 / 9));
  aspect-ratio: 16 / 9;
  padding: 1.4cqw 2cqw;
  column-gap: 1.2cqw;
  row-gap: 0.9cqw;
  grid-template-columns: 1fr 2fr 1fr;
  grid-template-rows: 5.6cqw minmax(0, 1fr) auto auto auto auto;
  grid-template-areas:
    'mode category timer'
    'phrase phrase phrase'
    'used used used'
    'hint hint hint'
    'turn turn turn'
    'players players players';
  font-size: 1.2cqw;
  overflow: hidden;
}

.round-mode {
  margin-left: 46px;
  grid-area: mode;
  align-self: start;
  justify-self: start;
  border: 1px solid var(--sf-color-border);
  border-radius: var(--sf-radius-md);
  background-color: var(--sf-color-surface1);
  padding: 0.5cqw 1.4cqw;
  text-align: center;
}
.round-mode-name {
  font-family: var(--sf-font-display);
  font-size: 1.8cqw;
  font-weight: 700;
  line-height: 1.1;
  text-transform: uppercase;
}
.round-mode-round {
  color: var(--sf-color-text-secondary);
  font-size: 1.1cqw;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}
.round-brand {
  font-size: 2.2cqw;
}

.round-category {
  grid-area: category;
  align-self: start;
  justify-self: center;
  max-width: 100%;
  border: 2px solid var(--sf-color-gold);
  border-radius: var(--sf-radius-md);
  background-color: var(--sf-color-surface1);
  padding: 0.4cqw 2.4cqw;
  text-align: center;
}
.round-category-label {
  color: var(--sf-color-text-secondary);
  font-size: 1cqw;
  letter-spacing: 0.2em;
  text-transform: uppercase;
}
.round-category-value {
  overflow: hidden;
  font-family: var(--sf-font-display);
  font-size: 2.2cqw;
  font-weight: 700;
  line-height: 1.1;
  text-overflow: ellipsis;
  text-transform: uppercase;
  white-space: nowrap;
}

.round-timer {
  grid-area: timer;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 1cqw;
}
.round-timer :deep(.sf-timer) {
  font-size: 1.2cqw;
}
.round-host {
  display: inline-flex;
  align-items: center;
  gap: 0.4em;
  color: var(--sf-color-warning);
  font-size: 1cqw;
  font-weight: 600;
}
.round-host-icon {
  width: 1.3em;
  height: 1.3em;
}

.round-phrase {
  grid-area: phrase;
  container-type: size;
  display: flex;
  min-height: 0;
  align-items: center;
  justify-content: center;
}
.round-waiting {
  color: var(--sf-color-text-secondary);
  font-size: 3.2cqw;
}

.round-used {
  grid-area: used;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.4cqw;
  font-size: 1.1cqw;
}
.round-used-label {
  margin-right: 0.6cqw;
  color: var(--sf-color-text-secondary);
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
.round-used-letter {
  min-width: 1.8em;
  border: 1px solid var(--sf-color-border);
  border-radius: var(--sf-radius-sm);
  background-color: var(--sf-color-surface1);
  font-family: var(--sf-font-display);
  font-size: 1.3cqw;
  font-weight: 700;
  text-align: center;
}

.round-flash,
.round-timed {
  grid-area: used;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2cqw;
  font-size: 1.4cqw;
}
.round-flash-title {
  display: inline-flex;
  align-items: center;
  gap: 0.3em;
  color: var(--sf-color-gold);
  font-family: var(--sf-font-display);
  font-size: 2.4cqw;
  font-weight: 700;
}
.round-flash-icon,
.round-flash-step-icon {
  width: 1em;
  height: 1em;
}
.round-flash-prize {
  border: 2px solid var(--sf-color-gold);
  border-radius: var(--sf-radius-md);
  background-color: var(--sf-color-surface1);
  font-family: var(--sf-font-display);
  font-size: 2.4cqw;
  font-weight: 700;
  padding: 0.2cqw 1.6cqw;
}
.round-flash-prize span {
  color: var(--sf-color-text-secondary);
  font-family: var(--sf-font-ui);
  font-size: 0.45em;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
.round-flash-progressive {
  flex-direction: column;
  gap: 0.6cqw;
}
.round-flash-progressive .round-flash-prize {
  font-size: 1.8cqw;
}
.round-flash-steps {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 0.6cqw 1cqw;
  max-width: 96cqw;
}
/* 4–6 steps: compact, so they fit the 16:9 frame (wrapping onto a second line if needed). */
.round-flash-steps-many {
  font-size: 1.05cqw;
}
.round-flash-arrow {
  width: 2cqw;
  height: 2cqw;
  color: var(--sf-color-cyan);
}
.round-flash-step {
  display: flex;
  align-items: baseline;
  gap: 0.6em;
  border: 2px solid var(--sf-color-border);
  border-radius: var(--sf-radius-md);
  background-color: var(--sf-color-surface1);
  padding: 0.3cqw 1.2cqw;
}
.round-flash-step-current {
  border-color: var(--sf-color-gold);
  color: var(--sf-color-gold);
}
.round-flash-step-done {
  color: var(--sf-color-text-secondary);
}
.round-flash-step-name {
  font-size: 0.8em;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}
.round-flash-step-prize {
  font-family: var(--sf-font-display);
  font-size: 1.5em;
  font-weight: 700;
}
.round-timed {
  flex-direction: column;
  gap: 0.3cqw;
}
.round-timed-line {
  display: flex;
  gap: 2cqw;
  font-family: var(--sf-font-display);
  font-size: 1.9cqw;
  font-weight: 700;
}
.round-timed-solved {
  max-width: 90cqw;
  overflow: hidden;
  color: var(--sf-color-success);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.round-hint {
  grid-area: hint;
  justify-self: center;
  width: min(100%, 78cqw);
  font-size: 1.45cqw;
}

.round-turn {
  grid-area: turn;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.4cqw;
  font-size: 1.5cqw;
}
.round-status {
  max-width: 90cqw;
  overflow: hidden;
  color: var(--sf-color-cyan);
  font-family: var(--sf-font-display);
  font-size: 1.6cqw;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.round-status-x2 {
  margin-right: 0.6em;
  border: 2px solid var(--sf-color-warning);
  border-radius: 999px;
  color: var(--sf-color-warning);
  padding: 0 0.5em;
}

/* Spin layout: the wheel replaces used letters and hint; phrase and players stay visible. */
.round-frame-spinning {
  grid-template-rows: 5.6cqw minmax(0, 0.9fr) minmax(0, 1fr) auto auto;
  grid-template-areas:
    'mode category timer'
    'phrase phrase phrase'
    'wheel wheel wheel'
    'turn turn turn'
    'players players players';
}
.round-frame-spinning .round-used,
.round-frame-spinning .round-hint {
  display: none;
}
.round-wheel {
  grid-area: wheel;
  container-type: size;
  position: relative;
  overflow: hidden;
  min-height: 0;
}
/* Clip a close-up of the rim. The pointer remains on the vertical axis. */
.round-wheel-disc {
  position: absolute;
  inset: 0;
  background: radial-gradient(ellipse at 50% 100%, var(--sf-color-surface2), transparent 70%);
  container-type: size;
}
.round-ended {
  border: 1px solid var(--sf-color-gold);
  border-radius: 999px;
  background-color: var(--sf-color-surface1);
  color: var(--sf-color-gold);
  font-family: var(--sf-font-display);
  font-size: 1.4em;
  font-weight: 700;
  padding: 0.1em 1.2em;
  text-transform: uppercase;
}

.round-players {
  grid-area: players;
  display: flex;
  justify-content: center;
  gap: 1.2cqw;
  font-size: 1.5cqw;
}
.round-player {
  flex: 1 1 0;
  max-width: 21cqw;
}
/* From 9 players the cards wrap into rows of eight (names stay readable on a TV instead of shrinking to one letter). */
.round-players.crowded {
  flex-wrap: wrap;
  row-gap: 0.9cqw;
  font-size: 1.2cqw;
}
.round-players.crowded .round-player {
  flex: 0 1 calc((100% - 7 * 1.2cqw) / 8);
  max-width: none;
}

.round-connection {
  position: absolute;
  bottom: 1cqw;
  left: 2cqw;
}

.round-frame[data-accent="win"] .round-ended,
.round-frame[data-accent="bonus"] .round-status,
.round-frame[data-accent="shield"] .round-status { color: var(--sf-color-gold); }
.round-frame:is([data-accent="bankrupt"], [data-accent="wipeout"], [data-accent="miss"]) .round-status { color: var(--sf-color-danger); }
.round-frame:is([data-accent="bankrupt"], [data-accent="wipeout"]) { box-shadow: inset 0 0 4cqw color-mix(in srgb, var(--sf-color-danger) 32%, transparent); }
.round-frame[data-accent="win"] { box-shadow: inset 0 0 4cqw color-mix(in srgb, var(--sf-color-gold) 28%, transparent); }
@media (prefers-reduced-motion: no-preference) {
  .wave :deep(.sf-tile-flash) { animation: lift .36s ease-out calc(var(--wave, 0) * 45ms); }
  .entering, [data-accent="win"] .round-ended, [data-accent="bonus"] .round-status { animation: salute .52s ease-out; }
  [data-accent="wipeout"] .round-status, [data-accent="bankrupt"] .round-status { animation: strike .4s ease-out; }
}
@keyframes lift { 46% { transform: perspective(20rem) rotateX(-15deg) translateY(-4%); } }
@keyframes salute { 0% { transform: translateY(.3em) scale(.94); } 65% { transform: scale(1.025); } }
@keyframes strike { 30% { transform: translateX(-.2em); } 60% { transform: translateX(.2em); } }
</style>
