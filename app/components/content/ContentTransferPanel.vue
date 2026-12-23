<script setup lang="ts">
import { Download, FileUp, Search, TriangleAlert, X } from '@lucide/vue'
import { CONTENT_SEGMENT_PATTERN, EDITOR_LIMITS, type EditorContentView, type EditorMutationResponse, type ImportPolicy, type ImportSessionView } from '#shared/content/editor'
import { editorApi, type EditorResult } from '../../composables/contentEditor'
import { blobReader, cancelImport, commitImport, importStatus, prepareFile, startsAsPhraseFile, uploadAndAnalyze, type ImportPhase, type PreparedFile } from '../../composables/chunkedImport'

const { t } = useI18n()
const { editorError, detail } = useEditorMessages()
const { formatPoints } = useGameLocale()

/**
 * Import/Export. Export downloads one versioned bundle. Import is guided and
 * chunked: ONE file selection; the browser hashes it and sends it in parts of at
 * most 1 MiB; the server validates the whole file and returns a global preview
 * (new, changed, unchanged, duplicates, conflicts, per catalog and audience).
 * Nothing is written before the single confirmation, after which the server
 * backs up, applies atomically and verifies; the outcome is shown with counts
 * and the backup that undoes it. Cancel and retry are available at every step.
 */
const props = defineProps<{
  content: EditorContentView
  run: (operation: string, body: unknown, success: string) => Promise<EditorResult<EditorMutationResponse>>
}>()
const emit = defineEmits<{ done: [message: string] }>()

const limits = computed(() => props.content.phrases.importLimits ?? { phrases: EDITOR_LIMITS.importPhrasesMax, hints: EDITOR_LIMITS.importPhrasesMax * EDITOR_LIMITS.importHintsPerPhrase, fileBytes: EDITOR_LIMITS.importFileBytesMax, partBytes: EDITOR_LIMITS.importPartBytesMax })

const file = ref<File | null>(null)
const prepared = ref<PreparedFile | null>(null)
const phase = ref<ImportPhase>('idle')
const language = ref('')
const difficulty = ref('')
const policy = ref<ImportPolicy>('keep')
const session = ref<ImportSessionView | null>(null)
const progress = ref({ done: 0, total: 1 })
const readError = ref('')
const failure = ref('')
const staleAnalysis = ref(false)
const confirmOpen = ref(false)
const pending = ref<ImportSessionView | null>(null)
const isPhraseFile = ref(false)
let stop = false

const busy = computed(() => ['hashing', 'uploading', 'analyzing', 'committing'].includes(phase.value))
const targetValid = computed(() => !isPhraseFile.value || (CONTENT_SEGMENT_PATTERN.test(language.value) && CONTENT_SEGMENT_PATTERN.test(difficulty.value)))
const analysis = computed(() => session.value?.analysis ?? null)
const percent = computed(() => Math.round((progress.value.done / Math.max(1, progress.value.total)) * 100))
const mib = (bytes: number) => formatPoints(Math.max(1, Math.round(bytes / (1024 * 1024))))
// Unofficial categories are already listed, localized, just above: never repeat them as a generic warning.
const shownWarnings = computed(() => (analysis.value?.warnings ?? []).filter((warning) => warning.path !== 'tags'))
// Reclassifications of records already present depend on the policy too ("keep" never applies them).
const reclassified = computed(() => analysis.value?.reclassified ?? { total: 0, byAudience: [] })
const hasChanges = computed(() => !!analysis.value && (analysis.value.phrases.changed > 0 || analysis.value.wheels.changed > 0 || analysis.value.phrases.conflicts > 0 || reclassified.value.total > 0))
const retireNote = computed(() => (analysis.value?.phrases.retired ?? 0) + (analysis.value?.phrases.retiredOfficial ?? 0) > 0)
const applied = computed(() => session.value?.result?.applied ?? null)
const catalogName = (id: string) => t('editor.catalog_' + id.replace('-', '_'))
const COUNT_KEYS = ['new', 'changed', 'unchanged', 'duplicates', 'conflicts'] as const

onMounted(async () => {
  const status = await importStatus()
  if (status.ok && status.data.import && ['receiving', 'ready'].includes(status.data.import.state)) pending.value = status.data.import
})
onBeforeUnmount(() => { stop = true })

function reset(keepFile = false): void {
  session.value = null
  failure.value = ''
  staleAnalysis.value = false
  policy.value = 'keep'
  phase.value = 'idle'
  progress.value = { done: 0, total: 1 }
  prepared.value = null
  if (!keepFile) {
    file.value = null
    language.value = ''
    difficulty.value = ''
    isPhraseFile.value = false
  }
}

async function onFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const chosen = input.files?.[0]
  readError.value = ''
  reset()
  if (!chosen) return
  if (chosen.size > limits.value.fileBytes) {
    readError.value = t('editor.bigFile', { n: mib(limits.value.fileBytes) })
    return
  }
  if (chosen.size === 0) {
    readError.value = t('editor.invalidJson')
    return
  }
  file.value = chosen
  // A phrase file (a JSON array) is named after its difficulty: phrases/<language>/<difficulty>.json.
  isPhraseFile.value = startsAsPhraseFile(new Uint8Array(await chosen.slice(0, 64).arrayBuffer()))
  if (isPhraseFile.value) difficulty.value = chosen.name.replace(/\.json$/i, '').toLowerCase()
}

// A preview describes one target: changing language or difficulty asks for a new one.
watch([language, difficulty], () => {
  if (phase.value === 'ready' || phase.value === 'invalid') void discard()
})

async function discard(): Promise<void> {
  const id = session.value?.importId
  reset(true)
  if (id) await cancelImport(id)
}

async function analyze(resume: ImportSessionView | null = null): Promise<void> {
  const chosen = file.value
  if (!chosen || busy.value || !targetValid.value) return
  stop = false
  failure.value = ''
  const read = blobReader(chosen)
  if (!prepared.value) {
    phase.value = 'hashing'
    progress.value = { done: 0, total: 1 }
    prepared.value = await prepareFile(chosen.name, chosen.size, read, (done, total) => { progress.value = { done, total } }, () => stop)
    if (!prepared.value) { phase.value = 'cancelled'; return }
  }
  phase.value = 'uploading'
  progress.value = { done: resume?.received ?? 0, total: prepared.value.parts }
  const result = await uploadAndAnalyze(prepared.value, read, { language: language.value, difficulty: difficulty.value, resume }, {
    onPart: (done, total) => { progress.value = { done, total }; if (done === total) phase.value = 'analyzing' },
    cancelled: () => stop
  })
  if (stop) { phase.value = 'cancelled'; return }
  if (!result.ok) {
    failure.value = editorError(result.error)
    // Keep what the server already holds: Retry resumes from the next part.
    if (result.importId && result.error.code !== 'IMPORT_NOT_FOUND') {
      const status = await importStatus()
      session.value = status.ok ? status.data.import : null
    } else session.value = null
    phase.value = 'failed'
    return
  }
  session.value = result.session
  phase.value = result.session.state === 'ready' ? 'ready' : 'invalid'
}

function retry(): void {
  void analyze(session.value && session.value.state === 'receiving' ? session.value : null)
}

async function cancel(): Promise<void> {
  stop = true
  const id = session.value?.importId
  session.value = null
  if (id) await cancelImport(id)
  if (!busy.value) reset(true)
}

async function abandon(): Promise<void> {
  await cancel()
  reset()
}

async function cancelPending(): Promise<void> {
  const id = pending.value?.importId
  pending.value = null
  if (id) await cancelImport(id)
}

function usePending(): void {
  if (!pending.value || pending.value.state !== 'ready') return
  session.value = pending.value
  phase.value = 'ready'
  pending.value = null
}

async function confirmImport(): Promise<void> {
  const current = session.value
  confirmOpen.value = false
  if (!current || phase.value !== 'ready') return
  phase.value = 'committing'
  failure.value = ''
  const result = await commitImport(current.importId, policy.value)
  if (!result.ok) {
    failure.value = editorError(result)
    staleAnalysis.value = result.code === 'STALE_REVISION'
    phase.value = 'ready'
    return
  }
  session.value = result.data.import
  phase.value = 'committed'
  emit('done', t('editor.imported'))
}

async function analyzeAgain(): Promise<void> {
  const id = session.value?.importId
  if (!id) return
  phase.value = 'analyzing'
  const result = await editorApi<ImportSessionView>('POST', 'import/finish', { importId: id })
  staleAnalysis.value = false
  failure.value = result.ok ? '' : editorError(result)
  if (result.ok) session.value = result.data
  phase.value = result.ok ? (result.data.state === 'ready' ? 'ready' : 'invalid') : 'failed'
}
</script>

<template>
  <section class="flex flex-col gap-6" aria-labelledby="content-transfer-title" data-testid="content-transfer">
    <h2 id="content-transfer-title" class="sf-display text-2xl">{{ $t('editor.transfer') }}</h2>

    <div class="sf-surface flex flex-col gap-3 p-4">
      <h3 class="font-semibold">{{ $t('editor.export') }}</h3>
      <p class="text-sm text-sf-text-secondary">{{ $t('editor.exportHelp') }}</p>
      <div class="flex flex-wrap gap-2">
        <UButton to="/api/editor/export" external download="scattafrase-content.json" variant="outline" color="neutral" class="sf-touch-target max-w-full whitespace-normal [overflow-wrap:anywhere]" data-testid="content-export">
          <Download class="h-4 w-4" aria-hidden="true" />{{ $t('editor.download') }}
        </UButton>
        <UButton to="/api/editor/export/local" external download="scattafrase-personal.json" variant="outline" color="neutral" class="sf-touch-target max-w-full whitespace-normal [overflow-wrap:anywhere]" data-testid="content-export-local">
          <Download class="h-4 w-4" aria-hidden="true" />{{ $t('editor.downloadLocal') }}
        </UButton>
      </div>
      <p class="text-xs text-sf-text-secondary">{{ $t('editor.exportLocalHelp') }}</p>
    </div>

    <div class="sf-surface flex flex-col gap-4 p-4">
      <h3 class="font-semibold">{{ $t('editor.import') }}</h3>
      <p class="text-sm text-sf-text-secondary">{{ $t('editor.importHelp') }}</p>
      <p class="text-xs text-sf-text-secondary" data-testid="import-limits">{{ $t('editor.importLimits', { p: formatPoints(limits.phrases), h: formatPoints(limits.hints), mb: mib(limits.fileBytes) }) }}</p>

      <div v-if="pending" role="status" class="flex flex-col gap-2 rounded-[var(--sf-radius-sm)] border border-sf-warning p-3 text-sm" data-testid="import-pending">
        <p>{{ pending.state === 'ready' ? $t('editor.pendingReady') : $t('editor.pendingReceiving', { done: pending.received, total: pending.parts }) }}</p>
        <div class="flex flex-wrap gap-2">
          <UButton v-if="pending.state === 'ready'" class="sf-touch-target" data-testid="import-pending-use" @click="usePending">{{ $t('editor.pendingContinue') }}</UButton>
          <UButton variant="outline" color="neutral" class="sf-touch-target" data-testid="import-pending-cancel" @click="cancelPending">{{ $t('editor.pendingCancel') }}</UButton>
        </div>
      </div>

      <div class="flex flex-col gap-1">
        <span class="text-sm font-medium">{{ $t('editor.json') }}</span>
        <div class="flex flex-wrap items-center gap-3">
          <input id="import-file" type="file" accept="application/json,.json" class="peer sr-only" :disabled="busy" data-testid="import-file" @change="onFile" />
          <label
            for="import-file"
            class="sf-touch-target inline-flex cursor-pointer items-center gap-2 rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3 text-sm font-medium peer-focus-visible:outline peer-focus-visible:outline-3 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-[var(--sf-color-cyan)]"
          >
            <FileUp class="h-4 w-4" aria-hidden="true" />{{ $t('editor.choose') }}
          </label>
          <span class="break-all text-sm text-sf-text-secondary" data-testid="import-file-name">{{ file?.name || $t('editor.none') }}</span>
        </div>
        <p v-if="readError" role="alert" class="text-sm text-sf-danger">{{ readError }}</p>
      </div>

      <div v-if="isPhraseFile" class="grid gap-3 sm:grid-cols-2">
        <div class="flex flex-col gap-1">
          <label for="import-language" class="text-sm font-medium">{{ $t('editor.targetLanguage') }}</label>
          <input id="import-language" v-model="language" autocomplete="off" :disabled="busy" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="import-language" />
        </div>
        <div class="flex flex-col gap-1">
          <label for="import-difficulty" class="text-sm font-medium">{{ $t('editor.targetDifficulty') }}</label>
          <input id="import-difficulty" v-model="difficulty" autocomplete="off" :disabled="busy" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" data-testid="import-difficulty" />
        </div>
      </div>

      <div class="flex flex-wrap gap-2">
        <UButton v-if="phase === 'idle' || phase === 'cancelled'" class="sf-touch-target" :disabled="!file || !targetValid" data-testid="import-preview" @click="analyze()">
          <Search class="h-4 w-4" aria-hidden="true" />{{ $t('editor.preview') }}
        </UButton>
        <UButton v-if="['hashing', 'uploading', 'analyzing'].includes(phase)" variant="outline" color="neutral" class="sf-touch-target" data-testid="import-cancel" @click="cancel">
          <X class="h-4 w-4" aria-hidden="true" />{{ $t('editor.cancel') }}
        </UButton>
      </div>

      <div v-if="['hashing', 'uploading', 'analyzing', 'committing'].includes(phase)" class="flex flex-col gap-1" role="status" aria-live="polite" data-testid="import-progress">
        <p class="text-sm">{{ $t('editor.step_' + phase) }}<template v-if="phase === 'uploading' || phase === 'hashing'"> · {{ $t('editor.partOf', { n: progress.done, total: progress.total }) }}</template></p>
        <progress class="h-2 w-full" :value="phase === 'uploading' || phase === 'hashing' ? percent : undefined" max="100" :aria-label="$t('editor.step_' + phase)" />
      </div>
      <p v-if="phase === 'cancelled'" role="status" class="text-sm text-sf-text-secondary" data-testid="import-cancelled">{{ $t('editor.importCancelled') }}</p>

      <div v-if="phase === 'failed'" role="alert" class="flex flex-col gap-2 rounded-[var(--sf-radius-sm)] border border-sf-danger p-3 text-sm" data-testid="import-failed">
        <p class="text-sf-danger" data-testid="import-error">{{ failure }}</p>
        <div class="flex flex-wrap gap-2">
          <UButton class="sf-touch-target" data-testid="import-retry" @click="retry">{{ $t('editor.retry') }}</UButton>
          <UButton variant="outline" color="neutral" class="sf-touch-target" data-testid="import-abandon" @click="abandon">{{ $t('editor.abandon') }}</UButton>
        </div>
      </div>

      <div v-if="analysis && (phase === 'ready' || phase === 'invalid' || phase === 'committing' || phase === 'committed')" class="flex flex-col gap-3 rounded-[var(--sf-radius-sm)] border p-3" :class="analysis.valid ? 'border-sf-border' : 'border-sf-danger'" data-testid="import-report">
        <p class="text-sm">
          <span class="font-medium">{{ file?.name }}</span>
          <span v-if="analysis.kind"> · {{ $t('editor.' + analysis.kind) }}</span>
          <span v-if="analysis.bundleVersion"> · v{{ analysis.bundleVersion }}</span>
        </p>
        <p class="text-sm" data-testid="import-summary">{{ $t('editor.importTotals', { p: formatPoints(analysis.totals.phrases), h: formatPoints(analysis.totals.hints), w: analysis.totals.wheels }) }}</p>
        <dl class="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3" data-testid="import-counts">
          <div v-for="key in COUNT_KEYS" :key="key" class="flex justify-between gap-2 border-b border-sf-border py-1">
            <dt>{{ $t('editor.count_' + key) }}</dt><dd class="font-mono" :data-testid="`import-count-${key}`">{{ formatPoints(analysis.phrases[key]) }}</dd>
          </div>
        </dl>
        <p v-if="analysis.phrases.duplicates > 0" class="text-xs text-sf-text-secondary">{{ $t('editor.duplicatesHelp') }}</p>
        <p v-if="retireNote" class="text-xs text-sf-text-secondary">{{ $t('editor.retiredHelp', { skipped: analysis.phrases.retired, official: analysis.phrases.retiredOfficial }) }}</p>
        <ul v-if="analysis.byCatalog.length" class="text-sm break-words" :aria-label="$t('editor.byCatalog')">
          <li v-for="row in analysis.byCatalog" :key="row.catalog + row.audience" data-testid="import-catalog-count">
            {{ catalogName(row.catalog) }} · {{ $t('editor.aud_' + row.audience) }} · {{ $t('editor.count_new') }}: {{ row.new }} · {{ $t('editor.count_changed') }}: {{ row.changed }} · {{ $t('editor.count_unchanged') }}: {{ row.unchanged }}
          </li>
        </ul>
        <div v-if="reclassified.total > 0" class="flex flex-col gap-1 text-sm" data-testid="import-reclassified">
          <p>{{ $t('editor.reclassifiedPreview', { n: formatPoints(reclassified.total) }) }}</p>
          <ul class="flex flex-wrap gap-x-4 text-sm">
            <li v-for="row in reclassified.byAudience" :key="row.audience" :data-testid="`import-reclassified-${row.audience}`">{{ $t('editor.reclassifiedTo', { audience: $t('editor.aud_' + row.audience), n: formatPoints(row.count) }) }}</li>
          </ul>
        </div>
        <p v-if="analysis.unknownCategories.length" class="text-xs text-sf-text-secondary break-words" data-testid="import-unknown-categories">{{ $t('editor.unknownCategories', { list: analysis.unknownCategories.join(', ') }) }}</p>
        <ul v-if="shownWarnings.length" class="flex flex-col gap-1 text-sm text-sf-warning">
          <li v-for="(warning, index) in shownWarnings" :key="index"><span class="font-mono">{{ warning.path || $t('editor.file') }}</span>: {{ detail(warning.message) }}</li>
        </ul>

        <template v-if="!analysis.valid">
          <p role="alert" class="flex items-center gap-2 text-sm font-medium text-sf-danger"><TriangleAlert class="h-4 w-4" aria-hidden="true" />{{ $t('editor.invalidImport') }}</p>
          <ul class="flex max-h-60 flex-col gap-1 overflow-auto text-sm text-sf-danger" data-testid="import-errors">
            <li v-for="(error, index) in analysis.errors" :key="index"><span class="font-mono">{{ error.path || $t('editor.file') }}</span>: {{ detail(error.message) }}</li>
          </ul>
          <UButton variant="outline" color="neutral" class="sf-touch-target self-start" data-testid="import-discard" @click="discard">{{ $t('editor.discardImport') }}</UButton>
        </template>

        <template v-else-if="phase !== 'committed'">
          <fieldset v-if="hasChanges" class="flex flex-col gap-2" :disabled="phase === 'committing'">
            <legend class="text-sm font-medium">{{ $t('editor.policyTitle') }}</legend>
            <label class="sf-touch-target flex items-center gap-3 rounded-[var(--sf-radius-sm)] border border-sf-border px-3">
              <input v-model="policy" type="radio" name="import-policy" value="keep" class="h-5 w-5 accent-[var(--sf-color-gold)]" data-testid="import-keep" />{{ $t('editor.keep') }}
            </label>
            <label class="sf-touch-target flex items-center gap-3 rounded-[var(--sf-radius-sm)] border border-sf-border px-3">
              <input v-model="policy" type="radio" name="import-policy" value="replace" class="h-5 w-5 accent-[var(--sf-color-gold)]" data-testid="import-replace" />{{ $t('editor.replace') }}
            </label>
          </fieldset>
          <p v-if="failure" role="alert" class="text-sm text-sf-danger" data-testid="import-commit-error">{{ failure }}</p>
          <div class="flex flex-wrap gap-2">
            <UButton v-if="staleAnalysis" class="sf-touch-target" data-testid="import-reanalyze" @click="analyzeAgain">{{ $t('editor.reanalyze') }}</UButton>
            <UButton v-else class="sf-touch-target" :loading="phase === 'committing'" data-testid="import-commit" @click="confirmOpen = true">{{ $t('editor.import') }}</UButton>
            <UButton variant="outline" color="neutral" class="sf-touch-target" :disabled="phase === 'committing'" data-testid="import-discard" @click="discard">{{ $t('editor.discardImport') }}</UButton>
          </div>
        </template>

        <div v-if="phase === 'committed' && applied" class="flex flex-col gap-2 rounded-[var(--sf-radius-sm)] border border-sf-success p-3 text-sm" role="status" data-testid="import-result">
          <p class="font-medium text-sf-success">{{ $t('editor.imported') }}</p>
          <p>{{ $t('editor.resultCounts', { added: applied.phrasesAdded, replaced: applied.phrasesReplaced, kept: applied.phrasesKept, same: applied.phrasesUnchanged }) }}</p>
          <p v-if="applied.classified">{{ $t('editor.resultClassified', { n: applied.classified }) }}</p>
          <p v-if="applied.reclassified" data-testid="import-result-reclassified">{{ $t('editor.resultReclassified', { n: applied.reclassified }) }}</p>
          <p data-testid="import-result-now">{{ $t('editor.resultNow', { total: formatPoints(content.phrases.counts.total), playable: formatPoints(content.phrases.counts.playable) }) }}</p>
          <p class="text-xs text-sf-text-secondary">{{ $t('editor.resultBackup') }}</p>
          <UButton variant="outline" color="neutral" class="sf-touch-target self-start" data-testid="import-another" @click="reset()">{{ $t('editor.importAnother') }}</UButton>
        </div>
      </div>
    </div>

    <UModal
      v-model:open="confirmOpen"
      :title="$t('editor.confirmImport')"
      :description="analysis ? $t('editor.importInfo', { p: analysis.totals.phrases, w: analysis.totals.wheels, choice: $t('editor.' + policy) }) : ''"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="sf-touch-target" @click="confirmOpen = false">{{ $t('editor.cancel') }}</UButton>
          <UButton class="sf-touch-target" data-testid="import-confirm" @click="confirmImport">{{ $t('editor.import') }}</UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
