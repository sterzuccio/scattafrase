<script setup lang="ts">
const { region } = useGameLocale()
const { formatPoints } = useGameLocale()
import type { FinishedGame } from '#shared/lobby/contract'

const games = ref<FinishedGame[]>([])
const open = ref(false)
const loading = ref(false)
const failed = ref(false)
async function show() {
  open.value = true
  loading.value = true
  failed.value = false
  games.value = []
  try {
    games.value = (await $fetch<{ games: FinishedGame[] }>('/api/session/history')).games
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <UButton variant="outline" class="wg-touch-target justify-center" data-testid="history-open" @click="show">{{ $t('host.history') }}</UButton>
  <UModal v-model:open="open" :title="$t('host.history')" :description="$t('host.historyHelp')">
    <template #body>
      <p v-if="loading" role="status">{{ $t('host.loading') }}</p>
      <p v-else-if="failed" role="alert">{{ $t('host.noHistory') }}</p>
      <p v-else-if="!games.length">{{ $t('host.emptyHistory') }}</p>
      <details v-for="(game, i) of games" :key="i" :open="i === 0" class="mb-3 rounded-xl border border-wg-border p-3" data-testid="history-result">
        <summary class="cursor-pointer font-semibold">{{ new Date(game.endedAt).toLocaleString(region) }} · {{ game.rounds }} {{ $t('host.rounds') }}</summary>
        <div v-for="row of game.standings" :key="row.username" class="mt-2 flex justify-between gap-2">
          <span class="break-all">{{ row.rank }}° {{ row.username }}</span>
          <strong class="whitespace-nowrap text-wg-gold">{{ formatPoints(row.score) }} €</strong>
        </div>
        <p v-for="row of game.eliminated" :key="row.username" class="mt-2 break-all text-wg-text-secondary">
          {{ $t('host.unranked') }} {{ row.username }} · {{ formatPoints(row.score) }} €
        </p>
      </details>
    </template>
  </UModal>
</template>
