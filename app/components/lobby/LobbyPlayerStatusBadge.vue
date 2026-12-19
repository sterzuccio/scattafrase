<script setup lang="ts">
import { Ban, UserX, Wifi, WifiOff } from '@lucide/vue'
import type { PlayerStatus } from '#shared/lobby/contract'

/** Player state with icon and text: never conveyed by color alone. */
const { t } = useI18n()
const props = defineProps<{ connected: boolean; status?: PlayerStatus }>()

const badge = computed(() => {
  if (props.status === 'eliminated') return { icon: UserX, label: t('boardView.eliminated'), tone: 'text-wg-danger' }
  if (props.status === 'disabled') return { icon: Ban, label: t('boardView.disabled'), tone: 'text-wg-warning' }
  return props.connected
    ? { icon: Wifi, label: t('boardView.connected'), tone: 'text-wg-success' }
    : { icon: WifiOff, label: t('boardView.disconnected'), tone: 'text-wg-text-secondary' }
})
</script>

<template>
  <span class="inline-flex items-center gap-1.5 text-sm font-medium" :class="badge.tone" data-testid="player-status">
    <component :is="badge.icon" class="h-4 w-4 shrink-0" aria-hidden="true" />
    <span>{{ badge.label }}</span>
  </span>
</template>
