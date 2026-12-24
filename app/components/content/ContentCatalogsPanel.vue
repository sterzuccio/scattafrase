<script setup lang="ts">
import { RotateCcw, TriangleAlert } from '@lucide/vue'
import type { EditorContentView, EditorMutationResponse } from '#shared/content/editor'
import type { EditorResult } from '../../composables/contentEditor'

const { t } = useI18n()
const { formatPoints } = useGameLocale()
const { languageName } = useGameLocale()

/**
 * Official catalogs (read-only, shipped with the app): status, counts and the
 * local on/off switch, plus the official solutions the user has hidden (each one
 * restorable). Switching a catalog off hides its records from every audience
 * without deleting anything; saved configurations that depend on it are reported
 * by the server (NO_PHRASES), never repaired silently.
 */
const props = defineProps<{
  content: EditorContentView
  run: (operation: string, body: unknown, success: string) => Promise<EditorResult<EditorMutationResponse>>
}>()

const catalogs = computed(() => props.content.phrases.catalogs ?? [])
const hidden = computed(() => props.content.phrases.hidden ?? [])
const counts = computed(() => props.content.phrases.counts)
const busy = ref('')
const catalogName = (id: string) => t('editor.catalog_' + id.replace('-', '_'))

async function toggle(id: (typeof catalogs.value)[number]['id'], enabled: boolean): Promise<void> {
  if (busy.value) return
  busy.value = id
  await props.run('catalogs/toggle', { catalog: id, enabled, revision: props.content.revision }, t(enabled ? 'editor.catalogOn' : 'editor.catalogOff', { name: catalogName(id) }))
  busy.value = ''
}
async function restore(id: string): Promise<void> {
  if (busy.value) return
  busy.value = id
  await props.run('phrases/restore-official', { id, revision: props.content.revision, confirm: true }, t('editor.restoredOne', { id }))
  busy.value = ''
}
</script>

<template>
  <section class="flex flex-col gap-4" aria-labelledby="content-catalogs-title" data-testid="content-catalogs">
    <h2 id="content-catalogs-title" class="sf-display text-2xl">{{ $t('editor.catalogs') }}</h2>
    <p class="text-sm text-sf-text-secondary">{{ $t('editor.catalogsHelp') }}</p>

    <dl v-if="counts" class="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4" data-testid="catalog-counts">
      <div v-for="key in ['total', 'playable', 'official', 'modified', 'personal', 'classic', 'junior', 'family']" :key="key" class="flex justify-between gap-2 border-b border-sf-border py-1">
        <dt>{{ $t('editor.stat_' + key) }}</dt><dd class="font-mono" :data-testid="`stat-${key}`">{{ formatPoints(counts[key as keyof typeof counts]) }}</dd>
      </div>
    </dl>

    <ul class="flex flex-col gap-2" :aria-label="$t('editor.catalogs')">
      <li v-for="catalog in catalogs" :key="catalog.id" class="sf-surface flex flex-col gap-2 p-3" data-testid="catalog-row" :data-id="catalog.id">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="font-semibold [overflow-wrap:anywhere]">{{ catalogName(catalog.id) }}</p>
            <p class="text-xs text-sf-text-secondary">
              {{ formatPoints(catalog.phrases) }} {{ $t('editor.phrases') }} · {{ formatPoints(catalog.hints) }} {{ $t('editor.hintMany') }}
              <template v-if="catalog.languages.length"> · {{ catalog.languages.map(languageName).join(', ') }}</template>
            </p>
          </div>
          <label class="sf-touch-target flex items-center gap-2 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-sf-cyan">
            <input type="checkbox" class="h-5 w-5 accent-[var(--sf-color-gold)]" :checked="catalog.enabled" :disabled="catalog.status !== 'ok' || busy !== ''" :aria-label="$t('editor.catalogSwitch', { name: catalogName(catalog.id) })" data-testid="catalog-toggle" @change="toggle(catalog.id, ($event.target as HTMLInputElement).checked)" />
            {{ catalog.enabled ? $t('editor.catalogEnabled') : $t('editor.catalogDisabled') }}
          </label>
        </div>
        <p v-if="catalog.status !== 'ok'" class="flex items-start gap-2 text-sm text-sf-warning" data-testid="catalog-issue">
          <TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{{ $t('editor.catalogStatus_' + catalog.status) }}
        </p>
      </li>
    </ul>

    <div class="flex flex-col gap-2">
      <h3 class="font-semibold">{{ $t('editor.hiddenTitle') }} ({{ hidden.length }})</h3>
      <p class="text-sm text-sf-text-secondary">{{ $t('editor.hiddenHelp') }}</p>
      <ul v-if="hidden.length" class="flex flex-col gap-1" data-testid="hidden-list">
        <li v-for="item in hidden" :key="item.id" class="flex flex-wrap items-center justify-between gap-2 rounded-[var(--sf-radius-sm)] border border-sf-border px-3 py-1 text-sm" data-testid="hidden-row">
          <span class="font-mono [overflow-wrap:anywhere]">{{ item.id }}</span>
          <span class="text-xs text-sf-text-secondary">{{ catalogName(item.catalog) }} · {{ item.language.toUpperCase() }} · {{ item.difficulty }}</span>
          <UButton variant="outline" color="neutral" class="sf-touch-target" :disabled="busy !== ''" :aria-label="$t('editor.restoreItem', { id: item.id })" data-testid="hidden-restore" @click="restore(item.id)">
            <RotateCcw class="h-4 w-4" aria-hidden="true" />{{ $t('editor.restoreOfficial') }}
          </UButton>
        </li>
      </ul>
      <p v-else class="text-sm text-sf-text-secondary">{{ $t('editor.hiddenNone') }}</p>
    </div>
  </section>
</template>
