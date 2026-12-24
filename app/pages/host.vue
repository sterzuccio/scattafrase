<script setup lang="ts">
const hostLocale = useGameLocale()
const { t } = useI18n()
import { canPauseRound } from '#shared/game/pause'
import { ChevronsRight, TriangleAlert, Undo2 } from '@lucide/vue'
import type { HostGameSnapshot } from '#shared/game/contract'
import type { CreateGameResponse, HostLobbySnapshot, HostSessionResponse } from '#shared/lobby/contract'
import type { HostSend, SetupConfig } from '../composables/hostActions'

/**
 * Host (mobile-first). No game exists until the explicit "CREA PARTITA"
 * action. Lobby: access panel, players, settings and game setup.
 * Game in progress (control plane): round, hints, players and
 * settings tabs plus a one-hand command bar (undo, pass turn). Every action
 * is an intent validated by the server; the UI only renders snapshots.
 */
useHead({ title: () => t('host.title') })

type Tab = 'round' | 'hints' | 'players' | 'settings'
const TABS = computed<Array<{ value: Tab; label: string }>>(() => [
  { value: 'round', label: t('host.round') },
  { value: 'hints', label: t('host.hints') },
  { value: 'players', label: t('host.players') },
  { value: 'settings', label: t('host.settings') }
])

const phase = ref<'loading' | 'none' | 'game'>('loading')
const creating = ref(false)
const createError = ref('')
const feedback = ref<{ tone: 'success' | 'error'; text: string } | null>(null)
const tab = ref<Tab>('round')
// Kept across rounds: the next round starts from the previous choices.
const setupConfig = ref<SetupConfig>({ mode: 'classic', sourceKey: '', tag: '', planned: '', wheelId: '', activeBonuses: null, duplicateRule: 'perdi_turno', revealPrize: '1000', timeModes: defaultTimeModeSetup() })

const connection = useLobbyConnection<HostLobbySnapshot | HostGameSnapshot>(() => ({ view: 'host' }))
const snapshot = connection.snapshot
const final = connection.final
const confirmEnd = ref(false)
const pending = ref(false)
async function setAdmissions(open: boolean) {
  if (pending.value || connection.state.value !== 'connected') return
  pending.value = true
  try { await send('game:admissions', { open }, open ? t('host.opened') : t('host.closed')) }
  finally { pending.value = false }
}
async function togglePause(resume: boolean) {
  if (pending.value || connection.state.value !== 'connected') return
  pending.value = true
  feedback.value = null
  try { await send(resume ? 'game:resume' : 'game:pause', {}) }
  finally { pending.value = false }
}
watch(() => final.value?.nextCode, code => { if (code) window.location.reload() })
async function finish(rematch?: boolean) {
  if (pending.value) return
  pending.value = true
  confirmEnd.value = false
  feedback.value = null
  try {
    await (rematch === undefined ? send('game:end', {}) : send('game:next', { rematch }))
  } finally {
    pending.value = false
  }
}
const lobby = computed(() => (snapshot.value?.status === 'lobby' ? (snapshot.value as HostLobbySnapshot) : null))
const game = computed(() => (snapshot.value?.status === 'playing' ? (snapshot.value as HostGameSnapshot) : null))
const round = computed(() => game.value?.round ?? null)
// Recover only on initial connection, never overwrite a Host editing the next round.
watch(() => round.value?.sources, sources => {
  if (!sources?.length || setupConfig.value.sourceKey) return
  const first = sources[0]!
  setupConfig.value.sourceKey = first.language + '/' + first.difficulty
  setupConfig.value.additionalSources = sources.slice(1)
}, { immediate: true })
// With an unreadable round the setup stays available: the server refuses it (ROUND_ACTIVE) until the Host ends that round.
const canStartRound = computed(() => game.value !== null && (round.value === null || round.value.status === 'ended'))

onMounted(async () => {
  const session = await lobbyApi<HostSessionResponse>('GET', '/api/session/host')
  if (session.ok && session.data.game) {
    phase.value = 'game'
    connection.open()
  } else {
    phase.value = 'none'
  }
})

// A Host session that is no longer valid brings back the "create" state.
watch(connection.errorCode, (code) => {
  if (code === 'UNAUTHORIZED') phase.value = 'none'
})

async function createGame(): Promise<void> {
  creating.value = true
  createError.value = ''
  const result = await lobbyApi<CreateGameResponse>('POST', '/api/games')
  creating.value = false
  if (!result.ok) {
    createError.value = result.message
    return
  }
  phase.value = 'game'
  connection.open()
}

const send: HostSend = async (event, payload, success) => {
  const ack = await connection.sendHostIntent(event, payload)
  if (ack.ok) {
    if (success) feedback.value = { tone: 'success', text: success }
  } else {
    feedback.value = { tone: 'error', text: ack.message }
  }
  return ack
}

const guide = computed(() => hostGuidance(round.value, game.value?.players ?? [], t))
const passing = ref(false)
let unlockPass: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(unlockPass))
async function passTurn() {
  if (passing.value || !guide.value?.canPass || connection.state.value !== 'connected') return
  passing.value = true
  try {
    await send('turn:advance', {}, round.value?.currentTurn ? t('host.passDone') : t('host.assigned'))
  } finally {
    unlockPass = setTimeout(() => { passing.value = false }, 500)
  }
}
async function showPanel(target: Tab) {
  tab.value = target
  await nextTick()
  document.getElementById('host-tab-' + target)?.focus()
}

/** Tabs: arrow keys move between them (roving tabindex). */
function onTabKey(event: KeyboardEvent): void {
  const index = TABS.value.findIndex((item) => item.value === tab.value)
  const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (delta === 0) return
  event.preventDefault()
  const next = TABS.value[(index + delta + TABS.value.length) % TABS.value.length]
  if (!next) return
  tab.value = next.value
  void nextTick(() => document.getElementById(`host-tab-${next.value}`)?.focus())
}

// Existing sessions also send these Italian labels. Preserve any user-supplied names.
function localizedUndo(label: string | null): string {
  if (!label) return ''
  switch (label) {
    case 'Riattiva i suggerimenti': return t('host.enableHintsUndo')
    case 'Disattiva i suggerimenti': return t('host.disableHintsUndo')
    case 'Scelta del suggerimento': return t('host.chooseHintUndo')
    case 'Cambio turno': return t('host.turnUndo')
  }
  if (label.startsWith('Punteggio di ')) return t('host.scoreUndo', { name: label.slice('Punteggio di '.length) })
  if (label.startsWith('Costo vocale ')) {
    const { formatPoints } = hostLocale
    return t('host.vowelCost') + label.slice('Costo vocale'.length).replace(/[\d.]+/g, n => formatPoints(Number(n.replaceAll('.', ''))))
  }
  return label
}
const undo = (label: string | null) => send('action:undo', {}, label ? t('host.undoDone', { label: localizedUndo(label) }) : t('host.undone'))

watch(
  () => game.value?.roundsPlayed,
  (value, previous) => {
    if (value === undefined || (previous !== undefined && value <= previous)) return
    tab.value = 'round'
    void nextTick(() => {
      document.getElementById('host-tab-round')?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    })
  }
)
</script>

<template>
  <HostAutomatic v-if="connection.automatic.value" :session="connection.automatic.value" :connected="connection.state.value === 'connected'" :send="send" />
  <main v-else id="main" class="[overflow-wrap:anywhere] mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-5 p-4 sm:p-6" :class="{ 'host-playing': game }">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p class="text-xs font-medium uppercase tracking-widest text-sf-text-secondary">ScattaFrase</p>
        <h1 class="sf-display text-3xl">{{ $t('host.hostTitle') }}</h1>
      </div>
      <UButton v-if="round && canPauseRound(round)" class="sf-touch-target" variant="outline" :loading="pending" :disabled="connection.state.value !== 'connected'" data-testid="host-pause" @click="togglePause(false)">{{ $t('host.pause') }}</UButton>
      <LobbyConnectionNotice v-if="phase === 'game'" :state="connection.state.value" />
    </header>
    <GameLocale />

    <p v-if="phase === 'loading'" role="status" class="text-sf-text-secondary">{{ $t('host.loading') }}</p>

    <section v-else-if="phase === 'none'" class="sf-surface flex flex-col gap-4 p-6" aria-labelledby="host-create-title">
      <h2 id="host-create-title" class="sf-display text-2xl">{{ $t('host.new') }}</h2>
      <p class="text-sf-text-secondary">{{ $t('host.createInfo') }}</p>
      <p v-if="createError" role="alert" class="text-sf-danger">{{ createError }}</p>
      <UButton size="xl" block class="sf-touch-target sf-display text-lg" :loading="creating" @click="createGame">{{ $t('host.create') }}</UButton>
      <GameTransfer role="host" />
    </section>

    <template v-else>
      <p v-if="connection.errorCode.value && connection.errorCode.value !== 'UNAUTHORIZED'" role="alert" class="text-sf-danger">
        {{ lobbyErrorMessage(connection.errorCode.value) }}
      </p>
      <GamePause v-if="connection.paused.value">
        <UButton class="sf-touch-target" size="xl" :loading="pending" :disabled="connection.state.value !== 'connected'" data-testid="host-resume" @click="togglePause(true)">{{ $t('host.resumeGame') }}</UButton>
        <HostTransfer v-if="connection.paused.value.view === 'host'" :game-id="connection.paused.value.gameId" :code="connection.paused.value.code" :players="connection.paused.value.players" />
      </GamePause>
      <GameFinalStandings v-else-if="final"  :result="final">
        <UButton v-if="final.standings.length" size="xl" :disabled="pending" @click="finish(true)">{{ $t('host.rematch') }}</UButton>
        <UButton size="xl" variant="outline" :disabled="pending" @click="finish(false)">{{ $t('host.new') }}</UButton>
        <HostHistory />
      </GameFinalStandings>
      <p v-else-if="!snapshot"  role="status" class="text-sf-text-secondary">{{ $t('host.connecting') }}</p>

      <div role="status" aria-live="polite" class="sticky top-0 z-10 min-h-0 bg-sf-background">
        <p
          v-if="feedback && (snapshot || final || connection.paused.value)"
          class="rounded-[var(--sf-radius-sm)] border p-3 text-sm"
          :class="feedback.tone === 'success' ? 'border-sf-success text-sf-success' : 'border-sf-danger text-sf-danger'"
          data-testid="host-feedback"
        >
          {{ feedback.text }}
        </p>
      </div>

      <!-- Lobby: access, players, settings and game setup. -->
      <template v-if="lobby">
        <HostUpgradeNotice />
        <HostLobbyPanel :lan-addresses="lobby.lanAddresses ?? []" :online="lobby.players.filter(p => p.status === 'active' && p.connected).length" :code="lobby.code" :join-url="lobby.joinUrl" :join-url-source="lobby.joinUrlSource" :board-url="lobby.boardUrl" />
        <HostHistory />
        <HostTransfer :game-id="lobby.gameId" :code="lobby.code" :players="lobby.players" />
        <HostPlayersPanel :players="lobby.players" :in-game="false" :send="send" />
        <HostRoundSetup :settings="lobby.settings" v-model:config="setupConfig" :catalog="lobby.catalog" :ordinal="1" :first-round="true" :has-active="lobby.players.some(p => p.status === 'active')" :send="send" />
        <HostVowelCostControl :cost="lobby.settings.vowelCost" :send="send" />
        <HostHintsPanel :show-hints="lobby.settings.showHints" :round="null" :send="send" />
        <UButton
          v-if="lobby.undo.available"
          variant="outline"
          color="neutral"
          class="sf-touch-target justify-center"
          data-testid="host-lobby-undo"
          @click="undo(lobby.undo.label)"
        >
          <Undo2 class="h-4 w-4" aria-hidden="true" /> {{ $t('host.undo') }} {{ localizedUndo(lobby.undo.label) }}
        </UButton>
      </template>

      <!-- Game in progress: dashboard tabs and command bar. -->
      <template v-else-if="game">
        <nav class="grid grid-cols-2 min-[450px]:grid-cols-4 gap-1 rounded-[var(--sf-radius-md)] border border-sf-border bg-sf-surface-1 p-1" role="tablist" :aria-label="$t('host.sections')">
          <button
            v-for="item in TABS"
            :id="`host-tab-${item.value}`"
            :key="item.value"
            type="button"
            role="tab"
            :aria-selected="tab === item.value"
            :aria-controls="`host-panel-${item.value}`"
            :tabindex="tab === item.value ? 0 : -1"
            class="sf-touch-target rounded-[var(--sf-radius-sm)] px-1 text-xs font-semibold sm:text-sm"
            :class="tab === item.value ? 'bg-sf-surface-2 text-sf-cyan' : 'text-sf-text-secondary'"
            :data-testid="`host-tab-${item.value}`"
            @click="tab = item.value"
            @keydown="onTabKey"
          >
            {{ item.label }}
          </button>
        </nav>

        <aside v-if="guide && connection.state.value === 'connected'" class="rounded-[var(--sf-radius-md)] border-l-4 bg-sf-surface-2 p-3 text-sm [overflow-wrap:anywhere]" :class="guide.roster ? 'border-sf-warning' : 'border-sf-cyan'" data-testid="host-guidance">
          <div role="status" aria-atomic="true">
            <strong class="block text-base">{{ guide.title }}</strong>
            <p class="text-sf-text-secondary">{{ guide.detail }}</p>
          </div>
          <UButton v-if="guide.roster && tab !== 'players'" class="sf-touch-target" variant="link" @click="showPanel('players')">{{ $t('host.openPlayers') }}</UButton>
          <UButton v-else-if="tab !== 'round'" class="sf-touch-target" variant="link" @click="showPanel('round')">{{ $t('host.back') }}</UButton>
        </aside>
        <div v-show="tab === 'round'" id="host-panel-round" role="tabpanel" aria-labelledby="host-tab-round" class="flex flex-col gap-4">
          <div v-if="game.roundUnavailable" role="alert" class="flex flex-col gap-3 rounded-[var(--sf-radius-md)] border border-sf-danger p-3 text-sm" data-testid="host-round-unavailable">
            <p class="flex items-start gap-2">
              <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0 text-sf-danger" aria-hidden="true" />
              {{ $t('host.errorRound') }}
            </p>
            <UButton color="error" class="sf-touch-target justify-center" @click="send('round:end', {}, $t('host.roundFinished'))">{{ $t('host.endRound') }}</UButton>
          </div>
          <HostRoundPanel v-if="round" :round="round" :send="send" :server-now="game.serverNow" />
          <p v-else-if="!game.roundUnavailable" class="text-sf-text-secondary" data-testid="host-between-rounds">{{ $t('host.noRound') }}</p>
          <template v-if="round?.status === 'ended'">
            <section v-if="game.admissions" class="sf-surface flex flex-col gap-3 p-4" aria-labelledby="admission-title">
              <h3 id="admission-title" class="sf-display text-xl" role="status">{{ game.admissions.open ? $t('host.open') : $t('host.closedNow') }}</h3>
              <p v-if="game.admissions.reserved" class="text-sf-warning">{{ $t('host.private') }}</p>
              <p class="text-sm">{{ $t('host.joinHelp') }}</p>
              <UButton class="sf-touch-target justify-center" variant="outline" :disabled="pending || connection.state.value !== 'connected'" data-testid="host-admissions" @click="setAdmissions(!game.admissions.open)">
                {{ game.admissions.open ? $t('host.closeJoining') : $t('host.openJoining') }}
              </UButton>
              <div v-if="game.admissions.open" class="flex flex-col items-center gap-2">
                <LobbyJoinQr :url="game.joinUrl" :size="160" />
                <strong class="sf-display text-2xl tracking-widest">{{ game.code }}</strong>
                <p class="text-center text-sm">{{ game.players.filter(p => p.status !== 'eliminated').map(p => p.username).join(' · ') }}</p>
              </div>
            </section>
            <UButton class="sf-touch-target" color="error" variant="outline" :disabled="pending" data-testid="host-end-game" @click="confirmEnd = true">{{ $t('host.endGame') }}</UButton>
            <UModal v-model:open="confirmEnd" :title="$t('host.endGameConfirm')" :description="$t('host.endGameHint')">
              <template #footer>
                <UButton variant="outline" @click="confirmEnd = false">{{ $t('host.cancel') }}</UButton>
                <UButton color="error" data-testid="host-confirm-end-game" @click="finish()">{{ $t('host.confirmRank') }}</UButton>
              </template>
            </UModal>
          </template>
          <HostRoundSetup
            v-if="canStartRound"
            v-model:config="setupConfig"
            :settings="game.settings"
            :catalog="game.catalog"
            :ordinal="game.roundsPlayed + 1"
            :first-round="false" :has-active="game.players.some(p => p.status === 'active')"
            :send="send"
          />
        </div>
        <div v-show="tab === 'hints'" id="host-panel-hints" role="tabpanel" aria-labelledby="host-tab-hints">
          <HostHintsPanel :show-hints="game.settings.showHints" :round="round" :send="send" />
        </div>
        <div v-show="tab === 'players'" id="host-panel-players" role="tabpanel" aria-labelledby="host-tab-players">
          <HostPlayersPanel :players="game.players" :in-game="true" :send="send" />
        </div>
        <div v-show="tab === 'settings'" id="host-panel-settings" role="tabpanel" aria-labelledby="host-tab-settings" class="flex flex-col gap-4">
          <HostVowelCostControl :cost="game.settings.vowelCost" :send="send" />
          <HostHistory />
          <HostTransfer :game-id="game.gameId" :code="game.code" :players="game.players" />
          <HostLobbyPanel :code="game.code" :join-url="game.joinUrl" :join-url-source="game.joinUrlSource" :board-url="game.boardUrl" :title="$t('host.access')" />
        </div>
      </template>
    </template>

    <!-- One-hand command bar: always reachable during the game. -->
    <div v-if="game" class="host-command-bar fixed inset-x-0 bottom-0 border-t border-sf-border bg-sf-surface-1 p-3" data-testid="host-command-bar">
      <div class="mx-auto grid max-w-2xl grid-cols-2 gap-2">
        <UButton
          variant="outline"
          color="neutral"
          class="sf-touch-target justify-center"
          :disabled="!game.undo.available"
          :aria-label="game.undo.label ? $t('host.undo') + ' ' + localizedUndo(game.undo.label) : $t('host.undoLast')"
          data-testid="host-undo"
          @click="undo(game.undo.label)"
        >
          <Undo2 class="h-4 w-4" aria-hidden="true" /> {{ $t('host.undo').replace(/\s*:$/, '') }}
        </UButton>
        <UButton
          class="sf-touch-target justify-center"
          :class="{ 'opacity-50': !guide?.canPass }"
          :disabled="!guide?.canPass || passing || connection.state.value !== 'connected'"
          data-testid="host-pass-turn"
          @click="passTurn"
        >
          <ChevronsRight class="h-4 w-4" aria-hidden="true" /> {{ guide?.canPass && !round?.currentTurn ? $t('host.assign') : $t('host.pass') }}
        </UButton>
      </div>
      <p v-if="game.undo.label" class="mx-auto mt-1 max-w-2xl truncate text-center text-xs text-sf-text-secondary" data-testid="host-undo-label">{{ $t('host.undo') }} {{ localizedUndo(game.undo.label) }}</p>
    </div>
  </main>
</template>

<style scoped>
main.host-playing { padding-bottom: calc(8rem + env(safe-area-inset-bottom)); }
.host-playing :deep(button) { scroll-margin-bottom: calc(8rem + env(safe-area-inset-bottom)); }
.host-command-bar {
  padding-bottom: calc(0.75rem + env(safe-area-inset-bottom));
}
</style>
