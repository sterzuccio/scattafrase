<template>
  <main id="main" class="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-6 p-6">
    <header class="space-y-2">
      <h1 class="wg-display text-4xl sm:text-5xl"><BrandWordmark /></h1>
      <p class="text-lg text-wg-text-secondary">{{ $t('boardView.tagline') }}</p>
      <p class="text-wg-text-secondary">{{ $t('intro') }}</p>
    </header>
    <GameLocale />
    <nav :aria-label="$t('roles')" class="flex flex-wrap gap-3">
      <UButton to="/board" size="lg" class="wg-touch-target">{{ $t('board') }}</UButton>
      <UButton to="/host" size="lg" variant="soft" class="wg-touch-target">{{ $t('homeHost') }}</UButton>
      <UButton to="/join" size="lg" variant="outline" class="wg-touch-target">{{ $t('join') }}</UButton>
      <!-- Full page load: the editor's anti-framing headers always apply. -->
      <UButton to="/contenuti" external size="lg" variant="ghost" color="neutral" class="wg-touch-target">{{ $t('content') }}</UButton>
    </nav>
  </main>
</template>
