<script setup lang="ts">
const { t } = useI18n()
const { formatPoints } = useGameLocale()
import { Ban, Crown, WifiOff } from '@lucide/vue'

/**
 * Player score card (design system "Player card"): round balance large (it
 * shrinks to fit long amounts), game total secondary, current turn with gold
 * frame + icon + text, disconnected and disabled states with icon + text
 * (never color alone, also on the current player's card). The parent gives
 * the card its width (e.g. a flex row): the card is a size container. The accent cycles
 * through the canonical palette by turn position.
 */
const props = withDefaults(
  defineProps<{
    delta?: string | null
    username: string
    roundScore: number
    score: number
    index: number
    isCurrentTurn?: boolean
    connected?: boolean
    disabled?: boolean
  }>(),
  { isCurrentTurn: false, connected: true, disabled: false }
)

const TONES = ['--wg-color-cyan', '--wg-color-danger', '--wg-color-success', '--wg-color-gold', '--wg-color-violet', '--wg-color-warning']
const tone = computed(() => `var(${TONES[props.index % TONES.length]})`)
const roundText = computed(() => formatPoints(props.roundScore))
const status = computed(() => {
  if (props.disabled) return { icon: Ban, label: t('player.disabledBadge') }
  if (!props.connected) return { icon: WifiOff, label: t('player.disconnected') }
  return null
})
</script>

<template>
  <article
    class="wg-score"
    :class="{ 'wg-score-current': isCurrentTurn, 'wg-score-offline': !connected, 'wg-score-muted': disabled }"
    :style="{ '--tone': tone, '--chars': String(Math.max(5, roundText.length)) }"
    :aria-current="isCurrentTurn ? 'true' : undefined"
    data-testid="score-card"
    :data-current="isCurrentTurn"
  >
    <p v-if="delta" class="score-change" data-testid="score-change">{{ delta }}</p>
    <p class="wg-score-name" data-testid="score-card-name">{{ username }}</p>
    <p class="wg-score-value" data-testid="score-card-round">{{ roundText }}</p>
    <p class="wg-score-total">{{ $t('player.total') }} <span data-testid="score-card-total">{{ formatPoints(score) }}</span></p>
    <p v-if="isCurrentTurn" class="wg-score-flag wg-score-flag-turn" data-testid="score-card-turn">
      <Crown class="wg-score-flag-icon" aria-hidden="true" /> {{ $t('player.turnBadge') }}
    </p>
    <p v-if="status" class="wg-score-flag" data-testid="score-card-status">
      <component :is="status.icon" class="wg-score-flag-icon" aria-hidden="true" /> {{ status.label }}
    </p>
  </article>
</template>

<style scoped>
.wg-score {
  container-type: inline-size;
  position: relative;
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  border: 0.12em solid color-mix(in srgb, var(--tone) 70%, var(--wg-color-border));
  border-radius: var(--wg-radius-md);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--tone) 50%, var(--wg-color-surface1)),
    color-mix(in srgb, var(--tone) 28%, var(--wg-color-surface1))
  );
  padding: 0.4em 0.8em;
  text-align: center;
  transition:
    box-shadow var(--wg-motion-state) ease,
    transform var(--wg-motion-state) ease;
}
.wg-score-current {
  border-color: var(--wg-color-gold);
  box-shadow: 0 0 0.9em color-mix(in srgb, var(--wg-color-gold) 60%, transparent);
  transform: translateY(-0.15em);
}
.wg-score-offline {
  opacity: 0.82;
}
.wg-score-muted {
  opacity: 0.6;
}
.wg-score-name {
  max-width: 100%;
  overflow: hidden;
  font-size: 0.9em;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wg-score-value {
  max-width: 100%;
  font-family: var(--wg-font-display);
  /* Long amounts shrink to the card width (the card is a size container). */
  font-size: min(2em, calc(180cqi / var(--chars)));
  white-space: nowrap;
  font-weight: 700;
  line-height: 1.05;
}
.wg-score-total {
  color: var(--wg-color-text-primary);
  font-size: 0.65em;
  opacity: 0.85;
}
.wg-score-flag {
  display: inline-flex;
  align-items: center;
  gap: 0.3em;
  margin-top: 0.2em;
  font-size: 0.65em;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.wg-score-flag-turn {
  color: var(--wg-color-gold);
}
.wg-score-flag-icon {
  width: 1.2em;
  height: 1.2em;
}

.score-change { position: absolute; top: -.7em; right: .15em; padding: 0 .45em; background: var(--wg-color-surface2); border: 1px solid currentColor; border-radius: 1em; color: var(--wg-color-gold); font-size: min(1.1vw, 8cqw); font-weight: bold; }
@media (prefers-reduced-motion: no-preference) { .score-change { animation: raise .32s ease-out; } }
@keyframes raise { from { transform: translateY(.4em); } }
</style>
