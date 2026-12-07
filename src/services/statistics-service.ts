// Orchestrates indexed, scoped IndexedDB queries for routine, group, and exercise sports analytics.
import type { Exercise, Routine, SessionExercise, SetEntry, WorkoutSession } from '../domain/entities.ts'
import { sortByOrderNumber } from '../domain/routine-rules.ts'
import {
  analyzeExerciseProgression,
  analyzeRoutineProgression,
  calculateTrainingConsistency,
  calculateVolume,
  calculateWeeklyVolumes,
  type ExerciseProgressionReport,
  type OneRepMaxFormula,
  type RoutineSessionPoint,
  type TrainingConsistencyReport,
  type WeeklyVolumePoint,
} from '../domain/statistics.ts'
import type { WorkoutRepository } from '../storage/workout-repository.ts'

// Describes a selectable analytics scope (individual routine or routine group) for scoped volume and progression.
export interface AnalyticsScopeOption {
  key: string
  kind: 'routine' | 'group'
  id: string
  label: string
  routineIds: string[]
  sessionCount: number
}

// Describes an exercise option available for historical progression inspection.
export interface AnalyticsExerciseOption {
  id: string
  name: string
}

// Holds lightweight initial metadata and consistency metrics loaded without scanning the sets store.
export interface StatisticsContext {
  consistency: TrainingConsistencyReport
  scopeOptions: AnalyticsScopeOption[]
  exerciseOptions: AnalyticsExerciseOption[]
  sessionsById: ReadonlyMap<string, WorkoutSession>
  routinesById: ReadonlyMap<string, Routine>
  exercisesById: ReadonlyMap<string, Exercise>
  sessions: WorkoutSession[]
}

// Represents an exercise comparison between the latest session of a routine and its previous session.
export interface RoutineExerciseComparison {
  exerciseId: string
  exerciseName: string
  latestWeight: number
  latestReps: number
  latest1RM: number
  restSeconds: number | null
  restIntervals: number[]
  restCount: number
  deltaWeight: number | null
  deltaReps: number | null
  isWeightPR: boolean
}

// Holds analytics scoped to a single routine or group without mixing heterogeneous volumes.
export interface ScopedRoutineAnalytics {
  scope: AnalyticsScopeOption
  averageDurationSeconds: number | null
  minDurationSeconds: number | null
  maxDurationSeconds: number | null
  averageRestSeconds: number | null
  totalRestCount: number
  totalRestSeconds: number
  weeklyVolumes: WeeklyVolumePoint[]
  sessionProgression: Array<RoutineSessionPoint & { routineName: string }>
  exerciseComparisons: RoutineExerciseComparison[]
}

// Caches indexed exercise sets and session context in memory so 1RM formulas can switch without re-querying IndexedDB.
export interface ExerciseAnalyticsCache {
  exerciseId: string
  exerciseName: string
  sets: SetEntry[]
  sessionContextBySessionExercise: Map<
    string,
    {
      sessionId: string
      routineId: string | null
      routineName: string
      startedAt: string
      restSeconds?: number | null
      restIntervals?: number[]
    }
  >
}

// Loads only metadata and active sessions to compute consistency and filter selectors without reading sets.
export async function loadStatisticsContext(
  repository: WorkoutRepository,
  referenceDate = new Date(),
): Promise<StatisticsContext> {
  const [groups, routines, exercises, sessions] = await Promise.all([
    repository.getAll('routineGroups', true),
    repository.getAll('routines', true),
    repository.getAll('exercises', true),
    repository.getAll('sessions'),
  ])

  const routinesById = new Map(routines.map((routine) => [routine.id, routine]))
  const exercisesById = new Map(exercises.map((exercise) => [exercise.id, exercise]))
  const sessionsById = new Map(sessions.map((session) => [session.id, session]))

  const sessionCountByRoutine = new Map<string, number>()
  for (const session of sessions) {
    if (!session.routineId) continue
    sessionCountByRoutine.set(session.routineId, (sessionCountByRoutine.get(session.routineId) ?? 0) + 1)
  }

  const orderedGroups = sortByOrderNumber(groups.filter((group) => group.deletedAt === null))
  const activeRoutines = sortByOrderNumber(routines.filter((routine) => routine.deletedAt === null))
  const scopeOptions: AnalyticsScopeOption[] = []

  for (const group of orderedGroups) {
    const groupRoutines = activeRoutines.filter((routine) => routine.groupId === group.id)
    const routineIds = groupRoutines.map((routine) => routine.id)
    const groupSessions = routineIds.reduce((sum, id) => sum + (sessionCountByRoutine.get(id) ?? 0), 0)
    if (routineIds.length > 0 || groupSessions > 0) {
      scopeOptions.push({
        key: `group:${group.id}`,
        kind: 'group',
        id: group.id,
        label: `Grupo · ${group.name}`,
        routineIds,
        sessionCount: groupSessions,
      })
    }
  }

  for (const routine of activeRoutines) {
    const parentGroup = routine.groupId ? groups.find((g) => g.id === routine.groupId) : undefined
    const label = parentGroup ? `${parentGroup.name} › ${routine.name}` : routine.name
    scopeOptions.push({
      key: `routine:${routine.id}`,
      kind: 'routine',
      id: routine.id,
      label,
      routineIds: [routine.id],
      sessionCount: sessionCountByRoutine.get(routine.id) ?? 0,
    })
  }

  // Preserves archived routines that still have recorded sessions so historical data remains accessible.
  for (const [routineId, count] of sessionCountByRoutine.entries()) {
    const routine = routinesById.get(routineId)
    if (routine && routine.deletedAt !== null) {
      scopeOptions.push({
        key: `routine:${routine.id}`,
        kind: 'routine',
        id: routine.id,
        label: `${routine.name} (archivada)`,
        routineIds: [routine.id],
        sessionCount: count,
      })
    }
  }

  // Prioritizes scopes that already have recorded sessions to surface meaningful metrics first.
  scopeOptions.sort((a, b) => Number(b.sessionCount > 0) - Number(a.sessionCount > 0))

  const exerciseOptions = exercises
    .filter((exercise) => exercise.deletedAt === null)
    .map((exercise) => ({ id: exercise.id, name: exercise.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))

  return {
    consistency: calculateTrainingConsistency(sessions, referenceDate),
    scopeOptions,
    exerciseOptions,
    sessionsById,
    routinesById,
    exercisesById,
    sessions,
  }
}

// Queries only sessions, sessionExercises, and sets belonging to the selected routine or group scope.
export async function loadScopedRoutineAnalytics(
  repository: WorkoutRepository,
  context: StatisticsContext,
  scope: AnalyticsScopeOption,
  formula: OneRepMaxFormula = 'epley',
): Promise<ScopedRoutineAnalytics> {
  const allowedRoutineIds = new Set(scope.routineIds)
  const matchingSessions = context.sessions
    .filter((session) => session.routineId !== null && allowedRoutineIds.has(session.routineId))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))

  if (matchingSessions.length === 0) {
    return {
      scope,
      averageDurationSeconds: null,
      minDurationSeconds: null,
      maxDurationSeconds: null,
      averageRestSeconds: null,
      totalRestCount: 0,
      totalRestSeconds: 0,
      weeklyVolumes: [],
      sessionProgression: [],
      exerciseComparisons: [],
    }
  }

  const sessionExerciseGroups = await Promise.all(
    matchingSessions.map((session) => repository.getByIndex('sessionExercises', 'sessionId', session.id)),
  )
  const allSessionExercises = sessionExerciseGroups.flat()

  const setGroups = await Promise.all(
    allSessionExercises.map((se) => repository.getByIndex('sets', 'sessionExerciseId', se.id)),
  )

  const setsBySessionExercise = new Map<string, SetEntry[]>()
  const volumeBySession = new Map<string, number>()

  allSessionExercises.forEach((se, index) => {
    const sets = setGroups[index] ?? []
    setsBySessionExercise.set(se.id, sets)
    const addedVolume = calculateVolume(sets)
    volumeBySession.set(se.sessionId, (volumeBySession.get(se.sessionId) ?? 0) + addedVolume)
  })

  const weeklyVolumes = calculateWeeklyVolumes(matchingSessions, volumeBySession, 8)
  const sessionProgression = analyzeRoutineProgression(matchingSessions, volumeBySession).map((point) => {
    const session = context.sessionsById.get(point.sessionId)
    const routineName = (session?.routineId ? context.routinesById.get(session.routineId)?.name : undefined) ?? scope.label
    return { ...point, routineName }
  })

  const exerciseComparisons = buildRoutineExerciseComparisons(
    matchingSessions,
    allSessionExercises,
    setsBySessionExercise,
    context,
    formula,
    scope.kind === 'routine',
  )

  const durations = sessionProgression
    .map((point) => point.durationSeconds)
    .filter((duration): duration is number => duration !== null)
  const averageDurationSeconds =
    durations.length > 0 ? Math.round(durations.reduce((sum, d) => sum + d, 0) / durations.length) : null
  const minDurationSeconds = durations.length > 0 ? Math.min(...durations) : null
  const maxDurationSeconds = durations.length > 0 ? Math.max(...durations) : null

  const recordedIntervals = allSessionExercises.flatMap((se) => se.restIntervals ?? [])
  const totalRestCount = recordedIntervals.length
  const totalRestSeconds = recordedIntervals.reduce((sum, sec) => sum + sec, 0)
  const fallbackRestValues = allSessionExercises
    .map((se) => se.restSeconds)
    .filter((rest): rest is number => rest !== undefined && rest !== null && rest > 0)
  const averageRestSeconds =
    recordedIntervals.length > 0
      ? Math.round(totalRestSeconds / recordedIntervals.length)
      : fallbackRestValues.length > 0
        ? Math.round(fallbackRestValues.reduce((sum, r) => sum + r, 0) / fallbackRestValues.length)
        : null

  return {
    scope,
    averageDurationSeconds,
    minDurationSeconds,
    maxDurationSeconds,
    averageRestSeconds,
    totalRestCount,
    totalRestSeconds,
    weeklyVolumes,
    sessionProgression,
    exerciseComparisons,
  }
}

// Queries historical sets for a single exercise via the exerciseId index without scanning unrelated exercises.
export async function loadExerciseAnalyticsCache(
  repository: WorkoutRepository,
  context: StatisticsContext,
  exerciseId: string,
): Promise<ExerciseAnalyticsCache> {
  const [sets, sessionExercises] = await Promise.all([
    repository.getByIndex('sets', 'exerciseId', exerciseId),
    repository.getByIndex('sessionExercises', 'exerciseId', exerciseId),
  ])

  const activeSets: SetEntry[] = []
  const sessionContextBySessionExercise = new Map<
    string,
    {
      sessionId: string
      routineId: string | null
      routineName: string
      startedAt: string
      restSeconds?: number | null
      restIntervals?: number[]
    }
  >()

  const activeSessionExerciseIds = new Set<string>()
  for (const se of sessionExercises) {
    const session = context.sessionsById.get(se.sessionId)
    if (!session) continue
    activeSessionExerciseIds.add(se.id)
    const routineName =
      (session.routineId ? context.routinesById.get(session.routineId)?.name : undefined) ?? 'Sesión libre'
    sessionContextBySessionExercise.set(se.id, {
      sessionId: session.id,
      routineId: session.routineId,
      routineName,
      startedAt: session.startedAt,
      restSeconds: se.restSeconds ?? null,
      restIntervals: [...(se.restIntervals ?? [])],
    })
  }

  for (const setEntry of sets) {
    if (activeSessionExerciseIds.has(setEntry.sessionExerciseId)) {
      activeSets.push(setEntry)
    }
  }

  return {
    exerciseId,
    exerciseName: context.exercisesById.get(exerciseId)?.name ?? 'Ejercicio',
    sets: activeSets,
    sessionContextBySessionExercise,
  }
}

// Computes an exercise progression report in memory using optional routine filtering and 1RM formula selection.
export function computeExerciseReportFromCache(
  cache: ExerciseAnalyticsCache,
  routineIdFilter: string | null,
  formula: OneRepMaxFormula,
): ExerciseProgressionReport {
  const filteredSets =
    routineIdFilter === null
      ? cache.sets
      : cache.sets.filter(
          (setEntry) => cache.sessionContextBySessionExercise.get(setEntry.sessionExerciseId)?.routineId === routineIdFilter,
        )

  return analyzeExerciseProgression(filteredSets, cache.sessionContextBySessionExercise, formula)
}

// Compares each exercise between the latest session of a routine and its prior session with PR detection.
function buildRoutineExerciseComparisons(
  sessions: readonly WorkoutSession[],
  sessionExercises: readonly SessionExercise[],
  setsBySessionExercise: ReadonlyMap<string, SetEntry[]>,
  context: StatisticsContext,
  formula: OneRepMaxFormula,
  enableComparison: boolean,
): RoutineExerciseComparison[] {
  if (!enableComparison || sessions.length === 0) return []

  const setsByExercise = new Map<string, SetEntry[]>()
  const seContext = new Map<
    string,
    {
      sessionId: string
      routineId: string | null
      routineName: string
      startedAt: string
      restSeconds?: number | null
      restIntervals?: number[]
    }
  >()

  for (const se of sessionExercises) {
    const session = context.sessionsById.get(se.sessionId)
    if (!session) continue
    seContext.set(se.id, {
      sessionId: session.id,
      routineId: session.routineId,
      routineName: (session.routineId ? context.routinesById.get(session.routineId)?.name : undefined) ?? '',
      startedAt: session.startedAt,
      restSeconds: se.restSeconds ?? null,
      restIntervals: [...(se.restIntervals ?? [])],
    })
    const list = setsByExercise.get(se.exerciseId) ?? []
    list.push(...(setsBySessionExercise.get(se.id) ?? []))
    setsByExercise.set(se.exerciseId, list)
  }

  const latestSessionId = sessions[sessions.length - 1].id
  const latestOrder = sessionExercises
    .filter((se) => se.sessionId === latestSessionId)
    .sort((a, b) => a.sortOrder - b.sortOrder)

  const comparisons: RoutineExerciseComparison[] = []
  for (const se of latestOrder) {
    const allSets = setsByExercise.get(se.exerciseId) ?? []
    if (allSets.length === 0) continue

    const report = analyzeExerciseProgression(allSets, seContext, formula)
    const latestEntry = report.entries.find((entry) => entry.sessionId === latestSessionId)
    if (!latestEntry) continue

    comparisons.push({
      exerciseId: se.exerciseId,
      exerciseName: context.exercisesById.get(se.exerciseId)?.name ?? 'Ejercicio',
      latestWeight: latestEntry.maxWeight,
      latestReps: latestEntry.repsAtMaxWeight,
      latest1RM: latestEntry.estimated1RM,
      restSeconds: se.restSeconds ?? null,
      restIntervals: latestEntry.restIntervals,
      restCount: latestEntry.restCount,
      deltaWeight: latestEntry.deltaFromPrevious?.weight ?? null,
      deltaReps: latestEntry.deltaFromPrevious?.repsAtMaxWeight ?? null,
      isWeightPR: latestEntry.isWeightPR,
    })
  }

  return comparisons
}
