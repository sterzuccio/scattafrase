<script setup lang="ts">
import { Gift, Shield, Sparkles, Star } from '@lucide/vue'
import type { BonusIcon } from '#shared/game/bonuses'

/** Icon of a registered bonus (registry `visual.icon`); `multiplier` is drawn as text `x2`. */
defineProps<{ icon: BonusIcon }>()
const ICONS = { joker: Sparkles, shield: Shield, gift: Gift, star: Star } as const
</script>

<template>
  <component :is="ICONS[icon as keyof typeof ICONS]" v-if="icon in ICONS" class="h-5 w-5" aria-hidden="true" />
  <span v-else class="wg-display text-lg leading-none" aria-hidden="true">x2</span>
</template>
