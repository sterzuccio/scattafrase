<script setup lang="ts">
import { ExternalLink, TriangleAlert } from '@lucide/vue'

/** Lobby access for the Host: code, QR, join link, LAN warning, Board link. */
const props = defineProps<{ lanAddresses?: string[]; code: string; joinUrl: string; joinUrlSource: 'configured' | 'request' | 'lan' | 'loopback'; boardUrl: string; online?: number; title?: string }>()
const preferred = computed(() => new URL(props.joinUrl).hostname)
const address = ref('')
function onNetwork(original: string) {
  if (!address.value || !props.lanAddresses?.includes(address.value)) return original
  const url = new URL(original)
  url.hostname = address.value
  return url.href
}
const join = computed(() => onNetwork(props.joinUrl))
</script>

<template>
  <section class="wg-surface flex flex-col gap-4 p-4 sm:p-6" aria-labelledby="host-lobby-title">
    <h2 id="host-lobby-title" class="text-sm font-semibold uppercase tracking-widest text-wg-text-secondary">{{ title ?? $t('host.lobby') }}</h2>
    <div v-if="online !== undefined" class="rounded-[var(--wg-radius-sm)] bg-wg-surface-2 p-3 text-sm" data-testid="host-first-game">
      <ol class="list-decimal space-y-1 pl-5">
        <li>{{ $t('host.openTV') }}</li>
        <li>{{ $t('host.scan') }}</li>
        <li>{{ $t('host.names') }}</li>
      </ol>
      <p class="mt-2 font-semibold text-wg-cyan" role="status">{{ $t('host.online') }} {{ online }}</p>
      <details class="mt-1 text-wg-text-secondary">
        <summary class="cursor-pointer py-3">{{ $t('host.qrIssue') }}</summary>
        {{ $t('host.qrHelp') }}
      </details>
    </div>
    <label v-if="lanAddresses && lanAddresses.length > 1" class="grid gap-2 text-sm">
      {{ $t('host.network') }}
      <select v-model="address" class="wg-touch-target rounded-lg bg-wg-surface-2 p-2" data-testid="host-interface">
        <option value="">{{ $t('host.automatic') }} {{ preferred }}</option>
        <option v-for="ip in lanAddresses" :key="ip" :value="ip">{{ ip }}</option>
      </select>
      <span>{{ $t('host.selectNetwork') }}</span>
    </label>
    <LobbyCodeTiles :code="code" />
    <div class="flex flex-col items-center gap-3">
      <LobbyJoinQr :url="join" :size="180" />
      <p class="text-center text-sm">
        <span class="text-wg-text-secondary">{{ $t('host.link') }}</span><br />
        <a :href="join" class="break-all font-semibold text-wg-cyan underline-offset-4 hover:underline" data-testid="host-join-url">{{ join }}</a>
      </p>
      <p
        v-if="joinUrlSource === 'loopback'"
        role="alert"
        class="flex items-start gap-2 rounded-[var(--wg-radius-sm)] border border-wg-warning p-3 text-sm text-wg-warning"
      >
        <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        {{ $t('host.noNetwork') }}
      </p>
    </div>
    <UButton :to="onNetwork(boardUrl)" target="_blank" variant="outline" color="neutral" block class="wg-touch-target">
      <ExternalLink class="h-4 w-4" aria-hidden="true" />
      {{ $t('host.openBoard') }}
    </UButton>
  </section>
</template>
