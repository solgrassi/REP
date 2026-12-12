// Provides date-scoped workout history and usage summaries through the repository contract.
import type { WorkoutRepository } from '../storage/workout-repository.ts'

// Describes one recent session with exercise counts and its base volume excluding drop sets.
export interface RecentSessionView {
  id: string
  routineName: string
  startedAt: string
  completedAt: string | null
  exerciseCount: number
  setCount: number
  volume: number
  // Retains ordered exercise sets as a lookup reference for the next workout.
  exercises: Array<{
    id: string
    name: string
    sets: Array<{ setNumber: number; weight: number; reps: number; isDropSet: boolean }>
  }>
}

// Describes a ranked routine or exercise frequency and omitted planned exercise counts.
export interface UsageAnalytics {
  exerciseFrequency: Array<{ id: string; name: string; count: number }>
  routineFrequency: Array<{ id: string; name: string; count: number }>
  skippedExercises: Array<{ id: string; name: string; count: number }>
  skippedRoutines: Array<{ id: string; name: string; count: number }>
  periodSessionCount: number
}

// Calculates an inclusive local-calendar start timestamp for a bounded history query.
function startOfCalendarDaysAgo(daysAgo: number, now: Date): string {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - daysAgo)
  return start.toISOString()
}

// Loads session rows from the last fifteen calendar days and resolves their indexed children.
export async function loadRecentSessionHistory(
  repository: WorkoutRepository,
  now = new Date(),
): Promise<RecentSessionView[]> {
  const sessions = await repository.getSessionsBetween(startOfCalendarDaysAgo(14, now), now.toISOString())
  const [routines, routineGroups] = await Promise.all([
    repository.getAll('routines', true),
    repository.getAll('routineGroups', true),
  ])
  const routineById = new Map(routines.map((routine) => [routine.id, routine]))
  const groupById = new Map(routineGroups.map((group) => [group.id, group]))
  const exerciseRows = await Promise.all(sessions.map(async (session) => ({
    session,
    entries: await repository.getByIndex('sessionExercises', 'sessionId', session.id),
  })))
  const uniqueExerciseIds = Array.from(new Set(exerciseRows.flatMap((row) => row.entries.map((entry) => entry.exerciseId))))
  const exerciseRecords = await Promise.all(uniqueExerciseIds.map(async (id) => [id, await repository.get('exercises', id)] as const))
  const exerciseById = new Map(exerciseRecords)
  const records = await Promise.all(exerciseRows.map(async ({ session, entries }) => {
    const orderedEntries = entries.sort((a, b) => a.sortOrder - b.sortOrder)
    const setsByExercise = await Promise.all(orderedEntries.map((exercise) => repository.getByIndex('sets', 'sessionExerciseId', exercise.id)))
    const sets = setsByExercise.flat()
    const routine = session.routineId ? routineById.get(session.routineId) : undefined
    const group = routine?.groupId ? groupById.get(routine.groupId) : undefined
    const exercises = orderedEntries.map((entry, index) => ({
      id: entry.id,
      name: exerciseById.get(entry.exerciseId)?.name ?? 'Ejercicio archivado',
      sets: (setsByExercise[index] ?? []).sort((a, b) => a.setNumber - b.setNumber).map((set) => ({
        setNumber: set.setNumber,
        weight: set.weight,
        reps: set.reps,
        isDropSet: set.isDropSet ?? false,
      })),
    }))
    return {
      id: session.id,
      routineName: routine ? `${group ? `${group.name} · ` : ''}${routine.name}` : 'Sesión libre',
      startedAt: session.startedAt,
      completedAt: session.completedAt,
      exerciseCount: orderedEntries.length,
      setCount: sets.length,
      volume: sets.reduce((total, set) => total + (set.isDropSet ? 0 : set.weight * set.reps), 0),
      exercises,
    }
  }))
  return records.sort((a, b) => b.startedAt.localeCompare(a.startedAt))
}

// Aggregates actual routine and exercise use and inferred skips over a bounded thirty-day interval.
export async function loadUsageAnalytics(repository: WorkoutRepository, now = new Date()): Promise<UsageAnalytics> {
  const sessions = await repository.getSessionsBetween(startOfCalendarDaysAgo(29, now), now.toISOString())
  const [routines, groups, exercises] = await Promise.all([
    repository.getAll('routines', true),
    repository.getAll('routineGroups', true),
    repository.getAll('exercises', true),
  ])
  const groupById = new Map(groups.map((group) => [group.id, group]))
  const plannedByRoutine = new Map<string, Set<string>>()
  const exerciseCounts = new Map<string, number>()
  const routineCounts = new Map<string, number>()
  const skippedExerciseCounts = new Map<string, number>()
  const skippedRoutineCounts = new Map<string, number>()
  const routineIds = Array.from(new Set(sessions.flatMap((session) => session.routineId ? [session.routineId] : [])))
  await Promise.all(routineIds.map(async (routineId) => {
    const planned = await repository.getByIndex('routineExercises', 'routineId', routineId)
    plannedByRoutine.set(routineId, new Set(planned.map((item) => item.exerciseId)))
  }))

  await Promise.all(sessions.map(async (session) => {
    const entries = await repository.getByIndex('sessionExercises', 'sessionId', session.id)
    const performed = new Set(entries.map((entry) => entry.exerciseId))
    for (const exerciseId of performed) exerciseCounts.set(exerciseId, (exerciseCounts.get(exerciseId) ?? 0) + 1)
    if (!session.routineId) return
    routineCounts.set(session.routineId, (routineCounts.get(session.routineId) ?? 0) + 1)
    const skipped = Array.from(plannedByRoutine.get(session.routineId) ?? []).filter((id) => !performed.has(id))
    if (skipped.length) skippedRoutineCounts.set(session.routineId, (skippedRoutineCounts.get(session.routineId) ?? 0) + 1)
    for (const exerciseId of skipped) skippedExerciseCounts.set(exerciseId, (skippedExerciseCounts.get(exerciseId) ?? 0) + 1)
  }))

  const rank = (counts: Map<string, number>, labels: Map<string, string>) => Array.from(counts, ([id, count]) => ({
    id, name: labels.get(id) ?? 'Ejercicio archivado', count,
  })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es')).slice(0, 5)
  const routineNames = new Map(routines.map((routine) => {
    const group = routine.groupId ? groupById.get(routine.groupId) : undefined
    return [routine.id, `${group ? `${group.name} · ` : ''}${routine.name}`]
  }))
  return {
    exerciseFrequency: rank(exerciseCounts, new Map(exercises.map((exercise) => [exercise.id, exercise.name]))),
    routineFrequency: rank(routineCounts, routineNames),
    skippedExercises: rank(skippedExerciseCounts, new Map(exercises.map((exercise) => [exercise.id, exercise.name]))),
    skippedRoutines: rank(skippedRoutineCounts, routineNames),
    periodSessionCount: sessions.length,
  }
}
