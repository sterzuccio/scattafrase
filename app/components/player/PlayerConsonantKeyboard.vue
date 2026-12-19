<script setup lang="ts">
const { formatPoints } = useGameLocale()
import { extraConsonants } from '#shared/game/languages'
import { CONSONANTS } from '#shared/game/player'

/**
 * Consonant keyboard (design "Player — selezione lettera"), shown after a
 * money/jackpot spin: the Player picks one consonant and sends only the
 * letter; the server decides the outcome. In Classic a consonant already
 * called stays selectable but is marked: calling it spends the spin and
 * passes the turn. In Hidden Used Letters the Player
 * does not know the used letters.
 */
const props = defineProps<{ language?: string | undefined; value: number; doubled: boolean; usedConsonants: string[]; busy: boolean }>()
const emit = defineEmits<{ call: [letter: string] }>()

const keys = computed<string[]>(() => [...CONSONANTS, ...extraConsonants(props.language)])
const chosen = ref<string | null>(null)
const gain = computed(() => props.value * (props.doubled ? 2 : 1))
const chosenUsed = computed(() => chosen.value !== null && props.usedConsonants.includes(chosen.value))

function onKey(event: KeyboardEvent): void {
  const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
  if (delta === 0) return
  event.preventDefault()
  const index = chosen.value ? keys.value.indexOf(chosen.value) : -1
  const next = keys.value[(index + delta + keys.value.length) % keys.value.length] ?? null
  chosen.value = next
  void nextTick(() => document.getElementById(`player-consonant-${next}`)?.focus())
}

function call(): void {
  if (chosen.value && !props.busy) emit('call', chosen.value)
}
</script>

<template>
  <section class="wg-surface flex flex-col gap-3 border-wg-gold p-4" aria-labelledby="consonant-title" data-testid="player-consonants">
    <h3 id="consonant-title" class="wg-display text-xl">{{ $t('player.consonant') }}</h3>
    <p class="text-sm text-wg-text-secondary">
      {{ $t('player.each') }} <strong class="wg-display text-lg text-wg-gold" data-testid="player-consonant-value">{{ formatPoints(gain) }} €</strong>
      <span v-if="doubled" class="ml-1 rounded-full border border-wg-warning px-2 text-xs font-semibold text-wg-warning">x2</span>
    </p>
    <div class="grid grid-cols-5 gap-2 sm:grid-cols-7" role="radiogroup" :aria-label="$t('player.consonants')" @keydown="onKey">
      <button
        v-for="letter in keys"
        :id="`player-consonant-${letter}`"
        :key="letter"
        type="button"
        role="radio"
        :aria-checked="chosen === letter"
        :tabindex="chosen === letter || (chosen === null && letter === 'B') ? 0 : -1"
        :aria-label="usedConsonants.includes(letter) ? $t('player.called', { letter }) : letter"
        class="wg-touch-target wg-display rounded-[var(--wg-radius-sm)] border-2 text-2xl"
        :class="[
          chosen === letter ? 'border-wg-gold bg-wg-surface-2 text-wg-text-primary' : 'border-wg-border text-wg-text-primary',
          { 'line-through decoration-2 text-wg-text-secondary': usedConsonants.includes(letter) }
        ]"
        data-testid="player-consonant"
        :data-letter="letter"
        :data-used="usedConsonants.includes(letter)"
        @click="chosen = letter"
      >
        {{ letter }}
      </button>
    </div>
    <p v-if="chosenUsed" class="text-sm text-wg-warning" data-testid="player-consonant-used-warning">{{ $t('player.risk') }}</p>
    <button
      type="button"
      class="wg-touch-target wg-display w-full rounded-[var(--wg-radius-md)] bg-wg-gold px-4 py-3 text-lg font-bold text-wg-background disabled:opacity-50"
      :disabled="chosen === null || busy"
      data-testid="player-consonant-cta"
      @click="call"
    >
      {{ chosen ? $t('player.call', { letter: chosen }) : $t('player.pickC') }}
    </button>
  </section>
</template>
