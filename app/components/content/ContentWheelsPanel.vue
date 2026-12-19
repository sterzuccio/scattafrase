<script setup lang="ts">
import { ArrowDown, ArrowUp, Plus, Trash2, TriangleAlert, X } from '@lucide/vue'
import { CONTENT_SEGMENT_PATTERN, EDITOR_LIMITS, type EditorContentView, type EditorMutationResponse, type EditorWheel, type FieldIssue } from '#shared/content/editor'
import { BONUS_REGISTRY } from '#shared/game/bonuses'
import { isCoreSegmentType, isMonetarySegmentType } from '#shared/schemas/content'
import { parseAmount } from '../../composables/hostActions'
import { exactIssue, issueFor, plural, type EditorResult } from '../../composables/contentEditor'

const { t } = useI18n()
const { editorError, detail } = useEditorMessages()

/**
 * Wheel editor: name and ordered sectors (money and jackpot with an
 * amount, negative sectors, lose turn and the bonus sectors of the registry).
 * The standard wheel and the last usable wheel cannot be deleted.
 * The server validates and generates the sector ids.
 */
const props = defineProps<{
  content: EditorContentView
  run: (operation: string, body: unknown, success: string) => Promise<EditorResult<EditorMutationResponse>>
}>()

const { formatPoints } = useGameLocale()
const TYPES = computed(() => [
  ...['money', 'jackpot', 'bankrupt_round', 'bankrupt_total', 'lose_turn'].map(value => ({ value, label: t('editor.' + value) })),
  ...BONUS_REGISTRY.definitions.filter(({ enabled }) => enabled).map(({ id }) => ({ value: id, label: t('editor.bonusType', { name: t('bonus.' + id) }) }))
])

type SegmentRow = { id: string | null; type: string; value: string }
type Form = { id: string; existing: boolean; revision: string | null; name: string; segments: SegmentRow[] }

const form = ref<Form | null>(null)
const formIssues = ref<FieldIssue[]>([])
const formError = ref('')
const saving = ref(false)
const deleteTarget = ref<EditorWheel | null>(null)

const wheels = computed(() => props.content.wheels.items)
const issue = (path: string) => issueFor(formIssues.value, path)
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

function summary(wheel: EditorWheel): string {
  return wheel.segments.map(({ type, value }) => {
    if (type === 'money') return formatPoints(value ?? 0)
    if (isCoreSegmentType(type)) return t('editor.' + type)
    if (type === 'double') return 'x2'
    return BONUS_REGISTRY.get(type) ? t('bonus.' + type) : type
  }).join(' · ')
}

function openCreate(): void {
  form.value = { id: '', existing: false, revision: null, name: '', segments: [{ id: null, type: 'money', value: '500' }, { id: null, type: 'bankrupt_round', value: '' }] }
  formIssues.value = []
  formError.value = ''
}

function openEdit(wheel: EditorWheel): void {
  form.value = { id: wheel.id, existing: true, revision: wheel.revision, name: wheel.name, segments: wheel.segments.map((segment) => ({ id: segment.id, type: segment.type, value: segment.value === null ? '' : String(segment.value) })) }
  formIssues.value = []
  formError.value = ''
}

function move(index: number, delta: number): void {
  const segments = form.value?.segments
  if (!segments) return
  const target = index + delta
  if (target < 0 || target >= segments.length) return
  const [row] = segments.splice(index, 1)
  if (row) segments.splice(target, 0, row)
}

async function save(): Promise<void> {
  const current = form.value
  if (!current || saving.value) return
  const wheel = {
    name: current.name,
    segments: current.segments.map((segment) => ({ id: segment.id, type: segment.type, value: isMonetarySegmentType(segment.type) ? parseAmount(segment.value) : null }))
  }
  saving.value = true
  const result = current.existing
    ? await props.run('wheels/update', { id: current.id, revision: current.revision, wheel }, t('editor.wheelSaved', { name: current.name }))
    : await props.run('wheels/create', { id: current.id.trim(), wheel }, t('editor.wheelCreated', { name: current.name }))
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
  await props.run('wheels/delete', { id: target.id, revision: target.revision, confirm: true }, t('editor.wheelDeleted', { name: target.name }))
}
</script>

<template>
  <section class="flex flex-col gap-4" aria-labelledby="content-wheels-title" data-testid="content-wheels">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 id="content-wheels-title" class="wg-display text-2xl">{{ $t('editor.wheels') }} <span class="text-base text-wg-text-secondary">({{ wheels.length }})</span></h2>
      <UButton class="wg-touch-target" data-testid="wheel-new" @click="openCreate"><Plus class="h-4 w-4" aria-hidden="true" />{{ $t('editor.newWheel') }}</UButton>
    </div>

    <p v-if="wheels.length === 0" class="wg-surface p-4 text-wg-text-secondary">{{ $t('editor.noWheels') }}</p>
    <ul v-else class="flex flex-col gap-2" :aria-label="$t('editor.wheelList')">
      <li v-for="wheel in wheels" :key="wheel.id" class="wg-surface flex flex-col gap-2 p-3" data-testid="wheel-row" :data-id="wheel.id">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <p class="wg-display text-lg">{{ wheel.name }}</p>
            <p class="text-xs text-wg-text-secondary"><span class="font-mono">{{ wheel.id }}</span> · {{ plural(wheel.segments.length, $t('editor.segmentOne'), $t('editor.segmentMany')) }}<span v-if="wheel.isStandard"> {{ $t('editor.standard') }}</span></p>
          </div>
          <div class="flex gap-2">
            <UButton variant="outline" color="neutral" class="wg-touch-target" :aria-label="$t('editor.editItem', { id: wheel.name })" data-testid="wheel-edit" @click="openEdit(wheel)">{{ $t('editor.edit') }}</UButton>
            <UButton
              variant="outline"
              color="error"
              class="wg-touch-target"
              :aria-label="$t('editor.deleteItem', { id: wheel.name })"
              :disabled="!wheel.deletable"
              :title="wheel.deletable ? undefined : $t(wheel.isStandard ? 'editor.protected' : 'editor.last')"
              data-testid="wheel-delete"
              @click="deleteTarget = wheel"
            >
              <Trash2 class="h-4 w-4" aria-hidden="true" />
            </UButton>
          </div>
        </div>
        <p class="break-words text-sm text-wg-text-secondary">{{ summary(wheel) }}</p>
        <p v-if="!wheel.deletable" class="text-xs text-wg-text-secondary">{{ $t(wheel.isStandard ? 'editor.protected' : 'editor.last') }}</p>
        <p v-for="problem in wheel.problems" :key="problem" class="flex items-start gap-2 text-sm text-wg-warning"><TriangleAlert class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{{ detail(problem) }}</p>
      </li>
    </ul>

    <UModal v-model:open="formOpen" :title="form?.existing ? $t('editor.editWheel', { id: form.id }) : $t('editor.newWheel')" :description="$t('editor.wheelInfo')">
      <template #body>
        <form v-if="form" id="wheel-form" class="flex flex-col gap-4" novalidate data-testid="wheel-form" @submit.prevent="save">
          <p v-if="formError" role="alert" class="text-sm text-wg-danger" data-testid="wheel-form-error">{{ formError }}</p>
          <div v-if="!form.existing" class="flex flex-col gap-1">
            <label for="wheel-id" class="text-sm font-medium">{{ $t('editor.wheelId') }}</label>
            <input id="wheel-id" v-model="form.id" autocomplete="off" class="wg-touch-target rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3 font-mono" :aria-invalid="!!issue('id') || (form.id !== '' && !CONTENT_SEGMENT_PATTERN.test(form.id))" data-testid="wheel-id" />
            <p class="text-xs" :class="issue('id') ? 'text-wg-danger' : 'text-wg-text-secondary'">{{ issue('id') ?? $t('editor.idHelp') }}</p>
          </div>
          <div class="flex flex-col gap-1">
            <label for="wheel-name" class="text-sm font-medium">{{ $t('editor.name') }}</label>
            <input id="wheel-name" v-model="form.name" autocomplete="off" :maxlength="EDITOR_LIMITS.wheelNameMax + 10" class="wg-touch-target rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3" :aria-invalid="!!issue('name')" data-testid="wheel-name" />
            <p v-if="issue('name')" class="text-xs text-wg-danger">{{ issue('name') }}</p>
          </div>

          <fieldset class="flex flex-col gap-2">
            <legend class="text-sm font-medium">{{ $t('editor.ordered') }}{{ form.segments.length }}/{{ EDITOR_LIMITS.segmentsMax }})</legend>
            <p v-if="exactIssue(formIssues, 'segments')" class="text-xs text-wg-danger">{{ exactIssue(formIssues, 'segments') }}</p>
            <div v-for="(segment, index) in form.segments" :key="segment.id ?? `new-${index}`" class="flex flex-col gap-2 rounded-[var(--wg-radius-sm)] border border-wg-border p-2" data-testid="segment-row">
              <div class="flex flex-wrap items-center gap-2">
                <span class="w-6 text-right text-sm text-wg-text-secondary">{{ index + 1 }}</span>
                <label :for="`segment-type-${index}`" class="sr-only">{{ $t('editor.type') }} {{ index + 1 }}</label>
                <select :id="`segment-type-${index}`" v-model="segment.type" class="wg-touch-target min-w-0 flex-1 rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3" data-testid="segment-type">
                  <option v-for="type in TYPES" :key="type.value" :value="type.value">{{ type.label }}</option>
                </select>
                <template v-if="isMonetarySegmentType(segment.type)">
                  <label :for="`segment-value-${index}`" class="sr-only">{{ $t('editor.amount') }} {{ index + 1 }} {{ $t('editor.euros') }}</label>
                  <input :id="`segment-value-${index}`" v-model="segment.value" inputmode="numeric" class="wg-touch-target w-28 rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3 text-right" data-testid="segment-value" />
                  <span aria-hidden="true">€</span>
                </template>
              </div>
              <div class="flex gap-1">
                <UButton variant="ghost" color="neutral" class="wg-touch-target" :aria-label="$t('editor.up', { n: index + 1 })" :disabled="index === 0" @click="move(index, -1)"><ArrowUp class="h-4 w-4" aria-hidden="true" /></UButton>
                <UButton variant="ghost" color="neutral" class="wg-touch-target" :aria-label="$t('editor.down', { n: index + 1 })" :disabled="index === form.segments.length - 1" @click="move(index, 1)"><ArrowDown class="h-4 w-4" aria-hidden="true" /></UButton>
                <UButton variant="ghost" color="neutral" class="wg-touch-target" :aria-label="$t('editor.remove', { n: index + 1 })" @click="form.segments.splice(index, 1)"><X class="h-4 w-4" aria-hidden="true" /></UButton>
              </div>
              <p v-if="issue(`segments[${index}]`)" class="text-xs text-wg-danger">{{ issue(`segments[${index}]`) }}</p>
            </div>
            <UButton
              variant="outline"
              color="neutral"
              class="wg-touch-target self-start"
              :disabled="form.segments.length >= EDITOR_LIMITS.segmentsMax"
              data-testid="segment-add"
              @click="form.segments.push({ id: null, type: 'money', value: '500' })"
            >
              <Plus class="h-4 w-4" aria-hidden="true" />{{ $t('editor.add') }}
            </UButton>
          </fieldset>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="wg-touch-target" @click="form = null">{{ $t('editor.cancel') }}</UButton>
          <UButton type="submit" form="wheel-form" class="wg-touch-target" :loading="saving" data-testid="wheel-save">{{ $t('editor.save') }}</UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="deleteOpen"
      :title="$t('editor.deleteWheel')"
      :description="deleteTarget ? $t('editor.deleteWheelInfo', { name: deleteTarget.name, id: deleteTarget.id }) : ''"
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton variant="ghost" color="neutral" class="wg-touch-target" @click="deleteTarget = null">{{ $t('editor.cancel') }}</UButton>
          <UButton color="error" class="wg-touch-target" data-testid="wheel-delete-confirm" @click="confirmDelete">{{ $t('editor.delete') }}</UButton>
        </div>
      </template>
    </UModal>
  </section>
</template>
