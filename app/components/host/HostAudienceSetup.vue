<script setup lang="ts">
import { Baby, Gift, Library, PencilRuler, TriangleAlert } from '@lucide/vue'
import type { AgeBand, PlayAudience, PoolAvailability } from '#shared/content/catalog'
import type { HostCatalog } from '#shared/game/contract'
import { categoryDisplayLabel } from '#shared/content/categories'
import type { SetupConfig } from '../../composables/hostActions'
import { AUDIENCE_ORDER, BAND_ORDER, audienceSources, changeAudience, contentLanguageMissing, pairKey, selectedPairs, unionTags, withPairs, type SourcePair } from '../../composables/audienceSetup'

/**
 * Initial audience choice of the Host setup: Classic, Junior, Family, Custom.
 * It owns the audience, reading band, language/difficulty matrix and categories
 * of the non-Classic audiences (Classic keeps the legacy source controls of
 * HostRoundSetup). Changing the audience never changes the UI language, never
 * translates content and never falls back to another audience: an empty
 * audience is explained, not substituted.
 */
const props = defineProps<{ catalog: HostCatalog; availability: PoolAvailability | null; availabilityState: 'idle' | 'loading' | 'ready' | 'error' }>()
const config = defineModel<SetupConfig>('config', { required: true })
const { t, te, locale } = useI18n()
const { languageName } = useGameLocale()

const audience = computed<PlayAudience>(() => config.value.audience ?? 'classic')
const ICONS = { classic: Library, junior: Baby, family: Gift, custom: PencilRuler } as const
const sources = computed(() => audienceSources(props.catalog, audience.value))
const pairs = computed(() => selectedPairs(config.value))
const chosen = computed(() => new Set(pairs.value.map(pairKey)))
const languages = computed(() => [...new Set(sources.value.map((s) => s.language))])
const difficulties = computed(() => [...new Set(sources.value.map((s) => s.difficulty))])
const tags = computed(() => unionTags(sources.value, pairs.value))
const selectedTags = computed(() => config.value.tags ?? [])
const withBand = computed(() => audience.value === 'junior' || audience.value === 'family')
// A Junior/Family/Custom audience without enabled phrases stays visible but cannot be picked: it is explained, never replaced.
const offered = (name: PlayAudience): boolean => name === 'classic' || props.catalog.audiences?.[name]?.available !== false
const empty = computed(() => audience.value !== 'classic' && sources.value.length === 0)
const notItalian = computed(() => contentLanguageMissing(audience.value, locale.value))

function pick(next: PlayAudience): void {
  if (next === audience.value) return
  const selection = changeAudience({ audience: audience.value, ageBand: config.value.ageBand ?? null, tags: selectedTags.value }, next)
  config.value.audience = next === 'classic' ? undefined : next
  config.value.ageBand = selection.ageBand
  config.value.tags = undefined
  config.value.tag = ''
  // Start from the first source of the new audience; the Host edits it right after. Never from another audience.
  const first = audienceSources(props.catalog, next).find((s) => next !== 'classic' || (s.language === 'it' && s.difficulty === 'facile')) ?? audienceSources(props.catalog, next)[0]
  withPairs(config.value, first ? [{ language: first.language, difficulty: first.difficulty }] : [])
}

/** False when refused (the last pair cannot be removed): the caller restores the checkbox. */
function toggleSource(pair: SourcePair, on: boolean): boolean {
  const next = on ? [...pairs.value, pair] : pairs.value.filter((p) => pairKey(p) !== pairKey(pair))
  if (next.length === 0) return false
  withPairs(config.value, next)
  // Categories that no selected source offers any more are dropped from the union, never silently replaced.
  const valid = new Set(unionTags(sources.value, next))
  const kept = selectedTags.value.filter((tag) => valid.has(tag))
  config.value.tags = kept.length ? kept : undefined
  return true
}
function onSourceChange(pair: SourcePair, input: HTMLInputElement): void {
  if (!toggleSource(pair, input.checked)) input.checked = true
}
function toggleTag(tag: string, on: boolean): void {
  const next = on ? [...selectedTags.value, tag] : selectedTags.value.filter((item) => item !== tag)
  config.value.tags = next.length ? next : undefined
  config.value.tag = ''
}
function setBand(value: string): void {
  config.value.ageBand = value === '' ? null : (value as AgeBand)
}
// Personal difficulty names have no translation: they are shown as written.
const levelLabel = (difficulty: string): string => (te('setup.diff_' + difficulty) ? t('setup.diff_' + difficulty) : difficulty)
const tagLabel = (tag: string): string => categoryDisplayLabel(tag, locale.value, audience.value === 'junior' || audience.value === 'family' ? 'junior' : 'classic')
const bandKey = (band: string) => 'setup.band_' + band.replace('-', '_')
const cardKey = (name: PlayAudience, part: '' | 'Desc') => `setup.aud_${name}${part}`
const tagStatus = computed(() => (selectedTags.value.length ? t('setup.selectedCount', selectedTags.value.length) : t('setup.catAll')))
const summary = computed(() => {
  const langs = [...new Set(pairs.value.map((p) => p.language))].map((l) => languageName(l)).join(', ')
  const levels = [...new Set(pairs.value.map((p) => p.difficulty))].map((d) => levelLabel(d)).join(', ')
  return t('setup.summaryLine', { audience: t(cardKey(audience.value, '')), languages: langs || '—', levels: levels || '—', categories: tagStatus.value })
})
const availableText = computed(() => {
  if (props.availabilityState === 'loading') return t('setup.availChecking')
  if (props.availabilityState === 'error') return t('setup.availError')
  if (!props.availability) return ''
  return t('setup.availUsable', props.availability.unusedInGame) + ' · ' + t('setup.availTotal', props.availability.eligible)
})
// The server refuses a start when a selected source has no phrase for these filters: say which, before the click.
const emptySources = computed(() => (props.availabilityState === 'ready' && props.availability ? props.availability.bySource.filter((s) => s.eligible === 0) : []))
const emptySourcesText = computed(() => emptySources.value.map((s) => (languages.value.length > 1 ? `${languageName(s.language)} · ` : '') + levelLabel(s.difficulty)).join(', '))
</script>

<template>
  <section class="flex flex-col gap-3" aria-labelledby="audience-title" data-testid="setup-audience">
    <div>
      <h4 id="audience-title" class="text-sm font-medium">{{ $t('setup.audTitle') }}</h4>
      <p class="text-xs text-sf-text-secondary">{{ $t('setup.audHelp') }}</p>
    </div>
    <div role="radiogroup" :aria-labelledby="'audience-title'" class="grid grid-cols-1 gap-2 min-[480px]:grid-cols-2" data-testid="audience-cards">
      <label
        v-for="name in AUDIENCE_ORDER"
        :key="name"
        class="sf-touch-target flex cursor-pointer items-start gap-3 rounded-[var(--sf-radius-md)] border bg-sf-surface-2 p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-sf-cyan"
        :class="[audience === name ? 'border-sf-gold' : 'border-sf-border', offered(name) ? '' : 'opacity-60']"
        :data-testid="`audience-${name}`"
      >
        <input type="radio" name="setup-audience" class="mt-1 size-5 shrink-0 accent-[var(--sf-color-gold)]" :value="name" :checked="audience === name" :disabled="!offered(name) && audience !== name" @change="pick(name)" />
        <span class="flex min-w-0 flex-col gap-1">
          <span class="flex items-center gap-2 font-semibold [overflow-wrap:anywhere]">
            <component :is="ICONS[name]" class="h-4 w-4 shrink-0" aria-hidden="true" />{{ t(cardKey(name, '')) }}
          </span>
          <span class="text-xs text-sf-text-secondary [overflow-wrap:anywhere]">{{ t(cardKey(name, 'Desc')) }}</span>
        </span>
      </label>
    </div>

    <p v-if="notItalian" role="note" class="flex items-start gap-2 rounded-[var(--sf-radius-sm)] border border-sf-border p-3 text-sm" data-testid="audience-italian-only">
      <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0 text-sf-warning" aria-hidden="true" />{{ $t('setup.italianOnly') }}
    </p>

    <p v-if="empty" role="alert" class="rounded-[var(--sf-radius-sm)] border border-sf-warning p-3 text-sm text-sf-warning" data-testid="audience-empty">
      {{ $t('setup.noSourcesAudience') }} {{ $t('setup.noFallback') }}
    </p>

    <template v-else-if="audience !== 'classic'">
      <div v-if="withBand" class="flex flex-col gap-1">
        <label for="setup-band" class="text-sm font-medium">{{ $t('setup.bandTitle') }}</label>
        <select id="setup-band" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" :value="config.ageBand ?? ''" data-testid="setup-band" @change="setBand(($event.target as HTMLSelectElement).value)">
          <option value="">{{ $t('setup.band_all') }}</option>
          <option v-for="band in BAND_ORDER" :key="band" :value="band">{{ t(bandKey(band)) }}</option>
        </select>
      </div>

      <fieldset class="flex flex-col gap-2" data-testid="setup-matrix">
        <legend class="text-sm font-medium">{{ $t('setup.langTitle') }} · {{ $t('setup.diffTitle') }}</legend>
        <div v-for="language in languages" :key="language" class="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-1 px-3 py-1">
          <span class="min-w-24 font-medium">{{ languageName(language) }}</span>
          <label v-for="difficulty in difficulties.filter((d) => sources.some((s) => s.language === language && s.difficulty === d))" :key="difficulty" class="sf-touch-target flex items-center gap-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-sf-cyan">
            <input type="checkbox" class="size-5 accent-[var(--sf-color-gold)]" :checked="chosen.has(`${language}/${difficulty}`)" :data-testid="`source-${language}-${difficulty}`" @change="onSourceChange({ language, difficulty }, $event.target as HTMLInputElement)" />
            {{ $te('setup.diff_' + difficulty) ? $t('setup.diff_' + difficulty) : difficulty }}
          </label>
        </div>
      </fieldset>

    </template>

    <component :is="audience === 'classic' ? 'details' : 'div'" v-if="!empty && tags.length" class="flex flex-col gap-1" data-testid="setup-categories-wrap">
      <summary v-if="audience === 'classic'" class="sf-touch-target cursor-pointer text-sm font-medium has-[:focus-visible]:outline-2">{{ $t('setup.catTitle') }} · {{ tagStatus }}</summary>
      <fieldset class="flex flex-col gap-1" data-testid="setup-categories">
        <legend v-if="audience !== 'classic'" class="text-sm font-medium">{{ $t('setup.catTitle') }} <span class="font-normal text-sf-text-secondary">· {{ tagStatus }}</span></legend>
        <p class="text-xs text-sf-text-secondary">{{ $t('setup.catHelp') }}</p>
        <div class="flex flex-wrap gap-x-4">
          <label v-for="tag in tags" :key="tag" class="sf-touch-target flex items-center gap-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-sf-cyan">
            <input type="checkbox" class="size-5 accent-[var(--sf-color-gold)]" :checked="selectedTags.includes(tag)" :data-testid="`tag-${tag}`" @change="toggleTag(tag, ($event.target as HTMLInputElement).checked)" />
            <span class="[overflow-wrap:anywhere]">{{ tagLabel(tag) }}</span>
          </label>
        </div>
      </fieldset>
    </component>

    <p v-if="availableText" role="status" aria-live="polite" class="text-sm text-sf-text-secondary" data-testid="audience-availability">{{ availableText }}</p>
    <p v-if="emptySources.length" role="status" class="text-sm text-sf-warning" data-testid="audience-empty-sources">{{ $t('setup.emptySources', { list: emptySourcesText }) }}</p>
    <p v-if="!empty" class="text-xs text-sf-text-secondary" data-testid="audience-summary"><strong>{{ $t('setup.summaryTitle') }}:</strong> {{ summary }}<template v-if="withBand && config.ageBand"> · {{ $t('setup.summaryBand', { band: t(bandKey(config.ageBand)) }) }}</template></p>
  </section>
</template>
