<script setup lang="ts">
import { Info, X } from '@lucide/vue'
import type { UpgradeNoticeId, UpgradeNoticeResponse } from '#shared/content/notices'

/**
 * One-time information notice after an upgrade, in the Host lobby (never
 * during a game, never on Board or Player). Informative only: it blocks
 * nothing, is read by screen readers as a labelled region, and once dismissed
 * (button or Escape inside it) it never comes back on this server. Dismissing
 * moves the focus to the page, never loses it. No data leaves the server.
 */
const notice = ref<UpgradeNoticeId | null>(null)
const closing = ref(false)
const root = ref<HTMLElement | null>(null)

onMounted(async () => {
  const result = await lobbyApi<UpgradeNoticeResponse>('GET', '/api/session/notice')
  if (result.ok) notice.value = result.data.notice?.id ?? null
})

async function dismiss(): Promise<void> {
  const id = notice.value
  if (!id || closing.value) return
  closing.value = true
  // Hidden at once; a failed save only means the notice may come back later.
  notice.value = null
  await lobbyApi<UpgradeNoticeResponse>('POST', '/api/session/notice', { id })
  closing.value = false
  await nextTick()
  const main = document.getElementById('main')
  if (main) {
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1')
    main.focus({ preventScroll: true })
  }
}
</script>

<template>
  <section
    v-if="notice === 'official-catalogs'"
    ref="root"
    class="flex flex-col gap-3 rounded-[var(--sf-radius-md)] border-l-4 border-sf-cyan bg-sf-surface-2 p-4 text-sm [overflow-wrap:anywhere]"
    aria-labelledby="upgrade-notice-title"
    data-testid="upgrade-notice"
    @keydown.esc.prevent="dismiss"
  >
    <div class="flex items-start justify-between gap-3">
      <h2 id="upgrade-notice-title" class="flex items-center gap-2 text-base font-semibold">
        <Info class="h-5 w-5 shrink-0 text-sf-cyan" aria-hidden="true" />{{ $t('host.noticeTitle') }}
      </h2>
      <UButton variant="ghost" color="neutral" class="sf-touch-target shrink-0" :aria-label="$t('host.noticeClose')" data-testid="upgrade-notice-close" @click="dismiss">
        <X class="h-5 w-5" aria-hidden="true" />
      </UButton>
    </div>
    <ul class="flex list-disc flex-col gap-1 pl-5">
      <li>{{ $t('host.noticeCatalogs') }}</li>
      <li>{{ $t('host.noticeKept') }}</li>
      <li>{{ $t('host.noticeDisable') }}</li>
      <li>{{ $t('host.noticeJunior') }}</li>
    </ul>
    <UButton class="sf-touch-target self-start" variant="outline" color="neutral" data-testid="upgrade-notice-dismiss" @click="dismiss">{{ $t('host.noticeOk') }}</UButton>
  </section>
</template>
