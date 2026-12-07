<script setup lang="ts">
// Isolated routine editor with automatic focus scrolling and non-blocking shift notices for occupied order numbers.
import { computed, nextTick, ref, watch } from 'vue'
import type { RoutineGroup } from '../domain/entities.ts'
import { nextAvailableOrderNumber } from '../domain/routine-rules.ts'
import { normalizeText, requireText, validateRestSeconds } from '../security/input-validation.ts'
import type { RoutineCatalog, RoutineDraft, RoutineView } from '../services/routine-service.ts'

interface EditableExerciseRow {
  localKey: string
  id?: string
  name: string
  targetSets: number | null
  targetReps: number | null
  targetWeight: number | null
  restSeconds: number | null
}

const props = defineProps<{
  catalog: RoutineCatalog
  routine: RoutineView | null
  initialGroupId: string | null
  busy: boolean
}>()

const emit = defineEmits<{
  save: [draft: RoutineDraft]
  cancel: []
}>()

const sectionRef = ref<HTMLElement | null>(null)
const nameInputRef = ref<HTMLInputElement | null>(null)

const routineName = ref('')
const selectedGroupId = ref<string | null>(null)
const orderNumber = ref<number>(1)
const rows = ref<EditableExerciseRow[]>([])
const localError = ref('')

// Computes ordered available routine groups for assignment.
const availableGroups = computed<RoutineGroup[]>(() => props.catalog.groups)

// Lists active routines in the target scope excluding the routine currently being edited.
const peersInScope = computed<RoutineView[]>(() => {
  const list =
    selectedGroupId.value === null
      ? props.catalog.standaloneRoutines
      : (props.catalog.groups.find((group) => group.id === selectedGroupId.value)?.routines ?? [])
  return list.filter((item) => item.id !== props.routine?.id)
})

// Detects whether the requested order position is occupied to display a non-blocking shift notice.
const displacedRoutineName = computed<string | null>(() => {
  const parsed = Number(orderNumber.value)
  if (!Number.isInteger(parsed) || parsed < 1) return null
  return peersInScope.value.find((item) => item.orderNumber === parsed)?.name ?? null
})

// Smoothly scrolls the form into view and focuses the name field without jarring scroll jumps.
async function focusEditor(): Promise<void> {
  await nextTick()
  sectionRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  nameInputRef.value?.focus({ preventScroll: true })
}

defineExpose({ focusEditor })

// Synchronizes local form state whenever the selected routine or initial group changes.
watch(
  () => [props.routine, props.initialGroupId] as const,
  ([routine, initialGroupId]) => {
    localError.value = ''
    if (routine) {
      routineName.value = routine.name
      selectedGroupId.value = routine.groupId
      orderNumber.value = routine.orderNumber
      rows.value = routine.exercises.map((item) => ({
        localKey: item.id,
        id: item.id,
        name: item.exercise.name,
        targetSets: item.targetSets,
        targetReps: item.targetReps,
        targetWeight: item.targetWeight,
        restSeconds: item.restSeconds,
      }))
    } else {
      routineName.value = ''
      selectedGroupId.value = initialGroupId
      orderNumber.value = computeNextOrder(initialGroupId)
      rows.value = [createEmptyExerciseRow()]
    }
  },
  { immediate: true },
)

// Updates the target group and suggests the next trailing order when creating or moving a routine.
function handleGroupChange(event: Event): void {
  const raw = (event.target as HTMLSelectElement).value
  const nextGroupId = raw === '' ? null : raw
  selectedGroupId.value = nextGroupId
  if (!props.routine || props.routine.groupId !== nextGroupId) {
    orderNumber.value = computeNextOrder(nextGroupId)
  }
}

// Computes the next available integer order number at the end of the selected scope.
function computeNextOrder(groupId: string | null): number {
  const list =
    groupId === null
      ? props.catalog.standaloneRoutines
      : (props.catalog.groups.find((group) => group.id === groupId)?.routines ?? [])
  return nextAvailableOrderNumber(
    list.filter((item) => item.id !== props.routine?.id).map((item) => item.orderNumber),
  )
}

function createEmptyExerciseRow(): EditableExerciseRow {
  return {
    localKey: crypto.randomUUID(),
    name: '',
    targetSets: null,
    targetReps: null,
    targetWeight: null,
    restSeconds: null,
  }
}

function addExerciseRow(): void {
  rows.value.push(createEmptyExerciseRow())
}

function moveExerciseRow(index: number, direction: -1 | 1): void {
  const target = index + direction
  if (target < 0 || target >= rows.value.length) return
  ;[rows.value[index], rows.value[target]] = [rows.value[target], rows.value[index]]
}

function removeExerciseRow(index: number): void {
  if (rows.value.length <= 1) return
  rows.value.splice(index, 1)
}

function updateRowRestSeconds(index: number, rawValue: string): void {
  const trimmed = rawValue.trim()
  if (trimmed === '') {
    rows.value[index].restSeconds = null
    return
  }
  const parsed = Number(trimmed)
  rows.value[index].restSeconds = Number.isFinite(parsed) ? Math.trunc(parsed) : null
}

// Validates name, positive order number, optional rest seconds, and exercises before emitting the draft.
function submitForm(): void {
  localError.value = ''
  if (!routineName.value.trim()) {
    localError.value = 'Ingresá un nombre para la rutina.'
    return
  }

  const parsedOrder = Number(orderNumber.value)
  if (!Number.isInteger(parsedOrder) || parsedOrder < 1) {
    localError.value = 'El número de orden debe ser un entero positivo mayor o igual a 1.'
    return
  }

  const validExercises = rows.value
    .map((row) => ({ ...row, name: row.name.trim() }))
    .filter((row) => row.name.length > 0)

  if (validExercises.length === 0) {
    localError.value = 'Agregá al menos un ejercicio.'
    return
  }

  try {
    for (const row of validExercises) {
      validateRestSeconds(row.restSeconds)
    }
  } catch (error) {
    localError.value = error instanceof Error ? error.message : 'El tiempo de descanso no es válido.'
    return
  }

  // Ensures normalized non-empty exercise names pass domain checks before emitting.
  const normalizedName = normalizeText(routineName.value, 80) || requireText(routineName.value, 80, 'El nombre de la rutina')

  emit('save', {
    id: props.routine?.id,
    groupId: selectedGroupId.value,
    name: normalizedName,
    orderNumber: parsedOrder,
    exercises: validExercises.map(({ localKey: _localKey, ...rest }) => rest),
  })
}
</script>

<template>
  <!-- Top routine editor form with scroll anchor and automatic consecutive order rebalancing. -->
  <section ref="sectionRef" class="editor-card scroll-anchor" aria-label="Editor de rutina">
    <div class="editor-title">
      <div>
        <p class="eyebrow">{{ routine ? 'EDICIÓN' : 'NUEVA RUTINA' }}</p>
        <h2>{{ routine ? 'Editar rutina' : 'Crear rutina' }}</h2>
      </div>
      <button class="text-button" type="button" @click="emit('cancel')">Cerrar</button>
    </div>

    <div class="editor-grid">
      <label class="field-label">
        Nombre de la rutina
        <input ref="nameInputRef" v-model="routineName" maxlength="80" placeholder="Ej. Tren inferior A" />
      </label>

      <div class="editor-split">
        <label class="field-label">
          Grupo (opcional)
          <select :value="selectedGroupId ?? ''" @change="handleGroupChange">
            <option value="">Rutina suelta (sin grupo)</option>
            <option v-for="group in availableGroups" :key="group.id" :value="group.id">
              {{ group.orderNumber }}. {{ group.name }}
            </option>
          </select>
        </label>

        <label class="field-label order-field">
          Orden #
          <input v-model.number="orderNumber" type="number" inputmode="numeric" min="1" max="9999" step="1" />
        </label>
      </div>

      <p v-if="displacedRoutineName" class="inline-info" role="status">
        La posición {{ orderNumber }} la ocupa «{{ displacedRoutineName }}»: al guardar se desplazará automáticamente manteniendo el orden consecutivo.
      </p>
    </div>

    <div class="day-editor">
      <p class="field-label">Ejercicios ordenados</p>
      <div v-for="(row, index) in rows" :key="row.localKey" class="exercise-editor">
        <span class="exercise-index">{{ index + 1 }}</span>
        <input
          v-model="row.name"
          maxlength="100"
          :aria-label="`Ejercicio ${index + 1}`"
          placeholder="Nombre del ejercicio"
        />
        <input
          type="number"
          inputmode="numeric"
          min="0"
          max="3600"
          step="15"
          class="rest-input"
          :value="row.restSeconds ?? ''"
          :aria-label="`Descanso en segundos para ejercicio ${index + 1}`"
          placeholder="Desc. (s)"
          @input="updateRowRestSeconds(index, ($event.target as HTMLInputElement).value)"
        />
        <div class="row-actions">
          <button class="mini-button" type="button" aria-label="Subir ejercicio" :disabled="index === 0" @click="moveExerciseRow(index, -1)">↑</button>
          <button class="mini-button" type="button" aria-label="Bajar ejercicio" :disabled="index === rows.length - 1" @click="moveExerciseRow(index, 1)">↓</button>
          <button class="mini-button danger" type="button" aria-label="Quitar ejercicio" :disabled="rows.length < 2" @click="removeExerciseRow(index)">×</button>
        </div>
      </div>
      <button class="text-button add-exercise" type="button" @click="addExerciseRow">+ Agregar ejercicio</button>
    </div>

    <p v-if="localError" class="feedback" role="alert">{{ localError }}</p>

    <button class="primary-button save-button" type="button" :disabled="busy" @click="submitForm">
      <span>{{ busy ? 'Guardando…' : 'Guardar rutina' }}</span>
      <span aria-hidden="true">↗</span>
    </button>
  </section>
</template>
