<script setup lang="ts">
// Primary mobile-first navigation bar with tactile controls and responsive wide-screen layout.
export type AppPage = 'inicio' | 'hoy' | 'rutinas' | 'estadisticas'

// Receives the active page identifier and an indicator for an active workout draft.
defineProps<{
  activePage: AppPage
  hasActiveWorkout: boolean
}>()

// Emits the selected navigation destination to the root application shell.
const emit = defineEmits<{
  navigate: [page: AppPage]
}>()

// Defines fixed navigation destinations ordered ergonomically for thumb access.
const navItems: ReadonlyArray<{ id: AppPage; label: string }> = [
  { id: 'inicio', label: 'Inicio' },
  { id: 'hoy', label: 'Hoy' },
  { id: 'rutinas', label: 'Rutinas' },
  { id: 'estadisticas', label: 'Progreso' },
]
</script>

<template>
  <!-- Fixed bottom navigation bar on mobile transitioning to a segmented top bar on desktop. -->
  <nav class="main-menu" aria-label="Navegación principal">
    <button
      v-for="item in navItems"
      :key="item.id"
      type="button"
      class="nav-item"
      :class="{ selected: activePage === item.id }"
      :aria-current="activePage === item.id ? 'page' : undefined"
      @click="emit('navigate', item.id)"
    >
      <span class="nav-icon" aria-hidden="true">
        <svg v-if="item.id === 'inicio'" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 10.5 12 3l9 7.5" />
          <path d="M5.5 9.5V20h13V9.5" />
        </svg>
        <svg v-else-if="item.id === 'hoy'" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6.5 6.5v11" />
          <path d="M17.5 6.5v11" />
          <path d="M4 9v6" />
          <path d="M20 9v6" />
          <path d="M6.5 12h11" />
        </svg>
        <svg v-else-if="item.id === 'rutinas'" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <path d="M8 9h8" />
          <path d="M8 13h8" />
          <path d="M8 17h5" />
        </svg>
        <svg v-else viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 19h16" />
          <path d="M7 16v-4" />
          <path d="M12 16V8" />
          <path d="M17 16v-6" />
        </svg>
        <span v-if="item.id === 'hoy' && hasActiveWorkout" class="nav-badge" aria-hidden="true"></span>
      </span>
      <span class="nav-label">{{ item.label }}</span>
    </button>
  </nav>
</template>
