<script setup lang="ts">
// Plain-text routine import panel with preview for target group, routine names, and order numbers.
import { computed, ref } from 'vue'
import { parseRoutineText } from '../domain/routine-parser.ts'
import { nextAvailableOrderNumber } from '../domain/routine-rules.ts'
import type { ImportRoutinesTarget, RoutineCatalog, RoutineDraft } from '../services/routine-service.ts'

interface ImportedBlockDraft {
  localKey: string
  name: string
  orderNumber: number
  exercises: string[]
}

const props = defineProps<{
  catalog: RoutineCatalog
  busy: boolean
}>()

const emit = defineEmits<{
  importRoutines: [drafts: Array<Omit<RoutineDraft, 'groupId'>>, target: ImportRoutinesTarget]
  close: []
}>()

const rawText = ref('')
const targetMode = ref<'standalone' | 'existing-group' | 'new-group'>('standalone')
const selectedGroupId = ref<string>('')
const newGroupName = ref('')
const parsedDrafts = ref<ImportedBlockDraft[]>([])
const localError = ref('')

// Computes the initial free order number for the selected destination before numbering imported blocks.
const baseOrderNumber = computed(() => {
  if (targetMode.value === 'new-group') return 1
  if (targetMode.value === 'existing-group') {
    const group = props.catalog.groups.find((item) => item.id === selectedGroupId.value)
    return nextAvailableOrderNumber((group?.routines ?? []).map((routine) => routine.orderNumber))
  }
  return nextAvailableOrderNumber(props.catalog.standaloneRoutines.map((routine) => routine.orderNumber))
})

// Parses input text by line breaks and blank lines without modifying repository state.
function prepareBlocks(): void {
  localError.value = ''
  try {
    const blocks = parseRoutineText(rawText.value)
    const startOrder = baseOrderNumber.value
    parsedDrafts.value = blocks.map((exercises, index) => ({
      localKey: crypto.randomUUID(),
      name: `Rutina ${startOrder + index}`,
      orderNumber: startOrder + index,
      exercises,
    }))
  } catch (error) {
    localError.value = error instanceof Error ? error.message : 'No se pudo interpretar el texto.'
  }
}

// Reassigns suggested order numbers whenever the import destination mode changes.
function handleTargetModeChange(): void {
  if (targetMode.value === 'existing-group' && !selectedGroupId.value && props.catalog.groups.length > 0) {
    selectedGroupId.value = props.catalog.groups[0].id
  }
  if (parsedDrafts.value.length > 0) {
    const startOrder = baseOrderNumber.value
    parsedDrafts.value.forEach((draft, index) => {
      draft.orderNumber = startOrder + index
    })
  }
}

// Validates reviewed blocks and emits the batch import payload to the persistence service.
function submitImport(): void {
  localError.value = ''
  const seenOrders = new Set<number>()
  for (const block of parsedDrafts.value) {
    if (!Number.isInteger(block.orderNumber) || block.orderNumber < 1) {
      localError.value = `El orden de "${block.name || 'la rutina'}" debe ser un entero positivo.`
      return
    }
    if (seenOrders.has(block.orderNumber)) {
      localError.value = `Hay órdenes duplicados (${block.orderNumber}) en las rutinas a importar.`
      return
    }
    seenOrders.add(block.orderNumber)
  }

  const normalizedDrafts: Array<Omit<RoutineDraft, 'groupId'>> = parsedDrafts.value.map((block) => ({
    name: block.name,
    orderNumber: block.orderNumber,
    exercises: block.exercises
      .map((exercise) => exercise.trim())
      .filter((exercise) => exercise.length > 0)
      .map((name) => ({ name })),
  }))

  const target: ImportRoutinesTarget = {
    mode: targetMode.value,
    groupId: targetMode.value === 'existing-group' ? selectedGroupId.value : null,
    newGroupName: targetMode.value === 'new-group' ? newGroupName.value : undefined,
  }

  emit('importRoutines', normalizedDrafts, target)
}
</script>

<template>
  <!-- Plain-text import panel and review cards prior to persistence. -->
  <section class="import-box import-panel" aria-label="Importar rutinas desde texto">
    <div class="editor-title">
      <label class="field-label" for="routine-import">Importar rutinas desde texto plano</label>
      <button class="text-button" type="button" @click="emit('close')">Ocultar</button>
    </div>
    <p class="hint">Un ejercicio por línea. Cada bloque separado por una o más líneas en blanco crea una rutina.</p>
    <textarea
      id="routine-import"
      v-model="rawText"
      rows="5"
      placeholder="Sentadilla búlgara&#10;Hip thrust&#10;&#10;Press plano&#10;Aperturas con mancuernas"
    ></textarea>
    <button class="secondary-button" type="button" @click="prepareBlocks">Preparar rutinas</button>

    <p v-if="localError" class="feedback" role="alert">{{ localError }}</p>

    <div v-if="parsedDrafts.length" class="import-review">
      <div class="editor-title">
        <div>
          <p class="eyebrow">REVISIÓN</p>
          <h3>{{ parsedDrafts.length }} {{ parsedDrafts.length === 1 ? 'rutina lista' : 'rutinas listas' }}</h3>
        </div>
        <button class="text-button" type="button" @click="parsedDrafts = []">Descartar</button>
      </div>

      <div class="editor-grid">
        <label class="field-label">
          Destino de importación
          <select v-model="targetMode" @change="handleTargetModeChange">
            <option value="standalone">Guardar como rutinas sueltas</option>
            <option v-if="catalog.groups.length > 0" value="existing-group">Agregar a un grupo existente</option>
            <option value="new-group">Crear un grupo nuevo</option>
          </select>
        </label>

        <label v-if="targetMode === 'existing-group'" class="field-label">
          Grupo destino
          <select v-model="selectedGroupId" @change="handleTargetModeChange">
            <option v-for="group in catalog.groups" :key="group.id" :value="group.id">
              {{ group.orderNumber }}. {{ group.name }}
            </option>
          </select>
        </label>

        <label v-if="targetMode === 'new-group'" class="field-label">
          Nombre del nuevo grupo
          <input v-model="newGroupName" maxlength="80" placeholder="Ej. Tren Inferior" />
        </label>
      </div>

      <article v-for="(block, blockIndex) in parsedDrafts" :key="block.localKey" class="imported-routine">
        <div class="editor-split">
          <label class="field-label">
            Nombre de la rutina
            <input v-model="block.name" maxlength="80" :aria-label="`Nombre de la rutina ${blockIndex + 1}`" />
          </label>
          <label class="field-label order-field">
            Orden #
            <input v-model.number="block.orderNumber" type="number" inputmode="numeric" min="1" max="9999" step="1" />
          </label>
        </div>
        <ol class="imported-exercises">
          <li v-for="(_, exerciseIndex) in block.exercises" :key="`${block.localKey}-${exerciseIndex}`">
            <input
              v-model="block.exercises[exerciseIndex]"
              maxlength="100"
              :aria-label="`Ejercicio ${exerciseIndex + 1} de la rutina ${blockIndex + 1}`"
            />
          </li>
        </ol>
      </article>

      <button class="primary-button save-button" type="button" :disabled="busy" @click="submitImport">
        <span>{{ busy ? 'Importando…' : 'Guardar rutinas importadas' }}</span>
        <span aria-hidden="true">↗</span>
      </button>
    </div>
  </section>
</template>
