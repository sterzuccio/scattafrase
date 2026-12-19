<script setup lang="ts">
const { t } = useI18n()
const { formatPoints } = useGameLocale()
import { extraVowels, extraConsonants } from '#shared/game/languages'
import { Check, ChevronsRight, Flag, Play, Shuffle, X } from '@lucide/vue'
import { type HostRoundView } from '#shared/game/contract'
import { REVEAL_MAX_SECONDS, REVEAL_MIN_SECONDS, REVEAL_TIMER_PRESETS } from '#shared/game/reveal'
import type { HostSend } from '../../composables/hostActions'

/**
 * Reveal Rounds controls for the Host (design "Host – Reveal Rounds", giro in
 * corso / fine giro). Between cycles: reveal a letter (all its tiles), a
 * single tile by number or a random letter, choose the seconds (presets
 * 5/10/15/20/30 or custom, previous value proposed) and start the next cycle
 * (never automatic). During a cycle: the current player and timer, CORRETTA /
 * ERRATA with the solution beside the commands, PASSA AL PROSSIMO and TERMINA
 * GIRO. Every command is an intent validated by the server.
 */
const props = defineProps<{ round: HostRoundView & { reveal: NonNullable<HostRoundView['reveal']> }; send: HostSend; serverNow: number }>()

const clock = useServerClock(() => props.serverNow)
const reveal = computed(() => props.round.reveal)
const between = computed(() => reveal.value.phase === 'between_cycles')
const inCycle = computed(() => reveal.value.phase === 'player_turn' || reveal.value.phase === 'awaiting_judgement')
const LETTERS = computed(() => [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', ...extraConsonants(props.round.language), ...extraVowels(props.round.language)])

const seconds = ref(reveal.value.proposedSeconds)
const custom = ref('')
watch(
  () => reveal.value.proposedSeconds,
  (value) => {
    seconds.value = value
    custom.value = ''
  }
)
const customError = ref('')
function useCustom(): void {
  const value = /^\d+$/.test(custom.value.trim()) ? Number(custom.value.trim()) : Number.NaN
  if (!(value >= REVEAL_MIN_SECONDS && value <= REVEAL_MAX_SECONDS)) {
    customError.value = t('host.range', { min: REVEAL_MIN_SECONDS, max: REVEAL_MAX_SECONDS })
    return
  }
  customError.value = ''
  seconds.value = value
}

const busy = ref(false)
async function run(event: Parameters<HostSend>[0], payload: object, success: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  await props.send(event, payload, success)
  busy.value = false
}

// A judgement, a pass or a cycle end changes the player in turn: the turn controls stay locked
// until the new turn is on screen for a moment, so a double tap never judges the next player.
const TURN_LOCK_MS = 1000
const turnLocked = ref(false)
let unlockTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => [reveal.value.lastEvent?.seq, props.round.currentTurn?.playerId] as const,
  () => {
    turnLocked.value = true
    clearTimeout(unlockTimer)
    unlockTimer = setTimeout(() => (turnLocked.value = false), TURN_LOCK_MS)
  }
)
onBeforeUnmount(() => clearTimeout(unlockTimer))
const turnBusy = computed(() => busy.value || turnLocked.value)
</script>

<template>
  <section class="flex flex-col gap-4" aria-labelledby="reveal-title" data-testid="host-reveal" :data-phase="reveal.phase">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h3 id="reveal-title" class="wg-display text-xl">
        <template v-if="inCycle">{{ $t('host.cycle') }} {{ reveal.cycle }} {{ $t('host.inProgress') }}</template>
        <template v-else-if="between && reveal.cycle > 0">{{ $t('host.endOfCycle') }} {{ reveal.cycle }}</template>
        <template v-else-if="between">{{ $t('host.firstCycle') }}</template>
        <template v-else>{{ $t('host.ended') }}</template>
      </h3>
      <span class="rounded-full border border-wg-gold px-3 py-1 text-sm font-semibold text-wg-gold" data-testid="host-reveal-prize">{{ $t('host.prize') }} {{ formatPoints(reveal.prize) }} €</span>
    </header>

    <ul v-if="reveal.players.length > 0" class="flex flex-col gap-1" :aria-label="$t('host.cycleStatus')">
      <li
        v-for="entry in reveal.players"
        :key="entry.username"
        class="flex items-center justify-between gap-2 rounded-[var(--wg-radius-sm)] bg-wg-surface-1 px-3 py-2 text-sm"
        :class="{ 'border border-wg-gold': entry.state === 'current' }"
        data-testid="host-reveal-player"
        :data-state="entry.state"
      >
        <span class="font-semibold">{{ entry.username }}</span>
        <span :class="entry.state === 'current' ? 'text-wg-gold' : 'text-wg-text-secondary'">{{ $t('boardView.reveal_' + entry.state) }}</span>
      </li>
    </ul>

    <!-- Running cycle: judgement of the current attempt and turn controls. -->
    <template v-if="inCycle">
      <div class="flex items-center justify-between gap-3">
        <p class="text-lg">{{ $t('host.turnOf') }} <strong class="wg-display text-xl" data-testid="host-reveal-current">{{ round.currentTurn?.username }}</strong></p>
        <GameTimer v-if="round.timer" :timer="round.timer" :server-now="clock.now.value" class="text-sm" />
      </div>
      <p v-if="reveal.phase === 'awaiting_judgement'" class="font-semibold text-wg-cyan" data-testid="host-reveal-answering">{{ $t('host.spoken') }}</p>
      <p class="wg-display rounded-[var(--wg-radius-sm)] border border-wg-gold p-3 text-xl tracking-wide" data-testid="host-reveal-solution">{{ round.solution }}</p>
      <div class="grid grid-cols-2 gap-2">
        <UButton color="success" size="xl" class="wg-touch-target wg-display justify-center" :loading="busy" :disabled="turnBusy" data-testid="host-reveal-correct" @click="run('solution:judge', { verdict: 'correct' }, $t('host.solved'))">
          <Check class="h-5 w-5" aria-hidden="true" /> {{ $t('host.correct') }}
        </UButton>
        <UButton color="error" size="xl" class="wg-touch-target wg-display justify-center" :loading="busy" :disabled="turnBusy" data-testid="host-reveal-wrong" @click="run('solution:judge', { verdict: 'wrong' }, $t('host.wrongNext'))">
          <X class="h-5 w-5" aria-hidden="true" /> {{ $t('host.wrong') }}
        </UButton>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <UButton variant="outline" color="neutral" class="wg-touch-target justify-center" :disabled="turnBusy" data-testid="host-reveal-next" @click="run('turn:advance', {}, $t('host.passed'))">
          <ChevronsRight class="h-4 w-4" aria-hidden="true" /> {{ $t('host.nextPlayer') }}
        </UButton>
        <UButton variant="outline" color="neutral" class="wg-touch-target justify-center" :disabled="turnBusy" data-testid="host-reveal-end-cycle" @click="run('reveal:cycle-end', {}, $t('host.finishedCycle'))">
          <Flag class="h-4 w-4" aria-hidden="true" /> {{ $t('host.endCycle') }}
        </UButton>
      </div>
    </template>

    <!-- Between cycles: reveals, timer of the next cycle, manual start. -->
    <template v-else-if="between">
      <section class="wg-surface flex flex-col gap-3 p-4" aria-labelledby="reveal-letters-title">
        <h4 id="reveal-letters-title" class="text-sm font-semibold uppercase tracking-widest text-wg-text-secondary">{{ $t('host.moreLetters') }}</h4>
        <div class="reveal-letters grid gap-1" role="group" :aria-label="$t('host.revealLetter')">
          <button
            v-for="letter in LETTERS"
            :key="letter"
            type="button"
            class="wg-touch-target wg-display rounded-[var(--wg-radius-sm)] border border-wg-border text-lg disabled:opacity-50"
            :class="{ 'text-wg-text-secondary line-through': round.usedLetters.includes(letter) }"
            :disabled="busy"
            data-testid="host-reveal-letter"
            :data-letter="letter"
            :aria-label="$t('host.showLetter', { letter })"
            @click="run('reveal:letter', { kind: 'letter', letter }, $t('host.shownLetter', { letter }))"
          >
            {{ letter }}
          </button>
        </div>
        <UButton variant="outline" color="neutral" class="wg-touch-target justify-center" :disabled="busy || round.phrase.revealedCount === round.phrase.letterCount" data-testid="host-reveal-random" @click="run('reveal:letter', { kind: 'random' }, $t('host.randomLetterShown'))">
          <Shuffle class="h-4 w-4" aria-hidden="true" /> {{ $t('host.randomLetter') }}
        </UButton>
        <details class="flex flex-col gap-2">
          <summary class="wg-touch-target cursor-pointer py-2 text-sm font-semibold">{{ $t('host.revealTile') }}</summary>
          <GameJokerPicker :phrase="round.phrase" :busy="busy" :action-label="$t('host.uncover')" test-id="host-reveal-tile" @select="(tile) => run('reveal:letter', { kind: 'tile', tile }, $t('host.tileShown', { tile }))" />
        </details>
      </section>

      <section class="wg-surface flex flex-col gap-3 p-4" aria-labelledby="reveal-timer-title">
        <h4 id="reveal-timer-title" class="text-sm font-semibold uppercase tracking-widest text-wg-text-secondary">{{ $t('host.nextTimer') }}</h4>
        <div class="grid grid-cols-5 gap-2" role="radiogroup" :aria-label="$t('host.perPlayer')">
          <button
            v-for="preset in REVEAL_TIMER_PRESETS"
            :key="preset"
            type="button"
            role="radio"
            :aria-checked="seconds === preset"
            class="wg-touch-target wg-display rounded-[var(--wg-radius-sm)] border-2 text-lg"
            :class="seconds === preset ? 'border-wg-cyan bg-wg-surface-2 text-wg-cyan' : 'border-wg-border'"
            data-testid="host-reveal-preset"
            :data-seconds="preset"
            @click="seconds = preset"
          >
            {{ preset }}s
          </button>
        </div>
        <div class="flex items-end gap-2">
          <div class="flex flex-1 flex-col gap-1">
            <label for="reveal-custom" class="text-sm font-medium">{{ $t('host.custom') }}</label>
            <input id="reveal-custom" v-model="custom" inputmode="numeric" class="wg-touch-target rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3" data-testid="host-reveal-custom" :aria-invalid="customError !== ''" aria-describedby="reveal-custom-error" @keydown.enter.prevent="useCustom" />
          </div>
          <UButton variant="outline" color="neutral" class="wg-touch-target" data-testid="host-reveal-custom-apply" @click="useCustom">{{ $t('host.use') }}</UButton>
        </div>
        <p id="reveal-custom-error" class="text-sm text-wg-danger">{{ customError }}</p>
        <p class="text-sm text-wg-text-secondary" data-testid="host-reveal-seconds">{{ $t('host.nextCycle') }} <strong class="text-wg-text-primary">{{ seconds }} {{ $t('host.seconds') }}</strong> {{ $t('host.each') }}</p>
        <UButton size="xl" block class="wg-touch-target wg-display text-lg" :loading="busy" data-testid="host-reveal-start" @click="run('reveal:cycle-start', { seconds }, $t('host.cycleStarted', { n: reveal.cycle + 1 }))">
          <Play class="h-5 w-5" aria-hidden="true" /> {{ $t('host.startCycle') }} {{ reveal.cycle + 1 }}
        </UButton>
      </section>
    </template>
  </section>
</template>

<style scoped>
/* As many 44 px letter buttons per row as fit: no overlap or horizontal scroll on small phones. */
.reveal-letters {
  grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
}
</style>
