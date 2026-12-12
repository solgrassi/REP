<script setup lang="ts">
// Coordinates view navigation, lazy indexed data loading, and active workout workflow state.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import AppNavigation, { type AppPage } from './components/AppNavigation.vue'
import { computeSessionDurationSeconds } from './domain/statistics.ts'
import { useTheme } from './composables/useTheme.ts'
import {
  deleteRoutine,
  deleteRoutineGroup,
  loadRoutineCatalog,
  reorderRoutine,
  reorderRoutineGroup,
  saveImportedRoutines,
  saveRoutine,
  saveRoutineGroup,
  type ImportRoutinesTarget,
  type RoutineCatalog,
  type RoutineDraft,
  type RoutineGroupDraft,
  type RoutineGroupView,
  type RoutineView,
} from './services/routine-service.ts'
import {
  createSessionDraftFromRoutine,
  clearActiveSessionDraft,
  persistActiveSessionDraft,
  restoreActiveSessionDraft,
  saveWorkoutSession,
  type WorkoutSessionDraft,
} from './services/session-service.ts'
import {
  loadExerciseAnalyticsCache,
  loadScopedRoutineAnalytics,
  loadStatisticsContext,
  type ExerciseAnalyticsCache,
  type ScopedRoutineAnalytics,
  type StatisticsContext,
} from './services/statistics-service.ts'
import type { WorkoutRepository } from './storage/workout-repository.ts'
import { loadRecentSessionHistory, loadUsageAnalytics, type RecentSessionView, type UsageAnalytics } from './services/session-history-service.ts'
import HomeView from './views/HomeView.vue'
import HistoryView from './views/HistoryView.vue'
import RoutinesView from './views/RoutinesView.vue'
import StatisticsView from './views/StatisticsView.vue'
import TodayWorkoutView from './views/TodayWorkoutView.vue'

// Receives the abstract repository contract injected from the application root.
const props = defineProps<{ repository: WorkoutRepository | null }>()

const activePage = ref<AppPage>('inicio')
const catalog = ref<RoutineCatalog>({ groups: [], standaloneRoutines: [] })
const catalogLoaded = ref(false)

const statsContext = ref<StatisticsContext | null>(null)
const scopedAnalytics = ref<ScopedRoutineAnalytics | null>(null)
const exerciseCache = ref<ExerciseAnalyticsCache | null>(null)
// Caches the latest bounded session history while the workout view remains open.
const recentHistory = ref<RecentSessionView[]>([])
// Tracks whether the bounded session history has already been loaded during this application lifetime.
const recentHistoryLoaded = ref(false)
// Stores usage and skipped-exercise analytics for the last thirty days.
const usageAnalytics = ref<UsageAnalytics | null>(null)
// Exposes the initial analytics request state so the statistics view can render its empty structure immediately.
const loadingStatistics = ref(false)
// Signals completed routine or import persistence only after repository writes and catalog refresh succeed.
const routineSaveRevision = ref(0)
// Signals completed group persistence only after the repository and catalog refresh succeed.
const groupSaveRevision = ref(0)
const selectedScopeKey = ref('')
const selectedExerciseId = ref('')
const loadingScope = ref(false)
const loadingExercise = ref(false)

const activeWorkoutDraft = ref<WorkoutSessionDraft | null>(null)
const savedSessionMessage = ref('')
const errorMessage = ref('')
const busy = ref(false)
// Debounces local draft writes so rapid input changes produce a small number of IndexedDB transactions.
let draftPersistenceTimer: ReturnType<typeof setTimeout> | null = null

const { theme, toggleTheme } = useTheme()

// Schedules an opaque repository draft write after a semantic edit settles.
function scheduleActiveDraftPersistence(draft: WorkoutSessionDraft): void {
  if (!props.repository) return
  if (draftPersistenceTimer) clearTimeout(draftPersistenceTimer)
  draftPersistenceTimer = setTimeout(() => {
    void persistActiveSessionDraft(props.repository!, draft).catch(() => {
      errorMessage.value = 'No se pudo guardar el avance local de la sesión.'
    })
  }, 450)
}

// Updates the reactive session snapshot and schedules its debounced local persistence.
function handleUpdateWorkoutDraft(updated: WorkoutSessionDraft): void {
  activeWorkoutDraft.value = updated
  scheduleActiveDraftPersistence(updated)
}

// Loads the ordered group and routine catalog from the repository.
async function refreshCatalog(): Promise<void> {
  if (!props.repository) return
  catalog.value = await loadRoutineCatalog(props.repository)
  catalogLoaded.value = true
}

// Loads consistency context and initial indexed analytics when opening Statistics.
async function refreshStatistics(): Promise<void> {
  if (!props.repository) return
  loadingStatistics.value = true
  try {
    const [context, usage] = await Promise.all([
      loadStatisticsContext(props.repository),
      loadUsageAnalytics(props.repository),
    ])
    statsContext.value = context
    usageAnalytics.value = usage

    const nextScopeKey =
      context.scopeOptions.find((item) => item.key === selectedScopeKey.value)?.key ??
      context.scopeOptions[0]?.key ??
      ''
    selectedScopeKey.value = nextScopeKey

    const nextExerciseId =
      context.exerciseOptions.find((item) => item.id === selectedExerciseId.value)?.id ??
      context.exerciseOptions[0]?.id ??
      ''
    selectedExerciseId.value = nextExerciseId

    await Promise.all([
      nextScopeKey ? handleSelectScope(nextScopeKey) : Promise.resolve(),
      nextExerciseId ? handleSelectExercise(nextExerciseId) : Promise.resolve(),
    ])
  } finally {
    loadingStatistics.value = false
  }
}

// Queries only sessions and sets belonging to the selected routine or group scope.
async function handleSelectScope(scopeKey: string): Promise<void> {
  selectedScopeKey.value = scopeKey
  if (!props.repository || !statsContext.value) return
  const scope = statsContext.value.scopeOptions.find((option) => option.key === scopeKey)
  if (!scope) {
    scopedAnalytics.value = null
    return
  }

  loadingScope.value = true
  try {
    scopedAnalytics.value = await loadScopedRoutineAnalytics(props.repository, statsContext.value, scope)
  } catch {
    errorMessage.value = 'No se pudo calcular la progresión de la rutina seleccionada.'
  } finally {
    loadingScope.value = false
  }
}

// Queries historical sets for a single exercise through the exerciseId index.
async function handleSelectExercise(exerciseId: string): Promise<void> {
  selectedExerciseId.value = exerciseId
  if (!props.repository || !statsContext.value || !exerciseId) {
    exerciseCache.value = null
    return
  }

  loadingExercise.value = true
  try {
    exerciseCache.value = await loadExerciseAnalyticsCache(props.repository, statsContext.value, exerciseId)
  } catch {
    errorMessage.value = 'No se pudo cargar el historial del ejercicio seleccionado.'
  } finally {
    loadingExercise.value = false
  }
}

// Switches the active view while lazily loading only the data required by the target screen.
async function navigateTo(page: AppPage): Promise<void> {
  activePage.value = page
  errorMessage.value = ''
  if (page !== 'inicio') savedSessionMessage.value = ''

  if (page === 'historial') {
    try {
      if (props.repository && !recentHistoryLoaded.value) {
        recentHistory.value = await loadRecentSessionHistory(props.repository)
        recentHistoryLoaded.value = true
      }
    } catch {
      errorMessage.value = 'No se pudo cargar el historial reciente.'
    }
  } else if ((page === 'inicio' || page === 'rutinas') && !catalogLoaded.value) {
    try {
      await refreshCatalog()
    } catch {
      errorMessage.value = 'No se pudieron cargar las rutinas locales.'
    }
  } else if (page === 'estadisticas') {
    try {
      await refreshStatistics()
    } catch {
      errorMessage.value = 'No se pudieron cargar las estadísticas locales.'
    }
  }
}

async function runMutation(action: () => Promise<void>, fallbackMessage: string): Promise<void> {
  if (!props.repository || busy.value) return
  busy.value = true
  errorMessage.value = ''
  try {
    await action()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : fallbackMessage
  } finally {
    busy.value = false
  }
}

async function handleSaveRoutine(draft: RoutineDraft): Promise<void> {
  await runMutation(async () => {
    await saveRoutine(props.repository!, draft)
    await refreshCatalog()
    routineSaveRevision.value += 1
  }, 'No se pudo guardar la rutina.')
}

async function handleDeleteRoutine(routine: RoutineView): Promise<void> {
  await runMutation(async () => {
    await deleteRoutine(props.repository!, routine.id)
    await refreshCatalog()
  }, 'No se pudo eliminar la rutina.')
}

async function handleReorderRoutine(routineId: string, direction: -1 | 1): Promise<void> {
  await runMutation(async () => {
    const changed = await reorderRoutine(props.repository!, routineId, direction)
    if (changed) await refreshCatalog()
  }, 'No se pudo reordenar la rutina.')
}

async function handleSaveGroup(draft: RoutineGroupDraft): Promise<void> {
  await runMutation(async () => {
    await saveRoutineGroup(props.repository!, draft)
    await refreshCatalog()
    groupSaveRevision.value += 1
  }, 'No se pudo guardar el grupo.')
}

async function handleDeleteGroup(group: RoutineGroupView): Promise<void> {
  await runMutation(async () => {
    await deleteRoutineGroup(props.repository!, group.id)
    await refreshCatalog()
  }, 'No se pudo eliminar el grupo.')
}

async function handleReorderGroup(groupId: string, direction: -1 | 1): Promise<void> {
  await runMutation(async () => {
    const changed = await reorderRoutineGroup(props.repository!, groupId, direction)
    if (changed) await refreshCatalog()
  }, 'No se pudo reordenar el grupo.')
}

async function handleImportRoutines(
  drafts: Array<Omit<RoutineDraft, 'groupId'>>,
  target: ImportRoutinesTarget,
): Promise<void> {
  await runMutation(async () => {
    await saveImportedRoutines(props.repository!, drafts, target)
    await refreshCatalog()
    routineSaveRevision.value += 1
  }, 'No se pudieron importar las rutinas.')
}

async function handleStartWorkout(routine: RoutineView): Promise<void> {
  await runMutation(async () => {
    savedSessionMessage.value = ''
    activeWorkoutDraft.value = await createSessionDraftFromRoutine(props.repository!, routine)
    scheduleActiveDraftPersistence(activeWorkoutDraft.value)
    activePage.value = 'inicio'
  }, 'No se pudo preparar la sesión de entrenamiento.')
}

async function handleSaveSession(): Promise<void> {
  if (!activeWorkoutDraft.value) return
  await runMutation(async () => {
    const saved = await saveWorkoutSession(props.repository!, activeWorkoutDraft.value!)
    const routineName = activeWorkoutDraft.value!.routineName
    const durationSeconds = computeSessionDurationSeconds(saved.startedAt, saved.completedAt)
    const durationSuffix =
      durationSeconds !== null
        ? durationSeconds < 60
          ? ` (${durationSeconds}s)`
          : ` (${Math.round(durationSeconds / 60)} min)`
        : ''
    if (draftPersistenceTimer) clearTimeout(draftPersistenceTimer)
    await clearActiveSessionDraft(props.repository!, activeWorkoutDraft.value!.draftId)
    activeWorkoutDraft.value = null
    try {
      recentHistory.value = await loadRecentSessionHistory(props.repository!)
      recentHistoryLoaded.value = true
    } catch {
      // A history refresh failure does not invalidate the already completed atomic session write.
    }
    savedSessionMessage.value = `Entrenamiento "${routineName}" guardado en el dispositivo${durationSuffix}.`
  }, 'No se pudo guardar la sesión de entrenamiento.')
}

function handleDiscardSession(): void {
  if (draftPersistenceTimer) clearTimeout(draftPersistenceTimer)
  if (props.repository && activeWorkoutDraft.value) {
    void clearActiveSessionDraft(props.repository, activeWorkoutDraft.value.draftId)
  }
  activeWorkoutDraft.value = null
  errorMessage.value = ''
}

onMounted(async () => {
  try {
    if (!props.repository) throw new Error('Repository unavailable.')
    const [draft] = await Promise.all([
      restoreActiveSessionDraft(props.repository),
      refreshCatalog(),
    ])
    activeWorkoutDraft.value = draft
  } catch {
    errorMessage.value = 'No se pudo abrir el almacenamiento local de este dispositivo.'
  }
})

// Cancels pending debounce timers when the application root is removed.
onBeforeUnmount(() => {
  if (draftPersistenceTimer) clearTimeout(draftPersistenceTimer)
})
</script>

<template>
  <!-- Responsive main application shell with header, tactile navigation, and decoupled views. -->
  <main class="shell routine-shell">
    <header class="topbar">
      <a class="brand" href="#inicio" aria-label="REP, inicio" @click.prevent="navigateTo('inicio')">REP<span>.</span></a>
      <button
        class="icon-button"
        type="button"
        :aria-label="theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'"
        @click="toggleTheme"
      >
        <span aria-hidden="true">{{ theme === 'dark' ? '☼' : '☾' }}</span>
      </button>
    </header>

    <AppNavigation
      :active-page="activePage"
      :has-active-workout="activeWorkoutDraft !== null"
      @navigate="navigateTo"
    />

    <p v-if="errorMessage" class="feedback" role="alert">{{ errorMessage }}</p>

    <HomeView
      v-if="activePage === 'inicio'"
    />

    <TodayWorkoutView
      v-if="activePage === 'inicio'"
      :catalog="catalog"
      :draft="activeWorkoutDraft"
      :busy="busy"
      :saved-message="savedSessionMessage"
      @start-from-routine="handleStartWorkout"
      @update-draft="handleUpdateWorkoutDraft"
      @save-session="handleSaveSession"
      @discard-session="handleDiscardSession"
      @go-to-routines="navigateTo('rutinas')"
    />

    <HistoryView
      v-else-if="activePage === 'historial'"
      :sessions="recentHistory"
    />

    <RoutinesView
      v-else-if="activePage === 'rutinas'"
      :catalog="catalog"
      :busy="busy"
      :routine-save-revision="routineSaveRevision"
      :group-save-revision="groupSaveRevision"
      @save-routine="handleSaveRoutine"
      @delete-routine="handleDeleteRoutine"
      @reorder-routine="handleReorderRoutine"
      @save-group="handleSaveGroup"
      @delete-group="handleDeleteGroup"
      @reorder-group="handleReorderGroup"
      @import-routines="handleImportRoutines"
      @start-workout="handleStartWorkout"
    />

    <StatisticsView
      v-else-if="activePage === 'estadisticas'"
      :context="statsContext"
      :scoped-analytics="scopedAnalytics"
      :exercise-cache="exerciseCache"
      :selected-scope-key="selectedScopeKey"
      :selected-exercise-id="selectedExerciseId"
      :loading-scope="loadingScope"
      :loading-exercise="loadingExercise"
      :usage-analytics="usageAnalytics"
      :loading="loadingStatistics"
      @select-scope="handleSelectScope"
      @select-exercise="handleSelectExercise"
    />

    <p class="local-note"><span aria-hidden="true">●</span> Tus datos se guardan en este dispositivo</p>
  </main>
</template>
