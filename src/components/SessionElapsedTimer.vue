<script setup lang="ts">
// Isolated live workout elapsed timer that ticks independently without re-rendering sibling workout cards.
import { computed, onMounted, onUnmounted, ref } from 'vue'

const props = defineProps<{
  startedAt: string
}>()

const nowMs = ref(Date.now())
let timerId: ReturnType<typeof setInterval> | null = null

// Formats elapsed seconds into MM:SS or H:MM:SS for compact header display.
const formattedElapsed = computed(() => {
  const startMs = Date.parse(props.startedAt)
  if (!Number.isFinite(startMs)) return '00:00'
  const totalSeconds = Math.max(0, Math.floor((nowMs.value - startMs) / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
})

onMounted(() => {
  nowMs.value = Date.now()
  timerId = setInterval(() => {
    nowMs.value = Date.now()
  }, 1000)
})

onUnmounted(() => {
  if (timerId !== null) clearInterval(timerId)
})
</script>

<template>
  <!-- Displays live elapsed training duration since the session started. -->
  <span class="elapsed-pill" aria-label="Tiempo transcurrido de entrenamiento">
    ⏱ {{ formattedElapsed }}
  </span>
</template>
