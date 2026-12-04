// Defines the persisted workout records and shared identity and sync metadata.
export type SyncStatus = 'local' | 'pending' | 'synced'

export interface EntityMetadata {
  id: string
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  syncStatus: SyncStatus
}

export interface Routine extends EntityMetadata {
  name: string
  notes: string | null
  sortOrder: number
}

export interface Exercise extends EntityMetadata {
  name: string
  muscleGroup: string | null
  equipment: string | null
  notes: string | null
}

export interface RoutineExercise extends EntityMetadata {
  routineId: string
  exerciseId: string
  sortOrder: number
  targetSets: number | null
  targetReps: number | null
  targetWeight: number | null
  restSeconds: number | null
}

export interface WorkoutSession extends EntityMetadata {
  routineId: string | null
  startedAt: string
  completedAt: string | null
  notes: string | null
}

export interface SessionExercise extends EntityMetadata {
  sessionId: string
  exerciseId: string
  startedAt: string
  sortOrder: number
  notes: string | null
}

export interface SetEntry extends EntityMetadata {
  sessionExerciseId: string
  exerciseId: string
  startedAt: string
  setNumber: number
  weight: number
  reps: number
  rir: number | null
  rpe: number | null
  notes: string | null
}

export interface EntityMap {
  routines: Routine
  exercises: Exercise
  routineExercises: RoutineExercise
  sessions: WorkoutSession
  sessionExercises: SessionExercise
  sets: SetEntry
}

export type StoreName = keyof EntityMap

export interface BackupFile {
  format: 'rep-backup'
  version: 1
  exportedAt: string
  data: { [K in StoreName]: EntityMap[K][] }
}

export function createMetadata(now = new Date()): EntityMetadata {
  const timestamp = now.toISOString()

  return {
    id: crypto.randomUUID(),
    createdAt: timestamp,
    updatedAt: timestamp,
    deletedAt: null,
    syncStatus: 'local',
  }
}
