<script setup lang="ts">
const { t } = useI18n()
const { formatPoints } = useGameLocale()
import { Info, Minus, Plus } from '@lucide/vue'
import { MAX_VOWEL_COST, VOWEL_COST_STEP } from '#shared/game/rules'
import { parseAmount, type HostSend } from '../../composables/hostActions'

/**
 * "Controllo costo vocale (Host)" from the component sheet: stepper bound to
 * the server-side game setting (default 500 €). It is not any player's
 * balance; the server validates the value and applies it to later purchases.
 */
const props = defineProps<{ cost: number; send: HostSend }>()

const draft = ref(String(props.cost))
const busy = ref(false)
watch(
  () => props.cost,
  (value) => (draft.value = String(value))
)

async function apply(value: number | null): Promise<void> {
  // One request at a time: disabling the field while sending also blurs it.
  if (busy.value) return
  // Empty, malformed or out-of-range input reverts to the server value.
  if (value === null || value < 0 || value > MAX_VOWEL_COST) {
    draft.value = String(props.cost)
    return
  }
  if (value === props.cost) {
    draft.value = String(props.cost)
    return
  }
  busy.value = true
  const ack = await props.send('vowel:set-cost', { cost: value }, t('host.costChange', { n: formatPoints(value) }))
  busy.value = false
  if (!ack.ok) draft.value = String(props.cost)
}
</script>

<template>
  <section class="sf-surface flex flex-col gap-3 p-4" aria-labelledby="vowel-cost-title" data-testid="vowel-cost-control">
    <h3 id="vowel-cost-title" class="font-semibold">{{ $t('host.vowelCost') }}</h3>
    <div class="flex flex-wrap items-center gap-2">
      <UButton
        variant="outline"
        color="neutral"
        class="sf-touch-target justify-center"
        :aria-label="$t('host.reduce')"
        :disabled="busy || cost <= 0"
        @click="apply(Math.max(0, cost - VOWEL_COST_STEP))"
      >
        <Minus class="h-4 w-4" aria-hidden="true" />
      </UButton>
      <label class="sr-only" for="vowel-cost-input">{{ $t('host.cost') }}</label>
      <input
        id="vowel-cost-input"
        v-model="draft"
        inputmode="numeric"
        class="sf-touch-target w-28 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3 text-center text-lg font-semibold"
        data-testid="vowel-cost-input"
        :disabled="busy"
        @keydown.enter.prevent="apply(parseAmount(draft))"
        @blur="apply(parseAmount(draft))"
      />
      <span aria-hidden="true" class="text-lg font-semibold">€</span>
      <UButton
        variant="outline"
        color="neutral"
        class="sf-touch-target justify-center"
        :aria-label="$t('host.increase')"
        :disabled="busy || cost >= MAX_VOWEL_COST"
        @click="apply(Math.min(MAX_VOWEL_COST, cost + VOWEL_COST_STEP))"
      >
        <Plus class="h-4 w-4" aria-hidden="true" />
      </UButton>
    </div>
    <p class="flex items-start gap-2 text-sm text-sf-text-secondary">
      <Info class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {{ $t('host.costHelp') }}
    </p>
  </section>
</template>
