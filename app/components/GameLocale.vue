<script setup lang="ts">
const { locale, setLocale } = useI18n()
const languages = { it: 'Italiano', en: 'English', fr: 'Français', es: 'Español', de: 'Deutsch' } as const
const key = 'sf.interface.v1'
function change(value: string) {
  if (!Object.hasOwn(languages, value)) return
  void setLocale(value as keyof typeof languages)
  try { localStorage.setItem(key, value) } catch { /* private browser */ }
}
onMounted(() => {
  try {
    const saved = localStorage.getItem(key)
    if (saved && saved !== locale.value) change(saved)
  } catch { /* Italian fallback */ }
})
</script>
<template>
  <label class="inline-flex max-w-full items-center gap-2 text-sm text-sf-text-secondary">
    <span>{{ $t('ui') }}</span>
    <select :value="locale" data-testid="ui-locale" class="sf-touch-target rounded-lg border border-sf-border bg-sf-surface-2 px-2 text-sf-text-primary" @change="change(($event.target as HTMLSelectElement).value)">
      <option v-for="(label, code) in languages" :key="code" :value="code" :lang="code">{{ label }}</option>
    </select>
  </label>
</template>
