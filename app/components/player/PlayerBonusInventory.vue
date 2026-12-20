<script setup lang="ts">
import type { BonusTone } from '#shared/game/bonuses'
import type { PlayerBonusView } from '#shared/game/contract'

/**
 * BonusInventory (design "Inventario bonus"): every registered bonus (from the
 * bonus registry, no fixed list) with quantity and availability, filter "Tutti /
 * Disponibili". Read-only: the engine grants bonuses; the Jolly and the
 * Moltiplicatore x2 are used from the Player actions, the Shield is automatic.
 */
const props = defineProps<{ inventory: PlayerBonusView[]; doubleArmed?: boolean }>()

const filter = ref<'all' | 'available'>('all')
const shown = computed(() => (filter.value === 'all' ? props.inventory : props.inventory.filter((bonus) => bonus.available)))
const availableCount = computed(() => props.inventory.filter((bonus) => bonus.available).length)
const TONES: Record<BonusTone, string> = {
  gold: 'border-sf-gold text-sf-gold',
  cyan: 'border-sf-cyan text-sf-cyan',
  violet: 'border-sf-violet text-sf-violet',
  warning: 'border-sf-warning text-sf-warning',
  success: 'border-sf-success text-sf-success'
}
</script>

<template>
  <section class="flex flex-col gap-3" aria-labelledby="bonus-title" data-testid="player-inventory">
    <h3 id="bonus-title" class="sf-display text-xl">{{ $t('player.inventory') }}</h3>
    <div class="grid grid-cols-2 gap-2" role="group" :aria-label="$t('player.filter')">
      <UButton
        :variant="filter === 'all' ? 'solid' : 'outline'"
        :color="filter === 'all' ? 'warning' : 'neutral'"
        class="sf-touch-target justify-center"
        :aria-pressed="filter === 'all'"
        @click="filter = 'all'"
      >
        {{ $t('player.all') }} ({{ inventory.length }})
      </UButton>
      <UButton
        :variant="filter === 'available' ? 'solid' : 'outline'"
        :color="filter === 'available' ? 'warning' : 'neutral'"
        class="sf-touch-target justify-center"
        :aria-pressed="filter === 'available'"
        data-testid="bonus-filter-available"
        @click="filter = 'available'"
      >
        {{ $t('player.availableMany') }} ({{ availableCount }})
      </UButton>
    </div>
    <p v-if="shown.length === 0" class="text-sm text-sf-text-secondary">{{ $t('player.none') }}</p>
    <ul class="flex flex-col gap-2">
      <li
        v-for="bonus in shown"
        :key="bonus.type"
        class="sf-surface flex items-center gap-3 p-3"
        data-testid="player-bonus"
        :data-type="bonus.type"
        :data-available="bonus.available"
      >
        <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2" :class="bonus.available ? TONES[bonus.tone] : 'border-sf-border text-sf-text-secondary'" aria-hidden="true">
          <GameBonusIcon :icon="bonus.icon" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="font-semibold" :class="{ 'text-sf-text-secondary': !bonus.available }">{{ $te('bonus.' + bonus.type) ? $t('bonus.' + bonus.type) : bonus.name }}</p>
          <p class="text-sm text-sf-text-secondary">{{ $te('player.info_' + bonus.type) ? $t('player.info_' + bonus.type) : bonus.description }}</p>
          <p v-if="bonus.type === 'double' && doubleArmed" class="text-sm font-semibold text-sf-warning" data-testid="player-double-armed-badge">{{ $t('player.armedInfo') }}</p>
        </div>
        <div class="flex flex-col items-end gap-1">
          <span class="sf-display text-xl" :class="bonus.available ? TONES[bonus.tone] : 'text-sf-text-secondary'" data-testid="player-bonus-quantity">x{{ bonus.quantity }}</span>
          <span class="rounded-full border px-2 py-0.5 text-xs font-semibold uppercase" :class="bonus.available ? 'border-sf-success text-sf-success' : 'border-sf-border text-sf-text-secondary'">
            {{ bonus.available ? $t('player.available') : $t('player.unavailable') }}
          </span>
        </div>
      </li>
    </ul>
  </section>
</template>
