const regions: Record<string, string> = { it: 'it-IT', en: 'en-GB', es: 'es-ES', fr: 'fr-FR', de: 'de-DE' }

export function useGameLocale() {
  const { locale } = useI18n()
  const region = computed(() => regions[locale.value] ?? 'it-IT')
  const formatter = computed(() => new Intl.NumberFormat(region.value, { maximumFractionDigits: 0, useGrouping: 'always' }))
  const names = computed(() => new Intl.DisplayNames(region.value, { type: 'language' }))
  // Engines disagree on the casing of Intl.DisplayNames (WebKit capitalises Italian "Italiano", Chromium returns "italiano").
  // The casing is fixed per interface language: lower case in Italian, French and Spanish, capitalised in English and German.
  function languageName(code: string) {
    try {
      const name = names.value.of(code) ?? code
      const lower = ['it', 'fr', 'es'].includes(locale.value)
      return lower ? name.toLocaleLowerCase(region.value) : name.charAt(0).toLocaleUpperCase(region.value) + name.slice(1)
    } catch { return code }
  }
  return { region, languageName, formatPoints: (value: number) => formatter.value.format(value) }
}
