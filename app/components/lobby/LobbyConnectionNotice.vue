<script setup lang="ts">
import { Loader, Unplug } from '@lucide/vue'
import type { ConnectionState } from '../../composables/useLobbyConnection'

/** Live connection banner, announced politely to assistive technologies. */
defineProps<{ state: ConnectionState }>()
</script>

<template>
  <div role="status" aria-live="polite" class="min-h-0">
    <p
      v-if="state === 'reconnecting' || state === 'connecting'"
      class="flex items-center gap-2 rounded-[var(--wg-radius-sm)] border border-wg-warning bg-wg-surface-1 px-3 py-2 text-sm text-wg-warning"
      data-testid="connection-notice"
    >
      <component :is="state === 'connecting' ? Loader : Unplug" class="h-4 w-4 shrink-0" aria-hidden="true" />
      {{ $t(state === 'connecting' ? 'boardView.connecting' : 'boardView.reconnecting') }}
    </p>
  </div>
</template>
