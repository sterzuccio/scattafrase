<script setup lang="ts">
/** Initials avatar; the accent cycles through the canonical palette by position. */
const { region } = useGameLocale()
const props = withDefaults(defineProps<{ name: string; index: number; size?: 'md' | 'lg'; muted?: boolean }>(), { size: 'md', muted: false })
const TONES = ['border-wg-cyan text-wg-cyan', 'border-wg-gold text-wg-gold', 'border-wg-violet text-wg-violet', 'border-wg-danger text-wg-danger', 'border-wg-success text-wg-success']
const initials = computed(() => {
  const letters = Array.from(new Intl.Segmenter(region.value, { granularity: 'grapheme' }).segment(props.name.trim()), (part) => part.segment)
  return (letters[0] ?? '?').toLocaleUpperCase(region.value)
})
const tone = computed(() => (props.muted ? 'border-wg-border text-wg-text-secondary' : TONES[props.index % TONES.length]))
</script>

<template>
  <span
    aria-hidden="true"
    class="wg-display flex shrink-0 items-center justify-center rounded-full border-2 bg-wg-surface-2"
    :class="[tone, size === 'lg' ? 'h-[2.4em] w-[2.4em] text-[1.2em]' : 'h-10 w-10 text-lg']"
  >{{ initials }}</span>
</template>
