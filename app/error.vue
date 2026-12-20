<script setup lang="ts">
import type { NuxtError } from '#app'

const { t, locale } = useI18n()
useHead(() => ({ htmlAttrs: { lang: locale.value } }))
const props = defineProps<{ error: NuxtError }>()

// Generic copy only: error details and stacks are never rendered.
const title = computed(() => (props.error.statusCode === 404 ? t('boardView.notFound') : t('boardView.error')))
</script>

<template>
  <UApp>
    <main id="main" class="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-6 p-6">
      <GameLocale />
      <p class="sf-display text-6xl text-sf-gold">{{ error.statusCode }}</p>
      <h1 class="sf-display text-3xl">{{ title }}</h1>
      <nav :aria-label="$t('boardView.nav')">
        <UButton class="sf-touch-target" @click="clearError({ redirect: '/' })">{{ $t('boardView.back') }}</UButton>
      </nav>
    </main>
  </UApp>
</template>
