<script setup lang="ts">
const { t } = useI18n()
const props = defineProps<{ gameId: string; code: string; players: Array<{ id: string; username: string; status: string }> }>()
const target = ref('')
const pairing = ref('')
const busy = ref(false)
const message = ref('')
const confirm = ref(false)
const selected = computed(() => target.value === 'host' ? t('host.host') : props.players.find(p => p.status !== 'eliminated' && p.id === target.value)?.username)
watch([target, pairing, selected], () => { confirm.value = false; message.value = '' })
async function approve() {
  if (!selected.value || !confirm.value || busy.value) return
  busy.value = true
  const result = await lobbyApi('POST', '/api/session/transfer', { action: 'approve', gameId: props.gameId, pairing: pairing.value.replace(/\s/g,'').toUpperCase(), target: target.value, confirm: true })
  busy.value = false
  confirm.value = false
  if (result.ok) {
    pairing.value = ''
    await nextTick()
    message.value = t('host.approved')
  } else message.value = result.message
}
</script>

<template>
  <details class="wg-surface w-full p-4 text-left text-sm">
    <summary class="cursor-pointer py-3 font-semibold text-wg-cyan">{{ $t('host.transferDevice') }}</summary>
    <form class="flex flex-col gap-3" @submit.prevent="approve">
      <p>{{ $t('host.transferHelp') }} <strong>{{ code }}</strong>{{ $t('host.checkDevice') }}</p>
      <label>{{ $t('host.seat') }}
        <select v-model="target" required class="block w-full rounded bg-wg-surface-2 p-3">
          <option value="">{{ $t('host.chooseSeat') }}</option>
          <option value="host">{{ $t('host.hostSeat') }}</option>
          <option v-for="p in players.filter(p => p.status !== 'eliminated')" :key="p.id" :value="p.id">{{ $t('host.playerSeat') }} {{ p.username }}</option>
        </select>
      </label>
      <label>{{ $t('host.transferCode') }}
        <input v-model="pairing" autocomplete="off" required maxlength="16" class="block w-full rounded border border-wg-border bg-wg-surface-2 p-3 uppercase" />
      </label>
      <label v-if="selected" class="py-2"><input v-model="confirm" required type="checkbox" /> {{ $t('host.approve') }} {{ selected }}{{ $t('host.revoke') }}</label>
      <UButton type="submit" class="wg-touch-target justify-center" :disabled="!confirm" :loading="busy">{{ $t('host.authorize') }}</UButton>
      <p role="status">{{ message }}</p>
    </form>
  </details>
</template>
