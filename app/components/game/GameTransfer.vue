<script setup lang="ts">
const props = defineProps<{ role: 'host' | 'player'; initialCode?: string }>()
const code = ref(props.initialCode ?? '')
const pairing = ref('')
const error = ref('')
const busy = ref(false)
async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  const body = pairing.value ? { action: 'claim', pairing: pairing.value } : { action: 'begin', role: props.role, code: code.value }
  const result = await lobbyApi<{ pairing?: string; role?: string }>('POST', '/api/session/transfer', body)
  busy.value = false
  if (!result.ok) error.value = result.message
  else if (result.data.pairing) pairing.value = result.data.pairing
  else window.location.replace(result.data.role === 'host' ? '/host' : '/join')
}
</script>

<template>
  <details class="wg-surface p-4 text-sm">
    <summary class="cursor-pointer py-3 font-semibold text-wg-cyan">{{ $t('player.resume') }}</summary>
    <form class="flex flex-col gap-3" @submit.prevent="submit">
      <template v-if="!pairing">
        <p>{{ $t('player.transfer', { role: role === 'host' ? $t('player.asHost') : $t('player.asPlayer') }) }}</p>
        <label>{{ $t('player.recoverCode') }}
          <input v-model="code" required maxlength="16" class="block w-full rounded border border-wg-border bg-wg-surface-2 p-3 uppercase" autocomplete="off" />
        </label>
      </template>
      <template v-else>
        <p>{{ $t('player.show') }}</p>
        <strong role="status" class="text-center font-mono text-xl text-wg-gold" data-testid="transfer-code">{{ pairing.match(/.{4}/g)?.join(' ') }}</strong>
        <UButton type="button" variant="link" :disabled="busy" @click="pairing = ''; error = ''">{{ $t('player.newCode') }}</UButton>
      </template>
      <p v-if="error" role="alert" class="text-wg-warning">{{ error }}</p>
      <UButton type="submit" class="wg-touch-target justify-center" :loading="busy">{{ pairing ? $t('player.finish') : $t('player.generate') }}</UButton>
    </form>
  </details>
</template>
