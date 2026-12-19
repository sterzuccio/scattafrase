<script setup lang="ts">
import { Plus, Search, Trash2, TriangleAlert, X } from '@lucide/vue'
import { EDITOR_LIMITS, type EditorContentView, type EditorMutationResponse, type EditorPhrase, type FieldIssue } from '#shared/content/editor'
import { normalizeSpecial } from '#shared/game/languages'
import { letterIndexes, normalizePhraseText, phraseFitsBoard } from '#shared/game/phrase'
import { exactIssue, issueFor, plural, splitTags, type EditorResult } from '../../composables/contentEditor'

const { t } = useI18n()
const { editorError, detail } = useEditorMessages()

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
}

const filterKey = ref('')
const query = ref('')
const form = ref<Form | null>(null)
const formIssues = ref<FieldIssue[]>([])
const formError = ref('')
const saving = ref(false)
const deleteTarget = ref<{ phrase: EditorPhrase; key: string; revision: string } | null>(null)

const files = computed(() => props.content.phrases.files)
const languages = computed(() => [...new Set(files.value.map((file) => file.language))])
const difficulties = computed(() => [...new Set(files.value.map((file) => file.difficulty))])
const rows = computed(() => {
  const needle = normalizePhraseText(query.value)
  return files.value
    .filter((file) => filterKey.value === '' || file.key === filterKey.value)
    .flatMap((file) => file.phrases.map((phrase) => ({ file, phrase })))
    .filter(({ phrase }) => needle === '' || normalizePhraseText(phrase.text).includes(needle) || phrase.tags.some((tag) => normalizePhraseText(tag).includes(needle)) || phrase.id.includes(query.value.trim()))
})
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
  form.value = { id: null, sourceKey: null, sourceRevision: null, language: first?.language ?? 'it', difficulty: first?.difficulty ?? 'facile', text: '', tags: '', hints: [], enabled: true, notes: '' }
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
    notes: phrase.notes ?? ''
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
  const phrase = { text: current.text, tags: splitTags(current.tags), hints: current.hints.map((hint) => ({ id: hint.id, text: hint.text, enabled: hint.enabled })), enabled: current.enabled, notes: current.notes.trim() === '' ? null : current.notes }
  saving.value = true
  const result =
    current.id === null
      ? await props.run('phrases/create', { language, difficulty, revision: revisionOf(key), phrase }, t('editor.phraseCreated'))
      : await props.run(
          'phrases/update',
          { id: current.id, revision: current.sourceRevision, language, difficulty, targetRevision: key === current.sourceKey ? null : revisionOf(key), phrase },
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

function addHint(): void {
  form.value?.hints.push({ id: null, text: '', enabled: true })
}
</script>

<template>
  <section class="flex flex-col gap-4" aria-labelledby="content-phrases-title" data-testid="content-phrases">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="content-phrases-title" class="wg-display text-2xl">{{ $t('editor.phrases') }} <span class="text-base text-wg-text-secondary">({{ total }})</span></h2>
      <UButton class="wg-touch-target" data-testid="phrase-new" @click="openCreate"><Plus class="h-4 w-4" aria-hidden="true" />{{ $t('editor.newPhrase') }}</UButton>
    </div>

    <div class="grid gap-3 sm:grid-cols-2">
      <div class="flex flex-col gap-1">
        <label for="phrase-filter" class="text-sm font-medium">{{ $t('editor.filter') }}</label>
        <select id="phrase-filter" v-model="filterKey" class="wg-touch-target rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3" data-testid="phrase-filter">
          <option value="">{{ $t('editor.all') }}</option>
          <option v-for="file in files" :key="file.key" :value="file.key">{{ file.language.toUpperCase() }} · {{ file.difficulty }} ({{ file.phrases.length }})</option>
        </select>
      </div>
      <div class="flex flex-col gap-1">
        <label for="phrase-search" class="text-sm font-medium">{{ $t('editor.search') }}</label>
        <div class="relative">
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-wg-text-secondary" aria-hidden="true" />
          <input id="phrase-search" v-model="query" type="search" class="wg-touch-target w-full rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 pl-9 pr-3" :placeholder="$t('editor.searchFor')" data-testid="phrase-search" />
        </div>
      </div>
    </div>

    <p v-if="total === 0" class="wg-surface p-4 text-wg-text-secondary" data-testid="phrase-empty">{{ $t('editor.noPhrases') }}</p>
    <p v-else-if="rows.length === 0" class="wg-surface p-4 text-wg-text-secondary">{{ $t('editor.noMatch') }}</p>

    <ul v-else class="flex flex-col gap-2" :aria-label="$t('editor.phraseList')">
      <li v-for="{ file, phrase } in rows" :key="phrase.id" class="wg-surface flex flex-col gap-2 p-3" data-testid="phrase-row" :data-id="phrase.id">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <p class="wg-display min-w-0 flex-1 break-words text-lg uppercase" :class="{ 'text-wg-text-secondary line-through': !phrase.enabled }">{{ phrase.text }}</p>
          <div class="flex gap-2">
            <UButton variant="outline" color="neutral" class="wg-touch-target" :aria-label="$t('editor.editItem', { id: phrase.id })" data-testid="phrase-edit" @click="openEdit(file.key, file.revision, phrase)">{{ $t('editor.edit') }}</UButton>
            <UButton variant="outline" color="error" class="wg-touch-target" :aria-label="$t('editor.deleteItem', { id: phrase.id })" data-testid="phrase-delete" @click="deleteTarget = { phrase, key: file.key, revision: file.revision }">
              <Trash2 class="h-4 w-4" aria-hidden="true" />
            </UButton>
          </div>
        </div>
        <p class="flex flex-wrap items-center gap-2 text-xs text-wg-text-secondary">
          <span class="font-mono">{{ phrase.id }}</span>
          <span>{{ file.language.toUpperCase() }} · {{ file.difficulty }}</span>
          <span v-for="tag in phrase.tags" :key="tag" class="rounded-full border border-wg-border px-2 py-0.5">{{ tag }}</span>
          <span>{{ plural(phrase.hints.length, $t('editor.hintOne'), $t('editor.hintMany')) }}</span>
          <span v-if="!phrase.enabled" class="rounded-full border border-wg-warning px-2 py-0.5 text-wg-warning">{{ $t('editor.disabled') }}</span>
        </p>
        <p v-for="problem in phrase.problems" :key="problem" class="flex items-start gap-2 text-sm text-wg-warning">
          <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{{ detail(problem) }}
        </p>
      </li>
    </ul>

    <UModal v-model:open="formOpen" :title="form?.id ? $t('editor.editPhrase', { id: form.id }) : $t('editor.newPhrase')" :description="$t('editor.validation')">
      <template #body>
        <form v-if="form" id="phrase-form" class="flex flex-col gap-4" novalidate data-testid="phrase-form" @submit.prevent="save">
          <p v-if="formError" role="alert" class="text-sm text-wg-danger" data-testid="phrase-form-error">{{ formError }}</p>
          <div class="grid grid-cols-2 gap-3">
            <div class="flex flex-col gap-1">
              <label for="phrase-language" class="text-sm font-medium">{{ $t('editor.language') }}</label>
              <input id="phrase-language" v-model="form.language" list="phrase-languages" autocomplete="off" class="wg-touch-target rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3" :aria-invalid="!!issue('language')" data-testid="phrase-language" />
              <datalist id="phrase-languages"><option v-for="item in languages" :key="item" :value="item" /></datalist>
              <p v-if="issue('language')" class="text-xs text-wg-danger">{{ issue('language') }}</p>
            </div>
            <div class="flex flex-col gap-1">
              <label for="phrase-difficulty" class="text-sm font-medium">{{ $t('editor.difficulty') }}</label>
              <input id="phrase-difficulty" v-model="form.difficulty" list="phrase-difficulties" autocomplete="off" class="wg-touch-target rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3" :aria-invalid="!!issue('difficulty')" data-testid="phrase-difficulty" />
              <datalist id="phrase-difficulties"><option v-for="item in difficulties" :key="item" :value="item" /></datalist>
              <p v-if="issue('difficulty')" class="text-xs text-wg-danger">{{ issue('difficulty') }}</p>
            </div>
          </div>
          <p class="-mt-2 text-xs text-wg-text-secondary">{{ $t('editor.move') }}</p>

          <div class="flex flex-col gap-1">
            <label for="phrase-text" class="text-sm font-medium">{{ $t('editor.solution') }}</label>
            <textarea id="phrase-text" v-model="form.text" rows="2" :maxlength="EDITOR_LIMITS.phraseTextMax + 50" class="rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 p-3 text-lg" :aria-invalid="!!(issue('text') || fit)" data-testid="phrase-text" />
            <p v-if="issue('text') || fit" class="text-xs text-wg-danger" data-testid="phrase-text-issue">{{ issue('text') ?? fit }}</p>
          </div>

          <div class="flex flex-col gap-1">
            <label for="phrase-tags" class="text-sm font-medium">{{ $t('editor.tags') }}</label>
            <input id="phrase-tags" v-model="form.tags" autocomplete="off" class="wg-touch-target rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3" :aria-invalid="!!issue('tags')" data-testid="phrase-tags" />
            <p v-if="issue('tags')" class="text-xs text-wg-danger">{{ issue('tags') }}</p>
          </div>

          <fieldset class="flex flex-col gap-2">
            <legend class="text-sm font-medium">{{ $t('editor.hints') }}{{ form.hints.length }}/{{ EDITOR_LIMITS.hintsMax }})</legend>
            <div v-for="(hint, index) in form.hints" :key="hint.id ?? `new-${index}`" class="flex flex-col gap-1 rounded-[var(--wg-radius-sm)] border border-wg-border p-2" data-testid="hint-row">
              <div class="flex items-center gap-2">
                <label :for="`hint-text-${index}`" class="sr-only">{{ $t('editor.hint') }} {{ index + 1 }}</label>
                <input :id="`hint-text-${index}`" v-model="hint.text" autocomplete="off" class="wg-touch-target min-w-0 flex-1 rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3" :placeholder="`${$t('editor.hint')} ${index + 1}`" data-testid="hint-text" />
                <UButton variant="ghost" color="neutral" class="wg-touch-target" :aria-label="$t('editor.removeHint', { n: index + 1 })" @click="form.hints.splice(index, 1)"><X class="h-4 w-4" aria-hidden="true" /></UButton>
              </div>
              <label class="flex items-center gap-2 text-sm">
                <input v-model="hint.enabled" type="checkbox" class="h-5 w-5 accent-[var(--wg-color-gold)]" />{{ $t('editor.enabled') }}
                <span v-if="hint.id" class="font-mono text-xs text-wg-text-secondary">{{ hint.id }}</span>
              </label>
              <p v-if="issue(`hints[${index}]`)" class="text-xs text-wg-danger">{{ issue(`hints[${index}]`) }}</p>
            </div>
            <p v-if="exactIssue(formIssues, 'hints')" class="text-xs text-wg-danger">{{ exactIssue(formIssues, 'hints') }}</p>
            <UButton variant="outline" color="neutral" class="wg-touch-target self-start" :disabled="form.hints.length >= EDITOR_LIMITS.hintsMax" data-testid="hint-add" @click="addHint">
              <Plus class="h-4 w-4" aria-hidden="true" />{{ $t('editor.addHint') }}
            </UButton>
          </fieldset>

          <label class="wg-touch-target flex items-center gap-3 text-sm">
            <input v-model="form.enabled" type="checkbox" class="h-5 w-5 accent-[var(--wg-color-gold)]" data-testid="phrase-enabled" />{{ $t('editor.active') }}
          </label>

          <div class="flex flex-col gap-1">
            <label for="phrase-notes" class="text-sm font-medium">{{ $t('editor.notes') }}</label>
            <textarea id="phrase-notes" v-model="form.notes" rows="2" :maxlength="EDITOR_LIMITS.notesMax + 50" class="rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 p-3" />
            <p v-if="issue('notes')" class="text-xs text-wg-danger">{{ issue('notes') }}</p>
          </div>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="wg-touch-target" @click="form = null">{{ $t('editor.cancel') }}</UButton>
          <UButton type="submit" form="phrase-form" class="wg-touch-target" :loading="saving" data-testid="phrase-save">{{ $t('editor.save') }}</UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="deleteOpen"
      :title="$t('editor.deletePhrase')"
      :description="deleteTarget ? $t('editor.deletePhraseInfo', { name: deleteTarget.phrase.text, id: deleteTarget.phrase.id }) : ''"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="wg-touch-target" @click="deleteTarget = null">{{ $t('editor.cancel') }}</UButton>
          <UButton color="error" class="wg-touch-target" data-testid="phrase-delete-confirm" @click="confirmDelete">{{ $t('editor.delete') }}</UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
