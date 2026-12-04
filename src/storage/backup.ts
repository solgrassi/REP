// Validates versioned backup files before they can replace local workout data.
import type { BackupFile, EntityMap, StoreName } from '../domain/entities'
import type { WorkoutRepository } from './workout-repository'

const STORE_NAMES: StoreName[] = [
  'routines', 'exercises', 'routineExercises', 'sessions', 'sessionExercises', 'sets',
]
const MAX_BACKUP_BYTES = 20 * 1024 * 1024
const MAX_TEXT_LENGTH = 2_000

export async function exportBackup(repository: WorkoutRepository): Promise<BackupFile> {
  const data = Object.fromEntries(await Promise.all(
    STORE_NAMES.map(async (store) => [store, await repository.getAll(store, true)]),
  )) as BackupFile['data']

  return { format: 'rep-backup', version: 1, exportedAt: new Date().toISOString(), data }
}

export async function importBackup(repository: WorkoutRepository, fileText: string): Promise<void> {
  const backup = parseBackup(fileText)
  await repository.importData(backup.data)
}

export function serializeBackup(backup: BackupFile): string {
  return JSON.stringify(backup, null, 2)
}

export function parseBackup(fileText: string): BackupFile {
  if (new Blob([fileText]).size > MAX_BACKUP_BYTES) throw new Error('The backup file exceeds the 20 MB limit.')

  let value: unknown
  try {
    value = JSON.parse(fileText)
  } catch {
    throw new Error('The backup file is not valid JSON.')
  }

  if (!isRecord(value) || value.format !== 'rep-backup' || value.version !== 1 || !isTimestamp(value.exportedAt)) {
    throw new Error('The backup format or version is not supported.')
  }
  if (!isRecord(value.data)) throw new Error('The backup data section is missing.')

  for (const store of STORE_NAMES) {
    const rows = value.data[store]
    if (!Array.isArray(rows) || !rows.every((row) => validateEntity(store, row))) {
      throw new Error(`The ${store} section contains invalid data.`)
    }
  }

  if (!validateRelationships(value.data as unknown as BackupFile['data'])) {
    throw new Error('The backup contains records with missing or inconsistent relationships.')
  }

  return value as unknown as BackupFile
}

function validateRelationships(data: BackupFile['data']): boolean {
  const routineIds = new Set(data.routines.map((routine) => routine.id))
  const exerciseIds = new Set(data.exercises.map((exercise) => exercise.id))
  const sessionIds = new Set(data.sessions.map((session) => session.id))
  const sessionExercisesById = new Map(data.sessionExercises.map((entry) => [entry.id, entry]))

  if (routineIds.size !== data.routines.length || exerciseIds.size !== data.exercises.length ||
      sessionIds.size !== data.sessions.length || sessionExercisesById.size !== data.sessionExercises.length) {
    return false
  }

  if (data.routineExercises.some((entry) => !routineIds.has(entry.routineId) || !exerciseIds.has(entry.exerciseId))) {
    return false
  }

  if (data.sessions.some((session) => session.routineId !== null && !routineIds.has(session.routineId))) {
    return false
  }

  if (data.sessionExercises.some((entry) => !sessionIds.has(entry.sessionId) || !exerciseIds.has(entry.exerciseId))) {
    return false
  }

  return data.sets.every((set) => {
    const sessionExercise = sessionExercisesById.get(set.sessionExerciseId)
    return sessionExercise !== undefined && sessionExercise.exerciseId === set.exerciseId &&
      sessionExercise.startedAt === set.startedAt
  })
}

function validateEntity(store: StoreName, value: unknown): value is EntityMap[StoreName] {
  if (!isRecord(value) || typeof value.id !== 'string' || !isUuid(value.id)) return false
  if (!isTimestamp(value.createdAt) || !isTimestamp(value.updatedAt)) return false
  if (value.deletedAt !== null && !isTimestamp(value.deletedAt)) return false
  if (!['local', 'pending', 'synced'].includes(String(value.syncStatus))) return false

  const text = (...keys: string[]) => keys.every((key) => optionalText(value[key]))
  const positiveNumber = (key: string, allowZero = false) =>
    value[key] === null || (typeof value[key] === 'number' && Number.isFinite(value[key]) && (allowZero ? value[key] >= 0 : value[key] > 0))
  const nonNegativeInteger = (key: string) =>
    value[key] === null || (Number.isInteger(value[key]) && Number(value[key]) >= 0)

  switch (store) {
    case 'routines':
      return validText(value.name, 80) && text('notes') && Number.isInteger(value.sortOrder) && Number(value.sortOrder) >= 0
    case 'exercises':
      return validText(value.name, 100) && text('muscleGroup', 'equipment', 'notes')
    case 'routineExercises':
      return validId(value.routineId) && validId(value.exerciseId) && Number.isInteger(value.sortOrder) &&
        Number(value.sortOrder) >= 0 && nonNegativeInteger('targetSets') && nonNegativeInteger('targetReps') &&
        positiveNumber('targetWeight', true) && nonNegativeInteger('restSeconds')
    case 'sessions':
      return (value.routineId === null || validId(value.routineId)) && isTimestamp(value.startedAt) &&
        (value.completedAt === null || isTimestamp(value.completedAt)) && text('notes')
    case 'sessionExercises':
      return validId(value.sessionId) && validId(value.exerciseId) && isTimestamp(value.startedAt) &&
        Number.isInteger(value.sortOrder) && Number(value.sortOrder) >= 0 && text('notes')
    case 'sets':
      return validId(value.sessionExerciseId) && validId(value.exerciseId) && isTimestamp(value.startedAt) &&
        Number.isInteger(value.setNumber) && Number(value.setNumber) > 0 && positiveNumber('weight', true) &&
        Number.isInteger(value.reps) && Number(value.reps) >= 1 && optionalRating(value.rir) && optionalRating(value.rpe) && text('notes')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength
}

function optionalText(value: unknown): boolean {
  return value === null || (typeof value === 'string' && value.length <= MAX_TEXT_LENGTH)
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && isUuid(value)
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && value.length <= 40
}

function optionalRating(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10)
}
