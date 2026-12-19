<script setup lang="ts">
const { t } = useI18n()
const { formatPoints } = useGameLocale()
import { Ban, Calculator, Crown, Pencil, RotateCcw, UserX } from '@lucide/vue'
import { MAX_SCORE } from '#shared/game/rules'
import type { PlayerStatus } from '#shared/lobby/contract'
import { USERNAME_MAX_LENGTH } from '#shared/lobby/username'
import { parseAmount, type HostSend } from '../../composables/hostActions'

/**
 * Host player management and its in-game integration:
 * rename, disable/reactivate, eliminate (confirmed, visually separated) and,
 * once the game is in progress, scores with the "Correggi punteggio" dialog.
 * Disabling or eliminating the current player passes the turn (server).
 */
type HostPlayer = {
  id: string
  username: string
  connected: boolean
  status: PlayerStatus
  score?: number
  roundScore?: number
  isCurrentTurn?: boolean
}

const props = defineProps<{ players: HostPlayer[]; inGame: boolean; send: HostSend }>()

const pending = ref<string | null>(null)
const participants = computed(() => props.players.filter((player) => player.status !== 'eliminated'))
const eliminated = computed(() => props.players.filter((player) => player.status === 'eliminated'))

async function run(event: Parameters<HostSend>[0], player: HostPlayer, payload: object, success: string): Promise<boolean> {
  pending.value = player.id
  const ack = await props.send(event, { playerId: player.id, ...payload }, success)
  pending.value = null
  return ack.ok
}

// Rename dialog
const renameTarget = ref<HostPlayer | null>(null)
const renameValue = ref('')
const renameError = ref('')
const renameOpen = computed({
  get: () => renameTarget.value !== null,
  set: (open: boolean) => {
    if (!open) renameTarget.value = null
  }
})
function startRename(player: HostPlayer): void {
  renameTarget.value = player
  renameValue.value = player.username
  renameError.value = ''
}
async function confirmRename(): Promise<void> {
  const target = renameTarget.value
  if (!target) return
  pending.value = target.id
  const ack = await props.send('player:rename', { playerId: target.id, username: renameValue.value }, t('host.renamed', { name: renameValue.value.trim() }))
  pending.value = null
  if (ack.ok) renameTarget.value = null
  else renameError.value = ack.message
}

// Eliminate confirmation
const eliminateTarget = ref<HostPlayer | null>(null)
const eliminateOpen = computed({
  get: () => eliminateTarget.value !== null,
  set: (open: boolean) => {
    if (!open) eliminateTarget.value = null
  }
})
async function confirmEliminate(): Promise<void> {
  const target = eliminateTarget.value
  if (!target) return
  eliminateTarget.value = null
  await run('player:eliminate', target, {}, t('host.kicked', { name: target.username }))
}

// Score correction
const scoreTarget = ref<HostPlayer | null>(null)
const scoreRound = ref('')
const scoreTotal = ref('')
const scoreError = ref('')
const scoreOpen = computed({
  get: () => scoreTarget.value !== null,
  set: (open: boolean) => {
    if (!open) scoreTarget.value = null
  }
})
function startScore(player: HostPlayer): void {
  scoreTarget.value = player
  scoreRound.value = String(player.roundScore ?? 0)
  scoreTotal.value = String(player.score ?? 0)
  scoreError.value = ''
}
async function confirmScore(): Promise<void> {
  const target = scoreTarget.value
  if (!target) return
  const roundScore = parseAmount(scoreRound.value, { allowNegative: true })
  const score = parseAmount(scoreTotal.value, { allowNegative: true })
  if (roundScore === null || score === null || Math.abs(roundScore) > MAX_SCORE || Math.abs(score) > MAX_SCORE) {
    scoreError.value = t('host.integers')
    return
  }
  pending.value = target.id
  const ack = await props.send('score:adjust', { playerId: target.id, score, roundScore }, t('host.adjusted', { name: target.username }))
  pending.value = null
  if (ack.ok) scoreTarget.value = null
  else scoreError.value = ack.message
}
</script>

<template>
  <section class="flex flex-col gap-3" aria-labelledby="host-players-title">
    <h2 id="host-players-title" class="wg-display text-2xl">
      {{ $t('host.players') }} <span class="text-wg-cyan">({{ participants.length }})</span>
    </h2>
    <p v-if="participants.length === 0" class="text-wg-text-secondary">{{ $t('host.noPlayers') }}</p>
    <ul class="flex flex-col gap-3">
      <li
        v-for="(player, index) in participants"
        :key="player.id"
        class="wg-surface flex flex-col gap-3 p-3"
        :class="{ 'border-wg-gold': player.isCurrentTurn }"
        data-testid="host-player"
        :data-current="player.isCurrentTurn === true"
      >
        <div class="flex items-center gap-3">
          <LobbyPlayerAvatar :name="player.username" :index="index" :muted="player.status === 'disabled' || !player.connected" />
          <div class="min-w-0 flex-1">
            <p class="truncate font-semibold" data-testid="host-player-name">{{ player.username }}</p>
            <div class="flex flex-wrap gap-x-3">
              <LobbyPlayerStatusBadge :connected="player.connected" />
              <LobbyPlayerStatusBadge v-if="player.status === 'disabled'" :connected="player.connected" status="disabled" />
              <span v-if="player.isCurrentTurn" class="inline-flex items-center gap-1.5 text-sm font-medium text-wg-gold">
                <Crown class="h-4 w-4" aria-hidden="true" /> {{ $t('host.current') }}
              </span>
            </div>
          </div>
          <div v-if="!inGame && participants.length > 1" class="flex gap-1">
            <UButton v-for="direction in (['up', 'down'] as const)" :key="direction"
              variant="outline" class="wg-touch-target justify-center"
              :aria-label="$t(direction === 'up' ? 'host.up' : 'host.down', { name: player.username })"
              :disabled="pending !== null || (direction === 'up' ? index === 0 : index === participants.length - 1)"
              @click="run('player:move', player, { direction }, $t('host.reordered'))"
            >{{ direction === 'up' ? '↑' : '↓' }}</UButton>
          </div>
          <p v-if="inGame" class="text-right" data-testid="host-player-score">
            <span class="wg-display block text-xl">{{ formatPoints(player.roundScore ?? 0) }}</span>
            <span class="text-xs text-wg-text-secondary">{{ $t('host.total') }} {{ formatPoints(player.score ?? 0) }}</span>
          </p>
        </div>
        <div class="grid gap-2" :class="inGame ? 'grid-cols-2' : 'grid-cols-3'">
          <UButton
            variant="outline"
            color="neutral"
            class="wg-touch-target justify-center"
            :disabled="pending === player.id"
            :aria-label="$t('host.renameWho', { name: player.username })"
            @click="startRename(player)"
          >
            <Pencil class="h-4 w-4" aria-hidden="true" />
            <span>{{ $t('host.rename') }}</span>
          </UButton>
          <UButton
            v-if="inGame"
            variant="outline"
            color="neutral"
            class="wg-touch-target justify-center"
            :disabled="pending === player.id"
            :aria-label="$t('host.adjustWho', { name: player.username })"
            @click="startScore(player)"
          >
            <Calculator class="h-4 w-4" aria-hidden="true" />
            <span>{{ $t('host.score') }}</span>
          </UButton>
          <UButton
            v-if="player.status === 'active'"
            variant="outline"
            color="warning"
            class="wg-touch-target justify-center"
            :disabled="pending === player.id"
            :aria-label="$t('host.disableWho', { name: player.username })"
            @click="run('player:disable', player, {}, $t('host.deactivated', { name: player.username }))"
          >
            <Ban class="h-4 w-4" aria-hidden="true" />
            <span>{{ $t('host.disable') }}</span>
          </UButton>
          <UButton
            v-else
            variant="outline"
            color="success"
            class="wg-touch-target justify-center"
            :disabled="pending === player.id"
            :aria-label="$t('host.activateWho', { name: player.username })"
            @click="run('player:reactivate', player, {}, $t('host.activated', { name: player.username }))"
          >
            <RotateCcw class="h-4 w-4" aria-hidden="true" />
            <span>{{ $t('host.activate') }}</span>
          </UButton>
          <UButton
            variant="soft"
            color="error"
            class="wg-touch-target justify-center"
            :disabled="pending === player.id"
            :aria-label="$t('host.eliminateWho', { name: player.username })"
            @click="eliminateTarget = player"
          >
            <UserX class="h-4 w-4" aria-hidden="true" />
            <span>{{ $t('host.eliminate') }}</span>
          </UButton>
        </div>
      </li>
    </ul>

    <section v-if="eliminated.length > 0" class="flex flex-col gap-2" aria-labelledby="host-eliminated-title">
      <h2 id="host-eliminated-title" class="text-sm font-semibold uppercase tracking-widest text-wg-text-secondary">{{ $t('host.eliminated') }}</h2>
      <ul class="flex flex-col gap-2">
        <li v-for="player in eliminated" :key="player.id" class="flex items-center justify-between gap-3 rounded-[var(--wg-radius-sm)] border border-dashed border-wg-border p-3" data-testid="host-eliminated-player">
          <span class="truncate text-wg-text-secondary">{{ player.username }}</span>
          <LobbyPlayerStatusBadge :connected="player.connected" status="eliminated" />
        </li>
      </ul>
    </section>

    <UModal v-model:open="renameOpen" :title="$t('host.renamePlayer')" :description="renameTarget ? $t('host.newName', { name: renameTarget.username }) : ''">
      <template #body>
        <form id="rename-form" novalidate @submit.prevent="confirmRename">
          <UFormField :label="$t('host.name')" name="rename" :error="renameError || false" :hint="$t('host.length', { n: USERNAME_MAX_LENGTH })">
            <UInput v-model="renameValue" size="xl" autocomplete="off" :maxlength="60" class="w-full" autofocus />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="wg-touch-target" @click="renameTarget = null">{{ $t('host.cancel') }}</UButton>
          <UButton type="submit" form="rename-form" class="wg-touch-target" :loading="pending !== null">{{ $t('host.save') }}</UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="eliminateOpen"
      :title="$t('host.eliminateConfirm')"
      :description="eliminateTarget ? $t('host.eliminateHelp', { name: eliminateTarget.username }) : ''"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="wg-touch-target" @click="eliminateTarget = null">{{ $t('host.cancel') }}</UButton>
          <UButton color="error" class="wg-touch-target" @click="confirmEliminate">{{ $t('host.eliminate') }}</UButton>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="scoreOpen" :title="$t('host.adjust')" :description="scoreTarget ? $t('host.scores', { name: scoreTarget.username }) : ''">
      <template #body>
        <form id="score-form" class="flex flex-col gap-3" novalidate @submit.prevent="confirmScore">
          <UFormField :label="$t('host.roundScore')" name="round-score" :error="scoreError || false">
            <UInput v-model="scoreRound" size="xl" inputmode="numeric" class="w-full" data-testid="score-round-input" />
          </UFormField>
          <UFormField :label="$t('host.totalScore')" name="total-score">
            <UInput v-model="scoreTotal" size="xl" inputmode="numeric" class="w-full" data-testid="score-total-input" />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="wg-touch-target" @click="scoreTarget = null">{{ $t('host.cancel') }}</UButton>
          <UButton type="submit" form="score-form" class="wg-touch-target" :loading="pending !== null" data-testid="score-save">{{ $t('host.save') }}</UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
