<script setup lang="ts">
const { t } = useI18n()
const { formatPoints } = useGameLocale()
import { Gift, Info } from '@lucide/vue'
import { extraVowels } from '#shared/game/languages'
import { VOWELS, type PlayerAvailability } from '#shared/game/player'

/**
 * VowelPurchaseControl (Player side, design "Player states — vocali"):
 * affordable (gold CTA), unaffordable (disabled neutral CTA + "Credito
 * insufficiente", never a danger color), free (green t('player.free')).
 * The state comes from the server; the server re-checks every request and
 * owns the purchase (engine phase).
 */
const props = defineProps<{ language?: string | undefined; vowel: PlayerAvailability['vowel']; roundScore: number; busy: boolean }>()
const emit = defineEmits<{ request: [payload: { letter: string; useFreeVowel: boolean }] }>()

const chosen = ref<string | null>(null)
const special = computed(() => [...extraVowels(props.language)])
const secondPage = ref(false)
const keys = computed<string[]>(() => secondPage.value ? special.value : [...VOWELS])
function switchPage() {
  chosen.value = null
  secondPage.value = !secondPage.value
}
watch(
  () => props.vowel.usedVowels,
  (used) => {
    if (chosen.value && used.includes(chosen.value)) chosen.value = null
  }
)

const free = computed(() => props.vowel.state === 'free')
const canRequest = computed(() => (props.vowel.state === 'affordable' || free.value) && chosen.value !== null && !props.busy)
const label = computed(() => (free.value ? t('player.free') : t('player.buy', { cost: formatPoints(props.vowel.cost ?? 0) })))

/** Radio group keyboard: arrows move the choice among the selectable vowels. */
function onKey(event: KeyboardEvent): void {
  const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
  if (delta === 0) return
  event.preventDefault()
  const selectable = keys.value.filter((letter) => !props.vowel.usedVowels.includes(letter))
  if (selectable.length === 0 || props.vowel.state === 'unavailable') return
  const index = chosen.value ? selectable.indexOf(chosen.value) : -1
  const next = selectable[(index + delta + selectable.length) % selectable.length] ?? null
  chosen.value = next
  void nextTick(() => document.getElementById(`player-vowel-${next}`)?.focus())
}

function request(): void {
  if (!canRequest.value || chosen.value === null) return
  emit('request', { letter: chosen.value, useFreeVowel: free.value })
}
</script>

<template>
  <section class="sf-surface flex flex-col gap-3 p-4" aria-labelledby="vowel-title" data-testid="player-vowel" :data-state="vowel.state">
    <h3 id="vowel-title" class="text-sm font-semibold uppercase tracking-widest text-sf-text-secondary">{{ $t('player.vowel') }}</h3>
    <div class="grid grid-cols-5 gap-2" role="radiogroup" :aria-label="$t('player.chooseV')" @keydown="onKey">
      <button
        v-for="letter in keys"
        :key="letter"
        type="button"
        role="radio"
        :id="`player-vowel-${letter}`"
        :aria-checked="chosen === letter"
        :tabindex="chosen === letter || (chosen === null && letter === keys.find((item) => !vowel.usedVowels.includes(item))) ? 0 : -1"
        :aria-label="vowel.usedVowels.includes(letter) ? $t('player.already', { letter }) : letter"
        class="sf-touch-target sf-display rounded-[var(--sf-radius-sm)] border-2 text-2xl disabled:opacity-40"
        :class="chosen === letter ? 'border-sf-violet bg-sf-surface-2 text-sf-text-primary' : 'border-sf-border text-sf-text-primary'"
        :disabled="vowel.state === 'unavailable' || vowel.usedVowels.includes(letter)"
        data-testid="player-vowel-letter"
        @click="chosen = letter"
      >
        {{ letter }}
      </button>
    </div>
    <button v-if="special.length" type="button" class="sf-touch-target rounded-lg border border-sf-border"
      data-testid="vowel-page" :disabled="busy" @click="switchPage">
      {{ secondPage ? '← A E I O U' : special.join(' ') + ' →' }}
    </button>
    <div class="grid grid-cols-2 gap-2">
      <div class="rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-1 p-3">
        <p class="text-xs text-sf-text-secondary">{{ $t('player.current') }}</p>
        <p class="sf-display text-xl" data-testid="player-vowel-balance">{{ formatPoints(roundScore) }} €</p>
      </div>
      <div class="rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-1 p-3">
        <p class="text-xs text-sf-text-secondary">{{ $t('player.cost') }}</p>
        <p class="sf-display text-xl text-sf-gold" data-testid="player-vowel-cost">{{ formatPoints(vowel.cost ?? 0) }} €</p>
      </div>
    </div>
    <p v-if="free" class="flex items-center gap-2 rounded-[var(--sf-radius-sm)] border border-sf-success p-2 text-sm text-sf-success" data-testid="player-free-vowel">
      <Gift class="h-4 w-4" aria-hidden="true" /> {{ $t('player.freeCount') }} ({{ vowel.freeVowels }})
    </p>
    <button
      type="button"
      class="sf-touch-target sf-display flex w-full items-center justify-center gap-2 rounded-[var(--sf-radius-md)] px-4 py-3 text-lg font-bold disabled:cursor-not-allowed"
      :class="
        free
          ? 'border-2 border-sf-success bg-sf-surface-2 text-sf-success disabled:opacity-60'
          : vowel.state === 'affordable'
            ? 'bg-sf-gold text-sf-background disabled:opacity-60'
            : 'border border-sf-border bg-sf-surface-2 text-sf-text-secondary'
      "
      :disabled="!canRequest"
      :aria-busy="busy"
      data-testid="player-vowel-cta"
      @click="request"
    >
      <Gift v-if="free" class="h-5 w-5" aria-hidden="true" />
      {{ label }}
    </button>
    <p v-if="vowel.state === 'unaffordable'" class="flex items-center gap-2 text-sm text-sf-text-secondary" data-testid="player-vowel-helper">
      <Info class="h-4 w-4 shrink-0" aria-hidden="true" /> {{ $t('player.funds') }}
    </p>
    <p v-else-if="(vowel.state === 'affordable' || free) && chosen === null" class="text-sm text-sf-text-secondary">{{ $t('player.pickV') }}</p>
    <p v-else-if="vowel.state === 'unavailable' && vowel.reason === 'LETTER_ALREADY_USED'" class="text-sm text-sf-text-secondary">{{ $t('player.allUsed') }}</p>
  </section>
</template>
