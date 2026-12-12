// Defines persisted domain entities and shared identity, audit, and sync metadata.
export type SyncStatus = 'local' | 'pending' | 'synced'

// Defines audit, soft-delete, and synchronization fields shared across all records.
export interface EntityMetadata {
  id: string
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  syncStatus: SyncStatus
}

// Represents an ordered collection of routines grouped under a shared training category.
export interface RoutineGroup extends EntityMetadata {
  name: string
  notes: string | null
  orderNumber: number
}

// Represents a single-day training routine, either standalone or linked to a group via groupId.
export interface Routine extends EntityMetadata {
  groupId: string | null
  name: string
  notes: string | null
  orderNumber: number
}

// Represents a normalized exercise reused across routine templates and workout sessions.
export interface Exercise extends EntityMetadata {
  name: string
  muscleGroup: string | null
  equipment: string | null
  notes: string | null
}

// Links an ordered exercise directly to a routine without intermediate sublevels.
export interface RoutineExercise extends EntityMetadata {
  routineId: string
  exerciseId: string
  sortOrder: number
  targetSets: number | null
  targetReps: number | null
  targetWeight: number | null
  restSeconds: number | null
}

// Records a training session executed on a given timestamp, optionally derived from a routine.
export interface WorkoutSession extends EntityMetadata {
  routineId: string | null
  startedAt: string
  completedAt: string | null
  notes: string | null
}

// Records an exercise performed inside a session while preserving sort order, rest logs, and indexed start time.
export interface SessionExercise extends EntityMetadata {
  sessionId: string
  exerciseId: string
  startedAt: string
  sortOrder: number
  restSeconds?: number | null
  restIntervals?: number[]
  notes: string | null
}

// Records an individual set with load, repetitions, and indexed references for progress queries.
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
  // Marks an intensity technique that is excluded from base strength and volume metrics.
  isDropSet?: boolean
}

// Maps each persistent store name to its entity type.
export interface EntityMap {
  routineGroups: RoutineGroup
  routines: Routine
  exercises: Exercise
  routineExercises: RoutineExercise
  sessions: WorkoutSession
  sessionExercises: SessionExercise
  sets: SetEntry
}

// Defines the union of valid store names in the local repository.
export type StoreName = keyof EntityMap

// Defines the versioned JSON backup structure covering the full repository.
export interface BackupFile {
  format: 'rep-backup'
  version: 4
  exportedAt: string
  data: { [K in StoreName]: EntityMap[K][] }
}

// Generates initial entity metadata with a client-side UUID v4, ISO-8601 timestamps, and local sync status.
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
