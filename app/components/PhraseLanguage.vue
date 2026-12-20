<script setup lang="ts">
defineProps<{ code?: string | undefined }>()
const { languageName } = useGameLocale()
</script>
<template>
  <span v-if="code" data-testid="phrase-language" class="text-sf-cyan"> · {{ languageName(code) }}</span>
</template>
