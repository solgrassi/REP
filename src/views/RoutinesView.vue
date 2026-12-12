<script setup lang="ts">
// Routine management view supporting groups, standalone routines, delete confirmation, auto-focus, and search.
import { computed, nextTick, ref, watch } from 'vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import RoutineEditorCard from '../components/RoutineEditorCard.vue'
import RoutineImportPanel from '../components/RoutineImportPanel.vue'
import { filterRoutineCatalog, nextAvailableOrderNumber } from '../domain/routine-rules.ts'
import type {
  ImportRoutinesTarget,
  RoutineCatalog,
  RoutineDraft,
  RoutineGroupDraft,
  RoutineGroupView,
  RoutineView,
} from '../services/routine-service.ts'

type PendingDeleteAction =
  | { kind: 'routine'; item: RoutineView }
  | { kind: 'group'; item: RoutineGroupView }

const props = defineProps<{
  catalog: RoutineCatalog
  busy: boolean
  routineSaveRevision: number
  groupSaveRevision: number
}>()

const emit = defineEmits<{
  saveRoutine: [draft: RoutineDraft]
  deleteRoutine: [routine: RoutineView]
  reorderRoutine: [routineId: string, direction: -1 | 1]
  saveGroup: [draft: RoutineGroupDraft]
  deleteGroup: [group: RoutineGroupView]
  reorderGroup: [groupId: string, direction: -1 | 1]
  importRoutines: [drafts: Array<Omit<RoutineDraft, 'groupId'>>, target: ImportRoutinesTarget]
  startWorkout: [routine: RoutineView]
}>()

const routineEditorRef = ref<InstanceType<typeof RoutineEditorCard> | null>(null)
const groupEditorRef = ref<HTMLElement | null>(null)
const groupNameInputRef = ref<HTMLInputElement | null>(null)

const searchQuery = ref('')
const importOpen = ref(false)
const editorOpen = ref(false)
const editingRoutine = ref<RoutineView | null>(null)
const editorInitialGroupId = ref<string | null>(null)

const groupEditorOpen = ref(false)
const editingGroupId = ref<string | undefined>(undefined)
const groupName = ref('')
const groupOrderNumber = ref(1)
const groupError = ref('')

const pendingDelete = ref<PendingDeleteAction | null>(null)

// Closes routine and import editors only after the application confirms persistence and catalog reload.
watch(() => props.routineSaveRevision, (revision, previousRevision) => {
  if (revision === previousRevision) return
  editorOpen.value = false
  editingRoutine.value = null
  importOpen.value = false
})

// Closes the group editor only after persistence and catalog refresh have both completed.
watch(() => props.groupSaveRevision, (revision, previousRevision) => {
  if (revision === previousRevision) return
  groupEditorOpen.value = false
  editingGroupId.value = undefined
})

// Filters groups and standalone routines in memory without issuing extra IndexedDB queries.
const filteredCatalog = computed(() =>
  filterRoutineCatalog(props.catalog.groups, props.catalog.standaloneRoutines, searchQuery.value),
)

// Computes total saved routines regardless of the active search filter.
const totalRoutinesCount = computed(
  () =>
    props.catalog.standaloneRoutines.length +
    props.catalog.groups.reduce((total, group) => total + group.routines.length, 0),
)

// Detects whether the chosen group order shifts an existing group upon saving.
const displacedGroupName = computed<string | null>(() => {
  if (!editingGroupId.value) return null
  const parsed = Number(groupOrderNumber.value)
  if (!Number.isInteger(parsed) || parsed < 1) return null
  return (
    props.catalog.groups.find((group) => group.id !== editingGroupId.value && group.orderNumber === parsed)?.name ?? null
  )
})

// Builds contextual title and description copy for the soft-delete confirmation dialog.
const confirmDialogCopy = computed(() => {
  if (!pendingDelete.value) return { title: '', message: '', confirmLabel: 'Eliminar' }
  if (pendingDelete.value.kind === 'routine') {
    return {
      title: `¿Eliminar la rutina "${pendingDelete.value.item.name}"?`,
      message:
        'La rutina dejará de aparecer en tu catálogo y las restantes se renumerarán automáticamente, conservando el historial de sesiones ya registradas.',
      confirmLabel: 'Eliminar rutina',
    }
  }
  const count = pendingDelete.value.item.routines.length
  return {
    title: `¿Eliminar el grupo "${pendingDelete.value.item.name}"?`,
    message: `Se ocultarán este grupo y sus ${count} ${count === 1 ? 'rutina asociada' : 'rutinas asociadas'}. El historial previo de entrenamientos permanecerá intacto.`,
    confirmLabel: 'Eliminar grupo',
  }
})

// Opens an empty routine editor and scrolls to focus its name input.
async function openNewRoutine(groupId: string | null = null): Promise<void> {
  editingRoutine.value = null
  editorInitialGroupId.value = groupId
  editorOpen.value = true
  groupEditorOpen.value = false
  await routineEditorRef.value?.focusEditor()
}

// Opens the routine editor populated with the selected routine and scrolls up to focus it.
async function openEditRoutine(routine: RoutineView): Promise<void> {
  editingRoutine.value = routine
  editorInitialGroupId.value = routine.groupId
  editorOpen.value = true
  groupEditorOpen.value = false
  await routineEditorRef.value?.focusEditor()
}

// Opens the group creation form and focuses its primary name input.
async function openNewGroup(): Promise<void> {
  editingGroupId.value = undefined
  groupName.value = ''
  groupOrderNumber.value = nextAvailableOrderNumber(props.catalog.groups.map((group) => group.orderNumber))
  groupError.value = ''
  groupEditorOpen.value = true
  editorOpen.value = false
  await focusGroupEditor()
}

// Opens the group editor with the selected group and scrolls up to focus its input.
async function openEditGroup(group: RoutineGroupView): Promise<void> {
  editingGroupId.value = group.id
  groupName.value = group.name
  groupOrderNumber.value = group.orderNumber
  groupError.value = ''
  groupEditorOpen.value = true
  editorOpen.value = false
  await focusGroupEditor()
}

// Smoothly scrolls the view to the group editor and focuses its name input.
async function focusGroupEditor(): Promise<void> {
  await nextTick()
  groupEditorRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  groupNameInputRef.value?.focus({ preventScroll: true })
}

// Validates group fields locally before saving with automatic consecutive rebalancing.
function submitGroup(): void {
  groupError.value = ''
  if (!groupName.value.trim()) {
    groupError.value = 'Ingresá un nombre para el grupo.'
    return
  }
  if (editingGroupId.value && (!Number.isInteger(Number(groupOrderNumber.value)) || Number(groupOrderNumber.value) < 1)) {
    groupError.value = 'El orden del grupo debe ser un entero positivo.'
    return
  }

  emit('saveGroup', {
    id: editingGroupId.value,
    name: groupName.value,
    orderNumber: editingGroupId.value ? Number(groupOrderNumber.value) : undefined,
  })
}

// Executes the confirmed soft deletion and closes any editor referencing the removed item.
function confirmPendingDelete(): void {
  const action = pendingDelete.value
  pendingDelete.value = null
  if (!action) return

  if (action.kind === 'routine') {
    if (editingRoutine.value?.id === action.item.id) {
      editorOpen.value = false
      editingRoutine.value = null
    }
    emit('deleteRoutine', action.item)
  } else {
    if (editingGroupId.value === action.item.id) {
      groupEditorOpen.value = false
      editingGroupId.value = undefined
    }
    emit('deleteGroup', action.item)
  }
}

function handleSaveRoutine(draft: RoutineDraft): void {
  emit('saveRoutine', draft)
}

function handleImport(drafts: Array<Omit<RoutineDraft, 'groupId'>>, target: ImportRoutinesTarget): void {
  emit('importRoutines', drafts, target)
}
</script>

<template>
  <!-- Ordered templates view with search, groups, standalone routines, and plain-text import. -->
  <section id="rutinas" class="section-heading routine-heading">
    <div>
      <p class="eyebrow">PLANTILLAS</p>
      <h2>Mis rutinas</h2>
    </div>
    <div class="toolbar-actions">
      <button class="small-button" type="button" @click="openNewGroup">+ Grupo</button>
      <button class="small-button accent-outline" type="button" @click="openNewRoutine(null)">+ Rutina</button>
    </div>
  </section>

  <div class="utility-strip">
    <button class="chip-button" type="button" @click="importOpen = !importOpen">
      {{ importOpen ? 'Ocultar importador' : 'Importar desde texto' }}
    </button>
  </div>

  <RoutineImportPanel
    v-if="importOpen"
    :catalog="catalog"
    :busy="busy"
    @import-routines="handleImport"
    @close="importOpen = false"
  />

  <section v-if="groupEditorOpen" ref="groupEditorRef" class="editor-card scroll-anchor" aria-label="Editor de grupo">
    <div class="editor-title">
      <div>
        <p class="eyebrow">{{ editingGroupId ? 'EDICIÓN DE GRUPO' : 'NUEVO GRUPO' }}</p>
        <h2>{{ editingGroupId ? 'Editar grupo' : 'Crear grupo de rutinas' }}</h2>
      </div>
      <button class="text-button" type="button" @click="groupEditorOpen = false">Cerrar</button>
    </div>

    <div class="editor-split">
      <label class="field-label" :class="{ 'full-width-field': !editingGroupId }">
        Nombre del grupo
        <input ref="groupNameInputRef" v-model="groupName" maxlength="80" placeholder="Ej. Tren Inferior" />
      </label>
      <label v-if="editingGroupId" class="field-label order-field">
        Orden #
        <input v-model.number="groupOrderNumber" type="number" inputmode="numeric" min="1" max="9999" step="1" />
      </label>
    </div>

    <p v-if="!editingGroupId" class="hint auto-group-order">Se agregará al final como grupo {{ groupOrderNumber }}. El orden se confirma al guardar.</p>

    <p v-if="displacedGroupName" class="inline-info" role="status">
      El orden {{ groupOrderNumber }} pertenece a «{{ displacedGroupName }}»: al guardar se desplazará automáticamente manteniendo numeración consecutiva.
    </p>
    <p v-if="groupError" class="feedback" role="alert">{{ groupError }}</p>

    <button class="primary-button save-button" type="button" :disabled="busy" @click="submitGroup">
      <span>{{ busy ? 'Guardando…' : 'Guardar grupo' }}</span>
      <span aria-hidden="true">↗</span>
    </button>
  </section>

  <RoutineEditorCard
    v-if="editorOpen"
    ref="routineEditorRef"
    :catalog="catalog"
    :routine="editingRoutine"
    :initial-group-id="editorInitialGroupId"
    :busy="busy"
    @save="handleSaveRoutine"
    @cancel="editorOpen = false"
  />

  <section class="routine-list-section" aria-label="Listado de rutinas y grupos">
    <div class="routine-search">
      <label class="field-label" for="routine-search">
        Buscar por rutina, grupo o ejercicio
        <input
          id="routine-search"
          v-model="searchQuery"
          type="search"
          autocomplete="off"
          placeholder="Ej. Tren inferior, press plano, sentadilla…"
        />
      </label>
    </div>

    <div v-if="filteredCatalog.groups.length" class="catalog-block">
      <p class="eyebrow section-label">GRUPOS DE RUTINAS</p>
      <article v-for="(group, groupIndex) in filteredCatalog.groups" :key="group.id" class="group-card">
        <div class="routine-card-head">
          <div class="title-with-order">
            <span class="order-pill">{{ group.orderNumber }}</span>
            <div>
              <h3>{{ group.name }}</h3>
              <p>{{ group.routines.length }} {{ group.routines.length === 1 ? 'rutina' : 'rutinas' }}</p>
            </div>
          </div>
          <div class="row-actions">
            <button class="mini-button" type="button" aria-label="Subir grupo" :disabled="groupIndex === 0 || Boolean(searchQuery.trim())" @click="emit('reorderGroup', group.id, -1)">↑</button>
            <button class="mini-button" type="button" aria-label="Bajar grupo" :disabled="groupIndex === filteredCatalog.groups.length - 1 || Boolean(searchQuery.trim())" @click="emit('reorderGroup', group.id, 1)">↓</button>
            <button class="mini-button" type="button" :aria-label="`Editar grupo ${group.name}`" @click="openEditGroup(group)">✎</button>
            <button class="mini-button danger" type="button" :aria-label="`Eliminar grupo ${group.name}`" @click="pendingDelete = { kind: 'group', item: group }">×</button>
          </div>
        </div>

        <div v-if="group.routines.length" class="group-routines">
          <article v-for="(routine, routineIndex) in group.routines" :key="routine.id" class="routine-card nested-routine">
            <div class="routine-card-head">
              <div class="title-with-order">
                <span class="order-pill subtle">{{ routine.orderNumber }}</span>
                <div>
                  <h4>{{ routine.name }}</h4>
                  <p>{{ routine.exercises.length }} {{ routine.exercises.length === 1 ? 'ejercicio' : 'ejercicios' }}</p>
                </div>
              </div>
              <div class="row-actions">
                <button class="mini-button" type="button" aria-label="Subir rutina" :disabled="routineIndex === 0 || Boolean(searchQuery.trim())" @click="emit('reorderRoutine', routine.id, -1)">↑</button>
                <button class="mini-button" type="button" aria-label="Bajar rutina" :disabled="routineIndex === group.routines.length - 1 || Boolean(searchQuery.trim())" @click="emit('reorderRoutine', routine.id, 1)">↓</button>
                <button class="mini-button" type="button" :aria-label="`Editar ${routine.name}`" @click="openEditRoutine(routine)">✎</button>
                <button class="mini-button danger" type="button" :aria-label="`Eliminar ${routine.name}`" @click="pendingDelete = { kind: 'routine', item: routine }">×</button>
              </div>
            </div>

            <div class="routine-card-footer">
              <button class="chip-button train-chip" type="button" @click="emit('startWorkout', routine)">Entrenar hoy</button>
            </div>

            <details>
              <summary>Ver ejercicios ({{ routine.exercises.length }})</summary>
              <ol class="routine-exercises-list">
                <li v-for="item in routine.exercises" :key="item.id">
                  {{ item.exercise.name }}<span v-if="item.restSeconds" class="muted-inline"> · {{ item.restSeconds }}s desc.</span>
                </li>
              </ol>
            </details>
          </article>
        </div>

        <div class="group-footer">
          <button class="text-button" type="button" @click="openNewRoutine(group.id)">+ Agregar rutina a {{ group.name }}</button>
        </div>
      </article>
    </div>

    <div v-if="filteredCatalog.standaloneRoutines.length" class="catalog-block">
      <p class="eyebrow section-label">RUTINAS SUELTAS</p>
      <section class="routine-list">
        <article v-for="(routine, routineIndex) in filteredCatalog.standaloneRoutines" :key="routine.id" class="routine-card">
          <div class="routine-card-head">
            <div class="title-with-order">
              <span class="order-pill">{{ routine.orderNumber }}</span>
              <div>
                <h3>{{ routine.name }}</h3>
                <p>{{ routine.exercises.length }} {{ routine.exercises.length === 1 ? 'ejercicio' : 'ejercicios' }}</p>
              </div>
            </div>
            <div class="row-actions">
              <button class="mini-button" type="button" aria-label="Subir rutina" :disabled="routineIndex === 0 || Boolean(searchQuery.trim())" @click="emit('reorderRoutine', routine.id, -1)">↑</button>
              <button class="mini-button" type="button" aria-label="Bajar rutina" :disabled="routineIndex === filteredCatalog.standaloneRoutines.length - 1 || Boolean(searchQuery.trim())" @click="emit('reorderRoutine', routine.id, 1)">↓</button>
              <button class="mini-button" type="button" :aria-label="`Editar ${routine.name}`" @click="openEditRoutine(routine)">✎</button>
              <button class="mini-button danger" type="button" :aria-label="`Eliminar ${routine.name}`" @click="pendingDelete = { kind: 'routine', item: routine }">×</button>
            </div>
          </div>

          <div class="routine-card-footer">
            <button class="chip-button train-chip" type="button" @click="emit('startWorkout', routine)">Entrenar hoy</button>
          </div>

          <details>
            <summary>Ver ejercicios ({{ routine.exercises.length }})</summary>
            <ol class="routine-exercises-list">
              <li v-for="item in routine.exercises" :key="item.id">{{ item.exercise.name }}</li>
            </ol>
          </details>
        </article>
      </section>
    </div>

    <div
      v-if="!filteredCatalog.groups.length && !filteredCatalog.standaloneRoutines.length && (totalRoutinesCount > 0 || catalog.groups.length > 0)"
      class="empty-state search-empty"
    >
      <h3>No encontramos resultados</h3>
      <p>Probá con otro nombre de rutina, grupo o ejercicio.</p>
    </div>

    <div v-else-if="totalRoutinesCount === 0 && catalog.groups.length === 0 && !editorOpen && !groupEditorOpen" class="empty-state">
      <span aria-hidden="true">＋</span>
      <h3>Todavía no hay rutinas</h3>
      <p>Creá una rutina suelta, organizalas por grupo o importalas desde texto.</p>
      <button class="secondary-button" type="button" @click="openNewRoutine(null)">Crear mi primera rutina</button>
    </div>
  </section>

  <ConfirmDialog
    :open="pendingDelete !== null"
    :title="confirmDialogCopy.title"
    :message="confirmDialogCopy.message"
    :confirm-label="confirmDialogCopy.confirmLabel"
    @confirm="confirmPendingDelete"
    @cancel="pendingDelete = null"
  />
</template>
