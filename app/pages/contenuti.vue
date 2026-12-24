<script setup lang="ts">
import { LockKeyhole, LogOut, MonitorSmartphone, TriangleAlert } from '@lucide/vue'
import type { EditorChangesResponse, EditorContentView, EditorMutationResponse, EditorSessionResponse, EditorViewDelta } from '#shared/content/editor'
import { applyEditorDelta } from '#shared/content/editor-delta'
import { editorApi, type EditorResult } from '../composables/contentEditor'

const { t } = useI18n()
const { editorError, detail } = useEditorMessages()

/**
 * Content editors ("Contenuti"): phrases with hints, wheels,
 * import/export and backups. Separate from Host, Board and Player: access is
 * decided by the server (editor password session, or the server machine when
 * no password is configured). Composed from the canonical tokens and
 * components: no dedicated concept exists (deviation to validate).
 */
useHead(() => ({ title: t('editor.title') + ' · ScattaFrase' }))

type Tab = 'phrases' | 'catalogs' | 'wheels' | 'transfer' | 'backups'
const TABS: Array<{ value: Tab }> = [
  { value: 'phrases' },
  { value: 'catalogs' },
  { value: 'wheels' },
  { value: 'transfer' },
  { value: 'backups' }
]

const session = ref<EditorSessionResponse | null>(null)
const sessionError = ref('')
// Replaced whole on every change (never mutated in place): no deep proxies over thousands of records.
const content = shallowRef<EditorContentView | null>(null)
const loadError = ref('')
const feedback = ref<{ tone: 'success' | 'error'; text: string } | null>(null)
const tab = ref<Tab>('phrases')
const password = ref('')
const loginError = ref('')
const loggingIn = ref(false)

const allowed = computed(() => session.value?.access === 'open' || session.value?.access === 'unlocked')
// A message belongs to the section where it happened.
watch(tab, () => (feedback.value = null))

async function loadSession(): Promise<void> {
  const result = await editorApi<EditorSessionResponse>('GET', 'session')
  if (result.ok) {
    session.value = result.data
    sessionError.value = ''
  } else sessionError.value = editorError(result)
}

async function loadContent(): Promise<void> {
  const result = await editorApi<EditorContentView>('GET', 'content')
  if (result.ok) {
    content.value = result.data
    loadError.value = ''
    return
  }
  if (result.code === 'EDITOR_LOCKED' || result.code === 'EDITOR_LOCAL_ONLY') await loadSession()
  else loadError.value = editorError(result)
}

/** Catches up from the version held: only the changes when the server can compute them, else the whole view. */
async function refreshContent(): Promise<void> {
  const held = content.value
  if (!held) return loadContent()
  const result = await editorApi<EditorChangesResponse>('POST', 'content/changes', { since: held.version })
  if (!result.ok) return loadContent()
  if ('content' in result.data) {
    content.value = result.data.content
    return
  }
  if (!applyChanges(result.data.delta)) await loadContent()
}

/** Applies the changes to the copy held; false when they belong to another version. */
function applyChanges(delta: EditorViewDelta): boolean {
  const held = content.value
  const next = held ? applyEditorDelta(held, delta) : null
  if (next) content.value = next
  return next !== null
}

// Never inside a frame of another page, even when reached by client-side navigation (clickjacking).
const framed = ref(false)

onMounted(async () => {
  try {
    framed.value = window.top !== window.self
  } catch {
    framed.value = true
  }
  if (framed.value) return
  await loadSession()
  if (allowed.value) await loadContent()
})

async function login(): Promise<void> {
  if (loggingIn.value) return
  loggingIn.value = true
  const result = await editorApi<EditorSessionResponse>('POST', 'login', { password: password.value })
  loggingIn.value = false
  password.value = ''
  if (!result.ok) {
    loginError.value = editorError(result)
    return
  }
  loginError.value = ''
  session.value = result.data
  await loadContent()
}

async function logout(): Promise<void> {
  const result = await editorApi<EditorSessionResponse>('POST', 'logout', {})
  content.value = null
  if (result.ok) session.value = result.data
  else await loadSession()
}

/** Runs a mutation: the response carries the changes only; failures leave the current view and explain why. */
async function run(operation: string, body: unknown, success: string): Promise<EditorResult<EditorMutationResponse>> {
  const result = await editorApi<EditorMutationResponse>('POST', operation, body)
  if (result.ok) {
    // Changes computed from another version (another tab wrote in between): catch up first.
    if (!applyChanges(result.data.delta)) await refreshContent()
    const warnings = result.data.warnings ?? []
    feedback.value = { tone: 'success', text: [success, ...warnings.map(detail)].join(' ') }
  } else {
    feedback.value = { tone: 'error', text: editorError(result) }
    if (result.code === 'STALE_REVISION' || result.code === 'NOT_FOUND') await refreshContent()
    if (result.code === 'EDITOR_LOCKED' || result.code === 'EDITOR_LOCAL_ONLY') await loadSession()
  }
  return result
}

/** A chunked import is applied by the server on its own route: show the outcome and load the new content. */
async function onImported(message: string): Promise<void> {
  await refreshContent()
  feedback.value = { tone: 'success', text: message }
}

function onTabKey(event: KeyboardEvent): void {
  const index = TABS.findIndex((item) => item.value === tab.value)
  const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (delta === 0) return
  event.preventDefault()
  const next = TABS[(index + delta + TABS.length) % TABS.length]
  if (!next) return
  tab.value = next.value
  void nextTick(() => document.getElementById(`content-tab-${next.value}`)?.focus())
}
</script>

<template>
  <main id="main" class="mx-auto flex min-h-dvh w-full max-w-4xl flex-col gap-5 p-4 sm:p-6">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p class="text-xs font-medium uppercase tracking-widest text-sf-text-secondary">ScattaFrase</p>
        <h1 class="sf-display text-3xl">{{ $t('editor.title') }}</h1>
      </div>
      <UButton v-if="session?.access === 'unlocked'" variant="outline" color="neutral" class="sf-touch-target" data-testid="content-logout" @click="logout">
        <LogOut class="h-4 w-4" aria-hidden="true" />{{ $t('editor.exit') }}
      </UButton>
    </header>
    <GameLocale />

    <section v-if="framed" role="alert" class="sf-surface p-6 text-sf-warning" data-testid="content-framed">{{ $t('editor.framed') }}</section>

    <template v-else>
    <p v-if="!session && !sessionError" role="status" class="text-sf-text-secondary">{{ $t('editor.loading') }}</p>
    <p v-if="sessionError" role="alert" class="text-sf-danger">{{ sessionError }}</p>

    <section v-if="session?.access === 'local_only'" class="sf-surface flex flex-col gap-3 p-6" data-testid="content-local-only">
      <h2 class="sf-display flex items-center gap-2 text-2xl"><MonitorSmartphone class="h-6 w-6" aria-hidden="true" />{{ $t('editor.local') }}</h2>
      <p class="text-sf-text-secondary">
        {{ $t('editor.localHelp') }}
        <code class="break-all font-mono">SCATTAFRASE_EDITOR_PASSWORD</code> {{ $t('editor.restart') }}
      </p>
    </section>

    <section v-else-if="session?.access === 'locked'" class="sf-surface flex flex-col gap-4 p-6" aria-labelledby="content-login-title" data-testid="content-login">
      <h2 id="content-login-title" class="sf-display flex items-center gap-2 text-2xl"><LockKeyhole class="h-6 w-6" aria-hidden="true" />{{ $t('editor.loginTitle') }}</h2>
      <p class="text-sf-text-secondary">{{ $t('editor.loginHelp') }}</p>
      <form class="flex flex-col gap-3" novalidate @submit.prevent="login">
        <div class="flex flex-col gap-1">
          <label for="content-password" class="text-sm font-medium">{{ $t('editor.password') }}</label>
          <input id="content-password" v-model="password" type="password" autocomplete="current-password" class="sf-touch-target rounded-[var(--sf-radius-sm)] border border-sf-border bg-sf-surface-2 px-3" :aria-invalid="!!loginError" data-testid="content-password" />
        </div>
        <p v-if="loginError" role="alert" class="text-sm text-sf-danger" data-testid="content-login-error">{{ loginError }}</p>
        <UButton type="submit" size="xl" block class="sf-touch-target sf-display" :loading="loggingIn" :disabled="password === ''" data-testid="content-login-submit">{{ $t('editor.login') }}</UButton>
      </form>
    </section>

    <template v-else-if="allowed">
      <p v-if="!content && !loadError" role="status" class="text-sf-text-secondary">{{ $t('editor.loadingContent') }}</p>
      <p v-if="loadError" role="alert" class="text-sf-danger">{{ loadError }}</p>

      <template v-if="content">
        <div role="status" aria-live="polite" class="sticky top-0 z-10 min-h-0 bg-sf-background">
          <p
            v-if="feedback"
            class="rounded-[var(--sf-radius-sm)] border p-3 text-sm"
            :class="feedback.tone === 'success' ? 'border-sf-success text-sf-success' : 'border-sf-danger text-sf-danger'"
            data-testid="content-feedback"
          >
            {{ feedback.text }}
          </p>
        </div>

        <p v-if="content.phrases.origin === 'examples' || content.wheels.origin === 'examples'" class="rounded-[var(--sf-radius-sm)] border border-sf-border p-3 text-sm text-sf-text-secondary" data-testid="content-examples-note">
          {{ $t('editor.examples') }}
        </p>
        <div v-if="content.issues.length > 0" role="alert" class="flex flex-col gap-1 rounded-[var(--sf-radius-sm)] border border-sf-warning p-3 text-sm text-sf-warning" data-testid="content-issues">
          <p class="flex items-center gap-2 font-medium"><TriangleAlert class="h-4 w-4" aria-hidden="true" />{{ $t('editor.unreadable') }}</p>
          <p v-for="item in content.issues" :key="item.file" class="break-all"><span class="font-mono">{{ item.file }}</span>: {{ detail(item.message) }}</p>
        </div>

        <nav class="grid grid-cols-2 gap-1 rounded-[var(--sf-radius-md)] border border-sf-border bg-sf-surface-1 p-1 sm:grid-cols-5" role="tablist" :aria-label="$t('editor.sections')">
          <button
            v-for="item in TABS"
            :id="`content-tab-${item.value}`"
            :key="item.value"
            type="button"
            role="tab"
            :aria-selected="tab === item.value"
            :aria-controls="`content-panel-${item.value}`"
            :tabindex="tab === item.value ? 0 : -1"
            class="sf-touch-target rounded-[var(--sf-radius-sm)] px-2 text-sm font-semibold [overflow-wrap:anywhere]"
            :class="tab === item.value ? 'bg-sf-surface-2 text-sf-cyan' : 'text-sf-text-secondary'"
            :data-testid="`content-tab-${item.value}`"
            @click="tab = item.value"
            @keydown="onTabKey"
          >
            {{ $t('editor.' + item.value) }}
          </button>
        </nav>

        <div :id="`content-panel-${tab}`" role="tabpanel" :aria-labelledby="`content-tab-${tab}`">
          <ContentPhrasesPanel v-if="tab === 'phrases'" :content="content" :run="run" />
          <ContentCatalogsPanel v-else-if="tab === 'catalogs'" :content="content" :run="run" />
          <ContentWheelsPanel v-else-if="tab === 'wheels'" :content="content" :run="run" />
          <ContentTransferPanel v-else-if="tab === 'transfer'" :content="content" :run="run" @done="onImported" />
          <ContentBackupsPanel v-else :content="content" :run="run" />
        </div>
      </template>
    </template>
    </template>
  </main>
</template>
