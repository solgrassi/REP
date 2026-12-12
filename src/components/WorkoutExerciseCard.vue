<script setup lang="ts">
// Isolated per-exercise card for logging sets, rest intervals with completion alert, and bulk actions.
import { computed, onUnmounted, ref, watch } from 'vue'
import {
  addSetToExerciseDraft,
  applyExerciseBulkWeight,
  copyExerciseFirstSetToAll,
  removeSetFromExerciseDraft,
  type WorkoutExerciseDraft,
} from '../services/session-service.ts'
import { parseLocalizedDecimal } from '../security/input-validation.ts'

const props = defineProps<{
  exercise: WorkoutExerciseDraft
  index: number
}>()

const emit = defineEmits<{
  update: [exercise: WorkoutExerciseDraft]
}>()

const restStartedAtMs = ref<number | null>(null)
const restEndsAtMs = ref<number | null>(null)
const restTargetSeconds = ref(0)
const remainingRestSeconds = ref(0)
const elapsedRestSeconds = ref(0)
const restCompletedSeconds = ref<number | null>(null)
// Retains the exact localized decimal string while the parent receives parsed numeric values.
const weightTextById = ref<Record<string, string>>({})
let restIntervalId: ReturnType<typeof setInterval> | null = null

// Formats a duration in seconds as MM:SS or Xs.
function formatSeconds(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`
}

const formattedRemainingRest = computed(() => formatSeconds(remainingRestSeconds.value))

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

// Emits an updated exercise draft appending a completed rest interval in seconds.
function recordRestInterval(seconds: number): void {
  const clamped = Math.min(3_600, Math.max(1, Math.round(seconds)))
  emit('update', {
    ...props.exercise,
    restIntervals: [...props.exercise.restIntervals, clamped],
  })
}

// Removes a previously recorded rest interval by index.
function removeRestInterval(intervalIndex: number): void {
  emit('update', {
    ...props.exercise,
    restIntervals: props.exercise.restIntervals.filter((_, idx) => idx !== intervalIndex),
  })
}

// Triggers a tactile vibration pattern when supported by the mobile browser.
function notifyRestFinished(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([220, 100, 220, 100, 320])
    }
  } catch {
    // Vibration failures on unsupported browsers do not interrupt the visual completion alert.
  }
}

// Starts or restarts the local rest countdown timer using wall-clock timestamps.
function startRestTimer(): void {
  const targetSeconds = props.exercise.restSeconds
  if (!targetSeconds || targetSeconds <= 0) return
  cancelRestTimer()
  restCompletedSeconds.value = null
  const now = Date.now()
  restStartedAtMs.value = now
  restEndsAtMs.value = now + targetSeconds * 1000
  restTargetSeconds.value = targetSeconds
  remainingRestSeconds.value = targetSeconds
  elapsedRestSeconds.value = 0

  restIntervalId = setInterval(() => {
    if (restEndsAtMs.value === null || restStartedAtMs.value === null) return
    const current = Date.now()
    const left = Math.max(0, Math.ceil((restEndsAtMs.value - current) / 1000))
    remainingRestSeconds.value = left
    elapsedRestSeconds.value = Math.max(0, Math.floor((current - restStartedAtMs.value) / 1000))

    if (left === 0) {
      const completed = restTargetSeconds.value
      cancelRestTimer()
      restCompletedSeconds.value = completed
      notifyRestFinished()
      recordRestInterval(completed)
    }
  }, 250)
}

// Completes an active rest early and persists the actual elapsed rest seconds.
function finishRestEarly(): void {
  if (restStartedAtMs.value === null) return
  const elapsed = Math.max(1, Math.round((Date.now() - restStartedAtMs.value) / 1000))
  cancelRestTimer()
  recordRestInterval(elapsed)
}

// Stops the active rest countdown without recording an interval.
function cancelRestTimer(): void {
  if (restIntervalId !== null) {
    clearInterval(restIntervalId)
    restIntervalId = null
  }
  restStartedAtMs.value = null
  restEndsAtMs.value = null
  restTargetSeconds.value = 0
  remainingRestSeconds.value = 0
  elapsedRestSeconds.value = 0
}

onUnmounted(cancelRestTimer)

// Updates configured rest seconds for this exercise without mutating sibling cards.
function updateRestSeconds(rawValue: string): void {
  const trimmed = rawValue.trim()
  const parsed = trimmed === '' ? null : Math.trunc(Number(trimmed))
  const nextValue = parsed !== null && Number.isFinite(parsed) && parsed >= 0 && parsed <= 3600 ? parsed : null
  if (nextValue === null || nextValue === 0) cancelRestTimer()
  emit('update', { ...props.exercise, restSeconds: nextValue })
}

// Updates a single set numeric field by producing an immutable exercise draft copy.
function updateSetField(localId: string, field: 'weight' | 'reps', rawValue: string): void {
  if (field === 'weight') weightTextById.value[localId] = rawValue
  const trimmed = rawValue.trim()
  if (field === 'weight' && /[,.]$/.test(trimmed)) return
  const parsed = field === 'weight' ? parseLocalizedDecimal(trimmed) : trimmed === '' ? null : Number(trimmed)
  const nextValue = parsed !== null && Number.isFinite(parsed) ? parsed : null

  emit('update', {
    ...props.exercise,
    sets: props.exercise.sets.map((set) => (set.localId === localId ? { ...set, [field]: nextValue } : set)),
  })
}

// Commits a valid localized decimal and formats the visible field from its numeric value.
function normalizeWeightOnBlur(localId: string): void {
  const set = props.exercise.sets.find((item) => item.localId === localId)
  if (!set) return
  weightTextById.value[localId] = set.weight === null ? '' : String(set.weight)
}

// Toggles the drop-set marker without affecting sibling set data.
function toggleDropSet(localId: string): void {
  emit('update', {
    ...props.exercise,
    sets: props.exercise.sets.map((set) => set.localId === localId ? { ...set, isDropSet: !set.isDropSet } : set),
  })
}

// Synchronizes visible weight strings after external bulk edits while preserving active typing.
watch(() => props.exercise.sets, (sets) => {
  for (const set of sets) {
    const current = weightTextById.value[set.localId]
    const parsed = current ? parseLocalizedDecimal(current) : null
    if (current === undefined || parsed !== set.weight) {
      weightTextById.value[set.localId] = set.weight === null ? '' : String(set.weight)
    }
  }
}, { immediate: true })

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
  <!-- Mobile tactile card for individual set logging, rest timer alerts, and per-exercise bulk actions. -->
  <article class="workout-card" :aria-label="exercise.exerciseName">
    <div class="workout-card-head">
      <div class="workout-title-row">
        <span class="order-pill">{{ String(index + 1).padStart(2, '0') }}</span>
        <div>
          <h3>{{ exercise.exerciseName }}</h3>
          <p v-if="exercise.lastSummary" class="hint">Última vez: {{ exercise.lastSummary }}</p>
        </div>
      </div>
    </div>

    <div class="rest-control-row" aria-label="Tiempo de descanso del ejercicio">
      <label class="rest-field-inline">
        <span>Descanso (seg)</span>
        <input
          type="text"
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
        <template v-if="restEndsAtMs !== null">
          <button
            type="button"
            class="chip-button active-chip"
            @click="finishRestEarly"
          >
            ⏱ {{ formattedRemainingRest }} · Listo ({{ elapsedRestSeconds }}s)
          </button>
          <button
            type="button"
            class="mini-button danger"
            aria-label="Cancelar descanso"
            @click="cancelRestTimer"
          >
            ×
          </button>
        </template>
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

    <div v-if="restCompletedSeconds !== null" class="rest-alert-banner" role="status" aria-live="polite">
      <span>¡Terminó el descanso! ({{ formatSeconds(restCompletedSeconds) }})</span>
      <button type="button" class="text-button" @click="restCompletedSeconds = null">Entendido</button>
    </div>

    <div v-if="exercise.restIntervals.length" class="recorded-rests" aria-label="Descansos registrados">
      <span class="hint">Descansos ({{ exercise.restIntervals.length }}):</span>
      <button
        v-for="(seconds, restIdx) in exercise.restIntervals"
        :key="`${exercise.localId}-rest-${restIdx}`"
        type="button"
        class="rest-log-chip"
        :aria-label="`Quitar descanso ${restIdx + 1} de ${seconds} segundos`"
        @click="removeRestInterval(restIdx)"
      >
        {{ formatSeconds(seconds) }} ×
      </button>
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
        <span>Tipo</span>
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
          :value="weightTextById[setEntry.localId] ?? (setEntry.weight ?? '')"
          :aria-label="`Peso serie ${setEntry.setNumber} de ${exercise.exerciseName}`"
          @input="updateSetField(setEntry.localId, 'weight', ($event.target as HTMLInputElement).value)"
          @blur="normalizeWeightOnBlur(setEntry.localId)"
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
          class="drop-set-toggle"
          :class="{ selected: setEntry.isDropSet }"
          :aria-pressed="Boolean(setEntry.isDropSet)"
          :aria-label="setEntry.isDropSet ? `Quitar drop set de la serie ${setEntry.setNumber}` : `Marcar serie ${setEntry.setNumber} como drop set`"
          @click="toggleDropSet(setEntry.localId)"
        >{{ setEntry.isDropSet ? 'Drop' : '＋' }}</button>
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
