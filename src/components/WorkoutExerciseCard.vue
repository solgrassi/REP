<script setup lang="ts">
// Isolated per-exercise card for logging per-set weight and repetitions without re-rendering sibling cards.
import { computed, onUnmounted, ref } from 'vue'
import { calculateVolume } from '../domain/statistics.ts'
import {
  addSetToExerciseDraft,
  applyExerciseBulkWeight,
  copyExerciseFirstSetToAll,
  removeSetFromExerciseDraft,
  type WorkoutExerciseDraft,
} from '../services/session-service.ts'

const props = defineProps<{
  exercise: WorkoutExerciseDraft
  index: number
}>()

const emit = defineEmits<{
  update: [exercise: WorkoutExerciseDraft]
}>()

const restEndsAtMs = ref<number | null>(null)
const remainingRestSeconds = ref(0)
let restIntervalId: ReturnType<typeof setInterval> | null = null

// Formats rest seconds into concise MM:SS or Xs notation.
const formattedRemainingRest = computed(() => {
  const sec = remainingRestSeconds.value
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${sec}s`
})

// Starts or restarts the local rest countdown timer using wall-clock timestamps.
function startRestTimer(): void {
  const targetSeconds = props.exercise.restSeconds
  if (!targetSeconds || targetSeconds <= 0) return
  stopRestTimer()
  restEndsAtMs.value = Date.now() + targetSeconds * 1000
  remainingRestSeconds.value = targetSeconds
  restIntervalId = setInterval(() => {
    if (restEndsAtMs.value === null) return
    const left = Math.max(0, Math.ceil((restEndsAtMs.value - Date.now()) / 1000))
    remainingRestSeconds.value = left
    if (left === 0) stopRestTimer()
  }, 250)
}

// Stops the active rest countdown and clears its interval handle.
function stopRestTimer(): void {
  if (restIntervalId !== null) {
    clearInterval(restIntervalId)
    restIntervalId = null
  }
  restEndsAtMs.value = null
  remainingRestSeconds.value = 0
}

onUnmounted(stopRestTimer)

// Updates configured rest seconds for this exercise without mutating sibling cards.
function updateRestSeconds(rawValue: string): void {
  const trimmed = rawValue.trim()
  const parsed = trimmed === '' ? null : Math.trunc(Number(trimmed))
  const nextValue = parsed !== null && Number.isFinite(parsed) && parsed >= 0 && parsed <= 3600 ? parsed : null
  if (nextValue === null || nextValue === 0) stopRestTimer()
  emit('update', { ...props.exercise, restSeconds: nextValue })
}

// Computes partial exercise volume using only sets with valid weight and repetition values.
const exerciseVolume = computed(() =>
  calculateVolume(
    props.exercise.sets
      .filter((set) => set.weight !== null && set.reps !== null && set.weight >= 0 && set.reps >= 1)
      .map((set) => ({ weight: set.weight as number, reps: set.reps as number })),
  ),
)

// Indicates whether the first set has a valid numeric weight available for bulk weight copying.
const firstSetWeight = computed(() => {
  const weight = props.exercise.sets[0]?.weight
  return weight !== null && weight !== undefined && Number.isFinite(weight) && weight >= 0 ? weight : null
})

// Indicates whether the first set has both weight and repetitions ready to replicate across remaining sets.
const canCopyFirstSet = computed(() => {
  const first = props.exercise.sets[0]
  return (
    props.exercise.sets.length > 1 &&
    first !== undefined &&
    first.weight !== null &&
    first.reps !== null &&
    Number.isFinite(first.weight) &&
    Number.isInteger(first.reps) &&
    first.reps >= 1
  )
})

// Updates a single set numeric field by producing an immutable exercise draft copy.
function updateSetField(localId: string, field: 'weight' | 'reps', rawValue: string): void {
  const trimmed = rawValue.trim()
  const parsed = trimmed === '' ? null : Number(trimmed)
  const nextValue = parsed !== null && Number.isFinite(parsed) ? parsed : null

  emit('update', {
    ...props.exercise,
    sets: props.exercise.sets.map((set) => (set.localId === localId ? { ...set, [field]: nextValue } : set)),
  })
}

// Appends a new set row to the current exercise.
function handleAddSet(): void {
  emit('update', addSetToExerciseDraft(props.exercise))
}

// Removes the targeted set row and renumbers remaining sets sequentially.
function handleRemoveSet(localId: string): void {
  emit('update', removeSetFromExerciseDraft(props.exercise, localId))
}

// Copies set 1 weight across all sets of this exercise.
function handleBulkWeight(): void {
  if (firstSetWeight.value === null) return
  emit('update', applyExerciseBulkWeight(props.exercise, firstSetWeight.value))
}

// Copies both weight and repetitions from set 1 to all remaining sets.
function handleCopyFirstSet(): void {
  if (!canCopyFirstSet.value) return
  emit('update', copyExerciseFirstSetToAll(props.exercise))
}
</script>

<template>
  <!-- Mobile tactile card for individual set logging and per-exercise bulk actions. -->
  <article class="workout-card" :aria-label="exercise.exerciseName">
    <div class="workout-card-head">
      <div class="workout-title-row">
        <span class="order-pill">{{ String(index + 1).padStart(2, '0') }}</span>
        <div>
          <h3>{{ exercise.exerciseName }}</h3>
          <p v-if="exercise.lastSummary" class="hint">Última vez: {{ exercise.lastSummary }}</p>
        </div>
      </div>
      <span class="volume-pill">{{ Math.round(exerciseVolume) }} kg</span>
    </div>

    <div class="rest-control-row" aria-label="Tiempo de descanso del ejercicio">
      <label class="rest-field-inline">
        <span>Descanso (seg)</span>
        <input
          type="number"
          inputmode="numeric"
          min="0"
          max="3600"
          step="15"
          placeholder="Ej. 90"
          :value="exercise.restSeconds ?? ''"
          :aria-label="`Tiempo de descanso en segundos para ${exercise.exerciseName}`"
          @input="updateRestSeconds(($event.target as HTMLInputElement).value)"
        />
      </label>

      <div class="rest-presets">
        <button
          v-if="restEndsAtMs !== null"
          type="button"
          class="chip-button active-chip"
          @click="stopRestTimer"
        >
          ⏱ {{ formattedRemainingRest }} · Detener
        </button>
        <button
          v-else-if="exercise.restSeconds && exercise.restSeconds > 0"
          type="button"
          class="chip-button train-chip"
          @click="startRestTimer"
        >
          ⏱ Descansar {{ exercise.restSeconds }}s
        </button>
      </div>
    </div>

    <div v-if="exercise.sets.length > 1" class="bulk-actions" aria-label="Acciones masivas">
      <button
        type="button"
        class="chip-button"
        :disabled="firstSetWeight === null"
        @click="handleBulkWeight"
      >
        Copiar peso ({{ firstSetWeight ?? '—' }} kg) a todas
      </button>
      <button
        type="button"
        class="chip-button"
        :disabled="!canCopyFirstSet"
        @click="handleCopyFirstSet"
      >
        Igualar serie 1
      </button>
    </div>

    <div v-if="exercise.sets.length" class="set-table" role="group" :aria-label="`Series de ${exercise.exerciseName}`">
      <div class="set-header" aria-hidden="true">
        <span>Serie</span>
        <span>Peso (kg)</span>
        <span>Reps</span>
        <span></span>
      </div>

      <div v-for="setEntry in exercise.sets" :key="setEntry.localId" class="set-row">
        <span class="set-number">#{{ setEntry.setNumber }}</span>
        <input
          type="number"
          inputmode="decimal"
          min="0"
          max="10000"
          step="0.5"
          placeholder="0"
          :value="setEntry.weight ?? ''"
          :aria-label="`Peso serie ${setEntry.setNumber} de ${exercise.exerciseName}`"
          @input="updateSetField(setEntry.localId, 'weight', ($event.target as HTMLInputElement).value)"
        />
        <input
          type="number"
          inputmode="numeric"
          min="1"
          max="10000"
          step="1"
          placeholder="0"
          :value="setEntry.reps ?? ''"
          :aria-label="`Repeticiones serie ${setEntry.setNumber} de ${exercise.exerciseName}`"
          @input="updateSetField(setEntry.localId, 'reps', ($event.target as HTMLInputElement).value)"
        />
        <button
          type="button"
          class="mini-button danger"
          :aria-label="`Quitar serie ${setEntry.setNumber} de ${exercise.exerciseName}`"
          @click="handleRemoveSet(setEntry.localId)"
        >
          ×
        </button>
      </div>
    </div>

    <p v-else class="hint empty-sets-hint">Sin series cargadas. Este ejercicio no se incluirá al guardar.</p>

    <button type="button" class="secondary-button add-set-button" @click="handleAddSet">
      + Agregar serie
    </button>
  </article>
</template>
