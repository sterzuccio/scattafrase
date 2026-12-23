<script setup lang="ts">
const { formatPoints } = useGameLocale()
import type { FinalResult } from '#shared/lobby/contract'

defineProps<{ result: FinalResult }>()
</script>

<template>
  <section class="finale" :class="{ tv: result.view === 'board', crowded: result.standings.length > 9 }" data-testid="final-result" aria-labelledby="final-title">
    <h2 id="final-title" class="sf-display text-center">{{ $t('player.final') }}</h2>
    <ol v-if="result.standings.length" :class="{ many: result.standings.length > 9, podium: result.standings[2]?.rank === 3 && result.standings[1]?.rank === 2 && result.standings[3]?.rank !== 3 }">
      <li v-for="row in result.standings" :key="row.username" :data-rank="row.rank">
        <strong>{{ $t('player.rank', { rank: row.rank }) }}</strong>
        <span>{{ row.username }}{{ result.myName === row.username ? ' ' + $t('player.you') : '' }}</span>
        <b>{{ formatPoints(row.score) }} €</b>
      </li>
    </ol>
    <p v-else>{{ $t('player.empty') }}</p>
    <template v-if="result.eliminated.length">
      <h3 class="text-sf-text-secondary">{{ $t('player.out') }}</h3>
      <ul>
        <li v-for="row in result.eliminated" :key="row.username">
          <span>{{ row.username }}</span><b>{{ formatPoints(row.score) }} €</b>
        </li>
      </ul>
    </template>
    <div class="flex flex-wrap justify-center gap-3"><slot /></div>
  </section>
</template>

<style scoped>
.finale { width: 100%; display: grid; gap: 1em; padding: 1em 0; }
.tv { max-width: 76vw; font-size: clamp(18px, 2.9vh, 60px); padding: .3em 0; gap: .55em; }
h2 { font-size: 1.65em; }
li { display: flex; align-items: center; gap: .6em; border-radius: .55em; background: var(--sf-color-surface2); padding: .42em .6em; margin-top: .25em; }
span { flex: 1; overflow-wrap: anywhere; }
b { font-variant-numeric: tabular-nums; white-space: nowrap; }
[data-rank="1"] { --medal: #ffda72; }
[data-rank="2"] { --medal: #d3e6fb; }
[data-rank="3"] { --medal: #ffb08a; }
[data-rank] { border-inline-start: .22em solid var(--medal, transparent); }
strong { color: var(--medal, inherit); }
[data-rank="1"] { background: linear-gradient(105deg, #594117, var(--sf-color-surface2)); color: var(--medal); }
@media (min-width: 900px) {
  .tv .podium { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .35em; }
  .podium li { grid-column: 1 / -1; margin: 0; }
  .podium li:nth-child(-n+3) { grid-row: 1; flex-direction: column; align-self: end; text-align: center; }
  .podium li:nth-child(-n+3) span { width: 100%; }
  .podium li:nth-child(1) { grid-column: 2; min-height: 9em; }
  .podium li:nth-child(2) { grid-column: 1; min-height: 7.5em; }
  .podium li:nth-child(3) { grid-column: 3; min-height: 6em; }
  .podium li:nth-child(-n+3) { gap: .28em; }
  .podium li:nth-child(n+4) { padding-block: .25em; }
  .podium strong { font-size: 1.4em; }
}
/* Board with many players: ranks 4+ in two columns, so the whole ranking fits the screen. */
@media (min-width: 900px) {
  .tv.crowded { font-size: clamp(16px, 2.35vh, 50px); }
  .tv .many:not(.podium) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: .6em; }
  .tv .many.podium { grid-template-columns: repeat(6, minmax(0, 1fr)); }
  .tv .many.podium li:nth-child(1) { grid-column: 3 / span 2; }
  .tv .many.podium li:nth-child(2) { grid-column: 1 / span 2; }
  .tv .many.podium li:nth-child(3) { grid-column: 5 / span 2; }
  .tv .many.podium li:nth-child(n+4) { grid-column: span 3; }
}
@media (prefers-reduced-motion: no-preference) {
  [data-rank="1"], [data-rank="2"], [data-rank="3"] { animation: podium .5s ease-out; }
  [data-rank="1"] { animation-delay: .2s; }
  [data-rank="2"] { animation-delay: .1s; }
}
@keyframes podium { from { transform: translateY(.5em); } to { transform: translateY(0); } }
</style>
