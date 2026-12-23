<script setup lang="ts">
import { Plus, RotateCcw, Search, Trash2, TriangleAlert, X } from '@lucide/vue'
import { EDITOR_LIMITS, type EditorContentView, type EditorMutationResponse, type EditorPhrase, type FieldIssue } from '#shared/content/editor'
import { AGE_BANDS, audienceAcceptsLanguage, type AgeBand, type Audience, type PersonalClassification } from '#shared/content/catalog'
import { categoryDisplayLabel } from '#shared/content/categories'
import { normalizeSpecial } from '#shared/game/languages'
import { letterIndexes, normalizePhraseText, phraseFitsBoard } from '#shared/game/phrase'
import { exactIssue, issueFor, plural, splitTags, type EditorResult } from '../../composables/contentEditor'

const { t, locale } = useI18n()
const { editorError, detail } = useEditorMessages()
const { languageName } = useGameLocale()

/**
 * Phrase and hint editor. Lists every phrase of the editable files
 * (disabled ones and what the game would skip included), with create, edit
 * (also moving to another language/difficulty) and confirmed delete. The
 * server validates and generates ids; this form only gives early hints.
 */
const props = defineProps<{
  content: EditorContentView
  run: (operation: string, body: unknown, success: string) => Promise<EditorResult<EditorMutationResponse>>
}>()

type HintRow = { id: string | null; text: string; enabled: boolean }
type Form = {
  id: string | null
  sourceKey: string | null
  sourceRevision: string | null
  language: string
  difficulty: string
  text: string
  tags: string
  hints: HintRow[]
  enabled: boolean
  notes: string
  /** Official and customized records keep their catalog classification (read-only); only personal records are classified here. */
  official: boolean
  origin: EditorPhrase['origin']
  classification: PersonalClassification
  classified: boolean
}

const PAGE = 50
const filterKey = ref('')
const query = ref('')
const originFilter = ref('')
const audienceFilter = ref('')
const bandFilter = ref('')
const statusFilter = ref('')
const tagFilter = ref('')
const shown = ref(PAGE)
const restoreTarget = ref<EditorPhrase | null>(null)
const form = ref<Form | null>(null)
const formIssues = ref<FieldIssue[]>([])
const formError = ref('')
const saving = ref(false)
const deleteTarget = ref<{ phrase: EditorPhrase; key: string; revision: string } | null>(null)

const files = computed(() => props.content.phrases.files)
const languages = computed(() => [...new Set(files.value.map((file) => file.language))])
const difficulties = computed(() => [...new Set(files.value.map((file) => file.difficulty))])
const ORIGIN_RANK = { personal: 0, modified: 1, official: 2 } as const
const matching = computed(() => {
  const needle = normalizePhraseText(query.value)
  return files.value
    .filter((file) => filterKey.value === '' || file.key === filterKey.value)
    .flatMap((file) => file.phrases.map((phrase) => ({ file, phrase })))
    .filter(({ phrase }) => {
      if (originFilter.value && phrase.origin !== originFilter.value) return false
      if (audienceFilter.value === 'family' ? !phrase.familyEligible || phrase.audience !== 'junior' : audienceFilter.value && phrase.audience !== audienceFilter.value) return false
      if (bandFilter.value && phrase.ageBand !== bandFilter.value) return false
      if (tagFilter.value && !phrase.tags.includes(tagFilter.value)) return false
      if (statusFilter.value === 'update' && !phrase.updateAvailable) return false
      if (statusFilter.value === 'retired' && !phrase.retiredOfficial) return false
      if (statusFilter.value === 'unplayable' && phrase.playable) return false
      if (statusFilter.value === 'disabled' && phrase.enabled) return false
      return needle === '' || normalizePhraseText(phrase.text).includes(needle) || phrase.tags.some((tag) => normalizePhraseText(tag).includes(needle)) || phrase.id.includes(query.value.trim())
    })
    // Own content first: it is what the editor is mostly used for, and 7,000+ official records stay one page at a time.
    .sort((a, b) => ORIGIN_RANK[a.phrase.origin] - ORIGIN_RANK[b.phrase.origin])
})
const rows = computed(() => matching.value.slice(0, shown.value))
watch([filterKey, query, originFilter, audienceFilter, bandFilter, statusFilter, tagFilter], () => { shown.value = PAGE })
const allTags = computed(() => [...new Set(files.value.flatMap((file) => file.phrases.flatMap((phrase) => phrase.tags)))].sort((x, y) => x.localeCompare(y)))
const tagLabel = (tag: string) => categoryDisplayLabel(tag, locale.value, audienceFilter.value === 'junior' || audienceFilter.value === 'family' ? 'junior' : 'classic')
const audienceLabel = (phrase: EditorPhrase) => phrase.audience === 'junior' ? (phrase.familyEligible ? t('editor.aud_family') : t('editor.aud_junior')) + (phrase.ageBand ? ' ' + phrase.ageBand.replace('-', '–') : '') : t('editor.aud_classic')
const total = computed(() => files.value.reduce((sum, file) => sum + file.phrases.length, 0))

const fit = computed(() => {
  const text = form.value?.text ?? ''
  if (text.trim() === '') return null
  if (letterIndexes(normalizePhraseText(text)).length === 0) return t('editor.needLetter')
  return phraseFitsBoard(normalizeSpecial(text, form.value?.language.trim())) ? null : t('editor.tooLong')
})

const formOpen = computed({
  get: () => form.value !== null,
  set: (open: boolean) => {
    if (!open) form.value = null
  }
})
const deleteOpen = computed({
  get: () => deleteTarget.value !== null,
  set: (open: boolean) => {
    if (!open) deleteTarget.value = null
  }
})

function openCreate(): void {
  const first = files.value.find((file) => file.key === filterKey.value) ?? files.value[0]
  form.value = { id: null, sourceKey: null, sourceRevision: null, language: first?.language ?? 'it', difficulty: first?.difficulty ?? 'facile', text: '', tags: '', hints: [], enabled: true, notes: '', official: false, origin: 'personal', classification: { audience: 'classic', ageBand: null, familyEligible: false }, classified: true }
  formIssues.value = []
  formError.value = ''
}

function openEdit(key: string, revision: string, phrase: EditorPhrase): void {
  const file = files.value.find((item) => item.key === key)
  form.value = {
    id: phrase.id,
    sourceKey: key,
    sourceRevision: revision,
    language: file?.language ?? '',
    difficulty: file?.difficulty ?? '',
    text: phrase.text,
    tags: phrase.tags.join(', '),
    hints: phrase.hints.map((hint) => ({ ...hint })),
    enabled: phrase.enabled,
    notes: phrase.notes ?? '',
    official: phrase.origin !== 'personal',
    origin: phrase.origin,
    classification: phrase.classification ?? { audience: phrase.audience, ageBand: phrase.ageBand, familyEligible: phrase.familyEligible },
    // A legacy personal record stays unclassified (Classic) until the user explicitly classifies it.
    classified: phrase.classification !== null
  }
  formIssues.value = []
  formError.value = ''
}

const revisionOf = (key: string): string | null => files.value.find((file) => file.key === key)?.revision ?? null
const issue = (path: string) => issueFor(formIssues.value, path)

async function save(): Promise<void> {
  const current = form.value
  if (!current || saving.value) return
  const language = current.language.trim()
  const difficulty = current.difficulty.trim()
  const key = `${language}/${difficulty}`
  const classification = !current.official && current.classified ? { classification: normalizeClassification(current.classification) } : {}
  const phrase = { text: current.text, tags: splitTags(current.tags), hints: current.hints.map((hint) => ({ id: hint.id, text: hint.text, enabled: hint.enabled })), enabled: current.enabled, notes: current.notes.trim() === '' ? null : current.notes }
  saving.value = true
  const result =
    current.id === null
      ? await props.run('phrases/create', { language, difficulty, revision: revisionOf(key), phrase, ...classification }, t('editor.phraseCreated'))
      : await props.run(
          'phrases/update',
          { id: current.id, revision: current.sourceRevision, language, difficulty, targetRevision: key === current.sourceKey ? null : revisionOf(key), phrase, ...classification },
          t('editor.phraseSaved')
        )
  saving.value = false
  if (result.ok) {
    form.value = null
    return
  }
  formIssues.value = result.issues.map(issue => ({ ...issue, message: detail(issue.message) }))
  formError.value = editorError(result)
}

async function confirmDelete(): Promise<void> {
  const target = deleteTarget.value
  if (!target) return
  deleteTarget.value = null
  await props.run('phrases/delete', { id: target.phrase.id, revision: target.revision, confirm: true }, t('editor.phraseDeleted', { id: target.phrase.id }))
}

/** Band and Family only exist for Junior content: never send them for Classic. */
function normalizeClassification(value: PersonalClassification): PersonalClassification {
  return value.audience === 'junior' ? { audience: 'junior', ageBand: value.ageBand, familyEligible: value.familyEligible } : { audience: 'classic', ageBand: null, familyEligible: false }
}
function setClassAudience(value: string): void {
  if (!form.value) return
  form.value.classified = true
  form.value.classification = value === 'junior' ? { audience: 'junior', ageBand: form.value.classification.ageBand ?? '9-11', familyEligible: form.value.classification.familyEligible } : { audience: 'classic', ageBand: null, familyEligible: false }
}
function setClassBand(value: string): void {
  if (!form.value) return
  form.value.classified = true
  form.value.classification = { ...form.value.classification, audience: 'junior', ageBand: value as AgeBand }
}
function setFamily(value: boolean): void {
  if (!form.value) return
  form.value.classified = true
  form.value.classification = { ...form.value.classification, familyEligible: value }
}
async function confirmRestore(): Promise<void> {
  const target = restoreTarget.value
  restoreTarget.value = null
  if (target) await props.run('phrases/restore-official', { id: target.id, revision: props.content.revision, confirm: true }, t('editor.restoredOne', { id: target.id }))
}
async function keepPersonal(phrase: EditorPhrase): Promise<void> {
  await props.run('phrases/keep-personal', { id: phrase.id, revision: props.content.revision }, t('editor.keptPersonal', { id: phrase.id }))
}
const restoreOpen = computed({ get: () => restoreTarget.value !== null, set: (open: boolean) => { if (!open) restoreTarget.value = null } })
const CLASS_AUDIENCES: Audience[] = ['classic', 'junior']
/** Junior (and Family) content exists only in the Junior languages of this edition (`AUDIENCE_CONTENT_LANGUAGES`): same rule as the server. */
const juniorLanguage = computed(() => form.value !== null && audienceAcceptsLanguage('junior', form.value.language))
function addHint(): void {
  form.value?.hints.push({ id: null, text: '', enabled: true })
}
</script>

<template>
  <section class="flex flex-col gap-4" aria-labelledby="content-phrases-title" data-testid="content-phrases">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="content-phrases-title" class="sf-display text-2xl">{{ $t('editor.phrases') }} <span class="text-base text-sf-text-secondary">({{ total }})</span></h2>
      <UButton class="sf-touch-target" data-testid="phrase-new" @click="openCreate"><Plus class="h-4 w-4" aria-hidden="true" />{{ $t('editor.newPhrase') }}</UButton>
    </div>

    <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <div class="flex min-w-0 flex-col gap-1">
        <label for="phrase-filter" class="text-sm font-medium">{{ $t('editor.filter') }}</label>
        <select id="phrase-filter" v-model="filterKey" class="sf-touch-target w-full min-w-0 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="phrase-filter">
          <option value="">{{ $t('editor.all') }}</option>
          <option v-for="file in files" :key="file.key" :value="file.key">{{ file.language.toUpperCase() }} · {{ file.difficulty }} ({{ file.phrases.length }})</option>
        </select>
      </div>
      <div class="flex min-w-0 flex-col gap-1">
        <label for="phrase-origin" class="text-sm font-medium">{{ $t('editor.originFilter') }}</label>
        <select id="phrase-origin" v-model="originFilter" class="sf-touch-target w-full min-w-0 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="phrase-origin-filter">
          <option value="">{{ $t('editor.all') }}</option>
          <option v-for="item in ['official', 'modified', 'personal']" :key="item" :value="item">{{ $t('editor.origin_' + item) }}</option>
        </select>
      </div>
      <div class="flex min-w-0 flex-col gap-1">
        <label for="phrase-audience" class="text-sm font-medium">{{ $t('editor.audienceFilter') }}</label>
        <select id="phrase-audience" v-model="audienceFilter" class="sf-touch-target w-full min-w-0 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="phrase-audience-filter">
          <option value="">{{ $t('editor.all') }}</option>
          <option v-for="item in ['classic', 'junior', 'family']" :key="item" :value="item">{{ $t('editor.aud_' + item) }}</option>
        </select>
      </div>
      <div v-if="audienceFilter === 'junior' || audienceFilter === 'family'" class="flex flex-col gap-1">
        <label for="phrase-band" class="text-sm font-medium">{{ $t('editor.bandFilter') }}</label>
        <select id="phrase-band" v-model="bandFilter" class="sf-touch-target w-full min-w-0 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="phrase-band-filter">
          <option value="">{{ $t('editor.band_all') }}</option>
          <option v-for="band in AGE_BANDS" :key="band" :value="band">{{ band.replace('-', '–') }}</option>
        </select>
      </div>
      <div class="flex min-w-0 flex-col gap-1">
        <label for="phrase-category" class="text-sm font-medium">{{ $t('editor.categoryFilter') }}</label>
        <select id="phrase-category" v-model="tagFilter" class="sf-touch-target w-full min-w-0 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="phrase-category-filter">
          <option value="">{{ $t('editor.all') }}</option>
          <option v-for="tag in allTags" :key="tag" :value="tag">{{ tagLabel(tag) }}</option>
        </select>
      </div>
      <div class="flex min-w-0 flex-col gap-1">
        <label for="phrase-status" class="text-sm font-medium">{{ $t('editor.statusFilter') }}</label>
        <select id="phrase-status" v-model="statusFilter" class="sf-touch-target w-full min-w-0 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="phrase-status-filter">
          <option value="">{{ $t('editor.all') }}</option>
          <option v-for="item in ['update', 'retired', 'unplayable', 'disabled']" :key="item" :value="item">{{ $t('editor.status_' + item) }}</option>
        </select>
      </div>
      <div class="flex flex-col gap-1 sm:col-span-2 lg:col-span-3">
        <label for="phrase-search" class="text-sm font-medium">{{ $t('editor.search') }}</label>
        <div class="relative">
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-sf-text-secondary" aria-hidden="true" />
          <input id="phrase-search" v-model="query" type="search" class="sf-touch-target w-full rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 pl-9 pr-3" :placeholder="$t('editor.searchFor')" data-testid="phrase-search" />
        </div>
      </div>
    </div>
    <p role="status" aria-live="polite" class="text-sm text-sf-text-secondary" data-testid="phrase-shown">{{ $t('editor.shownOf', { n: rows.length, total: matching.length }) }}</p>

    <p v-if="total === 0" class="sf-surface p-4 text-sf-text-secondary" data-testid="phrase-empty">{{ $t('editor.noPhrases') }}</p>
    <p v-else-if="rows.length === 0" class="sf-surface p-4 text-sf-text-secondary">{{ $t('editor.noMatch') }}</p>

    <ul v-else class="flex flex-col gap-2" :aria-label="$t('editor.phraseList')">
      <li v-for="{ file, phrase } in rows" :key="phrase.id" class="sf-surface flex flex-col gap-2 p-3" data-testid="phrase-row" :data-id="phrase.id">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <p class="sf-display min-w-0 flex-1 break-words text-lg uppercase" :class="{ 'text-sf-text-secondary line-through': !phrase.enabled }">{{ phrase.text }}</p>
          <div class="flex gap-2">
            <UButton variant="outline" color="neutral" class="sf-touch-target" :aria-label="$t('editor.editItem', { id: phrase.id })" data-testid="phrase-edit" @click="openEdit(file.key, file.revision, phrase)">{{ $t('editor.edit') }}</UButton>
            <UButton v-if="phrase.hasLocalCopy || phrase.updateAvailable" variant="outline" color="neutral" class="sf-touch-target" :aria-label="$t('editor.restoreItem', { id: phrase.id })" data-testid="phrase-restore" @click="restoreTarget = phrase">
              <RotateCcw class="h-4 w-4" aria-hidden="true" /><span class="max-[420px]:sr-only">{{ $t('editor.restoreOfficial') }}</span>
            </UButton>
            <UButton v-if="phrase.retiredOfficial" variant="outline" color="neutral" class="sf-touch-target" :aria-label="$t('editor.keepItem', { id: phrase.id })" data-testid="phrase-keep" @click="keepPersonal(phrase)">{{ $t('editor.keepPersonal') }}</UButton>
            <UButton variant="outline" color="error" class="sf-touch-target" :aria-label="$t(phrase.origin === 'personal' || phrase.retiredOfficial ? 'editor.deleteItem' : 'editor.hideItem', { id: phrase.id })" data-testid="phrase-delete" @click="deleteTarget = { phrase, key: file.key, revision: file.revision }">
              <Trash2 class="h-4 w-4" aria-hidden="true" />
            </UButton>
          </div>
        </div>
        <p class="flex flex-wrap items-center gap-2 text-xs text-sf-text-secondary">
          <span class="font-mono">{{ phrase.id }}</span>
          <span>{{ file.language.toUpperCase() }} · {{ file.difficulty }}</span>
          <span class="rounded-full border px-2 py-0.5" :class="phrase.origin === 'personal' ? 'border-sf-cyan' : phrase.origin === 'modified' ? 'border-sf-gold' : 'border-sf-border'" data-testid="phrase-origin">{{ $t('editor.origin_' + phrase.origin) }}</span>
          <span class="rounded-full border border-sf-border px-2 py-0.5" data-testid="phrase-audience">{{ audienceLabel(phrase) }}</span>
          <span v-for="tag in phrase.tags" :key="tag" class="rounded-full border border-sf-border px-2 py-0.5">{{ tagLabel(tag) }}</span>
          <span v-if="phrase.updateAvailable" class="rounded-full border border-sf-gold px-2 py-0.5 text-sf-gold" data-testid="phrase-update">{{ $t('editor.updateAvailable') }}</span>
          <span v-if="phrase.retiredOfficial" class="rounded-full border border-sf-warning px-2 py-0.5 text-sf-warning" data-testid="phrase-retired">{{ $t('editor.retiredOfficial') }}</span>
          <span v-if="!phrase.catalogEnabled" class="rounded-full border border-sf-warning px-2 py-0.5 text-sf-warning">{{ $t('editor.catalogOffBadge') }}</span>
          <span>{{ plural(phrase.hints.length, $t('editor.hintOne'), $t('editor.hintMany')) }}</span>
          <span v-if="!phrase.enabled" class="rounded-full border border-sf-warning px-2 py-0.5 text-sf-warning">{{ $t('editor.disabled') }}</span>
        </p>
        <p v-for="problem in phrase.problems" :key="problem" class="flex items-start gap-2 text-sm text-sf-warning">
          <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{{ detail(problem) }}
        </p>
      </li>
    </ul>

    <UButton v-if="matching.length > rows.length" variant="outline" color="neutral" class="sf-touch-target self-center" data-testid="phrase-more" @click="shown += PAGE">{{ $t('editor.showMore', { n: Math.min(PAGE, matching.length - rows.length) }) }}</UButton>

    <UModal v-model:open="formOpen" :title="form?.id ? $t('editor.editPhrase', { id: form.id }) : $t('editor.newPhrase')" :description="$t('editor.validation')">
      <template #body>
        <form v-if="form" id="phrase-form" class="flex flex-col gap-4" novalidate data-testid="phrase-form" @submit.prevent="save">
          <p v-if="formError" role="alert" class="text-sm text-sf-danger" data-testid="phrase-form-error">{{ formError }}</p>
          <div class="grid grid-cols-2 gap-3">
            <div class="flex flex-col gap-1">
              <label for="phrase-language" class="text-sm font-medium">{{ $t('editor.language') }}</label>
              <input id="phrase-language" v-model="form.language" list="phrase-languages" autocomplete="off" :readonly="form.official" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" :aria-invalid="!!issue('language')" data-testid="phrase-language" />
              <datalist id="phrase-languages"><option v-for="item in languages" :key="item" :value="item" /></datalist>
              <p v-if="issue('language')" class="text-xs text-sf-danger">{{ issue('language') }}</p>
            </div>
            <div class="flex flex-col gap-1">
              <label for="phrase-difficulty" class="text-sm font-medium">{{ $t('editor.difficulty') }}</label>
              <input id="phrase-difficulty" v-model="form.difficulty" list="phrase-difficulties" autocomplete="off" :readonly="form.official" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" :aria-invalid="!!issue('difficulty')" data-testid="phrase-difficulty" />
              <datalist id="phrase-difficulties"><option v-for="item in difficulties" :key="item" :value="item" /></datalist>
              <p v-if="issue('difficulty')" class="text-xs text-sf-danger">{{ issue('difficulty') }}</p>
            </div>
          </div>
          <p class="-mt-2 text-xs text-sf-text-secondary">{{ form.official ? $t('editor.officialLocal') : $t('editor.move') }}</p>

          <div class="flex flex-col gap-1">
            <label for="phrase-text" class="text-sm font-medium">{{ $t('editor.solution') }}</label>
            <textarea id="phrase-text" v-model="form.text" rows="2" :maxlength="EDITOR_LIMITS.phraseTextMax + 50" class="rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 p-3 text-lg" :aria-invalid="!!(issue('text') || fit)" data-testid="phrase-text" />
            <p v-if="issue('text') || fit" class="text-xs text-sf-danger" data-testid="phrase-text-issue">{{ issue('text') ?? fit }}</p>
          </div>

          <div class="flex flex-col gap-1">
            <label for="phrase-tags" class="text-sm font-medium">{{ $t('editor.tags') }}</label>
            <input id="phrase-tags" v-model="form.tags" autocomplete="off" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" :aria-invalid="!!issue('tags')" data-testid="phrase-tags" />
            <p v-if="issue('tags')" class="text-xs text-sf-danger">{{ issue('tags') }}</p>
          </div>

          <fieldset v-if="!form.official" class="flex flex-col gap-2 rounded-[var(--sf-radius-sm)] border border-sf-border p-3" data-testid="phrase-classification">
            <legend class="px-1 text-sm font-medium">{{ $t('editor.classTitle') }}</legend>
            <p class="text-xs text-sf-text-secondary">{{ form.classified ? $t('editor.classHelp') : $t('editor.classLegacy') }}</p>
            <div class="grid gap-3 sm:grid-cols-2">
              <div class="flex flex-col gap-1">
                <label for="class-audience" class="text-sm font-medium">{{ $t('editor.audience') }}</label>
                <select id="class-audience" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" :value="form.classification.audience" data-testid="class-audience" @change="setClassAudience(($event.target as HTMLSelectElement).value)">
                  <option v-for="item in CLASS_AUDIENCES" :key="item" :value="item" :disabled="item === 'junior' && !juniorLanguage && form.classification.audience !== 'junior'">{{ $t('editor.aud_' + item) }}</option>
                </select>
              </div>
              <div v-if="form.classification.audience === 'junior'" class="flex flex-col gap-1">
                <label for="class-band" class="text-sm font-medium">{{ $t('editor.bandFilter') }}</label>
                <select id="class-band" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" :value="form.classification.ageBand ?? ''" data-testid="class-band" @change="setClassBand(($event.target as HTMLSelectElement).value)">
                  <option v-for="band in AGE_BANDS" :key="band" :value="band">{{ band.replace('-', '–') }}</option>
                </select>
              </div>
            </div>
            <p v-if="!juniorLanguage" class="text-xs text-sf-text-secondary" role="note" data-testid="class-junior-language">{{ $t('editor.juniorItalianOnly') }}</p>
            <label v-if="form.classification.audience === 'junior'" class="sf-touch-target flex items-center gap-3 text-sm">
              <input type="checkbox" class="h-5 w-5 accent-[var(--sf-color-gold)]" :checked="form.classification.familyEligible" data-testid="class-family" @change="setFamily(($event.target as HTMLInputElement).checked)" />{{ $t('editor.familyEligible') }}
            </label>
          </fieldset>
          <p v-else class="rounded-[var(--sf-radius-sm)] border border-sf-border p-3 text-xs text-sf-text-secondary" data-testid="phrase-official-info">{{ $t('editor.officialInfo', { audience: $t('editor.aud_' + form.classification.audience) }) }}</p>

          <fieldset class="flex flex-col gap-2">
            <legend class="text-sm font-medium">{{ $t('editor.hints') }}{{ form.hints.length }}/{{ EDITOR_LIMITS.hintsMax }})</legend>
            <div v-for="(hint, index) in form.hints" :key="hint.id ?? `new-${index}`" class="flex flex-col gap-1 rounded-[var(--sf-radius-sm)] border border-sf-border p-2" data-testid="hint-row">
              <div class="flex items-center gap-2">
                <label :for="`hint-text-${index}`" class="sr-only">{{ $t('editor.hint') }} {{ index + 1 }}</label>
                <input :id="`hint-text-${index}`" v-model="hint.text" autocomplete="off" class="sf-touch-target min-w-0 flex-1 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" :placeholder="`${$t('editor.hint')} ${index + 1}`" data-testid="hint-text" />
                <UButton variant="ghost" color="neutral" class="sf-touch-target" :aria-label="$t('editor.removeHint', { n: index + 1 })" @click="form.hints.splice(index, 1)"><X class="h-4 w-4" aria-hidden="true" /></UButton>
              </div>
              <label class="flex items-center gap-2 text-sm">
                <input v-model="hint.enabled" type="checkbox" class="h-5 w-5 accent-[var(--sf-color-gold)]" />{{ $t('editor.enabled') }}
                <span v-if="hint.id" class="font-mono text-xs text-sf-text-secondary">{{ hint.id }}</span>
              </label>
              <p v-if="issue(`hints[${index}]`)" class="text-xs text-sf-danger">{{ issue(`hints[${index}]`) }}</p>
            </div>
            <p v-if="exactIssue(formIssues, 'hints')" class="text-xs text-sf-danger">{{ exactIssue(formIssues, 'hints') }}</p>
            <UButton variant="outline" color="neutral" class="sf-touch-target self-start" :disabled="form.hints.length >= EDITOR_LIMITS.hintsMax" data-testid="hint-add" @click="addHint">
              <Plus class="h-4 w-4" aria-hidden="true" />{{ $t('editor.addHint') }}
            </UButton>
          </fieldset>

          <label class="sf-touch-target flex items-center gap-3 text-sm">
            <input v-model="form.enabled" type="checkbox" class="h-5 w-5 accent-[var(--sf-color-gold)]" data-testid="phrase-enabled" />{{ $t('editor.active') }}
          </label>

          <details class="flex flex-col gap-1" :open="form.notes !== '' || !!issue('notes')">
            <summary class="sf-touch-target cursor-pointer text-sm font-medium">{{ $t('editor.advanced') }}</summary>
            <label for="phrase-notes" class="text-sm font-medium">{{ $t('editor.notes') }}</label>
            <textarea id="phrase-notes" v-model="form.notes" rows="2" :maxlength="EDITOR_LIMITS.notesMax + 50" class="rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 p-3" />
            <p v-if="issue('notes')" class="text-xs text-sf-danger">{{ issue('notes') }}</p>
          </details>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="sf-touch-target" @click="form = null">{{ $t('editor.cancel') }}</UButton>
          <UButton type="submit" form="phrase-form" class="sf-touch-target" :loading="saving" data-testid="phrase-save">{{ $t('editor.save') }}</UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="deleteOpen"
      :title="deleteTarget && deleteTarget.phrase.origin !== 'personal' && !deleteTarget.phrase.retiredOfficial ? $t('editor.hidePhrase') : $t('editor.deletePhrase')"
      :description="deleteTarget ? (deleteTarget.phrase.origin !== 'personal' && !deleteTarget.phrase.retiredOfficial ? $t('editor.hidePhraseInfo', { name: deleteTarget.phrase.text, id: deleteTarget.phrase.id }) : $t('editor.deletePhraseInfo', { name: deleteTarget.phrase.text, id: deleteTarget.phrase.id })) : ''"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="sf-touch-target" @click="deleteTarget = null">{{ $t('editor.cancel') }}</UButton>
          <UButton color="error" class="sf-touch-target" data-testid="phrase-delete-confirm" @click="confirmDelete">{{ deleteTarget && deleteTarget.phrase.origin !== 'personal' && !deleteTarget.phrase.retiredOfficial ? $t('editor.hidePhrase') : $t('editor.delete') }}</UButton>
        </div>
      </template>
    </UModal>
    <UModal
      v-model:open="restoreOpen"
      :title="$t('editor.restoreTitleOfficial')"
      :description="restoreTarget ? $t(restoreTarget.updateAvailable ? 'editor.restoreInfoUpdate' : 'editor.restoreInfoOfficial', { id: restoreTarget.id }) : ''"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="sf-touch-target" @click="restoreTarget = null">{{ $t('editor.cancel') }}</UButton>
          <UButton class="sf-touch-target" data-testid="phrase-restore-confirm" @click="confirmRestore">{{ $t('editor.restoreOfficial') }}</UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
