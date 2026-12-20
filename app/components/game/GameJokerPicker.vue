<script setup lang="ts">
import { jokerTileNumbers, type MaskedPhrase } from '#shared/game/phrase'

/**
 * Jolly tile picker: one button per temporary number
 * 1…N of the hidden letter tiles (the same numbers drawn on the boards). Only
 * the number is sent, never a letter; the server maps it to the tile. Used by
 * the current Player (tap) and by the Host (confirm the number said aloud).
 */
const props = defineProps<{ phrase: MaskedPhrase; busy: boolean; actionLabel: string; testId: string }>()
const emit = defineEmits<{ select: [tile: number] }>()

const count = computed(() => jokerTileNumbers(props.phrase).flat().filter((number) => number !== null).length)
const chosen = ref<number | null>(null)
watch(count, () => (chosen.value = null))
</script>

<template>
  <div class="flex flex-col gap-3" :data-testid="testId">
    <div class="grid grid-cols-6 gap-2" role="radiogroup" :aria-label="$t('player.tile')">
      <button
        v-for="tile in count"
        :key="tile"
        type="button"
        role="radio"
        :aria-checked="chosen === tile"
        class="sf-touch-target sf-display rounded-[var(--sf-radius-sm)] border-2 text-xl"
        :class="chosen === tile ? 'border-sf-gold bg-sf-surface-2 text-sf-gold' : 'border-sf-border text-sf-text-primary'"
        :data-testid="`${testId}-tile`"
        :data-tile="tile"
        @click="chosen = tile"
      >
        {{ tile }}
      </button>
    </div>
    <button
      type="button"
      class="sf-touch-target sf-display w-full rounded-[var(--sf-radius-md)] bg-sf-gold px-4 py-3 text-lg font-bold text-sf-background disabled:opacity-50"
      :disabled="chosen === null || busy"
      :data-testid="`${testId}-confirm`"
      @click="chosen !== null && emit('select', chosen)"
    >
      {{ chosen ? `${actionLabel} ${chosen}` : $t('player.number') }}
    </button>
  </div>
</template>
