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
  <section class="sf-surface flex flex-col gap-3 border-sf-gold p-4" aria-labelledby="consonant-title" data-testid="player-consonants">
    <h3 id="consonant-title" class="sf-display text-xl">{{ $t('player.consonant') }}</h3>
    <p class="text-sm text-sf-text-secondary">
      {{ $t('player.each') }} <strong class="sf-display text-lg text-sf-gold" data-testid="player-consonant-value">{{ formatPoints(gain) }} €</strong>
      <span v-if="doubled" class="ml-1 rounded-full border border-sf-warning px-2 text-xs font-semibold text-sf-warning">x2</span>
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
        class="sf-touch-target sf-display rounded-[var(--sf-radius-sm)] border-2 text-2xl"
        :class="[
          chosen === letter ? 'border-sf-gold bg-sf-surface-2 text-sf-text-primary' : 'border-sf-border text-sf-text-primary',
          { 'line-through decoration-2 text-sf-text-secondary': usedConsonants.includes(letter) }
        ]"
        data-testid="player-consonant"
        :data-letter="letter"
        :data-used="usedConsonants.includes(letter)"
        @click="chosen = letter"
      >
        {{ letter }}
      </button>
    </div>
    <p v-if="chosenUsed" class="text-sm text-sf-warning" data-testid="player-consonant-used-warning">{{ $t('player.risk') }}</p>
    <button
      type="button"
      class="sf-touch-target sf-display w-full rounded-[var(--sf-radius-md)] bg-sf-gold px-4 py-3 text-lg font-bold text-sf-background disabled:opacity-50"
      :disabled="chosen === null || busy"
      data-testid="player-consonant-cta"
      @click="call"
    >
      {{ chosen ? $t('player.call', { letter: chosen }) : $t('player.pickC') }}
    </button>
  </section>
</template>
