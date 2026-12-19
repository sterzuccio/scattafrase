<script setup lang="ts">
const { t } = useI18n()
import { Ban, Hourglass, UserX } from '@lucide/vue'
import { normalizeLobbyCode } from '#shared/lobby/code'
import type { PlayerGameSnapshot } from '#shared/game/contract'
import type { JoinResponse, LobbyLookupResponse, PlayerLobbySnapshot, PlayerSessionResponse } from '#shared/lobby/contract'
import { USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH } from '#shared/lobby/username'

/**
 * Player join (mobile-first, one primary action per state):
 * code -> username -> joining -> lobby (waiting | disabled | eliminated),
 * plus reconnecting and error states. The session lives in an HttpOnly
 * cookie: refresh/reopen resumes the same player. Once the game is
 * playing the same page shows the Player game view.
 */
useHead(() => ({ title: t('player.joinTitle') }))

const route = useRoute()
const phase = ref<'checking' | 'code' | 'username' | 'joining' | 'lobby' | 'eliminated'>('checking')
const codeInput = ref('')
const codeError = ref('')
const lobbyCode = ref('')
const username = ref('')
const usernameError = ref('')

const connection = useLobbyConnection<PlayerLobbySnapshot | PlayerGameSnapshot>(() => ({ view: 'player' }))
const snapshot = connection.snapshot
const final = connection.final
const joiningAgain = ref(false)
const invitationError = ref('')
async function acceptInvite() {
  const invite = final.value
  if (joiningAgain.value || !invite?.nextCode || !invite.myName) return
  joiningAgain.value = true
  const result = await lobbyApi<JoinResponse>('POST', '/api/lobby/join', { code: invite.nextCode, username: invite.myName })
  if (result.ok) window.location.replace('/join?code=' + result.data.code)
  else {
    invitationError.value = result.message
    joiningAgain.value = false
  }
}
// The in-game view is chosen by the snapshot shape: an eliminated player (or a server fallback)
// may receive a lobby snapshot while the game is playing.
const game = computed(() => (snapshot.value && 'actions' in snapshot.value ? (snapshot.value as PlayerGameSnapshot) : null))
const lobby = computed(() => (snapshot.value && !('actions' in snapshot.value) ? (snapshot.value as PlayerLobbySnapshot) : null))
const me = computed(() => snapshot.value?.me ?? null)

onMounted(async () => {
  const queryCode = normalizeLobbyCode(route.query.code)
  const session = await lobbyApi<PlayerSessionResponse>('GET', '/api/session/player')
  const current = session.ok ? session.data.session : null
  // A QR for a different game starts a new join; otherwise resume the session.
  if (current && (!queryCode || queryCode === current.code)) {
    lobbyCode.value = current.code
    if (current.status === 'eliminated') {
      phase.value = 'eliminated'
    } else {
      phase.value = 'lobby'
      connection.open()
    }
    return
  }
  if (queryCode) {
    codeInput.value = queryCode
    await checkCode()
  } else {
    codeInput.value = typeof route.query.code === 'string' ? route.query.code : ''
    phase.value = 'code'
  }
})

// Every fatal connection error leaves the waiting screen with an explanation.
watch(connection.errorCode, (code) => {
  if (!code) return
  if (code === 'PLAYER_ELIMINATED') {
    phase.value = 'eliminated'
    return
  }
  codeError.value =
    code === 'UNAUTHORIZED' || code === 'GAME_NOT_FOUND' ? t('player.session') : lobbyErrorMessage(code)
  codeInput.value = lobbyCode.value
  phase.value = 'code'
})
watch(me, (value) => {
  if (value?.status === 'eliminated') phase.value = 'eliminated'
})

async function checkCode(): Promise<void> {
  const normalized = normalizeLobbyCode(codeInput.value)
  if (!normalized) {
    codeError.value = t('player.length')
    phase.value = 'code'
    return
  }
  codeError.value = ''
  const result = await lobbyApi<LobbyLookupResponse>('GET', `/api/lobby/${normalized}`)
  if (!result.ok) {
    codeError.value = result.message
    phase.value = 'code'
    return
  }
  lobbyCode.value = result.data.code
  phase.value = 'username'
}

async function join(): Promise<void> {
  usernameError.value = ''
  phase.value = 'joining'
  const result = await lobbyApi<JoinResponse>('POST', '/api/lobby/join', { code: lobbyCode.value, username: username.value })
  if (result.ok) {
    phase.value = 'lobby'
    connection.open()
    return
  }
  if (result.code === 'PLAYER_ELIMINATED') phase.value = 'eliminated'
  else if (result.code === 'GAME_NOT_FOUND' || result.code === 'INVALID_CODE') {
    codeError.value = result.message
    phase.value = 'code'
  } else {
    usernameError.value = result.message
    phase.value = 'username'
  }
}

function changeCode(): void {
  connection.close()
  codeInput.value = ''
  codeError.value = ''
  username.value = ''
  phase.value = 'code'
}
</script>

<template>
  <main id="main" class="[overflow-wrap:anywhere] mx-auto flex min-h-dvh w-full max-w-md flex-col gap-6 p-5">
    <header>
      <p class="text-xs font-medium uppercase tracking-widest text-wg-text-secondary">Caccia alla Frase</p>
      <h1 class="wg-display text-3xl">
        {{ connection.paused.value ? $t('player.pause') : final ? $t('player.ended') : phase === 'lobby' && me ? $t('player.hello', { name: me.username }) : $t('player.joinGame') }}
      </h1>
    </header>
    <GameLocale />

    <p v-if="phase === 'checking'" role="status" class="text-wg-text-secondary">{{ $t('player.loading') }}</p>

    <form v-else-if="phase === 'code'" class="flex flex-col gap-4" novalidate @submit.prevent="checkCode">
      <UFormField :label="$t('player.code')" name="code" :error="codeError || false" :help="$t('player.codeHelp')">
        <UInput
          v-model="codeInput"
          size="xl"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          maxlength="10"
          class="w-full"
          :ui="{ base: 'wg-display text-2xl tracking-[0.3em] uppercase' }"
        />
      </UFormField>
      <UButton type="submit" size="xl" block class="wg-touch-target wg-display text-lg">{{ $t('player.continue') }}</UButton>
    </form>

    <form v-else-if="phase === 'username' || phase === 'joining'" class="flex flex-col gap-4" novalidate aria-labelledby="join-name-title" @submit.prevent="join">
      <h2 id="join-name-title" class="text-wg-text-secondary">
        {{ $t('player.game') }} <span class="wg-display text-xl tracking-widest text-wg-gold" data-testid="join-code">{{ lobbyCode }}</span>
      </h2>
      <UFormField :label="$t('player.name')" name="username" :error="usernameError || false" :help="$t('player.nameHelp', { min: USERNAME_MIN_LENGTH, max: USERNAME_MAX_LENGTH })">
        <UInput v-model="username" size="xl" autocomplete="nickname" :maxlength="60" class="w-full" :disabled="phase === 'joining'" autofocus />
      </UFormField>
      <UButton type="submit" size="xl" block class="wg-touch-target wg-display text-lg" :loading="phase === 'joining'">{{ $t('player.join') }}</UButton>
      <UButton variant="link" color="neutral" class="wg-touch-target self-center" @click="changeCode">{{ $t('player.change') }}</UButton>
    </form>

    <section v-else-if="phase === 'lobby'" class="flex flex-col gap-4" :aria-labelledby="game || final || connection.paused.value ? undefined : 'join-lobby-title'" :aria-label="game ? $t('player.ongoing') : undefined">
      <LobbyConnectionNotice :state="connection.state.value" />
      <GamePause v-if="connection.paused.value" />
      <GameFinalStandings v-else-if="final" :result="final">
        <UButton v-if="final.nextCode" :loading="joiningAgain" size="xl" @click="acceptInvite">{{ $t('player.rematch') }}</UButton>
        <p v-if="invitationError" role="alert">{{ invitationError }}</p>
      </GameFinalStandings>
      <p v-else-if="!snapshot"  role="status" class="text-wg-text-secondary">{{ $t('player.connecting') }}</p>

      <PlayerGameView v-else-if="game" :game="game" :connected="connection.state.value === 'connected'" :send="connection.sendPlayerIntent" />

      <template v-else-if="me?.status === 'disabled'">
        <div class="wg-surface flex flex-col items-center gap-3 border-wg-warning p-6 text-center" data-testid="player-state" data-state="disabled">
          <Ban class="h-10 w-10 text-wg-warning" aria-hidden="true" />
          <h2 id="join-lobby-title" class="wg-display text-2xl text-wg-warning">{{ $t('player.disabled') }}</h2>
          <p class="text-wg-text-secondary">{{ $t('player.pausedByHost') }}</p>
        </div>
      </template>

      <template v-else>
        <div class="wg-surface flex flex-col items-center gap-3 p-6 text-center" data-testid="player-state" data-state="waiting">
          <Hourglass class="h-10 w-10 text-wg-cyan" aria-hidden="true" />
          <h2 id="join-lobby-title" class="wg-display text-2xl">{{ $t('player.lobby') }}</h2>
          <p class="text-wg-text-secondary">{{ $t('player.lobbyWait') }}</p>
          <p class="text-sm text-wg-text-secondary">{{ $t('player.game') }} <span class="wg-display tracking-widest text-wg-gold">{{ lobby?.code }}</span></p>
        </div>
      </template>

      <section v-if="lobby && lobby.roster.length > 0" aria-labelledby="join-roster-title" class="flex flex-col gap-2">
        <h2 id="join-roster-title" class="text-sm font-semibold uppercase tracking-widest text-wg-text-secondary">{{ $t('player.players') }} ({{ lobby.roster.length }})</h2>
        <ul class="flex flex-col gap-2" aria-live="polite">
          <li v-for="(entry, index) in lobby.roster" :key="entry.username" class="flex items-center gap-3 rounded-[var(--wg-radius-sm)] bg-wg-surface-1 p-2" data-testid="join-roster-player">
            <LobbyPlayerAvatar :name="entry.username" :index="index" :muted="entry.disabled || !entry.connected" />
            <span class="min-w-0 flex-1 truncate">{{ entry.username }}<span v-if="entry.isMe" class="text-wg-text-secondary"> {{ $t('player.you') }}</span></span>
            <LobbyPlayerStatusBadge :connected="entry.connected" :status="entry.disabled ? 'disabled' : 'active'" />
          </li>
        </ul>
      </section>
    </section>

    <section v-else-if="phase === 'eliminated'" class="flex flex-col gap-4" aria-labelledby="join-eliminated-title">
      <div class="wg-surface flex flex-col items-center gap-3 p-6 text-center" data-testid="player-state" data-state="eliminated">
        <UserX class="h-10 w-10 text-wg-danger" aria-hidden="true" />
        <h2 id="join-eliminated-title" class="wg-display text-2xl text-wg-danger">{{ $t('player.eliminated') }}</h2>
        <p class="text-wg-text-secondary">{{ $t('player.removed', { code: lobbyCode }) }}</p>
      </div>
      <UButton size="xl" variant="outline" block class="wg-touch-target" @click="changeCode">{{ $t('player.another') }}</UButton>
    </section>
    <GameTransfer v-if="phase === 'code' || phase === 'username'" role="player" :initial-code="lobbyCode || codeInput" />
  </main>
</template>
