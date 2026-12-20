<script setup lang="ts">
const { flashStatusText, flashEventText } = useTimeText()
const { t } = useI18n()
const { formatPoints } = useGameLocale()
import { Check, Lock, Play, RotateCcw, X, Zap } from '@lucide/vue'
import { type HostRoundView } from '#shared/game/contract'
import type { HostSend } from '../../composables/hostActions'

/**
 * Flash / Flash Progressive controls for the Host. Flash: `MOSTRA FLASH` then `RIPETI FLASH` (always the same
 * tiles, as many times as wanted). Flash Progressive: `FLASH SUCCESSIVO`
 * starts each step (never automatic), with the steps and their prizes (the
 * current prize is 0 € until step 1 is activated). While
 * a player answers aloud: the solution beside CORRETTA / ERRATA. Players
 * locked out by ERRATA until the next flash are listed. Every command is an
 * intent validated by the server.
 */
const props = defineProps<{ round: HostRoundView & { flash: NonNullable<HostRoundView['flash']> }; send: HostSend; serverNow: number }>()

const clock = useServerClock(() => props.serverNow)
const flash = computed(() => props.round.flash)
const progressive = computed(() => flash.value.steps !== null)
const stepCount = computed(() => flash.value.steps?.length ?? 0)
const canShow = computed(() => flash.value.phase === 'open' && (!progressive.value || flash.value.count < stepCount.value))
const showLabel = computed(() => {
  if (progressive.value) return flash.value.count === 0 ? t('host.startFlash') : flash.value.count < stepCount.value ? t('host.nextFlash', { n: flash.value.count + 1 }) : t('host.allSteps')
  return flash.value.count === 0 ? t('host.showFlash') : t('host.replay')
})
const statusText = computed(() => flashStatusText(flash.value, null, props.round.status, clock.now.value))
const lastEvent = computed(() => flashEventText(flash.value))

const busy = ref(false)
async function run(event: Parameters<HostSend>[0], payload: object, success: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  await props.send(event, payload, success)
  busy.value = false
}

// A new answer is on screen: the judgement buttons stay locked for a moment, so a double tap never judges the next buzz.
const JUDGE_LOCK_MS = 1000
const judgeLocked = ref(false)
let unlockTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => flash.value.lastEvent?.seq,
  () => {
    judgeLocked.value = true
    clearTimeout(unlockTimer)
    unlockTimer = setTimeout(() => (judgeLocked.value = false), JUDGE_LOCK_MS)
  }
)
onBeforeUnmount(() => clearTimeout(unlockTimer))
</script>

<template>
  <section class="flex flex-col gap-4" aria-labelledby="flash-title" data-testid="host-flash" :data-phase="flash.phase" :data-count="flash.count">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h3 id="flash-title" class="sf-display text-xl">
        <template v-if="progressive">{{ flash.count > 0 ? $t('host.flashOf', { n: flash.count, total: stepCount }) : $t('host.progressive', { n: stepCount }) }}</template>
        <template v-else>{{ $t('host.flash') }}{{ flash.count > 0 ? $t(flash.count === 1 ? 'host.once' : 'host.many', { n: flash.count }) : '' }}</template>
      </h3>
      <span class="rounded-full border border-sf-gold px-3 py-1 text-sm font-semibold text-sf-gold" data-testid="host-flash-prize">{{ $t('host.currentPrize') }} {{ formatPoints(flash.prize) }} €</span>
    </header>

    <ol v-if="flash.steps" class="grid grid-cols-3 gap-2" data-testid="host-flash-steps">
      <li
        v-for="(step, index) in flash.steps"
        :key="index"
        class="flex flex-col rounded-[var(--sf-radius-sm)] border p-2 text-sm"
        :class="step.state === 'current' ? 'border-sf-gold text-sf-gold' : step.state === 'done' ? 'border-sf-border text-sf-text-secondary' : 'border-sf-border'"
        data-testid="host-flash-step"
        :data-state="step.state"
      >
        <span class="font-semibold">{{ $t('host.step') }} {{ index + 1 }} · +{{ step.tiles }}</span>
        <span class="sf-display text-lg">{{ formatPoints(step.prize) }} €</span>
      </li>
    </ol>

    <p class="flex items-center gap-2 font-semibold text-sf-cyan" data-testid="host-flash-status">
      <Zap class="h-4 w-4 shrink-0" aria-hidden="true" /> {{ statusText }}
      <GameTimer v-if="flash.phase === 'flashing' && round.timer" :timer="round.timer" :server-now="clock.now.value" class="ml-auto text-xs" />
    </p>
    <p v-if="lastEvent" class="text-sm text-sf-text-secondary" data-testid="host-flash-event">{{ $t('host.latest') }} {{ lastEvent }}</p>

    <section v-if="flash.phase === 'awaiting_judgement'" class="sf-surface flex flex-col gap-3 border-sf-cyan p-4" aria-labelledby="flash-judge-title" data-testid="host-flash-judgement">
      <h4 id="flash-judge-title" class="sf-display text-xl">{{ $t('host.answering') }} {{ flash.answering }}</h4>
      <p class="text-sm text-sf-text-secondary">{{ $t('host.buzzConfirmed') }}</p>
      <p class="sf-display rounded-[var(--sf-radius-sm)] border border-sf-gold p-3 text-xl tracking-wide" data-testid="host-flash-solution">{{ round.solution }}</p>
      <div class="grid grid-cols-2 gap-2">
        <UButton
          color="success"
          size="xl"
          class="sf-touch-target sf-display justify-center"
          :disabled="busy || judgeLocked"
          data-testid="host-flash-correct"
          @click="run('solution:judge', { verdict: 'correct' }, $t('host.solved'))"
        >
          <Check class="h-5 w-5" aria-hidden="true" /> {{ $t('host.correct') }}
        </UButton>
        <UButton
          color="error"
          size="xl"
          class="sf-touch-target sf-display justify-center"
          :disabled="busy || judgeLocked"
          data-testid="host-flash-wrong"
          @click="run('solution:judge', { verdict: 'wrong' }, isFinalFlash(flash) ? $t('host.wrongLast') : $t('host.wrongLocked'))"
        >
          <X class="h-5 w-5" aria-hidden="true" /> {{ $t('host.wrong') }}
        </UButton>
      </div>
    </section>

    <UButton
      v-else
      size="xl"
      block
      class="sf-touch-target sf-display text-lg"
      :disabled="!canShow || busy"
      data-testid="host-flash-show"
      @click="run('flash:show', {}, progressive ? $t('host.startedStep') : $t('host.startedFlash'))"
    >
      <component :is="flash.count > 0 && !progressive ? RotateCcw : Play" class="h-5 w-5" aria-hidden="true" /> {{ showLabel }}
    </UButton>
    <p v-if="flash.phase === 'flashing'" class="text-sm text-sf-text-secondary">{{ $t('host.flashTimeout') }}</p>

    <p v-if="flash.lockedOut.length > 0" class="flex items-start gap-2 text-sm" data-testid="host-flash-locked">
      <Lock class="mt-0.5 h-4 w-4 shrink-0 text-sf-warning" aria-hidden="true" />
      <span>{{ isFinalFlash(flash) ? $t('host.lockedRound') : progressive ? $t('host.lockedStep') : $t('host.lockedFlash') }}: <strong>{{ flash.lockedOut.join(', ') }}</strong></span>
    </p>
    <p v-if="flash.allLockedOut" class="rounded-[var(--sf-radius-sm)] bg-sf-surface-2 p-3 text-sf-warning" role="status" data-testid="host-flash-exhausted">
      <template v-if="isFinalFlash(flash)">{{ $t('host.nobody') }}</template>
      <template v-else>{{ $t('host.reopenWith', { button: showLabel }) }}</template>
    </p>
  </section>
</template>
