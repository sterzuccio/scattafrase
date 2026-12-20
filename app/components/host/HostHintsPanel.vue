<script setup lang="ts">
const { t } = useI18n()
import { CircleCheck, Circle, Lightbulb, Repeat, Shuffle, EyeOff } from '@lucide/vue'
import type { HostHintView, HostRoundView } from '#shared/game/contract'
import type { HostSend } from '../../composables/hostActions'

/**
 * Hint management ("Suggerimenti", item "suggerimento" of the Host
 * panel): persistent ON/OFF toggle, manual choice (an already used hint asks
 * for confirmation), server-side random among unused hints, explicit
 * "Consenti riuso" once they are all used. The Board shows the hint only when
 * the toggle is ON.
 */
const props = defineProps<{ showHints: boolean; round: HostRoundView | null; send: HostSend }>()

const busy = ref(false)
const reuseTarget = ref<HostHintView | null>(null)
const reuseOpen = computed({
  get: () => reuseTarget.value !== null,
  set: (open: boolean) => {
    if (!open) reuseTarget.value = null
  }
})

const enabledHints = computed(() => props.round?.hints.filter((hint) => hint.enabled) ?? [])
const fresh = computed(() => enabledHints.value.filter((hint) => hint.state === 'new').length)
const active = computed(() => props.round?.status === 'active')
const canChoose = computed(() => props.showHints && active.value && !busy.value)

const STATE_LABEL = computed(() => ({ new: t('host.newHint'), selected: t('host.selected'), used: t('host.used') }))

async function run(event: Parameters<HostSend>[0], payload: object, success: string): Promise<void> {
  busy.value = true
  await props.send(event, payload, success)
  busy.value = false
}

function choose(hint: HostHintView): void {
  if (!canChoose.value || !hint.enabled || hint.state === 'selected') return
  if (hint.state === 'used') reuseTarget.value = hint
  else void run('hint:select', { hintId: hint.id }, t('host.hintShown'))
}

async function confirmReuse(): Promise<void> {
  const hint = reuseTarget.value
  reuseTarget.value = null
  if (hint) await run('hint:select', { hintId: hint.id, confirmReuse: true }, t('host.hintAgain'))
}
</script>

<template>
  <section class="sf-surface flex flex-col gap-4 p-4" aria-labelledby="hints-title" data-testid="host-hints">
    <div class="flex items-center justify-between gap-3">
      <h3 id="hints-title" class="flex items-center gap-2 font-semibold">
        <Lightbulb class="h-5 w-5 text-sf-gold" aria-hidden="true" /> {{ $t('host.hints') }}
      </h3>
      <button
        type="button"
        role="switch"
        :aria-checked="showHints"
        :aria-label="$t('host.showHints')"
        class="sf-touch-target relative inline-flex w-16 items-center rounded-full border-2 transition-colors"
        :class="showHints ? 'border-sf-success bg-sf-success' : 'border-sf-border bg-sf-surface-2'"
        :disabled="busy"
        data-testid="hints-toggle"
        @click="run('hint:toggle', { enabled: !showHints }, showHints ? $t('host.hintsOff') : $t('host.hintsOn'))"
      >
        <span class="absolute h-7 w-7 rounded-full bg-sf-text-primary transition-transform" :class="showHints ? 'translate-x-8' : 'translate-x-1'" aria-hidden="true" />
      </button>
    </div>
    <p class="text-sm text-sf-text-secondary">
      {{ showHints ? $t('host.enabled') : $t('host.disabled') }}{{ $t('host.untilChanged') }}
    </p>

    <template v-if="round">
      <p class="text-sm font-medium" data-testid="hints-available">{{ $t('host.availableHints') }}{{ fresh }}/{{ enabledHints.length }})</p>
      <p v-if="round.hints.length === 0" class="text-sm text-sf-text-secondary">{{ $t('host.noHints') }}</p>
      <div v-else class="flex flex-col gap-2" role="radiogroup" :aria-label="$t('host.chooseHint')">
        <button
          v-for="hint in round.hints"
          :key="hint.id"
          type="button"
          role="radio"
          :aria-checked="hint.state === 'selected'"
          class="sf-touch-target flex w-full items-center gap-3 rounded-[var(--sf-radius-md)] border p-3 text-left disabled:opacity-60"
          :class="hint.state === 'selected' ? 'border-sf-success bg-sf-surface-2' : 'border-sf-border'"
          :disabled="!canChoose || !hint.enabled"
          data-testid="host-hint"
          :data-state="hint.enabled ? hint.state : 'disabled'"
          @click="choose(hint)"
        >
          <component :is="hint.state === 'selected' ? CircleCheck : Circle" class="h-5 w-5 shrink-0" :class="hint.state === 'selected' ? 'text-sf-success' : 'text-sf-text-secondary'" aria-hidden="true" />
          <span class="min-w-0 flex-1 text-sm">{{ hint.text }}</span>
          <span
            class="shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold uppercase"
            :class="!hint.enabled ? 'border-sf-border text-sf-text-secondary' : hint.state === 'selected' ? 'border-sf-success text-sf-success' : hint.state === 'used' ? 'border-sf-border text-sf-text-secondary' : 'border-sf-cyan text-sf-cyan'"
          >
            {{ hint.enabled ? STATE_LABEL[hint.state] : $t('host.inactiveHint') }}
          </span>
        </button>
      </div>

      <UButton
        class="sf-touch-target w-full justify-center"
        :disabled="!canChoose || fresh === 0"
        data-testid="hint-next"
        aria-describedby="hint-order-note"
        @click="run('hint:next', {}, $t('host.hintOrdered'))"
      >
        {{ $t('host.ordered') }}
      </UButton>
      <p id="hint-order-note" class="text-sm text-sf-text-secondary">
        {{ $t('host.orderedHelp') }}
      </p>
      <div v-if="round.hintsExhausted" class="flex flex-col gap-2 rounded-[var(--sf-radius-md)] border border-dashed border-sf-cyan p-3 text-sm" role="status" data-testid="hints-exhausted">
        {{ $t('host.allHintsUsed') }}
      </div>
      <div class="grid grid-cols-2 gap-2">
        <UButton class="sf-touch-target justify-center" :disabled="!canChoose || round.hintsExhausted || enabledHints.length === 0" data-testid="hint-random" @click="run('hint:random', { allowReuse: false }, $t('host.randomShown'))">
          <Shuffle class="h-4 w-4" aria-hidden="true" /> {{ $t('host.random') }}
        </UButton>
        <UButton variant="outline" class="sf-touch-target justify-center" :disabled="!canChoose || !round.hintsExhausted" data-testid="hint-allow-reuse" @click="run('hint:random', { allowReuse: true }, $t('host.reuseAllowed'))">
          <Repeat class="h-4 w-4" aria-hidden="true" /> {{ $t('host.reuse') }}
        </UButton>
      </div>
      <UButton v-if="round.selectedHintId" variant="ghost" color="neutral" class="sf-touch-target justify-center" :disabled="!canChoose" @click="run('hint:select', { hintId: null }, $t('host.hintHidden'))">
        <EyeOff class="h-4 w-4" aria-hidden="true" /> {{ $t('host.hideHint') }}
      </UButton>
      <p v-if="!showHints && active" class="text-sm text-sf-text-secondary">{{ $t('host.enableHints') }}</p>
    </template>
    <p v-else class="text-sm text-sf-text-secondary">{{ $t('host.whenStarted') }}</p>

    <UModal v-model:open="reuseOpen" :title="$t('host.hintUsed')" :description="reuseTarget ? $t('host.reuseConfirm', { text: reuseTarget.text }) : ''">
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="sf-touch-target" @click="reuseTarget = null">{{ $t('host.cancel') }}</UButton>
          <UButton class="sf-touch-target" data-testid="hint-confirm-reuse" @click="confirmReuse">{{ $t('host.showAgain') }}</UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
