<script setup lang="ts">
const { t } = useI18n()
import { PLAN_BYTES, type PlanLibrary } from '#shared/game/plans'
import example from '../../../examples/presets/serata_classica.json'
import { type HostCatalog, type HostSettings } from '#shared/game/contract'
import { MAX_PLANNED_ROUNDS } from '#shared/game/rules'
import { modeHasWheel } from '#shared/game/player'
import { audienceSources } from '../../composables/audienceSetup'
import { EveningPlanSchema, birthdayPlan, readPreset, readPlanFile, readyPlans, withPlanSources, planAvailability, planProblem, type EveningPlan } from '../../composables/eveningPlan'
import type { SetupConfig, HostSend } from '../../composables/hostActions'

const props = defineProps<{ catalog: HostCatalog; ordinal: number; config: SetupConfig; settings: HostSettings; send: HostSend }>()
const emit = defineEmits<{ apply: [config: SetupConfig] }>()
const storageKey = 'scattafrase.host.plans.v1'
// Plans saved in this browser under the previous storage key remain readable (the next save uses the current key).
const draft = ref<EveningPlan>({ name: '', rows: [] })
const saved = ref<EveningPlan[]>([])
const message = ref('')
const dirty = ref(false)
const writable = ref(false)
const confirm = ref('')
const name = computed(() => draft.value.name.trim())
const checks = computed(() => draft.value.rows.map(row => planProblem(row, props.catalog, t)))
function read() {
  const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
  return EveningPlanSchema.array().parse(data)
}
defineExpose({ draft, checks })
const templates = computed(() => readyPlans().map((plan, i) => withPlanSources({ ...plan, name: t('setup.preset' + i) }, props.config)))
const sources = computed(() => [props.config.sourceKey, ...(props.config.additionalSources ?? []).map(s => s.language + '/' + s.difficulty)].join(' + '))
function applySources() {
  draft.value.rows = withPlanSources({ ...draft.value, name: name.value || 'draft' }, props.config).rows
  change()
}
const hasFamily = computed(() => audienceSources(props.catalog, 'family').length > 0)
function loadBirthday() {
  try {
    load(birthdayPlan(t('setup.birthdayName'), props.catalog))
    dirty.value = true
    message.value = t('setup.birthdayLoaded')
  } catch { message.value = t('setup.failed') }
}
const legacy = ref<EveningPlan[]>([])
const revision = ref(0)
const saving = ref(false)
function accept(data: PlanLibrary) {
  saved.value = data.plans
  revision.value = data.revision
  writable.value = true
}
onMounted(async () => {
  try { legacy.value = read() } catch { /* local browser storage is optional */ }
  try {
    accept(await $fetch<PlanLibrary>('/api/session/plans'))
    const recent = saved.value.at(-1)
    if (recent && !dirty.value && !draft.value.rows.length) load(recent)
  } catch {
    message.value = t('setup.storage')
  }
})
function change() {
  dirty.value = true
  message.value = t('setup.unsaved')
  confirm.value = ''
}
function load(plan: EveningPlan) {
  draft.value = EveningPlanSchema.parse(plan)
  dirty.value = false
  confirm.value = ''
  message.value = t('setup.pickRow')
}
function fileData(plan: EveningPlan) {
  const blob = new Blob([JSON.stringify({ format: 'scattafrase-plan', version: 1, plan })], { type: 'application/json' })
  if (blob.size > PLAN_BYTES) throw Error()
  return blob
}
function download() {
  try {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(fileData(EveningPlanSchema.parse(draft.value)))
    link.download = 'scaletta.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 5000)
  } catch { message.value = t('setup.size') }
}
async function save(remove = false) {
  if (saving.value || !writable.value) return
  const action = remove ? 'elimina' : 'sostituisci'
  if (saved.value.some(p => p.name === name.value) && confirm.value !== action) {
    confirm.value = action
    message.value = t('setup.again')
    return
  }
  saving.value = true
  try {
    const body = remove ? { action: 'remove', name: name.value } : { action: 'save', plan: EveningPlanSchema.parse(draft.value) }
    if (body.plan) fileData(body.plan)
    accept(await $fetch<PlanLibrary>('/api/session/plans', { method: 'POST', body: { ...body, revision: revision.value } }))
    dirty.value = remove
    message.value = remove ? t('setup.deleted') : t('setup.saved')
  } catch (error) {
    message.value = (error as {status?: number}).status === 409
      ? t('setup.stale')
      : t('setup.failed')
  } finally { saving.value = false; confirm.value = '' }
}
function capture(index?: number) {
  const error = planProblem(props.config, props.catalog, t)
  if (error) { message.value = error; return }
  const wheel = props.catalog.wheels.find(w => w.id === props.config.wheelId)
  const copy = JSON.parse(JSON.stringify(props.config)) as SetupConfig
  if (wheel && modeHasWheel(copy.mode)) copy.activeBonuses ??= [...wheel.defaultActiveBonusTypes]
  if (index !== undefined) draft.value.rows[index] = copy
  else if (draft.value.rows.length < MAX_PLANNED_ROUNDS) draft.value.rows.push(copy)
  change()
}
function moveUp(index: number) {
  const [item] = draft.value.rows.splice(index, 1)
  if (item) draft.value.rows.splice(index - 1, 0, item)
  change()
}
function apply(index: number) {
  const plan = draft.value
  const row = plan.rows[index]
  if (!row || planProblem(row, props.catalog, t)) return
  emit('apply', { ...JSON.parse(JSON.stringify(row)), planned: String(plan.rows.length) })
  message.value = t('setup.moved', { n: index + 1 })
}
async function fromFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    if (file.size > PLAN_BYTES) throw Error()
    const preset = readPlanFile(JSON.parse(await file.text()))
    if (dirty.value) return
    load(preset)
  } catch { message.value = t('setup.badPlan') }
}
</script>

<template>
  <details class="rounded-xl border border-sf-border bg-sf-surface-2 p-3" data-testid="evening-plan">
    <summary class="sf-touch-target cursor-pointer font-semibold">{{ $t('setup.playlist') }} {{ draft.rows.length }} {{ $t('setup.rounds') }} {{ dirty ? t('setup.dirty') : '' }}</summary>
    <fieldset :disabled="saving" class="mt-2 grid min-w-0 gap-3 text-sm">
      <p>{{ $t('setup.how') }}</p>
      <p class="break-all" data-testid="template-sources">{{ $t('setup.template') }} {{ sources }}</p>
      <UButton v-if="draft.rows.length" variant="outline" data-testid="plan-sources" @click="applySources">{{ $t('setup.apply') }}</UButton>
      <div class="flex flex-wrap gap-2">
        <UButton v-for="p in templates" :key="p.name" variant="outline" :disabled="dirty" @click="load(p)">{{ p.name }} · {{ p.rows.length }}</UButton>
        <UButton v-for="p in legacy" :key="'local-'+p.name" variant="outline" :disabled="dirty" @click="load(p)">{{ $t('setup.browser') }} {{ p.name }}</UButton>
        <UButton variant="outline" :disabled="dirty" @click="load(readPreset(example))">{{ $t('setup.classic') }}</UButton>
        <UButton v-for="plan of saved" :key="plan.name" :disabled="dirty" class="max-w-full break-all" variant="outline" @click="load(plan)">{{ plan.name }}</UButton>
      </div>
      <div v-if="hasFamily" class="grid gap-1 rounded-lg border border-sf-border p-2" data-testid="birthday-preset">
        <p class="text-xs text-sf-text-secondary">{{ $t('setup.birthdayDesc') }} {{ $t('setup.birthdayNoData') }}</p>
        <UButton class="sf-touch-target justify-center" variant="outline" :disabled="dirty" data-testid="birthday-apply" @click="loadBirthday">{{ $t('setup.birthdayApply') }}</UButton>
      </div>
      <label class="min-w-0">{{ $t('setup.open') }}
        <input type="file" data-testid="plan-import" accept=".json" class="block w-full" :disabled="dirty" @change="fromFile" />
      </label>
      <label>{{ $t('setup.name') }}
        <input v-model="draft.name" maxlength="60" class="sf-touch-target block w-full rounded-lg border border-sf-border bg-sf-background px-2" data-testid="plan-name" @input="change" />
      </label>
      <div v-if="draft.cost !== undefined || draft.hints !== undefined" class="flex flex-wrap gap-2">
        <UButton v-if="draft.cost !== undefined" variant="outline" :disabled="settings.vowelCost === draft.cost" @click="send('vowel:set-cost', { cost: draft.cost }, t('setup.costDone'))">{{ $t('setup.vowels') }} {{ draft.cost }} €</UButton>
        <UButton v-if="draft.hints !== undefined" variant="outline" :disabled="settings.showHints === draft.hints" @click="send('hint:toggle', { enabled: draft.hints }, t('setup.hintDone'))">{{ $t('setup.hints') }} {{ draft.hints ? t('setup.on') : t('setup.off') }}</UButton>
      </div>
      <ol class="grid gap-2">
        <li v-for="(row,i) in draft.rows" :key="i" class="grid gap-2 rounded-lg border p-2" :class="i+1 === ordinal ? 'border-sf-gold' : 'border-sf-border'" data-testid="plan-row">
          <strong>{{ i + 1 }} · {{ t('modes.' + row.mode) }} {{ i+1 === ordinal ? t('setup.scheduled') : '' }}<template v-if="(row as SetupConfig).audience"> · {{ t('setup.aud_' + (row as SetupConfig).audience) }}</template></strong>
          <p class="break-all">{{ [row.sourceKey, ...(row.additionalSources ?? []).map(s => s.language + '/' + s.difficulty)].join(' + ') }} · {{ row.tag || t('setup.any') }}<template v-if="modeHasWheel(row.mode)"> · {{ row.wheelId }}</template>
            <template v-if="row.mode === 'timed'"> · {{ row.timeModes.timedPhraseLimit }} {{ $t('setup.phrases') }} {{ row.timeModes.timedDuration }} {{ $t('setup.second') }}</template>
            <template v-if="row.mode === 'reveal_rounds'"> · {{ row.revealPrize }} €</template>
          </p>
          <p v-for="item of planAvailability(row, catalog)" :key="item.key" class="break-all" data-testid="plan-availability">{{ item.key }} · {{ $t('count', item.unused) }} / {{ item.total }}</p>
          <p v-if="checks[i]" class="text-sf-warning" role="alert">#{{ i + 1 }} · {{ checks[i] }}{{ $t('setup.replaceHelp') }}</p>
          <div class="flex flex-wrap gap-2">
            <UButton :disabled="!!checks[i]" data-testid="plan-use" @click="apply(i)">{{ $t('setup.use') }}</UButton>
            <UButton variant="outline" @click="capture(i)">{{ $t('setup.replace') }}</UButton>
            <UButton v-if="i" variant="ghost" :aria-label="t('setup.up', { n: i + 1 })" @click="moveUp(i)">↑</UButton>
            <UButton variant="ghost" color="error" @click="draft.rows.splice(i,1);change()">{{ $t('setup.remove') }}</UButton>
          </div>
        </li>
      </ol>
      <UButton class="sf-touch-target justify-center" variant="outline" :disabled="draft.rows.length >= MAX_PLANNED_ROUNDS" data-testid="plan-add" @click="capture()">{{ $t('setup.add') }}</UButton>
      <div class="flex flex-wrap gap-2">
        <UButton variant="outline" :disabled="!name || !draft.rows.length" data-testid="plan-export" @click="download">{{ $t('setup.export') }}</UButton>
        <UButton :disabled="!writable || !name || !draft.rows.length" data-testid="plan-save" @click="save()">{{ confirm === 'sostituisci' ? t('setup.overwrite') : t('setup.savePlan') }}</UButton>
        <UButton v-if="saved.some(p => p.name === name)" variant="ghost" color="error" @click="save(true)">{{ confirm === 'elimina' ? t('setup.confirmDelete') : t('setup.deletePlan') }}</UButton>
        <UButton v-if="confirm" variant="ghost" @click="confirm = '';message = ''">{{ $t('setup.cancel') }}</UButton>
        <UButton v-if="dirty || draft.rows.length" variant="ghost" @click="draft = { name: '', rows: [] };dirty = false;confirm = '';message = ''">{{ dirty ? t('setup.discard') : t('setup.newPlan') }}</UButton>
      </div>
      <p role="status" class="text-sf-cyan">{{ message }}</p>
    </fieldset>
  </details>
</template>
