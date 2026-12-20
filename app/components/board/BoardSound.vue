<script setup lang="ts">
import { Volume2, VolumeX } from '@lucide/vue'
import type { BoardCue } from '../../composables/boardCues'

// Original short motifs. Frequencies, note spacing and release in seconds.
const tones: Record<BoardCue, [number[], number, number]> = {
  opening: [[294, 440, 554], .085, .23],
  tick: [[890], 0, .029],
  land: [[392, 523], .065, .16],
  bonus: [[587, 740, 880, 1175], .06, .23],
  shield: [[330, 659, 494], .07, .19],
  bankrupt: [[247, 185, 123], .12, .32],
  wipeout: [[247, 175, 117, 82], .14, .42],
  miss: [[311, 233], .095, .19],
  letter: [[784, 988], .045, .12],
  buzz: [[523, 784], .05, .2],
  clock: [[660], 0, .08],
  win: [[392, 494, 587, 988, 784], .095, .35],
  final: [[294, 440, 587, 740, 659, 880, 1175], .115, .45],
  end: [[440, 330, 294], .09, .25]
}
const key = 'sf.board.volume'
const volume = ref(45)
const enabled = ref(false)
const blocked = ref(false)
const pending = ref(false)
let context: AudioContext | undefined
let output: GainNode | undefined
let lastTick = -Infinity

function silence() {
  output?.disconnect()
  output = undefined
}
function mute() {
  enabled.value = false
  silence()
}
function play(cue: BoardCue) {
  const ctx = context
  if (!enabled.value || !ctx || document.hidden || !volume.value) return
  if (ctx.state !== 'running') return mute()
  try {
    const now = ctx.currentTime
    if (cue === 'tick' && now - lastTick < .055) return
    if (cue === 'tick') lastTick = now
    if (cue !== 'tick' && cue !== 'clock') silence()
    if (!output) {
      output = ctx.createGain()
      output.gain.value = volume.value / 100
      output.connect(ctx.destination)
    }
    const [notes, spacing, length] = tones[cue]
    for (const [i, hz] of notes.entries()) {
      const t = now + i * spacing
      const oscillator = ctx.createOscillator()
      const envelope = ctx.createGain()
      oscillator.type = hz < 320 || cue === 'tick' ? 'triangle' : 'sine'
      oscillator.frequency.value = hz
      envelope.gain.setValueAtTime(0, t)
      envelope.gain.linearRampToValueAtTime(cue === 'tick' ? .09 : .21, t + .005)
      envelope.gain.exponentialRampToValueAtTime(.0001, t + length)
      oscillator.connect(envelope).connect(output)
      oscillator.start(t)
      oscillator.stop(t + length)
    }
  } catch {
    mute()
    blocked.value = true
  }
}
async function toggle() {
  if (enabled.value) return mute()
  if (pending.value) return
  blocked.value = false
  pending.value = true
  try {
    context ??= new AudioContext()
    const ctx = context
    await ctx.resume()
    if (ctx !== context) return
    if (ctx.state !== 'running') throw new Error()
    enabled.value = true
    play('land')
  } catch {
    blocked.value = true
  } finally {
    pending.value = false
  }
}
function hide() {
  if (document.hidden) silence()
}
onMounted(() => {
  document.addEventListener('visibilitychange', hide)
  try {
    const stored = localStorage.getItem(key)
    if (stored && /^([0-9]{1,2}|100)$/.test(stored)) volume.value = Number(stored)
  } catch { /* Local storage is optional. */ }
})
watch(volume, level => {
  if (output) output.gain.value = level / 100
  try { localStorage.setItem(key, String(level)) } catch { /* Session only. */ }
})
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', hide)
  mute()
  void context?.close().catch(() => {})
  context = undefined
})
defineExpose({ play, silence })
</script>

<template>
  <div class="sound" @keydown.esc="($event.target as HTMLElement).blur()">
    <button type="button" data-testid="board-audio" :aria-pressed="enabled" :disabled="pending"
      :aria-label="$t(enabled ? 'boardView.mute' : 'boardView.unmute')" @click="toggle">
      <component :is="enabled && volume ? Volume2 : VolumeX" aria-hidden="true" />
    </button>
    <label>{{ $t('boardView.volume') }} {{ volume }}%
      <input v-model.number="volume" type="range" min="0" max="100" :aria-label="$t('boardView.effects')">
    </label>
    <span v-if="blocked" role="status">{{ $t('boardView.unavailable') }}</span>
  </div>
</template>

<style scoped>
.sound { position: fixed; top: .7rem; left: .55rem; z-index: 20; display: flex; align-items: center; border-radius: 1.5rem; background: var(--sf-color-surface2); }
button { width: 44px; height: 44px; display: grid; place-items: center; border-radius: 50%; }
button[aria-pressed=true] { color: var(--sf-color-cyan); }
label, span { display: none; padding: 0 .85rem; font-size: .9rem; }
.sound:hover label, .sound:has(:focus-visible) label, .sound:hover span, .sound:focus-within span { display: grid; }
input { accent-color: var(--sf-color-cyan); height: 24px; }
</style>
