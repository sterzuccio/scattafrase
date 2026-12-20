<script setup lang="ts">
const { t } = useI18n()
import { BOARD_PHRASE_GRID, jokerTileNumbers, layoutPhrase, type MaskedPhrase, type PhraseTile } from '#shared/game/phrase'
import type { LetterTileState } from './GameLetterTile.vue'

/**
 * Phrase board: masked phrase on a fixed grid (at least 14 columns × 4 rows)
 * with decorative empty cells, words never split, rows centered. It only
 * renders what the server sent: hidden tiles have no letter at all.
 *
 * Sizing: the tiles fit both dimensions of the nearest `container-type: size`
 * ancestor (the parent slot must have a definite width and height).
 * Newly revealed tiles flash briefly (reduced motion: no animation).
 * `numbered` (Jolly selection): every hidden letter tile shows its
 * temporary number 1…N in reading order (display only, same numbering as the
 * server: `jokerTileNumbers`).
 */
const props = withDefaults(defineProps<{ phrase: MaskedPhrase; minColumns?: number; minRows?: number; numbered?: boolean }>(), {
  minColumns: BOARD_PHRASE_GRID.minColumns,
  minRows: BOARD_PHRASE_GRID.rows,
  numbered: false
})

const FLASH_MS = 1200
const GAP_RATIO = 0.1
const TILE_ASPECT = 0.78

type GridCell = { key: string; state: LetterTileState; char: string | null; tileId: number | null; number: number | null }

const layout = computed(() =>
  layoutPhrase(
    props.phrase.words.map((word) => word.length),
    { minColumns: props.minColumns, maxColumns: props.minColumns + (BOARD_PHRASE_GRID.maxColumns - BOARD_PHRASE_GRID.minColumns), maxRows: props.minRows }
  )
)
const rowCount = computed(() => Math.max(props.minRows, layout.value.rows.length))

/** Stable id per letter tile (reading order), used to detect newly revealed tiles. */
const tileIds = computed(() => {
  let next = 0
  return props.phrase.words.map((word) => word.map((tile) => (tile.kind === 'letter' ? next++ : -1)))
})

const flashing = ref(new Set<number>())
let flashTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => props.phrase,
  (next, previous) => {
    if (!previous) return
    const before = new Set<number>()
    previous.words.forEach((word, w) =>
      word.forEach((tile, t) => {
        if (tile.kind === 'letter' && tile.letter !== null) before.add(tileIdOf(previous, w, t))
      })
    )
    const fresh = new Set<number>()
    tileIds.value.forEach((ids, w) =>
      ids.forEach((id, t) => {
        const tile = next.words[w]?.[t]
        if (id >= 0 && tile?.kind === 'letter' && tile.letter !== null && !before.has(id)) fresh.add(id)
      })
    )
    if (fresh.size === 0) return
    flashing.value = fresh
    clearTimeout(flashTimer)
    flashTimer = setTimeout(() => (flashing.value = new Set()), FLASH_MS)
  }
)
onBeforeUnmount(() => clearTimeout(flashTimer))

function tileIdOf(phrase: MaskedPhrase, wordIndex: number, tileIndex: number): number {
  let id = 0
  for (let w = 0; w < phrase.words.length; w++) {
    const word = phrase.words[w] ?? []
    for (let t = 0; t < word.length; t++) {
      if (w === wordIndex && t === tileIndex) return id
      if (word[t]?.kind === 'letter') id++
    }
  }
  return -1
}

const numbers = computed(() => (props.numbered ? jokerTileNumbers(props.phrase) : null))

function cellOf(tile: PhraseTile, id: number, number: number | null): Pick<GridCell, 'state' | 'char' | 'tileId' | 'number'> {
  if (tile.kind === 'symbol') return { state: 'symbol', char: tile.char, tileId: null, number: null }
  if (tile.letter === null) return { state: 'hidden', char: null, tileId: id, number }
  return { state: flashing.value.has(id) ? 'flash' : 'revealed', char: tile.letter, tileId: id, number: null }
}

const grid = computed<GridCell[][]>(() => {
  const columns = layout.value.columns
  const rows: GridCell[][] = Array.from({ length: rowCount.value }, (_, r) =>
    Array.from({ length: columns }, (_, c) => ({ key: `${r}-${c}`, state: 'empty' as const, char: null, tileId: null, number: null }))
  )
  const top = Math.floor((rowCount.value - layout.value.rows.length) / 2)
  layout.value.rows.forEach((wordIndexes, r) => {
    const length = wordIndexes.reduce((sum, w) => sum + (props.phrase.words[w]?.length ?? 0), 0) + wordIndexes.length - 1
    let column = Math.floor((columns - length) / 2)
    const row = rows[top + r]
    if (!row) return
    wordIndexes.forEach((w) => {
      const word = props.phrase.words[w] ?? []
      word.forEach((tile, t) => {
        const target = row[column]
        if (target) Object.assign(target, cellOf(tile, tileIds.value[w]?.[t] ?? -1, numbers.value?.[w]?.[t] ?? null))
        column++
      })
      column++
    })
  })
  return rows
})

/** Tile width that fits both the container width and height (gaps are GAP_RATIO of a tile). */
const sizing = computed(() => {
  const columns = layout.value.columns
  const rows = rowCount.value
  const divX = columns + GAP_RATIO * (columns - 1)
  const divY = rows / TILE_ASPECT + GAP_RATIO * (rows - 1)
  return { '--cols': String(columns), '--div-x': String(divX), '--div-y': String(divY) }
})

const spoken = computed(() => {
  const words = props.phrase.words.length
  return t('player.phrase', {
    words, unit: words === 1 ? t('player.one') : t('player.many'),
    shown: props.phrase.revealedCount, total: props.phrase.letterCount
  })
})
</script>

<template>
  <div class="sf-phrase" :style="sizing" data-testid="phrase-board" :data-letters="phrase.letterCount" :data-revealed="phrase.revealedCount">
    <p class="sr-only">{{ spoken }}</p>
    <div class="sf-phrase-grid" aria-hidden="true">
      <div v-for="(row, r) in grid" :key="r" class="sf-phrase-row">
        <GameLetterTile v-for="cell in row" :key="cell.key" :style="cell.state === 'flash' ? { '--wave': Math.min(7, [...flashing].indexOf(cell.tileId ?? -1)) + '' } : undefined" :state="cell.state" :char="cell.char" :number="cell.number" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.sf-phrase {
  --tile-w: min(calc(100cqw / var(--div-x)), calc(100cqh / var(--div-y)));
  display: flex;
  width: 100%;
  height: 100%;
  align-items: center;
  justify-content: center;
}
.sf-phrase-grid {
  display: flex;
  flex-direction: column;
  gap: calc(var(--tile-w) * 0.1);
}
.sf-phrase-row {
  display: flex;
  gap: calc(var(--tile-w) * 0.1);
}
</style>
