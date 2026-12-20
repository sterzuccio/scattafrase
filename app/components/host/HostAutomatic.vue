<script setup lang="ts">
const { t } = useI18n()
const { region } = useGameLocale()
import type { AutomaticView } from '#shared/realtime/contract'
import type { HostSend } from '../../composables/hostActions'
import BoardScreen from '../../pages/board.vue'

const props = defineProps<{ session: AutomaticView; connected: boolean; send: HostSend }>()
type Command = 'game:pause' | 'game:resume' | 'game:save' | 'turn:advance' | 'round:end' | 'game:end'
const clock = useServerClock(() => props.session.serverNow)
const seconds = computed(() => Math.max(0, Math.ceil(((props.session.nextAt ?? 0) - clock.now.value) / 1000)))
const busy = ref(false)
const notice = ref('')
const confirm = ref<Command | null>(null)
const canPause = computed(() => props.session.paused || props.session.canPause)
const toggle = () => execute(props.session.paused ? 'game:resume' : 'game:pause')
watch(() => props.session.revision, () => { confirm.value = null; notice.value = '' })
async function execute(command: Command) {
  if (!props.connected || busy.value) return
  confirm.value = null
  busy.value = true
  try {
    const ack = await props.send(command, {})
    notice.value = ack.ok ? (command === 'game:save' ? t('host.saved') : '') : ack.message
  } finally { busy.value = false }
}
function key(e: KeyboardEvent) {
  if (e.repeat || e.isComposing || e.defaultPrevented || e.altKey || e.shiftKey) return
  if (e.key === 'Escape') { confirm.value = null; return }
  if (confirm.value || (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable],[role="dialog"]'))) return
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    void execute('game:save')
  } else if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !(e.target instanceof Element && e.target.closest('button,a'))) {
    e.preventDefault()
    if (canPause.value) void toggle()
  }
}
onMounted(() => window.addEventListener('keydown',key))
onBeforeUnmount(() => window.removeEventListener('keydown',key))
</script>

<template>
  <div class="flex h-dvh flex-col bg-sf-background" data-testid="automatic-pc">
    <BoardScreen :session-code="session.code" />
    <footer class="flex flex-wrap items-center justify-center gap-2 border-t border-sf-border bg-sf-surface-1 p-2 text-sm">
      <strong class="mr-2 text-sf-gold">{{ $t('host.auto') }} {{ session.ordinal }}/{{ session.total }}</strong>
      <span role="status" class="text-sf-cyan">{{ !connected ? $t('host.reconnect') : notice || (session.ended ? $t('host.ended') : session.paused ? $t('host.paused') : $t('host.phoneAnswers')) }}</span>
      <span v-if="session.nextAt && !session.paused" class="tabular-nums">{{ $t('host.nextIn') }} {{ seconds }} s</span>
      <template v-if="confirm">
        <span>{{ confirm === 'game:end' ? $t('host.finalConfirm') : confirm === 'round:end' ? $t('host.noWinner') : $t('host.passConfirm') }}</span>
        <UButton variant="outline" @click="confirm = null">{{ $t('host.cancel') }}</UButton>
        <UButton color="error" :disabled="!connected || busy" @click="execute(confirm)">{{ $t('host.confirm') }}</UButton>
      </template>
      <template v-else>
        <UButton v-if="!session.ended" class="sf-touch-target" :disabled="!connected || busy || !canPause" @click="toggle">{{ session.paused ? $t('host.resume') : $t('host.pause') }} {{ $t('host.space') }}</UButton>
        <UButton variant="outline" class="sf-touch-target" :disabled="!connected || busy" @click="execute('game:save')">{{ $t('host.saveShortcut') }}</UButton>
        <span v-if="session.savedAt" class="text-xs">{{ $t('host.savedAt') }} {{ new Date(session.savedAt).toLocaleTimeString(region) }}</span>
        <template v-if="!session.paused">
          <UButton v-if="session.canPass && !session.ended" variant="outline" :disabled="busy || !connected" @click="confirm = 'turn:advance'">{{ $t('host.pass') }}</UButton>
          <UButton variant="ghost" :disabled="busy || !connected" @click="confirm = session.ended ? 'game:end' : 'round:end'">{{ session.ended ? $t('host.standings') : $t('host.endRound') }}</UButton>
        </template>
      </template>
    </footer>
  </div>
</template>
