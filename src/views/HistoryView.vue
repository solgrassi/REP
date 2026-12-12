<script setup lang="ts">
// Presents recent completed workout sessions with exercise-level load and repetition references.
import type { RecentSessionView } from '../services/session-history-service.ts'

// Receives the date-filtered session history loaded by the application shell through the repository service.
defineProps<{ sessions: RecentSessionView[] }>()

// Formats the stored timestamp as a date label for the primary session heading.
function formatSessionDate(value: string): string {
  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: 'short',
  }).format(new Date(value))
}

// Formats the stored timestamp as a compact time label for secondary session metadata.
function formatSessionTime(value: string): string {
  return new Intl.DateTimeFormat('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value))
}
</script>

<template>
  <!-- Keeps the second app destination dedicated to recent workout history and previous set references. -->
  <section class="history-page" aria-labelledby="history-title">
    <div class="section-heading routine-heading compact-page-heading">
      <div>
        <p class="eyebrow">ÚLTIMOS 15 DÍAS</p>
        <h2 id="history-title">Historial</h2>
        <p class="intro">Consultá qué ejercicios hiciste y qué peso usaste la última vez.</p>
      </div>
    </div>

    <ul v-if="sessions.length" class="recent-sessions-list history-list">
      <li v-for="session in sessions" :key="session.id" class="recent-session-row history-session-row">
        <div class="history-session-content">
          <div class="routine-card-head">
            <div class="history-session-heading">
              <div class="history-session-title">
                <strong>{{ session.routineName }}</strong>
                <span class="history-session-date">{{ formatSessionDate(session.startedAt) }}</span>
              </div>
              <span class="history-session-meta">{{ formatSessionTime(session.startedAt) }} · {{ session.exerciseCount }} ejercicios · {{ session.setCount }} series</span>
            </div>
            <span class="delta-pill delta-neutral">{{ Math.round(session.volume).toLocaleString('es-AR') }} kg×reps</span>
          </div>
          <details class="history-session-details">
            <summary>Ver ejercicios, pesos y series</summary>
            <div v-for="exercise in session.exercises" :key="exercise.id" class="history-exercise">
              <strong>{{ exercise.name }}</strong>
              <div class="history-set-list">
                <span
                  v-for="set in exercise.sets"
                  :key="set.setNumber"
                  :class="{ 'history-drop-set': set.isDropSet }"
                >{{ set.isDropSet ? 'Drop · ' : '' }}{{ set.setNumber }}: {{ set.weight }} kg × {{ set.reps }}</span>
              </div>
            </div>
          </details>
        </div>
      </li>
    </ul>

    <div v-else class="empty-state history-empty">
      <span aria-hidden="true">◷</span>
      <h3>Todavía no hay sesiones recientes</h3>
      <p>Cuando guardes un entrenamiento, vas a poder consultar acá los pesos y las repeticiones que usaste.</p>
    </div>
  </section>
</template>
