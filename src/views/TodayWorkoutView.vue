<script setup lang="ts">
// Today's workout logging view with explicit confirmation before discarding unsaved sets.
import { computed, ref } from 'vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import SessionElapsedTimer from '../components/SessionElapsedTimer.vue'
import WorkoutExerciseCard from '../components/WorkoutExerciseCard.vue'
import type { RoutineCatalog, RoutineView } from '../services/routine-service.ts'
import type { WorkoutExerciseDraft, WorkoutSessionDraft } from '../services/session-service.ts'
import type { RecentSessionView } from '../services/session-history-service.ts'

const props = defineProps<{
  catalog: RoutineCatalog
  draft: WorkoutSessionDraft | null
  busy: boolean
  savedMessage: string
  recentHistory: RecentSessionView[]
}>()

const emit = defineEmits<{
  startFromRoutine: [routine: RoutineView]
  updateDraft: [draft: WorkoutSessionDraft]
  saveSession: []
  discardSession: []
  goToRoutines: []
}>()

const confirmDiscardOpen = ref(false)

// Counts sets that already have both weight and repetition values entered.
const completedSetsCount = computed(() => {
  if (!props.draft) return 0
  let count = 0
  for (const exercise of props.draft.exercises) {
    for (const setEntry of exercise.sets) {
      if (!setEntry.isDropSet && setEntry.weight !== null && setEntry.reps !== null && setEntry.weight >= 0 && setEntry.reps >= 1) {
        count += 1
      }
    }
  }
  return count
})

// Computes live session volume by summing only sets with valid weight and repetition values.
const totalSessionVolume = computed(() => {
  if (!props.draft) return 0
  let total = 0
  for (const exercise of props.draft.exercises) {
    for (const setEntry of exercise.sets) {
      if (!setEntry.isDropSet && setEntry.weight !== null && setEntry.reps !== null && setEntry.weight >= 0 && setEntry.reps >= 1) {
        total += setEntry.weight * setEntry.reps
      }
    }
  }
  return total
})

const hasAnyRoutine = computed(
  () =>
    props.catalog.standaloneRoutines.length > 0 ||
    props.catalog.groups.some((group) => group.routines.length > 0),
)

function handleExerciseUpdate(index: number, updated: WorkoutExerciseDraft): void {
  if (!props.draft) return
  const nextExercises = [...props.draft.exercises]
  nextExercises[index] = updated
  emit('updateDraft', { ...props.draft, exercises: nextExercises })
}

function handleNotesInput(event: Event): void {
  if (!props.draft) return
  emit('updateDraft', {
    ...props.draft,
    notes: (event.target as HTMLInputElement).value,
  })
}

function confirmDiscard(): void {
  confirmDiscardOpen.value = false
  emit('discardSession')
}

// Formats an ISO timestamp using the device locale for recent history labels.
function formatSessionDate(value: string): string {
  return new Intl.DateTimeFormat('es-AR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(value))
}
</script>

<template>
  <!-- Routine picker or active workout set-logging form for today. -->
  <section class="section-heading routine-heading">
    <div>
      <p class="eyebrow">SESIÓN DE HOY</p>
      <h2>{{ draft ? draft.routineName : 'Entrenar hoy' }}</h2>
    </div>
    <button v-if="draft" class="text-button" type="button" @click="confirmDiscardOpen = true">Descartar</button>
  </section>

  <p v-if="savedMessage" class="success-banner" role="status">{{ savedMessage }}</p>

  <template v-if="draft">
    <div class="session-summary-strip">
      <span>{{ draft.exercises.length }} {{ draft.exercises.length === 1 ? 'ejercicio' : 'ejercicios' }}</span>
      <span>{{ completedSetsCount }} {{ completedSetsCount === 1 ? 'serie lista' : 'series listas' }}</span>
      <strong>{{ Math.round(totalSessionVolume) }} kg×reps</strong>
      <SessionElapsedTimer :started-at="draft.startedAt" />
    </div>

    <label class="field-label session-notes-field">
      Notas de la sesión (opcional)
      <input
        type="text"
        maxlength="500"
        :value="draft.notes"
        placeholder="Ej. Buena energía, descanso 90s"
        @input="handleNotesInput"
      />
    </label>

    <div class="workout-exercise-list">
      <WorkoutExerciseCard
        v-for="(exercise, index) in draft.exercises"
        :key="exercise.localId"
        :exercise="exercise"
        :index="index"
        @update="(updated) => handleExerciseUpdate(index, updated)"
      />
    </div>

    <p class="hint">Podés guardar el entrenamiento con al menos una serie cargada; los ejercicios vacíos se omiten automáticamente.</p>

    <button class="primary-button save-button" type="button" :disabled="busy || completedSetsCount === 0" @click="emit('saveSession')">
      <span>{{ busy ? 'Guardando sesión…' : 'Guardar entrenamiento de hoy' }}</span>
      <span aria-hidden="true">↗</span>
    </button>
  </template>

  <template v-else>
    <div v-if="hasAnyRoutine" class="routine-picker">
      <p class="hint picker-hint">Elegí una rutina ordenada para precargar sus ejercicios y registrar tus series de hoy.</p>

      <div v-for="group in catalog.groups" :key="group.id" class="picker-group">
        <template v-if="group.routines.length">
          <p class="eyebrow section-label">{{ group.orderNumber }}. {{ group.name }}</p>
          <button
            v-for="routine in group.routines"
            :key="routine.id"
            type="button"
            class="picker-card"
            @click="emit('startFromRoutine', routine)"
          >
            <div class="title-with-order">
              <span class="order-pill subtle">{{ routine.orderNumber }}</span>
              <div>
                <strong>{{ routine.name }}</strong>
                <span>{{ routine.exercises.length }} {{ routine.exercises.length === 1 ? 'ejercicio' : 'ejercicios' }}</span>
              </div>
            </div>
            <span class="picker-arrow" aria-hidden="true">↗</span>
          </button>
        </template>
      </div>

      <div v-if="catalog.standaloneRoutines.length" class="picker-group">
        <p class="eyebrow section-label">RUTINAS SUELTAS</p>
        <button
          v-for="routine in catalog.standaloneRoutines"
          :key="routine.id"
          type="button"
          class="picker-card"
          @click="emit('startFromRoutine', routine)"
        >
          <div class="title-with-order">
            <span class="order-pill">{{ routine.orderNumber }}</span>
            <div>
              <strong>{{ routine.name }}</strong>
              <span>{{ routine.exercises.length }} {{ routine.exercises.length === 1 ? 'ejercicio' : 'ejercicios' }}</span>
            </div>
          </div>
          <span class="picker-arrow" aria-hidden="true">↗</span>
        </button>
      </div>
    </div>

    <div v-else class="empty-state">
      <span aria-hidden="true">＋</span>
      <h3>Todavía no tenés rutinas</h3>
      <p>Creá primero una rutina para iniciar un entrenamiento guiado desde tus ejercicios.</p>
      <button class="secondary-button" type="button" @click="emit('goToRoutines')">Ir a Rutinas</button>
    </div>
  </template>

  <section class="session-history" aria-labelledby="session-history-title">
    <div class="section-heading routine-heading"><div><p class="eyebrow">ÚLTIMOS 15 DÍAS</p><h2 id="session-history-title">Historial</h2></div></div>
    <ul v-if="recentHistory.length" class="recent-sessions-list">
      <li v-for="session in recentHistory" :key="session.id" class="recent-session-row">
        <div><strong>{{ session.routineName }}</strong><span>{{ formatSessionDate(session.startedAt) }} · {{ session.exerciseCount }} ejercicios · {{ session.setCount }} series</span></div>
        <span class="delta-pill delta-neutral">{{ Math.round(session.volume).toLocaleString('es-AR') }} kg×reps</span>
      </li>
    </ul>
    <div v-else class="chart-empty"><p>No hay sesiones en los últimos 15 días.</p></div>
  </section>

  <ConfirmDialog
    :open="confirmDiscardOpen"
    title="¿Descartar el entrenamiento en curso?"
    message="Las series cargadas en esta sesión todavía no se guardaron y se perderán."
    confirm-label="Descartar sesión"
    @confirm="confirmDiscard"
    @cancel="confirmDiscardOpen = false"
  />
</template>
