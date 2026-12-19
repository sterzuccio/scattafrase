<script setup lang="ts">
const { t } = useI18n()
import { Minus, Plus } from '@lucide/vue'
import { MAX_PROGRESSIVE_STEPS, MIN_PROGRESSIVE_STEPS } from '#shared/game/flash'
import type { GameMode } from '#shared/schemas/content'
import type { TimeModeSetup } from '../../composables/timeModes'

/**
 * Round settings of the time modes (inside the round setup):
 * - Flash: tiles per flash, flash seconds, fixed prize;
 * - Flash Progressive: flash seconds and 1–6 steps with "+tiles" and a
 *   non-increasing prize;
 * - Timed: duration, phrase limit, automatic reveal interval, points per
 *   phrase, bonus time, wrong-answer penalty, skip allowed + skip penalty.
 * Fields are kept as typed; `buildTimeModePayload` validates them before the
 * intent and the server validates again.
 */
const props = defineProps<{ mode: GameMode; error: string }>()
const setup = defineModel<TimeModeSetup>('setup', { required: true })

const flashMode = computed(() => props.mode === 'flash' || props.mode === 'flash_progressive')

function addStep(): void {
  if (setup.value.flashSteps.length >= MAX_PROGRESSIVE_STEPS) return
  const last = setup.value.flashSteps[setup.value.flashSteps.length - 1]
  setup.value.flashSteps = [...setup.value.flashSteps, { tiles: '1', prize: last?.prize ?? '0' }]
}
function removeStep(): void {
  if (setup.value.flashSteps.length <= MIN_PROGRESSIVE_STEPS) return
  setup.value.flashSteps = setup.value.flashSteps.slice(0, -1)
}

const FIELD = 'wg-touch-target w-24 rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3'
</script>

<template>
  <fieldset v-if="flashMode || mode === 'timed'" class="flex flex-col gap-3" data-testid="setup-time-mode" :data-mode="mode">
    <legend class="text-sm font-medium">{{ mode === 'timed' ? t('setup.run') : t('setup.quick') }}</legend>

    <template v-if="flashMode">
      <div class="grid grid-cols-2 gap-3">
        <label v-if="mode === 'flash'" class="flex flex-col gap-1 text-sm">
          {{ $t('setup.tiles') }}
          <input v-model="setup.flashTiles" inputmode="numeric" :class="FIELD" data-testid="setup-flash-tiles" />
        </label>
        <label class="flex flex-col gap-1 text-sm">
          {{ $t('setup.seconds') }}
          <input v-model="setup.flashSeconds" inputmode="numeric" :class="FIELD" data-testid="setup-flash-seconds" />
        </label>
        <label v-if="mode === 'flash'" class="col-span-2 flex flex-col gap-1 text-sm">
          {{ $t('setup.prize') }}
          <input v-model="setup.flashPrize" inputmode="numeric" :class="FIELD" class="w-36" data-testid="setup-flash-prize" />
        </label>
      </div>
      <p v-if="mode === 'flash'" class="text-xs text-wg-text-secondary">
        {{ $t('setup.same') }}
      </p>

      <div v-if="mode === 'flash_progressive'" class="flex flex-col gap-2" data-testid="setup-flash-steps">
        <p class="text-xs text-wg-text-secondary">{{ $t('setup.steps') }}</p>
        <div v-for="(step, index) in setup.flashSteps" :key="index" class="grid grid-cols-[auto_1fr_1fr] items-end gap-2" data-testid="setup-flash-step">
          <span class="wg-display pb-3 text-lg text-wg-gold">{{ index + 1 }}</span>
          <label class="flex flex-col gap-1 text-sm">
            {{ $t('setup.extra') }}
            <input v-model="step.tiles" inputmode="numeric" :class="FIELD" class="w-full" :data-testid="`setup-step-tiles-${index + 1}`" />
          </label>
          <label class="flex flex-col gap-1 text-sm">
            {{ $t('setup.reward') }}
            <input v-model="step.prize" inputmode="numeric" :class="FIELD" class="w-full" :data-testid="`setup-step-prize-${index + 1}`" />
          </label>
        </div>
        <div class="grid grid-cols-2 gap-2">
          <UButton variant="outline" color="neutral" class="wg-touch-target justify-center" :disabled="setup.flashSteps.length <= MIN_PROGRESSIVE_STEPS" data-testid="setup-step-remove" @click="removeStep">
            <Minus class="h-4 w-4" aria-hidden="true" /> {{ $t('setup.minus') }}
          </UButton>
          <UButton variant="outline" color="neutral" class="wg-touch-target justify-center" :disabled="setup.flashSteps.length >= MAX_PROGRESSIVE_STEPS" data-testid="setup-step-add" @click="addStep">
            <Plus class="h-4 w-4" aria-hidden="true" /> {{ $t('setup.plus') }}
          </UButton>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="grid grid-cols-2 gap-3">
        <label class="flex flex-col gap-1 text-sm">
          {{ $t('setup.duration') }}
          <input v-model="setup.timedDuration" inputmode="numeric" :class="FIELD" data-testid="setup-timed-duration" />
        </label>
        <label class="flex flex-col gap-1 text-sm">
          {{ $t('setup.max') }}
          <input v-model="setup.timedPhraseLimit" inputmode="numeric" :class="FIELD" data-testid="setup-timed-phrases" />
        </label>
        <label class="flex flex-col gap-1 text-sm">
          {{ $t('setup.interval') }}
          <input v-model="setup.timedRevealSeconds" inputmode="numeric" :class="FIELD" data-testid="setup-timed-reveal" />
        </label>
        <label class="flex flex-col gap-1 text-sm">
          {{ $t('setup.points') }}
          <input v-model="setup.timedPoints" inputmode="numeric" :class="FIELD" class="w-full" data-testid="setup-timed-points" />
        </label>
        <label class="flex flex-col gap-1 text-sm">
          {{ $t('setup.bonusTime') }}
          <input v-model="setup.timedBonus" inputmode="numeric" :class="FIELD" data-testid="setup-timed-bonus" />
        </label>
        <label class="flex flex-col gap-1 text-sm">
          {{ $t('setup.wrong') }}
          <input v-model="setup.timedWrongPenalty" inputmode="numeric" :class="FIELD" data-testid="setup-timed-wrong" />
        </label>
      </div>
      <label class="wg-touch-target flex items-center gap-3 rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-1 px-3">
        <input v-model="setup.timedSkipAllowed" type="checkbox" class="h-5 w-5 accent-[var(--wg-color-gold)]" data-testid="setup-timed-skip" />
        <span class="flex-1">{{ $t('setup.skip') }}</span>
      </label>
      <label v-if="setup.timedSkipAllowed" class="flex flex-col gap-1 text-sm">
        {{ $t('setup.skipCost') }}
        <input v-model="setup.timedSkipPenalty" inputmode="numeric" :class="FIELD" data-testid="setup-timed-skip-penalty" />
      </label>
      <p class="text-xs text-wg-text-secondary">{{ $t('setup.runner') }}</p>
    </template>

    <p v-if="error" role="alert" class="text-sm text-wg-danger" data-testid="setup-time-mode-error">{{ error }}</p>
  </fieldset>
</template>
