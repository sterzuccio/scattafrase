<script setup lang="ts">
const { t } = useI18n()
const { formatPoints } = useGameLocale()
import { asRound, type EveningPlan } from '../../composables/eveningPlan'
import { Play, TriangleAlert } from '@lucide/vue'
import { BONUS_REGISTRY } from '#shared/game/bonuses'
import { DUPLICATE_RULES } from '#shared/game/classic'
import { type HostCatalog, type HostSettings } from '#shared/game/contract'
import { modeHasWheel } from '#shared/game/player'
import { MAX_PLANNED_ROUNDS } from '#shared/game/rules'
import { MAX_REVEAL_PRIZE, REVEAL_PRIZE_STEP } from '#shared/game/reveal'
import { parseAmount } from '../../composables/hostActions'
import { GAME_MODES } from '#shared/schemas/content'
import type { HostSend, SetupConfig } from '../../composables/hostActions'
import type { PoolFilter } from '#shared/content/catalog'
import { TIMED_PHRASE_OPTIONS } from '#shared/content/catalog'
import { audiencePayload, audienceSources, pairKey, selectedPairs, suggestionsFor, timedOptions } from '../../composables/audienceSetup'
import { useHostAvailability } from '../../composables/hostAvailability'
import { availabilityFetcher } from '../../composables/catalogAvailability'

/**
 * Round configuration (control plane): mode, phrase source
 * (language/difficulty from the content path), optional category tag and
 * planned rounds. The server picks the phrase at random with anti-repetition;
 * when the filters are exhausted the Host widens them or explicitly allows
 * repeats ("Anti-ripetizione"). The game rules of each mode live in the
 * engines. The configuration lives in `/host` (`v-model:config`), so
 * the next round starts from the previous choices.
 *
 * Wheel modes: wheel, active bonus types of the round (listed from
 * the bonus registry for the bonus sectors of the chosen wheel; default = the
 * wheel's default set; locked by the server from round start to round end)
 * and, in Hidden Used Letters, the reaction to a repeated letter.
 * Reveal Rounds: the fixed prize of the manche.
 * Flash, Flash Progressive, Timed: `HostTimeModeSetup` fields.
 */
const props = defineProps<{ catalog: HostCatalog; settings: HostSettings; ordinal: number; firstRound: boolean; hasActive: boolean; send: HostSend }>()
const config = defineModel<SetupConfig>('config', { required: true })

const automatic = ref(false)
const planPanel = ref<{ draft: EveningPlan; checks: string[] } | null>(null)
const usePlan = ref(false)
const repeatPlan = ref(false)
const runPlan = computed(() => props.firstRound && automatic.value && usePlan.value)
const rows = computed(() => planPanel.value?.draft.rows ?? [])
const lineup = computed(() => rows.value.map(row => t('modes.' + row.mode)).join(' → '))
const planError = ref('')
const invalid = computed(() => !rows.value.length || !!planPanel.value?.checks.some(Boolean))
watch([rows, runPlan], () => { repeatPlan.value = false; planError.value = '' }, { deep: true })
async function startSequence() {
  if (invalid.value || busy.value || !props.hasActive) return
  busy.value = true
  planError.value = ''
  try {
    const payload = { sequence: rows.value.map(row => asRound(row, repeatPlan.value)) }
    if (new TextEncoder().encode(JSON.stringify(payload)).length > 64000) throw Error()
    const result = await props.send('game:auto-start', payload, t('setup.started'))
    if (!result.ok && ['NO_PHRASES', 'PHRASES_EXHAUSTED'].includes(result.code)) {
      planError.value = t('setup.poolSmall')
    }
  } catch { planError.value = t('setup.revise') }
  finally { busy.value = false }
}
function loadRow(row: SetupConfig) {
  config.value = row
  exhausted.value = false
  timeModeError.value = prizeError.value = plannedError.value = ''
}
function startKey(e: KeyboardEvent) {
  if (!props.firstRound || !automatic.value || !e.altKey || e.key !== 'Enter' || e.repeat || e.isComposing || e.ctrlKey || e.metaKey) return
  if (document.querySelector('[role="dialog"]') || (e.target instanceof Element && e.target.closest('input:not([type=checkbox]), textarea, select, [contenteditable]'))) return
  e.preventDefault()
  void start(false)
}
onMounted(() => window.addEventListener('keydown',startKey))
onBeforeUnmount(() => window.removeEventListener('keydown',startKey))
const busy = ref(false)
const exhausted = ref(false)
const plannedError = ref('')
const widenHint = ref('')
const sourceSelect = ref<HTMLSelectElement | null>(null)

const audience = computed(() => config.value.audience ?? 'classic')
const allSources = computed(() => audienceSources(props.catalog, audience.value))
const source = computed(() => allSources.value.find((item) => pairKey(item) === config.value.sourceKey) ?? null)
const { languageName } = useGameLocale()
const extras = computed(() => config.value.additionalSources ?? [])
// The same language may appear with several difficulties: uniqueness is on the (language, difficulty) pair.
const choices = computed(() => props.catalog.sources.filter(s =>
  pairKey(s) !== config.value.sourceKey && !extras.value.some(item => pairKey(item) === pairKey(s))))
const selected = computed(() => props.catalog.sources.filter(s => pairKey(s) === config.value.sourceKey ||
  extras.value.some(item => pairKey(item) === pairKey(s))))
const tags = computed(() => {
  const first = props.catalog.sources.find(s => pairKey(s) === config.value.sourceKey)
  return first?.tags.filter(tag => selected.value.every(s => s.tags.includes(tag))) ?? []
})
function counts(item: HostCatalog['sources'][number]) {
  return config.value.tag ? item.countsByTag[config.value.tag] : item
}
const legacyAvailable = computed(() => audience.value !== 'classic' || !source.value ? null : selected.value.reduce((acc, s) => {
  const count = counts(s)
  acc.total += count?.total ?? 0
  acc.unusedInGame += count?.unusedInGame ?? 0
  return acc
}, { total: 0, unusedInGame: 0 }))
// Server-computed availability of the whole selection (audience, bands, categories, pairs).
const filter = computed<PoolFilter | null>(() => {
  const pairs = selectedPairs(config.value)
  if (!pairs.length || !allSources.value.length) return null
  return {
    audience: audience.value, sources: pairs,
    tags: config.value.tags?.length ? config.value.tags : config.value.tag ? [config.value.tag] : [],
    ageBand: config.value.ageBand ?? null
  }
})
const { availability: serverAvailability, state: availabilityState } = useHostAvailability(() => filter.value, availabilityFetcher)
const available = computed(() => serverAvailability.value
  ? { total: serverAvailability.value.eligible, unusedInGame: serverAvailability.value.unusedInGame }
  : legacyAvailable.value)
function addLanguage(event: Event) {
  const field = event.target as HTMLSelectElement
  const choice = choices.value.find(s => s.language + '/' + s.difficulty === field.value)
  field.value = ''
  if (choice) config.value.additionalSources = [...extras.value, { language: choice.language, difficulty: choice.difficulty }]
}
function removeLanguage(index: number) {
  config.value.additionalSources = extras.value.filter((_, i) => i !== index)
}
const referenceError = computed(() => {
  if (config.value.sourceKey && !source.value) return t('setup.lost')
  const pairs = selectedPairs(config.value)
  if (!pairs.length || new Set(pairs.map(pairKey)).size !== pairs.length || pairs.some(p => !allSources.value.some(s => pairKey(s) === pairKey(p)))) return t('setup.msgExtra')
  if (audience.value === 'classic' && config.value.tag && !tags.value.includes(config.value.tag)) return t('setup.commonTag')
  if (wheelMode.value && !wheel.value) return t('setup.pickWheel')
  if (wheelMode.value && activeBonuses.value.some(b => !wheel.value?.bonusTypes.includes(b))) return t('setup.wheelChanged')
  return ''
})
const required = computed(() => config.value.mode === 'timed' ? Number(config.value.timeModes.timedPhraseLimit) : 1)
const wheelMode = computed(() => modeHasWheel(config.value.mode))
const wheel = computed(() => props.catalog.wheels.find((item) => item.id === config.value.wheelId) ?? null)
const activeBonuses = computed(() => config.value.activeBonuses ?? wheel.value?.defaultActiveBonusTypes ?? [])
// Default to the catalog's default wheel; a different wheel starts from its own default bonus set.
watchEffect(() => {
  const first = props.catalog.wheels[0]
  if (!config.value.wheelId && first) config.value.wheelId = first.id
})
watch(
  () => [config.value, config.value.wheelId] as const,
  (next, previous) => {
    if (previous && next[0] === previous[0] && next[1] !== previous[1]) config.value.activeBonuses = null
  }, { flush: 'sync' }
)
const bonusName = (type: string): string => BONUS_REGISTRY.get(type) ? t('bonus.' + type) : type
const prizeError = ref('')
const timeModeError = ref('')
function toggleBonus(type: string, active: boolean): void {
  const current = new Set(activeBonuses.value)
  if (active) current.add(type)
  else current.delete(type)
  config.value.activeBonuses = (wheel.value?.bonusTypes ?? []).filter((item) => current.has(item))
}
// Default to the first phrase source once the catalog is known.
watchEffect(() => {
  const first = allSources.value.find(s => s.language === 'it' && s.difficulty === 'facile') ?? allSources.value[0]
  if (!config.value.sourceKey && first) config.value.sourceKey = `${first.language}/${first.difficulty}`
})

// Timed: server-computed 5/10/15/20 options and the explicit (never automatic) suggestions.
const timedChoices = computed(() => timedOptions(serverAvailability.value))
const limitNumber = computed(() => Number(config.value.timeModes.timedPhraseLimit))
const suggestions = computed(() => config.value.mode !== 'timed' ? [] : suggestionsFor(serverAvailability.value, {
  audience: audience.value,
  tagsSelected: config.value.tags?.length ?? (config.value.tag ? 1 : 0),
  difficultiesSelected: new Set(selectedPairs(config.value).map(p => p.difficulty)).size,
  difficultiesAvailable: new Set(allSources.value.map(s => s.difficulty)).size,
  languagesSelected: new Set(selectedPairs(config.value).map(p => p.language)).size,
  languagesAvailable: new Set(allSources.value.map(s => s.language)).size,
  required: Number.isFinite(limitNumber.value) && limitNumber.value > 0 ? limitNumber.value : 1
}))
const SUGGESTION_KEY = { 'reduce-duration': 'sugReduce', 'add-categories': 'sugCategories', 'widen-difficulties': 'sugDifficulties', 'add-languages': 'sugLanguages', 'review-history': 'sugHistory' } as const
function pickTimed(phrases: number): void { config.value.timeModes.timedPhraseLimit = String(phrases) }
// A single legacy category and the multi-category selection are alternatives.
watch(() => config.value.tag, tag => { if (tag) config.value.tags = undefined })
watch(
  () => [config.value.sourceKey, extras.value],
  () => {
    exhausted.value = false
  }
)
watch(
  () => [config.value.tag, config.value.tags, config.value.audience, config.value.ageBand, config.value.mode, required.value],
  () => (exhausted.value = false)
)

async function start(allowRepeat: boolean): Promise<void> {
  if (runPlan.value) return startSequence()
  const current = source.value
  if (!current || referenceError.value) return
  let plannedRounds: number | null = null
  if (props.firstRound && config.value.planned.trim() !== '') {
    plannedRounds = /^\d+$/.test(config.value.planned.trim()) ? Number(config.value.planned.trim()) : Number.NaN
    if (!(plannedRounds >= 1 && plannedRounds <= MAX_PLANNED_ROUNDS)) {
      plannedError.value = t('setup.plannedLimit', { n: MAX_PLANNED_ROUNDS })
      return
    }
  }
  let revealPrize: number | null = null
  if (config.value.mode === 'reveal_rounds') {
    revealPrize = parseAmount(config.value.revealPrize)
    if (revealPrize === null || revealPrize > MAX_REVEAL_PRIZE) {
      prizeError.value = t('setup.moneyLimit', { n: formatPoints(MAX_REVEAL_PRIZE) })
      return
    }
  }
  const timeMode = buildTimeModePayload(config.value.mode, config.value.timeModes, t, formatPoints)
  if (!timeMode.ok) {
    timeModeError.value = timeMode.error
    return
  }
  timeModeError.value = ''
  prizeError.value = ''
  plannedError.value = ''
  widenHint.value = ''
  if (!props.hasActive || busy.value) return
  busy.value = true
  const ack = await props.send(
    props.firstRound ? (automatic.value ? 'game:auto-start' : 'game:start') : 'round:start',
    {
      mode: config.value.mode,
      language: current.language,
      additionalSources: config.value.additionalSources,
      difficulty: current.difficulty,
      tag: config.value.tag === '' || config.value.tags?.length ? null : config.value.tag,
      ...audiencePayload({ audience: audience.value, ageBand: config.value.ageBand ?? null, tags: config.value.tags ?? [] }),
      allowRepeat,
      plannedRounds,
      ...(wheelMode.value && wheel.value
        ? { wheelId: wheel.value.id, activeBonusTypes: activeBonuses.value, duplicateRule: config.value.duplicateRule }
        : {}),
      ...(revealPrize !== null ? { revealPrize } : {}),
      ...timeMode.payload
    },
    props.firstRound ? t('setup.gameStarted') : t('setup.startedRound', { n: props.ordinal })
  )
  busy.value = false
  exhausted.value = !ack.ok && ack.code === 'PHRASES_EXHAUSTED'
}

/** "Allarga filtri": drop the category; without one, the Host picks another language or difficulty. */
function widen(): void {
  exhausted.value = false
  if (config.value.tag !== '' || config.value.tags?.length) {
    config.value.tag = ''
    config.value.tags = undefined
    widenHint.value = t('setup.allAgain')
  } else {
    widenHint.value = t('setup.changeSource')
    sourceSelect.value?.focus()
  }
}
</script>

<template>
  <section class="sf-surface flex flex-col gap-4 p-4" aria-labelledby="setup-title" data-testid="host-setup">
    <h3 id="setup-title" class="sf-display text-xl">{{ firstRound ? t('setup.configure') : t('setup.nextRound', { n: ordinal }) }}</h3>

    <div v-if="firstRound" class="grid gap-2 rounded-xl border border-sf-border bg-sf-surface-2 p-3">
      <label class="sf-touch-target flex items-center gap-3 font-semibold"><input v-model="automatic" type="checkbox" class="size-5" data-testid="setup-auto" /> {{ $t('setup.automatic') }}</label>
      <p v-if="automatic" class="text-sm">{{ $t('setup.autoHelp') }}</p>
    </div>
    <label v-if="firstRound && automatic" class="sf-touch-target flex items-center gap-3">
      <input v-model="usePlan" type="checkbox" class="size-5" data-testid="setup-sequence" />
      {{ $t('setup.sequence') }}
    </label>
    <HostEveningPlan ref="planPanel" :settings="settings" :catalog="catalog" :config="config" :ordinal="ordinal" :send="send" @apply="loadRow" />
    <p v-if="catalog.origin === 'none' || catalog.sources.length === 0" role="alert" class="flex items-start gap-2 rounded-[var(--sf-radius-sm)] border border-sf-warning p-3 text-sm text-sf-warning">
      <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      {{ $t('setup.noPhrases') }}
    </p>
    <template v-else>
      <p v-if="catalog.origin === 'examples'" class="text-sm text-sf-text-secondary">{{ $t('setup.sample') }}</p>

      <HostAudienceSetup v-model:config="config" :catalog="catalog" :availability="serverAvailability" :availability-state="availabilityState" />

      <div v-if="audience === 'classic'" class="flex flex-col gap-1">
        <label for="setup-source" class="text-sm font-medium">{{ $t('pool') }} {{ $t('setup.level') }}</label>
        <select id="setup-source" ref="sourceSelect" v-model="config.sourceKey" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="setup-source">
          <option v-for="item in catalog.sources" :disabled="extras.some(s => pairKey(s) === pairKey(item))" :key="`${item.language}/${item.difficulty}`" :value="`${item.language}/${item.difficulty}`">
            {{ item.language.toUpperCase() }} · {{ item.difficulty }} ({{ item.unusedInGame }} {{ $t('setup.newOf') }} {{ item.total }})
          </option>
        </select>
        <div v-for="(row, index) in extras" :key="pairKey(row)" class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sf-surface-2 px-3">
          <span>{{ languageName(row.language) }} · {{ row.difficulty }}</span>
          <UButton variant="ghost" :aria-label="t('setup.remove') + ' ' + languageName(row.language)" @click="removeLanguage(index)">{{ $t('setup.remove') }}</UButton>
        </div>
        <p v-if="!choices.length && !extras.length" class="text-sm">{{ $t('setup.moreHelp') }}</p>
        <select v-if="choices.length && extras.length < 15" data-testid="add-language" :aria-label="$t('more')" class="sf-touch-target rounded-lg border border-sf-border bg-sf-surface-2 px-3" @change="addLanguage">
          <option value="">+ {{ $t('more') }}</option>
          <option v-for="item in choices" :key="pairKey(item)" :value="item.language + '/' + item.difficulty">
            {{ languageName(item.language) }} · {{ item.difficulty }} ({{ item.unusedInGame }}/{{ item.total }})
          </option>
        </select>
        <div v-if="extras.length" class="grid gap-1 text-sm" data-testid="mixed-counts">
          <p v-for="s of selected" :key="pairKey(s)">{{ languageName(s.language) }} · {{ $t('count', counts(s)?.unusedInGame ?? 0) }} / {{ counts(s)?.total ?? 0 }}</p>
          <p>{{ $t('setup.weights') }}</p>
          <p v-if="selected.filter(s => counts(s)?.unusedInGame).length === 1" role="status">{{ $t('setup.oneLeft') }}</p>
          <p v-if="!tags.length">{{ $t('setup.noTags') }}</p>
        </div>
      </div>

      <div v-if="audience === 'classic'" class="flex flex-col gap-1">
        <label for="setup-tag" class="text-sm font-medium">{{ $t('setup.category') }}</label>
        <select id="setup-tag" v-model="config.tag" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="setup-tag">
          <option value="">{{ $t('setup.all') }}</option>
          <option v-if="config.tag && !tags.includes(config.tag)" :value="config.tag" disabled>{{ config.tag }} {{ $t('setup.incompatible') }}</option>
          <option v-for="item in tags" :key="item" :value="item">{{ item }}</option>
        </select>
      </div>

      <div class="flex flex-col gap-1">
        <label for="setup-mode" class="text-sm font-medium">{{ $t('setup.mode') }}</label>
        <select id="setup-mode" v-model="config.mode" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="setup-mode">
          <option v-for="item in GAME_MODES" :key="item" :value="item">{{ t('modes.' + item) }}</option>
        </select>
      </div>

      <div v-if="available" role="status" class="text-sm text-sf-text-secondary" data-testid="host-phrase-count">
        {{ $t('setup.filtered') }} <strong>{{ available.unusedInGame }} {{ $t('setup.of') }} {{ available.total }}</strong>.
        <p v-if="available.unusedInGame < required" class="text-sf-warning">
          <template v-if="config.mode === 'timed'">{{ $t('setup.needed') }} {{ required }}{{ $t('setup.reduce') }}</template>
          <template v-else>{{ $t('setup.changeFilters') }}</template>
          <template v-if="config.mode === 'timed' && available.total < required">
            {{ $t('setup.cap') }} {{ available.total }} {{ available.total === 1 ? t('setup.one') : t('setup.many') }}{{ $t('setup.evenRepeats') }}
          </template>
          <template v-else>{{ $t('setup.repeatInfo') }}</template>
          <UButton
            v-if="config.mode === 'timed' && available.unusedInGame > 0"
            class="sf-touch-target mt-2"
            variant="outline"
            data-testid="fit-timed-limit"
            :disabled="availabilityState === 'loading'"
            @click="config.timeModes.timedPhraseLimit = String(available.unusedInGame)"
          >
            {{ $t('setup.limit') }} {{ available.unusedInGame }}
          </UButton>
        </p>
      </div>

      <fieldset v-if="config.mode === 'timed' && serverAvailability" class="flex flex-col gap-2" data-testid="timed-options">
        <legend class="text-sm font-medium">{{ $t('setup.timedTitle') }}</legend>
        <div class="grid grid-cols-2 gap-2 min-[480px]:grid-cols-4">
          <button
            v-for="option in timedChoices"
            :key="option.phrases"
            type="button"
            class="sf-touch-target rounded-[var(--sf-radius-sm)] border px-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60"
            :class="limitNumber === option.phrases ? 'border-sf-gold bg-sf-surface-2' : 'border-sf-border bg-sf-surface-1'"
            :disabled="!option.enabled"
            :aria-pressed="limitNumber === option.phrases"
            :aria-describedby="option.enabled ? undefined : `timed-why-${option.phrases}`"
            :data-testid="`timed-option-${option.phrases}`"
            @click="pickTimed(option.phrases)"
          >{{ $t('setup.timedOption', { n: option.phrases }) }}</button>
        </div>
        <template v-for="option in timedChoices" :key="'why-' + option.phrases">
          <p v-if="!option.enabled" :id="`timed-why-${option.phrases}`" class="text-xs text-sf-warning" :data-testid="`timed-why-${option.phrases}`">{{ $t('setup.timedMissing', { n: option.phrases, missing: option.missing }) }}</p>
        </template>
        <div v-if="suggestions.length" class="text-xs text-sf-text-secondary" data-testid="timed-suggestions">
          <p class="font-medium">{{ $t('setup.sugTitle') }}</p>
          <ul class="list-disc pl-5">
            <li v-for="item in suggestions" :key="item">{{ t('setup.' + SUGGESTION_KEY[item]) }}</li>
          </ul>
          <p>{{ $t('setup.sugNote') }}</p>
        </div>
      </fieldset>

      <template v-if="wheelMode">
        <p v-if="catalog.wheels.length === 0" role="alert" class="text-sm text-sf-warning" data-testid="setup-no-wheel">
          {{ $t('setup.noWheel') }}
        </p>
        <div v-else class="flex flex-col gap-1">
          <label for="setup-wheel" class="text-sm font-medium">{{ $t('setup.wheel') }}</label>
          <select id="setup-wheel" v-model="config.wheelId" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="setup-wheel">
            <option v-for="item in catalog.wheels" :key="item.id" :value="item.id">{{ item.name }} ({{ item.sectors }} {{ $t('setup.sectors') }}</option>
          </select>
        </div>
        <fieldset v-if="wheel" class="flex flex-col gap-2" data-testid="setup-bonuses">
          <legend class="text-sm font-medium">{{ $t('setup.active') }}</legend>
          <p v-if="wheel.bonusTypes.length === 0" class="text-sm text-sf-text-secondary">{{ $t('setup.none') }}</p>
          <label
            v-for="type in wheel.bonusTypes"
            :key="type"
            class="sf-touch-target flex items-center gap-3 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-1 px-3"
            data-testid="setup-bonus"
            :data-type="type"
          >
            <input type="checkbox" class="h-5 w-5 accent-[var(--sf-color-gold)]" :checked="activeBonuses.includes(type)" @change="toggleBonus(type, ($event.target as HTMLInputElement).checked)" />
            <span class="flex-1">{{ bonusName(type) }}</span>
          </label>
          <p class="text-xs text-sf-text-secondary">{{ $t('setup.inactive') }}</p>
        </fieldset>
        <div v-if="config.mode === 'hidden_used_letters'" class="flex flex-col gap-1">
          <label for="setup-duplicate" class="text-sm font-medium">{{ $t('setup.used') }}</label>
          <select id="setup-duplicate" v-model="config.duplicateRule" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="setup-duplicate-rule">
            <option v-for="rule in DUPLICATE_RULES" :key="rule" :value="rule">{{ t('setup.' + rule) }}</option>
          </select>
        </div>
      </template>

      <div v-if="config.mode === 'reveal_rounds'" class="flex flex-col gap-1">
        <label for="setup-prize" class="text-sm font-medium">{{ $t('setup.prize') }}</label>
        <input
          id="setup-prize"
          v-model="config.revealPrize"
          inputmode="numeric"
          :step="REVEAL_PRIZE_STEP"
          class="sf-touch-target w-36 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3"
          data-testid="setup-reveal-prize"
          :aria-invalid="prizeError !== ''"
          aria-describedby="setup-prize-help"
        />
        <p id="setup-prize-help" class="text-sm" :class="prizeError ? 'text-sf-danger' : 'text-sf-text-secondary'">
          {{ prizeError || t('setup.prizeHelp') }}
        </p>
      </div>

      <HostTimeModeSetup v-model:setup="config.timeModes" :mode="config.mode" :error="timeModeError" />

      <div v-if="firstRound && !runPlan" class="flex flex-col gap-1">
        <label for="setup-planned" class="text-sm font-medium">{{ $t('setup.planned') }}</label>
        <input
          id="setup-planned"
          v-model="config.planned"
          inputmode="numeric"
          class="sf-touch-target w-28 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3"
          data-testid="setup-planned"
          :aria-invalid="plannedError !== ''"
          aria-describedby="setup-planned-error"
        />
        <p v-if="automatic && available && Number(config.planned || 1) * required > available.unusedInGame" class="text-sm text-sf-warning" role="status">{{ $t('setup.few') }}</p>
        <p id="setup-planned-error" class="text-sm text-sf-danger">{{ plannedError }}</p>
      </div>

      <div v-if="runPlan" class="grid gap-2 rounded-xl border border-sf-gold p-3 text-sm">
        <strong>{{ $t('setup.next') }} {{ rows.length }} {{ $t('setup.rounds') }}</strong>
        <p v-if="invalid" role="alert">{{ $t('setup.fix') }}</p>
        <p v-else>{{ lineup }}</p>
        <label class="sf-touch-target flex items-center gap-2"><input v-model="repeatPlan" type="checkbox" data-testid="plan-repeat" /> {{ $t('setup.between') }}</label>
        <p v-if="planError" role="alert">{{ planError }}</p>
      </div>
      <div v-if="exhausted && !runPlan" role="alert" class="flex flex-col gap-3 rounded-[var(--sf-radius-md)] border border-sf-warning p-3 text-sm" data-testid="phrases-exhausted">
        <p v-if="config.mode === 'timed'">{{ $t('setup.limitLow') }}</p>
        <p v-else>{{ $t('setup.exhausted') }}</p>
        <div class="grid grid-cols-2 gap-2">
          <UButton variant="outline" class="sf-touch-target justify-center" @click="widen">{{ $t('setup.broaden') }}</UButton>
          <UButton color="warning" class="sf-touch-target justify-center" :loading="busy" :disabled="!hasActive" data-testid="allow-repeat" @click="start(true)">{{ $t('setup.repeat') }}</UButton>
        </div>
      </div>

      <p v-if="widenHint" role="status" class="text-sm text-sf-text-secondary" data-testid="widen-hint">{{ widenHint }}</p>

      <p v-if="!hasActive" role="status" class="text-sm text-sf-warning">{{ firstRound ? t('setup.needPlayer') : t('setup.continuePlayer') }}</p>
      <p v-if="referenceError" role="alert" class="text-sf-warning">{{ referenceError }}
        <UButton v-if="wheelMode && wheel && config.activeBonuses" variant="outline" @click="config.activeBonuses = null">{{ $t('setup.reset') }}</UButton>
      </p>
      <UButton size="xl" block class="sf-touch-target sf-display text-lg" :loading="busy" :disabled="!hasActive || (runPlan ? invalid : !source || !!referenceError)" data-testid="setup-start" @click="start(false)">
        <Play class="h-5 w-5" aria-hidden="true" />
        {{ firstRound ? t('setup.begin') : t('setup.goRound', { n: ordinal }) }}
      </UButton>
    </template>
  </section>
</template>
