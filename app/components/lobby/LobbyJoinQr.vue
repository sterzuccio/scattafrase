<script setup lang="ts">
import { QrcodeSvg } from 'qrcode.vue'

/**
 * Join QR. Encodes only the public join URL (`<base>/join?code=CODE`), never a
 * session token. Views always print the same URL as text next to it, for
 * accessibility and for devices without a camera. Black on white keeps the
 * code scannable on any screen.
 */
withDefaults(defineProps<{ url: string; size?: number }>(), { size: 240 })
</script>

<template>
  <div class="sf-join-qr max-w-full rounded-[var(--sf-radius-md)] bg-white p-3" role="img" :aria-label="$t('boardView.qrLink', { url })" data-testid="join-qr" :data-qr-value="url">
    <QrcodeSvg :value="url" :size="size" level="M" :margin="0" background="#ffffff" foreground="#000000" aria-hidden="true" />
  </div>
</template>

<style scoped>
/* On very narrow screens the code shrinks with its container instead of overflowing the page. */
.sf-join-qr :deep(svg) {
  display: block;
  max-width: 100%;
  height: auto;
}
</style>
