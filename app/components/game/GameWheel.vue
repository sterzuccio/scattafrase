<script setup lang="ts">
const { t, te } = useI18n()
import type { WheelSectorView, WheelView } from '#shared/game/contract'

/**
 * GameWheel: the only wrapper around `spin-wheel` (FRONTEND_COMPONENT_MAP).
 * Display only: the wheel is never interactive and never draws a result on
 * its own; it animates to the concrete sector the server persisted
 * (`spin.sectorIndex`, a new `spin.seq` starts one animation). Inactive and
 * consumed bonus sectors stay on the wheel, dimmed and marked. A screen
 * reader list mirrors every sector and its state; the result is also text.
 * Reduced motion: the wheel jumps to the sector without spinning.
 * `animateFromSeq`: a spin newer than this sequence is animated even when it
 * arrives together with the mount (the Board mounts the wheel for a spin).
 */
const props = withDefaults(
  defineProps<{ wheel: WheelView; spin: { seq: number; sectorIndex: number } | null; compact?: boolean; animateFromSeq?: number }>(),
  { compact: false, animateFromSeq: Number.POSITIVE_INFINITY }
)
const emit = defineEmits<{ rest: []; tick: [] }>()

const SPIN_MS = 4200
const container = ref<HTMLElement | null>(null)
const animating = ref(false)
const landed = ref<number | null>(null)
let instance: import('spin-wheel').Wheel | null = null
let lastSeq = -1
// Sequence shown at mount: a newer one arriving while spin-wheel loads is animated, not skipped.
const mountedSeq = props.spin?.seq ?? -1
const rim = ref<SVGElement | null>(null)
let frame = 0

// Read the animator's angle, never infer an outcome from the visible sectors.
function syncRim(): void {
  if (instance && rim.value) rim.value.style.transform = `rotate(${instance.rotation}deg)`
}
let boundary = -1
function followRim(): void {
  if (animating.value && instance) {
    const next = Math.floor(instance.rotation * props.wheel.sectors.length / 360)
    if (boundary !== next) emit('tick')
    boundary = next
  }
  syncRim()
  if (animating.value) frame = requestAnimationFrame(followRim)
}
function onRest(): void {
  cancelAnimationFrame(frame)
  syncRim()
  animating.value = false
  landed.value = lastSeq
  emit('rest')
}

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(`--wg-color-${name}`).trim() || '#11162A'
}

const MONEY_TONES = ['violet', 'cyan', 'success', 'gold', 'warning'] as const

const { formatPoints } = useGameLocale()
function sectorText(sector: WheelSectorView): string {
  if (sector.type === 'money' && sector.value !== null) return formatPoints(sector.value)
  if (sector.type === 'double') return sector.label
  if (te('bonus.' + sector.type)) return t('bonus.' + sector.type)
  if (['lose_turn', 'bankrupt_round', 'bankrupt_total', 'jackpot'].includes(sector.type)) return t('player.' + sector.type)
  return sector.label
}

function itemOf(sector: WheelSectorView, moneyIndex: number) {
  const dimmed = sector.state !== 'available'
  let background: string
  let label = token('background')
  switch (sector.kind) {
    case 'money':
      background = token(MONEY_TONES[moneyIndex % MONEY_TONES.length] as string)
      break
    case 'jackpot':
      background = token('gold')
      break
    case 'bankrupt_round':
      background = token('danger')
      break
    case 'bankrupt_total':
      background = token('background')
      label = token('danger')
      break
    case 'lose_turn':
      background = token('surface2')
      label = token('text-primary')
      break
    default:
      background = token(sector.bonus?.tone ?? 'cyan')
  }
  if (dimmed) {
    background = token('surface1')
    label = token('text-secondary')
  }
  const mark = sector.state === 'consumed' ? ' ✓' : sector.state === 'inactive' ? ' ✕' : ''
  return { label: `${sectorText(sector)}${mark}`.toUpperCase(), backgroundColor: background, labelColor: label }
}

const items = computed(() => {
  let money = 0
  return props.wheel.sectors.map((sector) => itemOf(sector, sector.kind === 'money' ? money++ : 0))
})

// The default renderer fits every label to the longest one. Size each
// independently in the wheel's 500-unit coordinate space instead.
const slices = computed(() => items.value.map(({ backgroundColor }) => ({ backgroundColor })))
const captions = computed(() => {
  const count = items.value.length
  const width = Math.min(90, 960 / count)
  return items.value.map(({ label, labelColor }, index) => {
    const horizontal = label.length <= 5 && count <= 32
    const length = Math.min(horizontal ? width : 88, label.length * (horizontal ? 14 : 11))
    const size = horizontal ? Math.min(31, 2.2 * length / label.length) : Math.min(21, 770 / count, 208 / label.length)
    return { label, labelColor, length, size, angle: (index + 0.5) * 360 / count, horizontal }
  })
})

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

function spinTo(index: number, animate: boolean): void {
  if (!instance || index < 0 || index >= props.wheel.sectors.length) return
  const duration = animate && !reducedMotion() ? SPIN_MS : 0
  animating.value = duration > 0
  instance.spinToItem(index, duration, true, duration > 0 ? 4 : 0, 1)
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(followRim)
}

onMounted(async () => {
  const { Wheel } = await import('spin-wheel')
  if (!container.value) return
  instance = new Wheel(container.value, {
    items: slices.value,
    onRest,
    isInteractive: false,
    pointerAngle: 0,
    borderColor: token('gold'),
    borderWidth: 6,
    lineColor: token('background'),
    lineWidth: 2
  })
  // Show the latest server result without replaying an old animation.
  if (props.spin) {
    lastSeq = props.spin.seq
    spinTo(props.spin.sectorIndex, props.spin.seq > props.animateFromSeq || props.spin.seq > mountedSeq)
  }
})

watch(slices, (next) => {
  if (instance) instance.items = next
})

watch(
  () => props.spin?.seq,
  (seq) => {
    // Before the wheel exists onMounted handles the latest spin.
    if (seq === undefined || !props.spin || !instance || seq <= lastSeq) return
    lastSeq = seq
    spinTo(props.spin.sectorIndex, true)
  }
)

onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  instance?.remove()
  instance = null
})

const STATE_TEXT = computed(() => ({ available: t('player.open'), inactive: t('player.inactive'), consumed: t('player.taken') }))
const result = computed(() => (props.spin && props.spin.seq === landed.value ? props.wheel.sectors[props.spin.sectorIndex] ?? null : null))
</script>

<template>
  <figure class="wg-wheel" :class="{ 'wg-wheel-compact': compact }" data-testid="game-wheel" :data-animating="animating" :data-spin-seq="spin?.seq ?? -1" :data-sector-index="spin?.sectorIndex ?? -1">
    <div class="wg-wheel-stage">
      <span class="wg-wheel-pointer" aria-hidden="true" />
      <div ref="container" class="wg-wheel-canvas" aria-hidden="true" />
      <svg ref="rim" class="wg-wheel-captions" viewBox="0 0 500 500" aria-hidden="true">
        <g v-for="(caption, i) in captions" :key="i" :transform="`rotate(${caption.angle} 250 250)`">
          <circle cx="250" cy="14" r="2.6" :fill="caption.labelColor" />
          <text x="250" y="58" text-anchor="middle" dominant-baseline="central" :fill="caption.labelColor"
            :transform="caption.horizontal ? undefined : 'rotate(-90 250 58)'"
            :font-size="caption.size" :textLength="caption.length" lengthAdjust="spacingAndGlyphs">{{ caption.label }}</text>
        </g>
      </svg>
    </div>
    <figcaption class="sr-only">
      {{ $t('player.wheel') }} {{ wheel.name }}.
      <span v-if="result">{{ $t('player.result') }} {{ sectorText(result) }}.</span>
    </figcaption>
    <ul class="sr-only" :aria-label="$t('player.sectors')">
      <li v-for="sector in wheel.sectors" :key="sector.index" data-testid="wheel-sector" :data-index="sector.index" :data-kind="sector.kind" :data-type="sector.type" :data-state="sector.state">
        {{ sectorText(sector) }} ({{ STATE_TEXT[sector.state] }})
      </li>
    </ul>
  </figure>
</template>

<style scoped>
.wg-wheel {
  display: flex;
  overflow: hidden;
  width: 100%;
  height: 100%;
  align-items: flex-start;
  position: relative;
  justify-content: center;
}
.wg-wheel::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(90deg, var(--wg-color-background), transparent 12% 88%, var(--wg-color-background));
}
.wg-wheel-stage {
  position: relative;
  /* Keep the label band above the bottom crop even on narrow screens. */
  margin-top: 6cqh;
  flex: 0 0 350cqh;
  width: 350cqh;
  aspect-ratio: 1;
  container-type: inline-size;
}
.wg-wheel-canvas {
  width: 100%;
  height: 100%;
  overflow: hidden;
}
/* The canvas is sized by spin-wheel in pixels: never let it overflow its box after a resize. */
.wg-wheel-canvas :deep(canvas) {
  max-width: 100%;
  max-height: 100%;
}
.wg-wheel-captions {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  font-family: var(--wg-font-display);
  font-weight: 700;
}
.wg-wheel-pointer {
  position: absolute;
  top: -1.6cqw;
  left: 50%;
  z-index: 1;
  width: 0;
  height: 0;
  border-right: 1.65cqw solid transparent;
  border-left: 1.65cqw solid transparent;
  border-top: 4.4cqw solid var(--wg-color-gold);
  transform: translateX(-50%);
  filter: drop-shadow(0 0 0.55cqw var(--wg-color-gold));
}
</style>
