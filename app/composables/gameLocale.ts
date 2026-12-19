const regions: Record<string, string> = { it: 'it-IT', en: 'en-GB', es: 'es-ES', fr: 'fr-FR', de: 'de-DE' }

export function useGameLocale() {
  const { locale } = useI18n()
  const region = computed(() => regions[locale.value] ?? 'it-IT')
  const formatter = computed(() => new Intl.NumberFormat(region.value, { maximumFractionDigits: 0, useGrouping: 'always' }))
  const names = computed(() => new Intl.DisplayNames(region.value, { type: 'language' }))
  function languageName(code: string) {
    try { return names.value.of(code) ?? code } catch { return code }
  }
  return { region, languageName, formatPoints: (value: number) => formatter.value.format(value) }
}
