<script setup lang="ts">
const { timedStatusText, timedEventText } = useTimeText()
const { t } = useI18n()
const { formatPoints } = useGameLocale()
import { Check, Play, SkipForward, X } from '@lucide/vue'
import { type HostRoundView } from '#shared/game/contract'
import type { HostSend } from '../../composables/hostActions'

/**
 * Timed run controls for the Host:
 * `AVVIA TEMPO` (the clock never starts by itself), CORRETTA / ERRATA after
 * the runner's VOGLIO RISPONDERE or directly while the clock runs (the
 * solution beside the commands), `PASSA FRASE` when skipping is allowed, the
 * rules of the run and every phrase already played (solutions included: the
 * Host sees them; Board and Player only see solved ones).
 */
const props = defineProps<{ round: HostRoundView & { timed: NonNullable<HostRoundView['timed']> }; send: HostSend; serverNow: number }>()

const clock = useServerClock(() => props.serverNow)
const timed = computed(() => props.round.timed)
const rules = computed(() => timed.value.rules)
const active = computed(() => props.round.status === 'active')
const live = computed(() => timed.value.phase === 'running' || timed.value.phase === 'awaiting_judgement')
const statusText = computed(() => timedStatusText(timed.value, props.round.status))
const lastEvent = computed(() => timedEventText(timed.value))
const OUTCOME = computed(() => ({ solved: t('host.outcomeSolved'), skipped: t('host.skipped'), unsolved: t('host.unsolved') }))

const busy = ref(false)
async function run(event: Parameters<HostSend>[0], payload: object, success: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  await props.send(event, payload, success)
  busy.value = false
}

// A phrase change or a new answer: commands locked for a moment, so a double tap never judges the next phrase.
const LOCK_MS = 1000
const locked = ref(false)
let unlockTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => [timed.value.phraseIndex, timed.value.phase] as const,
  () => {
    locked.value = true
    clearTimeout(unlockTimer)
    unlockTimer = setTimeout(() => (locked.value = false), LOCK_MS)
  }
)
onBeforeUnmount(() => clearTimeout(unlockTimer))
</script>

<template>
  <section class="flex flex-col gap-4" aria-labelledby="timed-title" data-testid="host-timed" :data-phase="timed.phase" :data-phrase="timed.phraseIndex">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h3 id="timed-title" class="sf-display text-xl">{{ $t('host.runner') }} {{ timed.runner ?? '—' }} {{ $t('host.phrase') }} {{ timed.phraseIndex }}/{{ rules.phraseLimit }}</h3>
      <span class="rounded-full border border-sf-gold px-3 py-1 text-sm font-semibold text-sf-gold" data-testid="host-timed-points">+{{ formatPoints(timed.points) }} €</span>
    </header>

    <div class="flex items-center gap-3">
      <p class="flex-1 font-semibold text-sf-cyan" data-testid="host-timed-status">{{ statusText }}</p>
      <GameTimer v-if="round.timer" :timer="round.timer" :server-now="clock.now.value" class="text-sm" />
    </div>
    <p v-if="lastEvent" class="text-sm text-sf-text-secondary" data-testid="host-timed-event">{{ $t('host.latest') }} {{ lastEvent }}</p>

    <template v-if="active && timed.phase === 'ready'">
      <UButton size="xl" block class="sf-touch-target sf-display text-lg" :disabled="busy || !timed.runner" data-testid="host-timed-start" @click="run('timed:start', {}, $t('host.clockStarted'))">
        <Play class="h-5 w-5" aria-hidden="true" /> {{ $t('host.startTimer') }}
      </UButton>
      <p class="text-sm text-sf-text-secondary">
        {{ $t('host.startHelp') }}
      </p>
    </template>

    <section v-if="active && live" class="sf-surface flex flex-col gap-3 p-4" :class="{ 'border-sf-cyan': timed.phase === 'awaiting_judgement' }" aria-labelledby="timed-judge-title" data-testid="host-timed-judgement">
      <h4 id="timed-judge-title" class="sf-display text-xl">
        {{ timed.phase === 'awaiting_judgement' ? $t('host.answerFrozen', { name: timed.runner }) : $t('host.answerBy', { name: timed.runner }) }}
      </h4>
      <p class="sf-display rounded-[var(--sf-radius-sm)] border border-sf-gold p-3 text-xl tracking-wide" data-testid="host-timed-solution">{{ round.solution }}</p>
      <div class="grid grid-cols-2 gap-2">
        <UButton color="success" size="xl" class="sf-touch-target sf-display justify-center" :disabled="busy || locked" data-testid="host-timed-correct" @click="run('solution:judge', { verdict: 'correct' }, $t('host.correctAnswer'))">
          <Check class="h-5 w-5" aria-hidden="true" /> {{ $t('host.correct') }}
        </UButton>
        <UButton color="error" size="xl" class="sf-touch-target sf-display justify-center" :disabled="busy || locked" data-testid="host-timed-wrong" @click="run('solution:judge', { verdict: 'wrong' }, $t('host.wrongAnswer'))">
          <X class="h-5 w-5" aria-hidden="true" /> {{ $t('host.wrong') }}
        </UButton>
      </div>
      <UButton
        v-if="rules.skipAllowed"
        variant="outline"
        color="neutral"
        class="sf-touch-target justify-center"
        :disabled="busy || locked || timed.phase !== 'running'"
        data-testid="host-timed-skip"
        @click="run('timed:skip', {}, $t('host.skippedPuzzle'))"
      >
        <SkipForward class="h-4 w-4" aria-hidden="true" /> {{ $t('host.skip') }}<template v-if="rules.skipPenaltySeconds > 0"> (−{{ rules.skipPenaltySeconds }} s)</template>
      </UButton>
    </section>

    <p class="text-xs text-sf-text-secondary" data-testid="host-timed-rules">
      {{ rules.durationSeconds }} {{ $t('host.max') }} {{ rules.phraseLimit }} {{ $t('host.every') }} {{ rules.revealSeconds }} s · {{ formatPoints(rules.points) }} {{ $t('host.perPuzzle') }} {{ rules.bonusSeconds }} {{ $t('host.penalty') }}{{ rules.wrongPenaltySeconds }} s · {{ rules.skipAllowed ? $t('host.skipCost', { n: rules.skipPenaltySeconds }) : $t('host.noSkip') }}
    </p>

    <ol v-if="timed.hostHistory.length > 0" class="flex flex-col gap-1" data-testid="host-timed-history">
      <li v-for="entry in timed.hostHistory" :key="entry.seq" class="flex items-center justify-between gap-2 rounded-[var(--sf-radius-sm)] bg-sf-surface-1 px-3 py-2 text-sm" :data-outcome="entry.outcome">
        <span class="min-w-0 truncate">{{ entry.seq }}. {{ entry.text }}</span>
        <span :class="entry.outcome === 'solved' ? 'text-sf-success' : 'text-sf-text-secondary'">{{ OUTCOME[entry.outcome] }}<template v-if="entry.points > 0"> · +{{ formatPoints(entry.points) }} €</template></span>
      </li>
    </ol>
  </section>
</template>
