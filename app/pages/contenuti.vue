<script setup lang="ts">
import { LockKeyhole, LogOut, MonitorSmartphone, TriangleAlert } from '@lucide/vue'
import type { EditorContentView, EditorMutationResponse, EditorSessionResponse } from '#shared/content/editor'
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
useHead(() => ({ title: t('editor.title') + ' · Caccia alla Frase' }))

type Tab = 'phrases' | 'wheels' | 'transfer' | 'backups'
const TABS: Array<{ value: Tab }> = [
  { value: 'phrases' },
  { value: 'wheels' },
  { value: 'transfer' },
  { value: 'backups' }
]

const session = ref<EditorSessionResponse | null>(null)
const sessionError = ref('')
const content = ref<EditorContentView | null>(null)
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

/** Runs a mutation: the response carries the fresh view; failures leave the current view and explain why. */
async function run(operation: string, body: unknown, success: string): Promise<EditorResult<EditorMutationResponse>> {
  const result = await editorApi<EditorMutationResponse>('POST', operation, body)
  if (result.ok) {
    content.value = result.data.content
    const warnings = result.data.warnings ?? []
    feedback.value = { tone: 'success', text: [success, ...warnings.map(detail)].join(' ') }
  } else {
    feedback.value = { tone: 'error', text: editorError(result) }
    if (result.code === 'STALE_REVISION' || result.code === 'NOT_FOUND') await loadContent()
    if (result.code === 'EDITOR_LOCKED' || result.code === 'EDITOR_LOCAL_ONLY') await loadSession()
  }
  return result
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
  <main id="main" class="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-5 p-4 sm:p-6">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p class="text-xs font-medium uppercase tracking-widest text-wg-text-secondary">Caccia alla Frase</p>
        <h1 class="wg-display text-3xl">{{ $t('editor.title') }}</h1>
      </div>
      <UButton v-if="session?.access === 'unlocked'" variant="outline" color="neutral" class="wg-touch-target" data-testid="content-logout" @click="logout">
        <LogOut class="h-4 w-4" aria-hidden="true" />{{ $t('editor.exit') }}
      </UButton>
    </header>
    <GameLocale />

    <section v-if="framed" role="alert" class="wg-surface p-6 text-wg-warning" data-testid="content-framed">{{ $t('editor.framed') }}</section>

    <template v-else>
    <p v-if="!session && !sessionError" role="status" class="text-wg-text-secondary">{{ $t('editor.loading') }}</p>
    <p v-if="sessionError" role="alert" class="text-wg-danger">{{ sessionError }}</p>

    <section v-if="session?.access === 'local_only'" class="wg-surface flex flex-col gap-3 p-6" data-testid="content-local-only">
      <h2 class="wg-display flex items-center gap-2 text-2xl"><MonitorSmartphone class="h-6 w-6" aria-hidden="true" />{{ $t('editor.local') }}</h2>
      <p class="text-wg-text-secondary">
        {{ $t('editor.localHelp') }}
        <code class="break-all font-mono">SPINPHRASE_EDITOR_PASSWORD</code> {{ $t('editor.restart') }}
      </p>
    </section>

    <section v-else-if="session?.access === 'locked'" class="wg-surface flex flex-col gap-4 p-6" aria-labelledby="content-login-title" data-testid="content-login">
      <h2 id="content-login-title" class="wg-display flex items-center gap-2 text-2xl"><LockKeyhole class="h-6 w-6" aria-hidden="true" />{{ $t('editor.loginTitle') }}</h2>
      <p class="text-wg-text-secondary">{{ $t('editor.loginHelp') }}</p>
      <form class="flex flex-col gap-3" novalidate @submit.prevent="login">
        <div class="flex flex-col gap-1">
          <label for="content-password" class="text-sm font-medium">{{ $t('editor.password') }}</label>
          <input id="content-password" v-model="password" type="password" autocomplete="current-password" class="wg-touch-target rounded-[var(--wg-radius-sm)] border border-wg-border bg-wg-surface-2 px-3" :aria-invalid="!!loginError" data-testid="content-password" />
        </div>
        <p v-if="loginError" role="alert" class="text-sm text-wg-danger" data-testid="content-login-error">{{ loginError }}</p>
        <UButton type="submit" size="xl" block class="wg-touch-target wg-display" :loading="loggingIn" :disabled="password === ''" data-testid="content-login-submit">{{ $t('editor.login') }}</UButton>
      </form>
    </section>

    <template v-else-if="allowed">
      <p v-if="!content && !loadError" role="status" class="text-wg-text-secondary">{{ $t('editor.loadingContent') }}</p>
      <p v-if="loadError" role="alert" class="text-wg-danger">{{ loadError }}</p>

      <template v-if="content">
        <div role="status" aria-live="polite" class="sticky top-0 z-10 min-h-0 bg-wg-background">
          <p
            v-if="feedback"
            class="rounded-[var(--wg-radius-sm)] border p-3 text-sm"
            :class="feedback.tone === 'success' ? 'border-wg-success text-wg-success' : 'border-wg-danger text-wg-danger'"
            data-testid="content-feedback"
          >
            {{ feedback.text }}
          </p>
        </div>

        <p v-if="content.phrases.origin === 'examples' || content.wheels.origin === 'examples'" class="rounded-[var(--wg-radius-sm)] border border-wg-border p-3 text-sm text-wg-text-secondary" data-testid="content-examples-note">
          {{ $t('editor.examples') }}
        </p>
        <div v-if="content.issues.length > 0" role="alert" class="flex flex-col gap-1 rounded-[var(--wg-radius-sm)] border border-wg-warning p-3 text-sm text-wg-warning" data-testid="content-issues">
          <p class="flex items-center gap-2 font-medium"><TriangleAlert class="h-4 w-4" aria-hidden="true" />{{ $t('editor.unreadable') }}</p>
          <p v-for="item in content.issues" :key="item.file" class="break-all"><span class="font-mono">{{ item.file }}</span>: {{ detail(item.message) }}</p>
        </div>

        <nav class="grid grid-cols-2 gap-1 rounded-[var(--wg-radius-md)] border border-wg-border bg-wg-surface-1 p-1 sm:grid-cols-4" role="tablist" :aria-label="$t('editor.sections')">
          <button
            v-for="item in TABS"
            :id="`content-tab-${item.value}`"
            :key="item.value"
            type="button"
            role="tab"
            :aria-selected="tab === item.value"
            :aria-controls="`content-panel-${item.value}`"
            :tabindex="tab === item.value ? 0 : -1"
            class="wg-touch-target rounded-[var(--wg-radius-sm)] px-2 text-sm font-semibold [overflow-wrap:anywhere]"
            :class="tab === item.value ? 'bg-wg-surface-2 text-wg-cyan' : 'text-wg-text-secondary'"
            :data-testid="`content-tab-${item.value}`"
            @click="tab = item.value"
            @keydown="onTabKey"
          >
            {{ $t('editor.' + item.value) }}
          </button>
        </nav>

        <div :id="`content-panel-${tab}`" role="tabpanel" :aria-labelledby="`content-tab-${tab}`">
          <ContentPhrasesPanel v-if="tab === 'phrases'" :content="content" :run="run" />
          <ContentWheelsPanel v-else-if="tab === 'wheels'" :content="content" :run="run" />
          <ContentTransferPanel v-else-if="tab === 'transfer'" :content="content" :run="run" />
          <ContentBackupsPanel v-else :content="content" :run="run" />
        </div>
      </template>
    </template>
    </template>
  </main>
</template>
