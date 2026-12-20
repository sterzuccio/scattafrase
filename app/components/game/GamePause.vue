<template>
  <section class="m-auto flex w-full flex-col items-center gap-6 p-6 text-center" data-testid="game-paused">
    <div class="flex gap-2" aria-hidden="true"><span v-for="i in 2" :key="i" class="h-14 w-4 rounded-sm bg-sf-gold" /></div>
    <div role="status">
      <h2 class="sf-display text-[clamp(2rem,6vw,7rem)] text-sf-gold">{{ $t('player.paused') }}</h2>
      <p class="text-xl text-sf-text-secondary">{{ $t('player.saved') }}</p>
    </div>
    <slot />
  </section>
</template>
