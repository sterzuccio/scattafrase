<script setup lang="ts">
const { t, te } = useI18n()
const { engineEventText, enginePhaseText } = useEngineText()
const { revealEventText, revealStatusText } = useRevealText()
const { flashStatusText, flashEventText, timedStatusText, timedEventText } = useTimeText()
const { formatPoints } = useGameLocale()
import { Ban, Crown, Disc3, Hourglass, Lightbulb, Lock, MessageCircle, Mic, SkipForward, Sparkles, X, Zap } from '@lucide/vue'
import { type PlayerGameSnapshot } from '#shared/game/contract'
import { extraConsonants, extraVowels } from '#shared/game/languages'
import type { PlayerAction } from '#shared/game/player'
import type { IntentAck } from '#shared/realtime/contract'

/**
 * Player during a game (design "Player states"): one primary action per
 * state, large touch targets, no administrative data. Everything shown comes
 * from the server snapshot: the masked phrase (never the solution), whose
 * turn it is, the persisted engine phase and the actions the server would
 * accept now. Classic engine, by phase of the current player:
 * choose an action (spin, vowel, answer, Jolly, x2 `USA ORA`), consonant
 * after a money spin, spoken answer awaiting the Host, Jolly tile selection.
 * With a Double armed only the spin remains; with every letter revealed only
 * the answer. Reveal Rounds: TOCCA A TE with the timer.
 * Flash modes are buzz-in (`buzz_open`: VOGLIO RISPONDERE for every
 * active player not locked out; the flash is hidden again at the server
 * deadline); Timed: the runner answers or skips while the clock runs.
 */
const props = defineProps<{ game: PlayerGameSnapshot; connected: boolean; send: (event: PlayerAction, payload: object) => Promise<IntentAck> }>()

const busy = ref<PlayerAction | null>(null)
const feedback = ref<{ tone: 'info' | 'error'; text: string } | null>(null)
const clock = useServerClock(() => props.game.serverNow)

const round = computed(() => props.game.round)
const me = computed(() => props.game.me)
const wheelMode = computed(() => round.value?.mode === 'classic' || round.value?.mode === 'hidden_used_letters')
const actions = computed(() => props.game.actions)
const phase = computed(() => actions.value.phase)
const engine = computed(() => round.value?.engine ?? null)
const allRevealed = computed(() => round.value !== null && round.value.phrase.revealedCount === round.value.phrase.letterCount)
const myTurn = computed(() => me.value.state === 'my_turn')
// Reveal Rounds: no wheel, one answer per player per cycle, timer frozen while answering.
const revealRound = computed(() => round.value?.reveal ?? null)
// Flash modes (buzz-in) and Timed (the runner's run).
const flash = computed(() => round.value?.flash ?? null)
const timed = computed(() => round.value?.timed ?? null)
const phrase = useFlashPhrase(() => props.game.round, clock.now)
const answering = computed(
  () =>
    phase.value === 'awaiting_judgement' ||
    revealRound.value?.phase === 'awaiting_judgement' ||
    flash.value?.phase === 'awaiting_judgement' ||
    timed.value?.phase === 'awaiting_judgement'
)
const lastEvent = computed(() => {
  if (revealRound.value) return revealEventText(revealRound.value)
  if (flash.value) return flashEventText(flash.value)
  if (timed.value) return timedEventText(timed.value)
  return engine.value?.lastEvent ? engineEventText(engine.value.lastEvent) : ''
})
const waitingText = computed(() => {
  const current = round.value
  if (current?.reveal) return current.status === 'active' ? revealStatusText(current.reveal, current.currentTurn, current.winner, props.game.automatic) : ''
  if (current?.flash && me.value.state === 'locked_out' && current.flash.phase !== 'awaiting_judgement') return ''
  if (current?.flash) return flashStatusText(current.flash, current.winner, current.status, clock.now.value, props.game.automatic)
  if (current?.timed) return timedStatusText(current.timed, current.status, props.game.automatic)
  return engine.value && current?.status === 'active' ? enginePhaseText(engine.value, current.currentTurn) : ''
})
const turnLabel = computed(() => (flash.value ? t('player.answering') : timed.value ? t('player.runner') : t('player.turn')))
const spin = computed(() => {
  const event = engine.value?.lastEvent
  return event?.event.kind === 'spin' ? { seq: event.seq, sectorIndex: event.event.sectorIndex } : null
})
// The player who spun keeps the wheel until it stops, even if the result passed the turn.
const holdWheel = ref(false)
watch(
  () => spin.value?.seq,
  (seq, previous) => {
    // No previous spin (new round) or a newer one: a fresh server result, never a reload (the watcher is not immediate).
    if (seq !== undefined && (previous === undefined || seq > previous) && engine.value?.lastEvent?.username === me.value.username) holdWheel.value = true
  }
)
const spinPossible = computed(() => actions.value.spin.allowed || phase.value === 'awaiting_consonant')
const showWheel = computed(
  () => wheelMode.value && round.value?.wheel && (holdWheel.value || (myTurn.value && spinPossible.value && (phase.value === 'awaiting_action' || phase.value === 'awaiting_consonant')))
)
const SPIN_HELP = computed<Partial<Record<string, string>>>(() => ({ NO_CONSONANTS_LEFT: t('player.noConsonants') }))
const STATE_TITLE = computed<Record<PlayerGameSnapshot['me']['state'], string>>(() => ({
  my_turn: t('player.yourTurn'),
  waiting: t('player.wait'),
  disabled: t('player.disabled'),
  between_rounds: t('player.preparing'),
  round_ended: t('player.roundOver'),
  buzz_open: t('player.buzz'),
  locked_out: t('player.locked')
}))

/** One request at a time, and only while connected. */
const locked = computed(() => busy.value !== null || !props.connected)

async function request(event: PlayerAction, payload: object = {}): Promise<void> {
  if (locked.value) return
  busy.value = event
  const ack = await props.send(event, payload)
  busy.value = null
  if (ack.ok) {
    feedback.value = null
    return
  }
  // ENGINE_PENDING (modes without an engine) is information, not an error.
  const text = ack.code === 'STALE_REVISION' ? t('player.stale') : ack.message
  feedback.value = { tone: ack.code === 'ENGINE_PENDING' ? 'info' : 'error', text }
}

// A message about a previous turn or state never lingers.
watch(
  [() => me.value.state, () => round.value?.currentTurn, phase, () => round.value?.ordinal],
  () => (feedback.value = null)
)
const stateTitle = computed(() => {
  const state = me.value.state
  if (props.game.automatic && state === 'buzz_open') return t('player.type')
  if (state === 'locked_out' && flash.value && isFinalFlash(flash.value)) return t('player.finalWrong')
  if (state === 'waiting' && answering.value) return t('player.judging')
  if (state === 'waiting' && revealRound.value?.phase === 'between_cycles') return t('player.nextCycle')
  if (state === 'waiting' && timed.value) return t('player.watchRun')
  return STATE_TITLE.value[state]
})
const instruction = computed(() => {
  if (!props.connected || round.value?.status !== 'active' || me.value.status !== 'active') return ''
  if (myTurn.value) {
    if (answering.value) return t('player.speakWait')
    if (phase.value === 'awaiting_consonant') return t('player.chooseC')
    if (phase.value === 'joker_select_tile') return props.game.automatic ? t('player.tapTile') : t('player.sayTile')
    if (timed.value?.phase === 'ready') return props.game.automatic ? t('player.almost') : t('player.waitStart')
    if (actions.value.double.armed) return t('player.spinDouble')
    if (actions.value.spin.allowed) return t('player.spinOr')
    if (actions.value.solve.allowed) return props.game.automatic ? t('player.typePhone') : t('player.buzzSolve')
  }
  if (me.value.state === 'waiting' && !answering.value && props.game.roster.some(p => p.isCurrentTurn && !p.connected))
    return props.game.automatic ? t('player.offline') : t('player.offlineWait')
  return ''
})
const usable = computed(() => {
  if (!props.connected || !myTurn.value) return ''
  const a = actions.value
  return me.value.inventory.filter(b => b.available && (
    (b.type === 'joker' && a.joker.activate.allowed) || (b.type === 'double' && a.double.arm.allowed) ||
    (b.type === 'free_vowel' && a.vowel.state === 'free')
  )).map(b => (te('bonus.' + b.type) ? t('bonus.' + b.type) : b.name) + ' ×' + b.quantity).join(' · ')
})

const delta = ref('')
const change = (n: number) => (n > 0 ? '+' : '−') + formatPoints(Math.abs(n)) + ' €'
let clearDelta: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(clearDelta))
watch([() => props.game, () => props.connected], ([game, online], [previous, wasOnline]) => {
  if (!online || !wasOnline || previous.gameId !== game.gameId || previous.round?.ordinal !== game.round?.ordinal) {
    clearTimeout(clearDelta)
    delta.value = ''
    return
  }
  const balance = game.me.roundScore - previous.me.roundScore
  const total = game.me.score - previous.me.score
  if (!balance && !total) return
  clearTimeout(clearDelta)
  delta.value = [balance && t('player.round') + ' ' + change(balance), total && t('player.total') + ' ' + change(total)].filter(Boolean).join(' · ')
  clearDelta = setTimeout(() => { delta.value = '' }, 5000)
})
const solutionHelp = computed(() => {
  const language = round.value?.language
  const letters = [...extraVowels(language), ...extraConsonants(language)].join(' ')
  return letters ? t('player.specialHelp', { letters }) : t('player.typeHelp')
})

const composing = ref(false)
const draft = ref('')
function solve() {
  if (!props.game.automatic) return request('solution:attempt')
  draft.value = ''
  composing.value = true
}
watch([() => actions.value.solve.allowed, () => round.value?.ordinal, () => timed.value?.phraseIndex,
  () => flash.value?.count, () => revealRound.value?.cycle, () => props.connected], () => {
  composing.value = false
  draft.value = ''
})
async function submitAnswer() {
  if (!draft.value.trim() || locked.value || !actions.value.solve.allowed) return
  const answer = draft.value
  draft.value = ''
  composing.value = false
  await request('solution:attempt', { answer })
}
</script>

<template>
  <div class="flex flex-col gap-4" data-testid="player-game" :data-state="me.state">
    <UModal v-model:open="composing" :title="$t('player.type')" :description="solutionHelp">
      <template #body>
        <form class="grid gap-4" @submit.prevent="submitAnswer">
          <input v-model="draft" autofocus autocomplete="off" autocorrect="off" :spellcheck="false" maxlength="500" required :aria-label="$t('player.solution')" class="sf-touch-target w-full rounded-lg border border-sf-border bg-sf-surface-2 p-3 text-lg" />
          <UButton type="submit" class="sf-touch-target justify-center" :disabled="!draft.trim() || locked">{{ $t('player.submit') }}</UButton>
        </form>
      </template>
    </UModal>
    <section class="sf-surface flex flex-wrap items-center gap-x-3 p-3" :aria-label="$t('player.balance')">
      <LobbyPlayerAvatar :name="me.username" :index="0" />
      <p class="min-w-0 flex-1 truncate font-semibold">{{ me.username }}</p>
      <p class="text-right">
        <span class="sf-display block text-2xl text-sf-gold" data-testid="player-round-score">{{ formatPoints(me.roundScore) }} €</span>
        <span class="text-xs text-sf-text-secondary">{{ $t('player.total') }} {{ formatPoints(me.score) }} €</span>
      </p>
      <p class="w-full text-right text-sm font-semibold text-sf-cyan" role="status" aria-atomic="true" data-testid="player-balance-change">{{ delta }}</p>
    </section>

    <section
      class="sf-surface flex flex-col items-center gap-2 p-5 text-center"
      :class="{ 'border-sf-gold': me.state === 'my_turn', 'border-sf-warning': me.state === 'disabled' }"
      role="status"
      aria-live="polite"
      data-testid="player-turn-state"
    >
      <component
        :is="me.state === 'my_turn' ? Crown : me.state === 'disabled' ? Ban : me.state === 'buzz_open' ? Zap : me.state === 'locked_out' ? Lock : Hourglass"
        class="h-9 w-9"
        :class="me.state === 'my_turn' ? 'text-sf-gold' : me.state === 'disabled' ? 'text-sf-warning' : 'text-sf-cyan'"
        aria-hidden="true"
      />
      <h2 class="sf-display text-2xl" :class="{ 'text-sf-gold': me.state === 'my_turn', 'text-sf-warning': me.state === 'disabled' }">{{ stateTitle }}</h2>
      <p v-if="me.state === 'waiting' && round?.currentTurn" class="text-sf-text-secondary" data-testid="player-current-turn">{{ turnLabel }} <strong class="text-sf-text-primary">{{ round.currentTurn }}</strong></p>
      <p v-else-if="me.state === 'disabled'" class="text-sf-text-secondary">{{ $t('player.pausedByHost') }}</p>
      <p v-if="(me.state === 'waiting' || me.state === 'buzz_open' || me.state === 'locked_out' || (timed && me.state !== 'disabled')) && waitingText" class="text-sm text-sf-text-secondary" data-testid="player-phase-text">
        {{ waitingText }}
      </p>
      <p v-if="round?.status === 'ended' && round.winner" class="sf-display text-xl text-sf-gold" data-testid="player-winner">{{ $t('player.wins', { name: round.winner }) }}</p>
      <p v-if="instruction" class="font-semibold" data-testid="player-guidance">{{ instruction }}</p>
      <p v-if="usable" class="text-sm text-sf-gold" data-testid="player-usable">{{ $t('player.bonuses') }} · {{ usable }}</p>
      <p v-if="lastEvent" class="text-sm text-sf-cyan" data-testid="player-last-event">{{ lastEvent }}</p>
    </section>

    <template v-if="round">
      <p class="text-sm text-sf-text-secondary">
        {{ $t('player.round') }} {{ round.ordinal }}<template v-if="round.plannedRounds">/{{ round.plannedRounds }}</template> · {{ $t('modes.' + round.mode) }}<PhraseLanguage :code="round.language" />
        <template v-if="round.category"> · <strong class="text-sf-text-primary">{{ round.category }}</strong></template>
      </p>
      <div class="player-board" data-testid="player-board">
        <GamePhraseBoard :phrase="phrase ?? round.phrase" :numbered="phase === 'joker_select_tile'" />
      </div>
      <div v-if="showWheel && round.wheel" class="player-wheel" data-testid="player-wheel">
        <GameWheel :wheel="round.wheel" :spin="spin" compact @rest="holdWheel = false" />
      </div>
      <div class="flex items-center justify-between gap-3">
        <p v-if="round.usedLetters && round.usedLetters.length > 0" class="text-sm text-sf-text-secondary" data-testid="player-used-letters">
          {{ $t('player.used') }} <strong class="text-sf-text-primary">{{ round.usedLetters.join(' ') }}</strong>
        </p>
        <GameTimer v-if="round.timer" :timer="round.timer" :server-now="clock.now.value" class="ml-auto text-xs" />
      </div>
      <p v-if="round.hint.text" class="flex items-start gap-2 rounded-[var(--sf-radius-md)] border border-sf-cyan bg-sf-surface-2 p-3 text-sm" data-testid="player-hint">
        <Lightbulb class="mt-0.5 h-4 w-4 shrink-0 text-sf-gold" aria-hidden="true" />
        <span><span class="block text-xs font-semibold uppercase tracking-widest text-sf-gold">{{ $t('player.hint') }}</span>{{ round.hint.text }}</span>
      </p>
    </template>

    <div role="status" aria-live="polite" class="min-h-0">
      <p
        v-if="feedback"
        class="rounded-[var(--sf-radius-sm)] border p-3 text-sm"
        :class="feedback.tone === 'info' ? 'border-sf-cyan text-sf-cyan' : 'border-sf-danger text-sf-danger'"
        data-testid="player-feedback"
        :data-tone="feedback.tone"
      >
        {{ feedback.text }}
      </p>
    </div>

    <p v-if="!connected && me.state === 'my_turn'" class="text-sm text-sf-warning">{{ $t('player.lost') }}</p>
    <!-- Flash modes: everybody may buzz; the first committed buzz answers aloud. -->
    <section v-if="flash && me.state === 'buzz_open'" class="flex flex-col gap-3" :aria-label="$t('player.actions')" data-testid="player-buzz">
      <button
        type="button"
        class="sf-touch-target sf-display flex w-full items-center justify-center gap-2 rounded-[var(--sf-radius-md)] border-2 border-sf-gold bg-sf-gold px-4 py-4 text-xl font-bold text-sf-background disabled:opacity-50"
        :disabled="!actions.solve.allowed || locked"
        data-testid="player-solve"
        @click="solve"
      >
        <MessageCircle class="h-5 w-5" aria-hidden="true" /> {{ game.automatic ? $t('player.write') : $t('player.speak') }}
      </button>
      <p class="text-center text-sm text-sf-text-secondary">{{ game.automatic ? $t('player.firstSend') : $t('player.firstBuzz') }} {{ $t('player.prize') }} {{ formatPoints(flash.prize) }} €</p>
    </section>

    <section v-if="myTurn" class="flex flex-col gap-3" :aria-label="$t('player.actions')" data-testid="player-actions" :data-phase="phase ?? revealRound?.phase ?? flash?.phase ?? timed?.phase ?? 'none'">
      <!-- After a money/jackpot spin: only the consonant. -->
      <PlayerConsonantKeyboard
        :key="round?.ordinal ?? 0"
        :language="round?.language"
        v-if="phase === 'awaiting_consonant' && engine?.pendingSpin"
        :value="engine.pendingSpin.value"
        :doubled="engine.pendingSpin.doubled"
        :used-consonants="actions.consonant.usedConsonants"
        :busy="locked"
        @call="(letter) => request('letter:call', { letter })"
      />

      <!-- Spoken answer: the Host judges (Classic; Reveal Rounds with the timer frozen). -->
      <div v-else-if="answering" class="sf-surface flex flex-col items-center gap-2 border-sf-cyan p-5 text-center" data-testid="player-awaiting-judgement">
        <Mic class="h-8 w-8 text-sf-cyan" aria-hidden="true" />
        <p class="sf-display text-xl">{{ $t('player.aloud') }}</p>
        <p class="text-sm text-sf-text-secondary">{{ revealRound || timed ? $t('player.frozen') : $t('player.checking') }}</p>
      </div>

      <!-- Timed: the runner answers aloud or skips while the clock runs. -->
      <div v-else-if="timed && timed.phase === 'ready'" class="sf-surface flex flex-col items-center gap-2 border-sf-gold p-5 text-center" data-testid="player-timed-ready">
        <p class="sf-display text-2xl text-sf-gold">{{ $t('player.run') }}</p>
        <p class="text-sm text-sf-text-secondary">
          {{ $t('player.limits', { seconds: timed.rules.durationSeconds, limit: timed.rules.phraseLimit }) }}
        </p>
        <p class="text-sm text-sf-text-secondary">{{ $t('player.hidden') }}</p>
      </div>
      <div v-else-if="timed && timed.phase === 'running'" class="flex flex-col gap-3" data-testid="player-timed-run">
        <div class="flex flex-col items-center gap-1">
          <p class="sf-display text-2xl text-sf-gold">{{ $t('player.index', { index: timed.phraseIndex, limit: timed.rules.phraseLimit }) }}</p>
          <GameTimer v-if="round?.timer" :timer="round.timer" :server-now="clock.now.value" class="player-reveal-timer" />
        </div>
        <button
          type="button"
          class="sf-touch-target sf-display flex w-full items-center justify-center gap-2 rounded-[var(--sf-radius-md)] border-2 border-sf-gold bg-sf-gold px-4 py-4 text-xl font-bold text-sf-background disabled:opacity-50"
          :disabled="!actions.solve.allowed || locked"
          data-testid="player-solve"
          @click="solve"
        >
          <MessageCircle class="h-5 w-5" aria-hidden="true" /> {{ game.automatic ? $t('player.write') : $t('player.speak') }}
        </button>
        <button
          v-if="actions.skip.allowedInRun"
          type="button"
          class="sf-touch-target flex w-full items-center justify-center gap-2 rounded-[var(--sf-radius-md)] border border-sf-border px-4 py-3 font-semibold disabled:opacity-50"
          :disabled="!actions.skip.allowed || locked"
          data-testid="player-skip"
          @click="request('phrase:skip')"
        >
          <SkipForward class="h-5 w-5" aria-hidden="true" /> {{ $t('player.skip') }}<template v-if="timed.rules.skipPenaltySeconds > 0"> (−{{ timed.rules.skipPenaltySeconds }} s)</template>
        </button>
      </div>

      <!-- Jolly: pick a numbered hidden tile, or cancel before a valid choice. -->
      <section v-else-if="phase === 'joker_select_tile' && round" class="sf-surface flex flex-col gap-3 border-sf-gold p-4" aria-labelledby="joker-title" data-testid="player-joker-select">
        <h3 id="joker-title" class="sf-display text-xl text-sf-gold">{{ $t('player.jokerPick') }}</h3>
        <p class="text-sm text-sf-text-secondary">{{ $t('player.jokerHelp') }}</p>
        <GameJokerPicker :phrase="round.phrase" :busy="locked" :action-label="$t('player.uncover')" test-id="player-joker-picker" @select="(tile) => request('joker:select', { tile })" />
        <button
          type="button"
          class="sf-touch-target flex w-full items-center justify-center gap-2 rounded-[var(--sf-radius-md)] border border-sf-border px-4 py-3 font-semibold disabled:opacity-50"
          :disabled="!actions.joker.cancel.allowed || locked"
          data-testid="player-joker-cancel"
          @click="request('joker:cancel')"
        >
          <X class="h-5 w-5" aria-hidden="true" /> {{ $t('player.cancel') }}
        </button>
      </section>

      <template v-else>
        <div v-if="revealRound && round?.timer" class="flex flex-col items-center gap-1" data-testid="player-reveal-turn">
          <p class="sf-display text-3xl text-sf-gold">{{ $t('player.go') }}</p>
          <GameTimer :timer="round.timer" :server-now="clock.now.value" class="player-reveal-timer" />
        </div>
        <p v-if="actions.double.armed" class="flex items-center justify-center gap-2 rounded-[var(--sf-radius-md)] border-2 border-sf-warning p-3 font-semibold text-sf-warning" data-testid="player-double-armed">
          <span class="sf-display text-xl">x2</span> {{ $t('player.armed') }}
        </p>
        <button
          v-if="wheelMode && !allRevealed"
          type="button"
          class="sf-touch-target sf-display flex w-full items-center justify-center gap-2 rounded-[var(--sf-radius-md)] bg-sf-violet px-4 py-4 text-xl font-bold text-sf-background disabled:opacity-50"
          :disabled="!actions.spin.allowed || locked"
          data-testid="player-spin"
          @click="request('wheel:spin-request')"
        >
          <Disc3 class="h-6 w-6" aria-hidden="true" /> {{ $t('player.spin') }}
        </button>
        <p v-if="wheelMode && !allRevealed && actions.spin.reason && SPIN_HELP[actions.spin.reason]" class="text-sm text-sf-text-secondary" data-testid="player-spin-help">
          {{ SPIN_HELP[actions.spin.reason] }}
        </p>
        <template v-if="!actions.double.armed">
          <PlayerVowelControl
            :key="round?.ordinal ?? 0"
            :language="round?.language"
            v-if="wheelMode && !allRevealed"
            :vowel="actions.vowel"
            :round-score="me.roundScore"
            :busy="locked"
            @request="(payload) => request('vowel:purchase', payload)"
          />
          <div v-if="wheelMode && !allRevealed && (actions.joker.quantity > 0 || actions.double.quantity > 0)" class="grid grid-cols-2 gap-2">
            <button
              v-if="actions.joker.quantity > 0"
              type="button"
              class="sf-touch-target flex items-center justify-center gap-2 rounded-[var(--sf-radius-md)] border-2 border-sf-gold px-3 py-3 font-semibold text-sf-gold disabled:opacity-50"
              :disabled="!actions.joker.activate.allowed || locked"
              data-testid="player-joker"
              @click="request('joker:activate')"
            >
              <Sparkles class="h-5 w-5" aria-hidden="true" /> {{ $t('player.useJoker') }}
            </button>
            <button
              v-if="actions.double.quantity > 0"
              type="button"
              class="sf-touch-target flex items-center justify-center gap-2 rounded-[var(--sf-radius-md)] border-2 border-sf-warning px-3 py-3 font-semibold text-sf-warning disabled:opacity-50"
              :disabled="!actions.double.arm.allowed || locked"
              data-testid="player-double"
              :aria-label="$t('player.useX')"
              @click="request('double:arm')"
            >
              <span class="sf-display text-lg">x2</span> {{ $t('player.use') }}
            </button>
          </div>
          <button
            type="button"
            class="sf-touch-target flex w-full items-center justify-center gap-2 rounded-[var(--sf-radius-md)] border-2 px-4 py-3 text-lg font-semibold disabled:opacity-50"
            :class="wheelMode && !allRevealed ? 'border-sf-cyan text-sf-text-primary' : 'sf-display border-sf-gold bg-sf-gold text-xl text-sf-background'"
            :disabled="!actions.solve.allowed || locked"
            data-testid="player-solve"
            @click="solve"
          >
            <MessageCircle class="h-5 w-5" aria-hidden="true" /> {{ game.automatic ? $t('player.write') : $t('player.speak') }}
          </button>
          <p v-if="wheelMode && allRevealed" class="text-center text-sm text-sf-text-secondary" data-testid="player-all-revealed">{{ $t('player.complete') }} {{ game.automatic ? $t('player.respond') : $t('player.say') }}</p>
        </template>
      </template>
    </section>

    <PlayerBonusInventory :inventory="me.inventory" :double-armed="actions.double.armed" />

    <section aria-labelledby="player-roster-title" class="flex flex-col gap-2">
      <h3 id="player-roster-title" class="text-sm font-semibold uppercase tracking-widest text-sf-text-secondary">{{ $t('player.scores') }}</h3>
      <ul class="flex flex-col gap-2">
        <li
          v-for="(entry, index) in game.roster"
          :key="entry.username"
          class="flex items-center gap-3 rounded-[var(--sf-radius-sm)] bg-sf-surface-1 p-2"
          :class="{ 'border border-sf-gold': entry.isCurrentTurn }"
          data-testid="player-roster-entry"
        >
          <LobbyPlayerAvatar :name="entry.username" :index="index" :muted="entry.disabled || !entry.connected" />
          <span class="min-w-0 flex-1 truncate">
            {{ entry.username }}<span v-if="entry.isMe" class="text-sf-text-secondary"> {{ $t('player.you') }}</span>
            <span v-if="entry.isCurrentTurn" class="ml-1 text-xs font-semibold uppercase text-sf-gold">· {{ $t('player.active') }}</span>
          </span>
          <LobbyPlayerStatusBadge v-if="entry.disabled || !entry.connected" :connected="entry.connected" :status="entry.disabled ? 'disabled' : 'active'" />
          <span class="sf-display text-lg">{{ formatPoints(entry.roundScore) }} €</span>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.player-reveal-timer {
  font-size: 1.6rem;
}
.player-wheel {
  container-type: size;
  overflow: hidden;
  width: min(100%, 28rem);
  aspect-ratio: 2.2;
  align-self: center;
}
.player-board {
  container-type: size;
  width: 100%;
  aspect-ratio: 2.2;
  border: 1px solid var(--sf-color-border);
  border-radius: var(--sf-radius-md);
  background-color: var(--sf-color-background);
  padding: var(--sf-space-sm);
}
</style>
