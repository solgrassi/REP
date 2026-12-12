// Coordinates workout session recording from routine templates and in-memory set editing.
import {
  createMetadata,
  type SessionExercise,
  type SetEntry,
  type WorkoutSession,
} from '../domain/entities.ts'
import { applyBulkWeightToSets, copyFirstSetToAll } from '../domain/routine-rules.ts'
import {
  normalizeText,
  validateRepetitions,
  validateRestIntervals,
  validateRestSeconds,
  validateWeight,
} from '../security/input-validation.ts'
import type { WorkoutRepository } from '../storage/workout-repository.ts'
import type { RoutineView } from './routine-service.ts'

// Represents an editable set row in memory during an active workout session.
export interface WorkoutSetDraft {
  localId: string
  setNumber: number
  weight: number | null
  reps: number | null
  rir: number | null
  rpe: number | null
  notes: string | null
  // Marks an optional drop-set technique without changing ordinary set defaults.
  isDropSet?: boolean
}

// Represents an exercise in the active session along with its summarized historical reference and editable sets.
export interface WorkoutExerciseDraft {
  localId: string
  exerciseId: string
  exerciseName: string
  sortOrder: number
  targetSets: number | null
  targetReps: number | null
  targetWeight: number | null
  restSeconds: number | null
  restIntervals: number[]
  lastSummary: string | null
  sets: WorkoutSetDraft[]
}

// Represents the complete in-memory draft for today's workout session before persistence.
export interface WorkoutSessionDraft {
  // Identifies the resumable client-side draft independently from completed session records.
  draftId: string
  routineId: string | null
  routineName: string
  startedAt: string
  notes: string
  exercises: WorkoutExerciseDraft[]
}

// Builds today's workout draft from a routine by fetching the latest reference per exercise via index.
export async function createSessionDraftFromRoutine(
  repository: WorkoutRepository,
  routine: RoutineView,
  now = new Date(),
): Promise<WorkoutSessionDraft> {
  const uniqueExerciseIds = Array.from(new Set(routine.exercises.map((item) => item.exerciseId)))
  const historyEntries = await Promise.all(
    uniqueExerciseIds.map(async (exerciseId) => {
      const sets = await repository.getByIndex('sets', 'exerciseId', exerciseId)
      return [exerciseId, formatLatestSetSummary(sets)] as const
    }),
  )
  const latestByExercise = new Map(historyEntries)

  const exercises: WorkoutExerciseDraft[] = routine.exercises.map((item, index) => {
    const initialCount = Math.max(1, item.targetSets ?? 1)
    const sets: WorkoutSetDraft[] = Array.from({ length: initialCount }, (_, setIndex) => ({
      localId: crypto.randomUUID(),
      setNumber: setIndex + 1,
      weight: item.targetWeight ?? null,
      reps: item.targetReps ?? null,
      rir: null,
      rpe: null,
      notes: null,
    }))

    return {
      localId: crypto.randomUUID(),
      exerciseId: item.exerciseId,
      exerciseName: item.exercise.name,
      sortOrder: index,
      targetSets: item.targetSets,
      targetReps: item.targetReps,
      targetWeight: item.targetWeight,
      restSeconds: item.restSeconds ?? null,
      restIntervals: [],
      lastSummary: latestByExercise.get(item.exerciseId) ?? null,
      sets,
    }
  })

  return {
    draftId: crypto.randomUUID(),
    routineId: routine.id,
    routineName: routine.name,
    startedAt: now.toISOString(),
    notes: '',
    exercises,
  }
}

// Serializes an active workout draft through the repository's dedicated resumable-draft boundary.
export async function persistActiveSessionDraft(repository: WorkoutRepository, draft: WorkoutSessionDraft): Promise<void> {
  await repository.saveActiveSessionDraft({ id: draft.draftId, payload: JSON.stringify(draft) })
}

// Restores the last locally saved draft while rejecting malformed or incompatible payloads.
export async function restoreActiveSessionDraft(repository: WorkoutRepository): Promise<WorkoutSessionDraft | null> {
  const record = await repository.getActiveSessionDraft()
  if (!record) return null
  try {
    const draft = JSON.parse(record.payload) as WorkoutSessionDraft
    if (draft.draftId !== record.id || !Array.isArray(draft.exercises) || !Number.isFinite(Date.parse(draft.startedAt))) return null
    return draft
  } catch {
    return null
  }
}

// Removes a stored active draft only after the matching workout has completed or been discarded.
export async function clearActiveSessionDraft(repository: WorkoutRepository, draftId: string): Promise<void> {
  await repository.clearActiveSessionDraft(draftId)
}

// Appends a new set to an exercise draft, prefilling values from the previous set when available.
export function addSetToExerciseDraft(exercise: WorkoutExerciseDraft): WorkoutExerciseDraft {
  const last = exercise.sets[exercise.sets.length - 1]
  const nextSet: WorkoutSetDraft = {
    localId: crypto.randomUUID(),
    setNumber: exercise.sets.length + 1,
    weight: last ? last.weight : exercise.targetWeight,
    reps: last ? last.reps : exercise.targetReps,
    rir: null,
    rpe: null,
    notes: null,
  }

  return {
    ...exercise,
    sets: [...exercise.sets, nextSet],
  }
}

// Removes a specific set from an exercise draft and renumbers remaining sets sequentially.
export function removeSetFromExerciseDraft(
  exercise: WorkoutExerciseDraft,
  localId: string,
): WorkoutExerciseDraft {
  const remaining = exercise.sets
    .filter((set) => set.localId !== localId)
    .map((set, index) => ({ ...set, setNumber: index + 1 }))

  return {
    ...exercise,
    sets: remaining,
  }
}

// Applies a validated weight to all sets of an exercise without altering individual repetition counts.
export function applyExerciseBulkWeight(
  exercise: WorkoutExerciseDraft,
  weight: number,
): WorkoutExerciseDraft {
  return {
    ...exercise,
    sets: applyBulkWeightToSets(exercise.sets, weight),
  }
}

// Copies weight and repetitions from the first set to all remaining sets of an exercise.
export function copyExerciseFirstSetToAll(exercise: WorkoutExerciseDraft): WorkoutExerciseDraft {
  return {
    ...exercise,
    sets: copyFirstSetToAll(exercise.sets),
  }
}

// Validates entered sets and persists session, sessionExercises, and sets in a single atomic transaction.
export async function saveWorkoutSession(
  repository: WorkoutRepository,
  draft: WorkoutSessionDraft,
  completedAt = new Date(),
): Promise<WorkoutSession> {
  const completedIso = completedAt.toISOString()
  const startedAt = Number.isFinite(Date.parse(draft.startedAt)) ? draft.startedAt : completedIso
  const sessionMetadata = createMetadata(completedAt)

  const session: WorkoutSession = {
    ...sessionMetadata,
    routineId: draft.routineId,
    startedAt,
    completedAt: completedIso,
    notes: normalizeText(draft.notes, 500) || null,
    syncStatus: 'pending',
  }

  const sessionExercises: SessionExercise[] = []
  const sets: SetEntry[] = []

  for (const exerciseDraft of draft.exercises) {
    const completedSets: Array<{ weight: number; reps: number; rir: number | null; rpe: number | null; notes: string | null; isDropSet: boolean }> = []

    exerciseDraft.sets.forEach((setDraft, setIndex) => {
      // Untouched empty set rows are skipped so partial workouts can be saved cleanly.
      if (setDraft.weight === null && setDraft.reps === null) return

      if (setDraft.weight === null || setDraft.reps === null) {
        throw new Error(
          `Completá peso y repeticiones en la serie ${setIndex + 1} de ${exerciseDraft.exerciseName}.`,
        )
      }

      completedSets.push({
        weight: validateWeight(setDraft.weight),
        reps: validateRepetitions(setDraft.reps),
        rir: setDraft.rir,
        rpe: setDraft.rpe,
        notes: setDraft.notes ? normalizeText(setDraft.notes, 200) || null : null,
        isDropSet: setDraft.isDropSet ?? false,
      })
    })

    if (completedSets.length === 0) continue

    const sessionExerciseId = crypto.randomUUID()
    const restSeconds = validateRestSeconds(exerciseDraft.restSeconds)
    const restIntervals = validateRestIntervals(exerciseDraft.restIntervals)

    sessionExercises.push({
      id: sessionExerciseId,
      createdAt: completedIso,
      updatedAt: completedIso,
      deletedAt: null,
      syncStatus: 'pending',
      sessionId: session.id,
      exerciseId: exerciseDraft.exerciseId,
      startedAt,
      sortOrder: sessionExercises.length,
      restSeconds,
      restIntervals,
      notes: null,
    })

    completedSets.forEach((validSet, setIndex) => {
      sets.push({
        id: crypto.randomUUID(),
        createdAt: completedIso,
        updatedAt: completedIso,
        deletedAt: null,
        syncStatus: 'pending',
        sessionExerciseId,
        exerciseId: exerciseDraft.exerciseId,
        startedAt,
        setNumber: setIndex + 1,
        weight: validSet.weight,
        reps: validSet.reps,
        rir: validSet.rir,
        rpe: validSet.rpe,
        notes: validSet.notes,
        isDropSet: validSet.isDropSet ?? false,
      })
    })
  }

  if (sets.length === 0) {
    throw new Error('Cargá al menos una serie completa (peso y repeticiones) antes de guardar.')
  }

  await repository.saveWorkoutBundle(session, sessionExercises, sets)
  return session
}

// Summarizes the most recent logged set for an exercise without scanning full workout sessions.
function formatLatestSetSummary(sets: readonly SetEntry[]): string | null {
  if (sets.length === 0) return null
  let latest = sets[0]
  for (let index = 1; index < sets.length; index++) {
    const candidate = sets[index]
    if (
      candidate.startedAt > latest.startedAt ||
      (candidate.startedAt === latest.startedAt && candidate.setNumber > latest.setNumber)
    ) {
      latest = candidate
    }
  }
  return `${latest.weight} kg × ${latest.reps}`
}
