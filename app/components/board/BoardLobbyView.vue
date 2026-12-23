<script setup lang="ts">
import { Link2, Server, Users, Wifi } from '@lucide/vue'
import type { BoardLobbySnapshot } from '#shared/lobby/contract'
import type { ConnectionState } from '../../composables/useLobbyConnection'

/**
 * Board lobby (rebuilt with design tokens): read-only,
 * 16:9, TV readable. `lobby` is null until the first snapshot arrives.
 */
const props = defineProps<{ lobby: BoardLobbySnapshot | null; connectionState: ConnectionState }>()

const networkHost = computed(() => (props.lobby ? new URL(props.lobby.joinUrl).host : ''))
const joinUrlText = computed(() => (props.lobby ? props.lobby.joinUrl.replace(/^https?:\/\//, '') : ''))
</script>

<template>
  <div class="board-frame" data-testid="board-lobby">
    <header class="board-header">
      <p class="board-title sf-display uppercase"><BrandWordmark /></p>
      <p class="board-tagline">{{ $t('boardView.tagline') }}</p>
    </header>

    <div v-if="!lobby" class="board-loading" role="status">{{ $t('boardView.loading') }}</div>

    <template v-else>
      <section class="board-panel board-players" aria-labelledby="board-players-title">
        <h2 id="board-players-title" class="board-panel-title">
          <span>{{ $t('boardView.players') }}</span>
          <span class="text-sf-cyan" data-testid="board-player-count">{{ lobby.players.length }}</span>
        </h2>
        <ul class="board-player-list" :class="{ dense: lobby.players.length > 7 }" :style="lobby.players.length > 7 ? { '--rows': Math.ceil(lobby.players.length / 2) } : undefined" aria-live="polite">
          <li
            v-for="(player, index) in lobby.players"
            :key="player.username"
            class="board-player"
            :class="{ 'board-player-muted': player.disabled }"
            data-testid="board-player"
          >
            <LobbyPlayerAvatar :name="player.username" :index="index" size="lg" :muted="player.disabled || !player.connected" />
            <span class="board-player-name">{{ player.username }}</span>
            <LobbyPlayerStatusBadge :connected="player.connected" :status="player.disabled ? 'disabled' : 'active'" class="board-player-status" />
          </li>
          <li v-if="lobby.players.length < 2" class="board-player board-player-empty">{{ $t('boardView.waiting') }}</li>
        </ul>
      </section>

      <section class="board-join" aria-labelledby="board-join-title">
        <h1 id="board-join-title" class="board-join-title sf-display"><span class="text-sf-gold">{{ $t('boardView.join') }}</span> {{ $t('boardView.game') }}</h1>
        <p class="board-join-hint">{{ $t('boardView.link') }}</p>
        <p class="board-url" data-testid="board-join-url">
          <Link2 class="board-url-icon" aria-hidden="true" />
          <span>{{ joinUrlText }}</span>
        </p>
        <p class="board-code-label">{{ $t('boardView.useCode') }}</p>
        <LobbyCodeTiles :code="lobby.code" size="xl" />
      </section>

      <section class="board-panel board-qr" aria-labelledby="board-qr-title">
        <h2 id="board-qr-title" class="board-panel-title board-panel-title-center">{{ $t('boardView.qr') }}</h2>
        <LobbyJoinQr :url="lobby.joinUrl" :size="220" class="board-qr-code" />
        <p class="board-qr-hint">{{ $t('boardView.camera') }}</p>
      </section>

      <section class="board-panel board-next" :aria-label="$t('boardView.nextGame')">
        <p class="board-next-label">{{ $t('boardView.nextGame') }}</p>
        <p class="board-next-text">{{ $t('boardView.setup') }}</p>
      </section>

      <footer class="board-footer">
        <p class="board-footer-item">
          <Wifi class="board-footer-icon text-sf-success" aria-hidden="true" />
          <span><strong>{{ $t('boardView.network') }}</strong><br /><span class="text-sf-text-secondary" data-testid="board-network">{{ networkHost }}</span></span>
        </p>
        <p class="board-footer-item" data-testid="board-host-status">
          <Server class="board-footer-icon" :class="lobby.hostConnected ? 'text-sf-success' : 'text-sf-text-secondary'" aria-hidden="true" />
          <span>
            <strong>{{ $t(lobby.hostConnected ? 'boardView.online' : 'boardView.offline') }}</strong><br />
            <span class="text-sf-text-secondary">{{ $t('boardView.waitingPlayers') }}</span>
          </span>
        </p>
        <p class="board-footer-item">
          <Users class="board-footer-icon text-sf-cyan" aria-hidden="true" />
          <span><strong>{{ lobby.players.length }}</strong><br /><span class="text-sf-text-secondary">{{ $t('boardView.players') }}</span></span>
        </p>
      </footer>
    </template>
    <LobbyConnectionNotice :state="connectionState" class="board-connection" />
  </div>
</template>

<style scoped>
/* 16:9 frame scaled to the viewport; sizes use container units (1cqw = 1% of the frame width). */
.board-frame {
  container-type: inline-size;
  position: relative;
  display: grid;
  width: min(100vw, calc(100dvh * 16 / 9));
  aspect-ratio: 16 / 9;
  padding: 1.6cqw 2cqw;
  gap: 1.2cqw;
  grid-template-columns: 30fr 42fr 28fr;
  grid-template-rows: auto 1fr auto auto;
  grid-template-areas:
    'header header header'
    'players join qr'
    'players next next'
    'footer footer footer';
  font-size: 1.15cqw;
  overflow: hidden;
}

.board-header {
  grid-area: header;
  text-align: center;
}
.board-title {
  font-size: 3.4cqw;
  line-height: 1;
}
.board-tagline {
  margin-top: 0.4cqw;
  color: var(--sf-color-text-secondary);
  font-size: 1cqw;
  letter-spacing: 0.3em;
  text-transform: uppercase;
}
.board-loading {
  grid-area: join;
  align-self: center;
  text-align: center;
  color: var(--sf-color-text-secondary);
}

.board-panel {
  min-height: 0;
  padding: 1.2cqw;
  border: 1px solid var(--sf-color-border);
  border-radius: var(--sf-radius-lg);
  background-color: var(--sf-color-surface1);
}
.board-panel-title {
  display: flex;
  justify-content: space-between;
  font-family: var(--sf-font-display);
  font-size: 1.3cqw;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.board-panel-title-center {
  justify-content: center;
}

.board-players {
  grid-area: players;
  display: flex;
  flex-direction: column;
  gap: 0.8cqw;
  overflow: hidden;
}
.board-player-list {
  display: flex;
  flex-direction: column;
  gap: 0.6cqw;
  overflow: hidden;
}
.board-player-list.dense {
  /* From 8 players: two columns that share the panel height, so every name stays on the TV (no scrolling on a TV). */
  display: grid;
  flex: 1 1 0;
  min-height: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(var(--rows), minmax(0, 1fr));
}
.board-player-list.dense .board-player {
  min-height: 0;
  gap: 0.6cqw;
  padding: 0.3cqw 0.6cqw;
}
.board-player-list.dense .board-player-name {
  font-size: 1.5cqw;
}
.board-player-list.dense .board-player-status {
  display: none;
}
.board-player-list.dense :deep(.rounded-full) {
  width: 2.6cqw;
  height: 2.6cqw;
  font-size: 1.4cqw;
}
.board-player {
  display: flex;
  align-items: center;
  gap: 0.8cqw;
  padding: 0.6cqw 0.8cqw;
  border: 1px solid var(--sf-color-border);
  border-radius: var(--sf-radius-md);
  background-color: var(--sf-color-surface2);
}
.board-player-muted {
  opacity: 0.7;
}
.board-player-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-family: var(--sf-font-display);
  font-size: 1.6cqw;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.board-player-status {
  font-size: 1cqw;
}
.board-player-empty {
  justify-content: center;
  border-style: dashed;
  background: transparent;
  color: var(--sf-color-text-secondary);
}

.board-join {
  grid-area: join;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1cqw;
  min-width: 0;
  text-align: center;
}
.board-join-title {
  font-size: 3.6cqw;
  line-height: 1.05;
}
.board-join-hint {
  color: var(--sf-color-cyan);
  font-size: 1.4cqw;
}
.board-url {
  display: flex;
  align-items: center;
  gap: 0.8cqw;
  max-width: 100%;
  padding: 0.8cqw 1.4cqw;
  border: 2px solid var(--sf-color-cyan);
  border-radius: var(--sf-radius-md);
  background-color: var(--sf-color-surface1);
  font-family: var(--sf-font-display);
  font-size: 1.9cqw;
  font-weight: 700;
  overflow-wrap: anywhere;
}
.board-url-icon {
  width: 2cqw;
  height: 2cqw;
  flex-shrink: 0;
  color: var(--sf-color-cyan);
}
.board-code-label {
  color: var(--sf-color-text-secondary);
  font-size: 1.1cqw;
  letter-spacing: 0.4em;
  text-transform: uppercase;
}
.board-join :deep(.sf-code-xl) {
  font-size: 4.2cqw;
}

.board-qr {
  grid-area: qr;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1cqw;
  text-align: center;
}
.board-qr-code :deep(svg) {
  width: 15cqw;
  height: 15cqw;
}
.board-qr-hint {
  color: var(--sf-color-text-secondary);
  font-size: 1cqw;
}

.board-next {
  grid-area: next;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.board-next-label {
  color: var(--sf-color-text-secondary);
  font-size: 0.9cqw;
  letter-spacing: 0.2em;
  text-transform: uppercase;
}
.board-next-text {
  font-family: var(--sf-font-display);
  font-size: 1.5cqw;
  font-weight: 600;
}

.board-footer {
  grid-area: footer;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1.2cqw;
  padding-top: 0.8cqw;
  border-top: 1px solid var(--sf-color-border);
}
.board-footer-item {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.8cqw;
  line-height: 1.3;
}
.board-footer-icon {
  width: 2cqw;
  height: 2cqw;
  flex-shrink: 0;
}
.board-connection {
  position: absolute;
  top: 1cqw;
  right: 2cqw;
}
</style>
