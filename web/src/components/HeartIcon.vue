<script setup lang="ts">
defineProps<{ filled?: boolean }>()
</script>

<template>
  <svg class="heart" :class="{ 'heart--filled': filled }" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 20.5s-7.6-4.6-9.2-9.6C1.6 7.2 4 4 7.4 4c2 0 3.6 1.1 4.6 2.7C13 5.1 14.6 4 16.6 4c3.4 0 5.8 3.2 4.6 6.9-1.6 5-9.2 9.6-9.2 9.6z" />
  </svg>
</template>

<style scoped>
.heart {
  width: 1.125em; height: 1.125em; flex: none;
  fill: transparent; stroke: currentColor; stroke-width: 2; stroke-linejoin: round;
  transition: fill 120ms ease, transform 160ms ease;
}
.heart--filled { fill: currentColor; }
</style>
