<script setup lang="ts">
const { region } = useGameLocale()
import { RotateCcw, TriangleAlert } from '@lucide/vue'
import type { BackupListResponse, BackupSummary, EditorContentView, EditorMutationResponse } from '#shared/content/editor'
import { backupReasonLabel, editorApi, formatBackupDate, type EditorResult } from '../../composables/contentEditor'

const { t } = useI18n()
const { editorError } = useEditorMessages()

/**
 * Content backups: the most recent automatic backups
 * (taken before every write) and a confirmed restore, itself backed up first.
 * A damaged backup is listed but cannot be restored.
 */
const props = defineProps<{
  content: EditorContentView
  run: (operation: string, body: unknown, success: string) => Promise<EditorResult<EditorMutationResponse>>
}>()

const list = ref<BackupListResponse | null>(null)
const loadError = ref('')
const target = ref<BackupSummary | null>(null)
const restoring = ref(false)

async function load(): Promise<void> {
  const result = await editorApi<BackupListResponse>('GET', 'backups')
  if (result.ok) {
    list.value = result.data
    loadError.value = ''
  } else loadError.value = editorError(result)
}

onMounted(load)
// Every write adds a backup: refresh the list when the content changes.
watch(() => props.content.revision, load)

const confirmOpen = computed({
  get: () => target.value !== null,
  set: (open: boolean) => {
    if (!open) target.value = null
  }
})

async function confirmRestore(): Promise<void> {
  const backup = target.value
  if (!backup || restoring.value) return
  target.value = null
  restoring.value = true
  await props.run('backups/restore', { id: backup.id, revision: props.content.revision, confirm: true }, t('editor.restored', { date: formatBackupDate(backup.createdAt, region.value) }))
  restoring.value = false
  await load()
}
</script>

<template>
  <section class="flex flex-col gap-4" aria-labelledby="content-backups-title" data-testid="content-backups">
    <h2 id="content-backups-title" class="wg-display text-2xl">{{ $t('editor.backups') }}</h2>
    <p class="text-sm text-wg-text-secondary">
      {{ $t('editor.backupInfo', { n: list?.retention ?? 20 }) }}
    </p>
    <p v-if="loadError" role="alert" class="text-sm text-wg-danger">{{ loadError }}</p>
    <p v-else-if="!list" role="status" class="text-wg-text-secondary">{{ $t('editor.loading') }}</p>
    <p v-else-if="list.backups.length === 0" class="wg-surface p-4 text-wg-text-secondary" data-testid="backup-empty">{{ $t('editor.noBackups') }}</p>
    <ul v-else class="flex flex-col gap-2" :aria-label="$t('editor.backupList')">
      <li v-for="backup in list.backups" :key="backup.id" class="wg-surface flex flex-wrap items-center justify-between gap-3 p-3" data-testid="backup-row" :data-id="backup.id">
        <div class="min-w-0">
          <p class="font-medium">{{ backup.valid ? formatBackupDate(backup.createdAt, region) : backup.id }}</p>
          <p v-if="backup.valid" class="text-sm text-wg-text-secondary">{{ backupReasonLabel(backup.reason, t) }} · {{ backup.files }} {{ $t('editor.files') }}</p>
          <p v-else class="flex items-center gap-2 text-sm text-wg-warning"><TriangleAlert class="h-4 w-4" aria-hidden="true" />{{ $t('editor.damaged') }}</p>
        </div>
        <UButton variant="outline" color="neutral" class="wg-touch-target" :disabled="!backup.valid || restoring" :aria-label="$t('editor.restoreDate', { date: formatBackupDate(backup.createdAt, region) })" data-testid="backup-restore" @click="target = backup">
          <RotateCcw class="h-4 w-4" aria-hidden="true" />{{ $t('editor.restore') }}
        </UButton>
      </li>
    </ul>

    <UModal
      v-model:open="confirmOpen"
      :title="$t('editor.restoreTitle')"
      :description="target ? $t('editor.restoreInfo', { date: formatBackupDate(target.createdAt, region) }) : ''"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="wg-touch-target" @click="target = null">{{ $t('editor.cancel') }}</UButton>
          <UButton color="warning" class="wg-touch-target" data-testid="backup-restore-confirm" @click="confirmRestore">{{ $t('editor.restore') }}</UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
