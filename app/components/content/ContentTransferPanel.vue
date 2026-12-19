<script setup lang="ts">
import { Download, FileUp, Search, TriangleAlert } from '@lucide/vue'
import { CONTENT_SEGMENT_PATTERN, type EditorContentView, type EditorMutationResponse, type ImportPreview, type ImportStrategy } from '#shared/content/editor'
import { editorApi, plural, type EditorResult } from '../../composables/contentEditor'

const { t } = useI18n()
const { editorError, detail } = useEditorMessages()

/**
 * Import/Export. Export downloads one versioned
 * bundle. Import reads a bundle or a single canonical file in the browser,
 * asks the server for a preview (no change), then commits with ONE strategy
 * for every id already present after an explicit confirmation. Any invalid
 * record rejects the whole import.
 */
const props = defineProps<{
  content: EditorContentView
  run: (operation: string, body: unknown, success: string) => Promise<EditorResult<EditorMutationResponse>>
}>()

const MAX_FILE_BYTES = 8 * 1024 * 1024

const fileName = ref('')
const source = ref<unknown>(undefined)
const readError = ref('')
const language = ref('')
const difficulty = ref('')
const preview = ref<ImportPreview | null>(null)
const previewError = ref('')
const previewing = ref(false)
const strategy = ref<ImportStrategy>('keep')
const confirmOpen = ref(false)
const importing = ref(false)

const isPhraseFile = computed(() => Array.isArray(source.value))
const targetValid = computed(() => !isPhraseFile.value || (CONTENT_SEGMENT_PATTERN.test(language.value) && CONTENT_SEGMENT_PATTERN.test(difficulty.value)))

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  // Never reuse a previous language or overwrite choice for a new file.
  language.value = ''
  difficulty.value = ''
  strategy.value = 'keep'
  preview.value = null
  previewError.value = ''
  readError.value = ''
  source.value = undefined
  fileName.value = file?.name ?? ''
  if (!file) return
  if (file.size > MAX_FILE_BYTES) {
    readError.value = t('editor.big')
    return
  }
  try {
    source.value = JSON.parse(await file.text()) as unknown
  } catch {
    readError.value = t('editor.invalidJson')
    return
  }
  // A phrase file is named after its difficulty (phrases/<language>/<difficulty>.json).
  if (Array.isArray(source.value)) difficulty.value = file.name.replace(/\.json$/i, '').toLowerCase()
}

const body = () => ({ source: source.value, ...(isPhraseFile.value ? { language: language.value, difficulty: difficulty.value } : {}) })

// A preview describes one target: changing language or difficulty asks for a new one.
watch([language, difficulty], () => {
  strategy.value = 'keep'
  preview.value = null
})

async function requestPreview(): Promise<void> {
  if (source.value === undefined || previewing.value) return
  previewing.value = true
  const requested = { source: source.value, language: language.value, difficulty: difficulty.value }
  const result = await editorApi<ImportPreview>('POST', 'import/preview', body())
  previewing.value = false
  // The file or the target changed while the preview was on its way: it no longer describes this import.
  if (requested.source !== source.value || requested.language !== language.value || requested.difficulty !== difficulty.value) return
  if (result.ok) {
    preview.value = result.data
    previewError.value = ''
  } else {
    preview.value = null
    previewError.value = editorError(result)
  }
}

async function confirmImport(): Promise<void> {
  const current = preview.value
  confirmOpen.value = false
  if (!current?.valid || importing.value) return
  importing.value = true
  const result = await props.run('import/commit', { ...body(), strategy: strategy.value, revision: current.revision, confirm: true }, t('editor.imported'))
  importing.value = false
  if (result.ok) {
    preview.value = null
    source.value = undefined
    fileName.value = ''
  } else {
    previewError.value = editorError(result)
    preview.value = null
  }
}

// The server has validated the file and destination before this breakdown is shown.
const previewGroups = computed(() => {
  if (!preview.value?.valid) return []
  if (preview.value.kind === 'phrase_file') return [{ language: language.value, difficulty: difficulty.value, count: preview.value.phrases.total }]
  if (preview.value.kind !== 'bundle') return []
  const bundle = source.value as { phrases: Array<{ language: string; difficulty: string; phrases: unknown[] }> }
  return bundle.phrases.map(group => ({ language: group.language, difficulty: group.difficulty, count: group.phrases.length }))
})
</script>

<template>
  <section class="flex flex-col gap-6" aria-labelledby="content-transfer-title" data-testid="content-transfer">
    <h2 id="content-transfer-title" class="wg-display text-2xl">{{ $t('editor.transfer') }}</h2>

    <div class="wg-surface flex flex-col gap-3 p-4">
      <h3 class="font-semibold">{{ $t('editor.export') }}</h3>
      <p class="text-sm text-wg-text-secondary">
        {{ $t('editor.exportHelp') }}
      </p>
      <UButton to="/api/editor/export" external download="scattafrase-content.json" variant="outline" color="neutral" class="wg-touch-target max-w-full self-start whitespace-normal [overflow-wrap:anywhere]" data-testid="content-export">
        <Download class="h-4 w-4" aria-hidden="true" />{{ $t('editor.download') }}
      </UButton>
    </div>

    <div class="wg-surface flex flex-col gap-4 p-4">
      <h3 class="font-semibold">{{ $t('editor.import') }}</h3>
      <p class="text-sm text-wg-text-secondary">{{ $t('editor.importHelp') }}</p>
      <div class="flex flex-col gap-1">
        <span class="text-sm font-medium">{{ $t('editor.json') }}</span>
        <div class="flex flex-wrap items-center gap-3">
          <input id="import-file" type="file" accept="application/json,.json" class="peer sr-only" data-testid="import-file" @change="onFile" />
          <label
            for="import-file"
            class="wg-touch-target inline-flex cursor-pointer items-center gap-2 rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3 text-sm font-medium peer-focus-visible:outline peer-focus-visible:outline-3 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-[var(--wg-color-cyan)]"
          >
            <FileUp class="h-4 w-4" aria-hidden="true" />{{ $t('editor.choose') }}
          </label>
          <span class="break-all text-sm text-wg-text-secondary" data-testid="import-file-name">{{ fileName || $t('editor.none') }}</span>
        </div>
        <p v-if="readError" role="alert" class="text-sm text-wg-danger">{{ readError }}</p>
      </div>

      <div v-if="isPhraseFile" class="grid gap-3 sm:grid-cols-2">
        <div class="flex flex-col gap-1">
          <label for="import-language" class="text-sm font-medium">{{ $t('editor.targetLanguage') }}</label>
          <input id="import-language" v-model="language" autocomplete="off" class="wg-touch-target rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3" data-testid="import-language" />
        </div>
        <div class="flex flex-col gap-1">
          <label for="import-difficulty" class="text-sm font-medium">{{ $t('editor.targetDifficulty') }}</label>
          <input id="import-difficulty" v-model="difficulty" autocomplete="off" class="wg-touch-target rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3" data-testid="import-difficulty" />
        </div>
      </div>

      <UButton class="wg-touch-target self-start" :disabled="source === undefined || !targetValid" :loading="previewing" data-testid="import-preview" @click="requestPreview">
        <Search class="h-4 w-4" aria-hidden="true" />{{ $t('editor.preview') }}
      </UButton>
      <p v-if="previewError" role="alert" class="text-sm text-wg-danger" data-testid="import-error">{{ previewError }}</p>

      <div v-if="preview" class="flex flex-col gap-3 rounded-[var(--wg-radius-sm)] border p-3" :class="preview.valid ? 'border-wg-border' : 'border-wg-danger'" data-testid="import-report">
        <p class="text-sm">
          <span class="font-medium">{{ fileName }}</span>
          <span v-if="preview.kind"> · {{ $t('editor.' + preview.kind) }}</span>
        </p>
        <p class="text-sm" data-testid="import-summary">
          {{ $t('editor.summary', { label: $t('editor.phrases'), total: preview.phrases.total, fresh: preview.phrases.new, existing: preview.phrases.existing }) }} ·
          {{ $t('editor.summary', { label: $t('editor.wheels'), total: preview.wheels.total, fresh: preview.wheels.new, existing: preview.wheels.existing }) }}
        </p>
        <ul v-if="previewGroups.length" class="text-sm break-words" :aria-label="$t('editor.filter')">
          <li v-for="group in previewGroups" :key="group.language + '/' + group.difficulty" data-testid="import-language-count">
            {{ group.language }} · {{ group.difficulty }} · {{ $t('editor.phrases') }}: {{ group.count }}
          </li>
        </ul>
        <template v-if="!preview.valid">
          <p role="alert" class="flex items-center gap-2 text-sm font-medium text-wg-danger"><TriangleAlert class="h-4 w-4" aria-hidden="true" />{{ $t('editor.invalidImport') }}</p>
          <ul class="flex max-h-60 flex-col gap-1 overflow-auto text-sm text-wg-danger" data-testid="import-errors">
            <li v-for="(error, index) in preview.errors" :key="index"><span class="font-mono">{{ error.path || $t('editor.file') }}</span>: {{ detail(error.message) }}</li>
          </ul>
        </template>
        <template v-else>
          <fieldset v-if="preview.conflicts.length > 0" class="flex flex-col gap-2">
            <legend class="text-sm font-medium">{{ plural(preview.conflicts.length, $t('editor.conflictOne'), $t('editor.conflictMany')) }}{{ $t('editor.strategy') }}</legend>
            <label class="wg-touch-target flex items-center gap-3 rounded-[var(--wg-radius-sm)] border border-wg-border px-3">
              <input v-model="strategy" type="radio" name="import-strategy" value="keep" class="h-5 w-5 accent-[var(--wg-color-gold)]" data-testid="import-keep" />{{ $t('editor.keep') }}
            </label>
            <label class="wg-touch-target flex items-center gap-3 rounded-[var(--wg-radius-sm)] border border-wg-border px-3">
              <input v-model="strategy" type="radio" name="import-strategy" value="replace" class="h-5 w-5 accent-[var(--wg-color-gold)]" data-testid="import-replace" />{{ $t('editor.replace') }}
            </label>
          </fieldset>
          <UButton class="wg-touch-target self-start" :loading="importing" data-testid="import-commit" @click="confirmOpen = true">{{ $t('editor.import') }}</UButton>
        </template>
      </div>
    </div>

    <UModal
      v-model:open="confirmOpen"
      :title="$t('editor.confirmImport')"
      :description="preview ? $t('editor.importInfo', { p: preview.phrases.total, w: preview.wheels.total, choice: $t('editor.' + strategy) }) : ''"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="wg-touch-target" @click="confirmOpen = false">{{ $t('editor.cancel') }}</UButton>
          <UButton class="wg-touch-target" data-testid="import-confirm" @click="confirmImport">{{ $t('editor.import') }}</UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
