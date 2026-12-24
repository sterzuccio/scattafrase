<script setup lang="ts">
import type { BoardCue } from '../composables/boardCues'
import type { BoardGameSnapshot } from '#shared/game/contract'
import { normalizeLobbyCode } from '#shared/lobby/code'
import type { BoardLobbySnapshot } from '#shared/lobby/contract'

/**
 * Board route (`/board?code=XXXXXX`): read-only, 16:9, TV readable, realtime.
 * The snapshot status selects the view: lobby or game in progress; the
 * server decides which snapshot the Board receives.
 */
const { t } = useI18n()
useHead(() => ({ title: t('board') + ' · ScattaFrase' }))

const props = defineProps<{ sessionCode?: string }>()
const route = useRoute()
const code = computed(() => normalizeLobbyCode(props.sessionCode ?? route.query.code))
const codeInput = ref(typeof route.query.code === 'string' ? route.query.code : '')
const codeError = ref(false)

const connection = useLobbyConnection<BoardLobbySnapshot | BoardGameSnapshot>(() => ({ view: 'board', code: code.value ?? '' }))
const snapshot = connection.snapshot

const sound = useTemplateRef('sound')
const epoch = ref(0)
const opening = ref(false)
const celebrating = ref(false)
let awaitingBaseline = true
function play(cue: BoardCue) {
  if (connection.state.value === 'connected' && !awaitingBaseline) sound.value?.play(cue)
}
watch(connection.state, state => {
  if (state !== 'connected') {
    awaitingBaseline = true
    sound.value?.silence()
  }
}, { flush: 'sync' })
watch([snapshot, connection.final], ([game, final], [previous, oldFinal]) => {
  if (connection.paused.value) {
    awaitingBaseline = true
    sound.value?.silence()
    return
  }
  // A reconnect may skip several actions. Render the first snapshot silently.
  if (awaitingBaseline) {
    epoch.value++
    awaitingBaseline = false
    opening.value = celebrating.value = false
    return
  }
  if (final && !oldFinal) {
    celebrating.value = true
    play(final.standings.length ? 'final' : 'end')
  }
  if (game?.status === 'playing' && game.round && (previous?.status !== 'playing' || previous.round?.ordinal !== game.round.ordinal)) {
    opening.value = true
    play('opening')
  }
})

function openLobby(): void {
  const normalized = normalizeLobbyCode(codeInput.value)
  if (!normalized) {
    codeError.value = true
    return
  }
  codeError.value = false
  // Same code after an error: the query does not change, so reconnect directly.
  if (normalized === code.value) connection.open()
  else void navigateTo({ path: '/board', query: { code: normalized } })
}

watch(code, (value) => (value ? connection.open() : connection.close()))
onMounted(() => {
  if (code.value) connection.open()
})
</script>

<template>
  <main id="main" class="board-stage" :class="{ embedded: sessionCode }">
    <GameLocale class="fixed right-2 top-2 z-20 rounded-lg bg-sf-surface-1 px-2 opacity-70 hover:opacity-100 focus-within:opacity-100" />
    <BoardSound v-if="code && !connection.errorCode.value" ref="sound" />
    <h1 v-if="!sessionCode && code && !connection.errorCode.value && (connection.final.value || (snapshot && snapshot.status !== 'lobby'))" class="sr-only">{{ $t('board') }}</h1>
    <section v-if="!code || connection.errorCode.value" class="mx-auto flex w-full max-w-xl flex-col gap-6 p-6" aria-labelledby="board-open-title">
      <h1 id="board-open-title" class="sf-display text-4xl">{{ $t('board') }}</h1>
      <p v-if="connection.errorCode.value" class="text-sf-danger" role="alert">{{ lobbyErrorMessage(connection.errorCode.value) }}</p>
      <p class="text-sf-text-secondary">{{ $t('boardView.openBoard') }}</p>
      <form class="flex flex-col gap-3 sm:flex-row sm:items-start" novalidate @submit.prevent="openLobby">
        <UFormField :label="$t('boardView.code')" name="code" :error="codeError ? $t('boardView.codeError') : false" class="flex-1">
          <UInput v-model="codeInput" size="xl" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="10" class="w-full" />
        </UFormField>
        <UButton type="submit" size="xl" class="sf-touch-target sm:mt-6">{{ $t('boardView.openLobby') }}</UButton>
      </form>
    </section>

    <GamePause v-else-if="connection.paused.value" />
    <GameFinalStandings v-else-if="connection.final.value" :result="connection.final.value" :class="{ silent: !celebrating }">
      <UButton v-if="connection.final.value.nextCode" size="xl" :href="'/board?code=' + connection.final.value.nextCode">{{ $t('boardView.rematch') }}</UButton>
    </GameFinalStandings>
    <BoardLobbyView v-else-if="!snapshot || snapshot.status === 'lobby'" :lobby="snapshot" :connection-state="connection.state.value" />
    <BoardRoundView v-else :key="epoch" :opening="opening" @cue="play" :game="snapshot" :connection-state="connection.state.value" />
  </main>
</template>

<style scoped>
.silent :deep([data-rank]) { animation: none; }
.board-stage {
  display: flex;
  min-height: 100dvh;
  align-items: center;
  justify-content: center;
  background: radial-gradient(ellipse at top, var(--sf-color-surface2), var(--sf-color-background) 70%);
}
.board-stage.embedded { min-height: 0; flex: 1; container-type: size; }
.embedded :deep(.round-frame) { width: min(100cqw, calc(100cqh * 16 / 9)); }
</style>
