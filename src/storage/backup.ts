// Validates and upgrades versioned JSON backup files before replacing local workout data.
import type { BackupFile, EntityMap, Routine, RoutineExercise, RoutineGroup, StoreName } from '../domain/entities.ts'
import type { WorkoutRepository } from './workout-repository.ts'

const STORE_NAMES: StoreName[] = [
  'routineGroups',
  'routines',
  'exercises',
  'routineExercises',
  'sessions',
  'sessionExercises',
  'sets',
]
const MAX_BACKUP_BYTES = 20 * 1024 * 1024
const MAX_TEXT_LENGTH = 2_000

// Exports all synchronized repository stores into a serializable v4 backup payload.
export async function exportBackup(repository: WorkoutRepository): Promise<BackupFile> {
  const data = await repository.exportData()
  return { format: 'rep-backup', version: 4, exportedAt: new Date().toISOString(), data }
}

// Parses and validates a JSON backup string and atomically replaces repository data.
export async function importBackup(repository: WorkoutRepository, fileText: string): Promise<void> {
  const backup = parseBackup(fileText)
  await repository.importData(backup.data)
}

// Serializes a backup object into formatted JSON text.
export function serializeBackup(backup: BackupFile): string {
  return JSON.stringify(backup, null, 2)
}

// Parses, upgrades (v1/v2 -> v3), and validates schema, types, and relationships in a backup file.
export function parseBackup(fileText: string): BackupFile {
  if (new Blob([fileText]).size > MAX_BACKUP_BYTES) throw new Error('The backup file exceeds the 20 MB limit.')

  let value: unknown
  try {
    value = JSON.parse(fileText)
  } catch {
    throw new Error('The backup file is not valid JSON.')
  }

  if (!isRecord(value) || value.format !== 'rep-backup' || ![1, 2, 3, 4].includes(Number(value.version)) || !isTimestamp(value.exportedAt)) {
    throw new Error('The backup format or version is not supported.')
  }
  if (!isRecord(value.data)) throw new Error('The backup data section is missing.')

  const version = Number(value.version)
  if (version === 1 || version === 2) {
    upgradeLegacyBackupToV3(value.data, version)
    value.version = 4
  }
  if (version === 3) value.version = 4

  for (const store of STORE_NAMES) {
    const rows = value.data[store]
    if (!Array.isArray(rows) || !rows.every((row) => validateEntity(store, row))) {
      throw new Error(`The ${store} section contains invalid data.`)
    }
  }

  const typedData = value.data as unknown as BackupFile['data']
  if (!validateRelationships(typedData)) {
    throw new Error('The backup contains records with missing or inconsistent relationships.')
  }

  return value as unknown as BackupFile
}

// Upgrades v1/v2 backup payloads using sortOrder or routineDays into the flat/grouped v3 schema.
function upgradeLegacyBackupToV3(data: Record<string, unknown>, version: number): void {
  if (!Array.isArray(data.routines) || !Array.isArray(data.routineExercises)) {
    throw new Error('The backup does not contain valid routine data.')
  }

  const rawRoutines = (data.routines as Array<Record<string, unknown>>).slice().sort(
    (a, b) => Number(a.orderNumber ?? a.sortOrder ?? 0) - Number(b.orderNumber ?? b.sortOrder ?? 0),
  )
  const rawExercises = data.routineExercises as Array<Record<string, unknown>>
  const rawDays = version === 2 && Array.isArray(data.routineDays)
    ? (data.routineDays as Array<Record<string, unknown>>)
    : []

  const daysByRoutine = new Map<string, Array<Record<string, unknown>>>()
  for (const day of rawDays) {
    const routineId = String(day.routineId ?? '')
    const list = daysByRoutine.get(routineId) ?? []
    list.push(day)
    daysByRoutine.set(routineId, list)
  }

  const nextGroups: RoutineGroup[] = []
  const nextRoutines: Routine[] = []
  const nextRoutineExercises: RoutineExercise[] = []
  let standaloneOrder = 1
  let groupOrder = 1

  for (const raw of rawRoutines) {
    const routineId = String(raw.id ?? '')
    const days = (daysByRoutine.get(routineId) ?? []).slice().sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))

    if (days.length <= 1) {
      const orderNumber = raw.deletedAt === null ? standaloneOrder++ : 1
      nextRoutines.push({
        id: routineId,
        groupId: null,
        name: String(raw.name ?? ''),
        notes: (raw.notes as string | null | undefined) ?? null,
        orderNumber,
        createdAt: String(raw.createdAt ?? ''),
        updatedAt: String(raw.updatedAt ?? ''),
        deletedAt: (raw.deletedAt as string | null | undefined) ?? null,
        syncStatus: raw.syncStatus as Routine['syncStatus'],
      })

      const items = rawExercises
        .filter((item) => item.routineId === routineId)
        .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))
      items.forEach((item, index) => {
        const { dayId: _dayId, ...rest } = item
        nextRoutineExercises.push({
          ...(rest as unknown as RoutineExercise),
          sortOrder: index,
        })
      })
    } else {
      const currentGroupOrder = raw.deletedAt === null ? groupOrder++ : 1
      nextGroups.push({
        id: routineId,
        name: String(raw.name ?? ''),
        notes: (raw.notes as string | null | undefined) ?? null,
        orderNumber: currentGroupOrder,
        createdAt: String(raw.createdAt ?? ''),
        updatedAt: String(raw.updatedAt ?? ''),
        deletedAt: (raw.deletedAt as string | null | undefined) ?? null,
        syncStatus: raw.syncStatus as RoutineGroup['syncStatus'],
      })

      days.forEach((day, dayIndex) => {
        const dayId = String(day.id ?? '')
        nextRoutines.push({
          id: dayId,
          groupId: routineId,
          name: String(day.name ?? ''),
          notes: null,
          orderNumber: dayIndex + 1,
          createdAt: String(day.createdAt ?? ''),
          updatedAt: String(day.updatedAt ?? ''),
          deletedAt: (day.deletedAt as string | null | undefined) ?? null,
          syncStatus: day.syncStatus as Routine['syncStatus'],
        })

        const dayItems = rawExercises
          .filter((item) => item.dayId === dayId)
          .sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))
        dayItems.forEach((item, index) => {
          const { dayId: _dayId, ...rest } = item
          nextRoutineExercises.push({
            ...(rest as unknown as RoutineExercise),
            routineId: dayId,
            sortOrder: index,
          })
        })
      })
    }
  }

  data.routineGroups = nextGroups
  data.routines = nextRoutines
  data.routineExercises = nextRoutineExercises
  delete data.routineDays
}

// Verifies referential integrity, primary key uniqueness, and absence of duplicate active order numbers.
function validateRelationships(data: BackupFile['data']): boolean {
  const groupIds = new Set(data.routineGroups.map((group) => group.id))
  const routineIds = new Set(data.routines.map((routine) => routine.id))
  const exerciseIds = new Set(data.exercises.map((exercise) => exercise.id))
  const sessionIds = new Set(data.sessions.map((session) => session.id))
  const sessionExercisesById = new Map(data.sessionExercises.map((entry) => [entry.id, entry]))

  if (
    groupIds.size !== data.routineGroups.length ||
    routineIds.size !== data.routines.length ||
    exerciseIds.size !== data.exercises.length ||
    sessionIds.size !== data.sessions.length ||
    sessionExercisesById.size !== data.sessionExercises.length
  ) {
    return false
  }

  // Ensures no duplicate order numbers exist among active routine groups.
  const activeGroupOrders = new Set<number>()
  for (const group of data.routineGroups) {
    if (group.deletedAt === null) {
      if (activeGroupOrders.has(group.orderNumber)) return false
      activeGroupOrders.add(group.orderNumber)
    }
  }

  // Validates group foreign keys and orderNumber uniqueness within each group or standalone scope.
  const routineOrdersByScope = new Map<string, Set<number>>()
  for (const routine of data.routines) {
    if (routine.groupId !== null && !groupIds.has(routine.groupId)) return false
    if (routine.deletedAt === null) {
      const scopeKey = routine.groupId ?? '__standalone__'
      const orders = routineOrdersByScope.get(scopeKey) ?? new Set<number>()
      if (orders.has(routine.orderNumber)) return false
      orders.add(routine.orderNumber)
      routineOrdersByScope.set(scopeKey, orders)
    }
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
    return (
      sessionExercise !== undefined &&
      sessionExercise.exerciseId === set.exerciseId &&
      sessionExercise.startedAt === set.startedAt
    )
  })
}

// Validates individual entity fields and numeric constraints for a backup store row.
function validateEntity(store: StoreName, value: unknown): value is EntityMap[StoreName] {
  if (!isRecord(value) || typeof value.id !== 'string' || !isUuid(value.id)) return false
  if (!isTimestamp(value.createdAt) || !isTimestamp(value.updatedAt)) return false
  if (value.deletedAt !== null && !isTimestamp(value.deletedAt)) return false
  if (!['local', 'pending', 'synced'].includes(String(value.syncStatus))) return false

  const text = (...keys: string[]) => keys.every((key) => optionalText(value[key]))
  const positiveNumber = (key: string, allowZero = false) =>
    value[key] === null ||
    (typeof value[key] === 'number' && Number.isFinite(value[key]) && (allowZero ? value[key] >= 0 : value[key] > 0))
  const nonNegativeInteger = (key: string) =>
    value[key] === null || (Number.isInteger(value[key]) && Number(value[key]) >= 0)

  switch (store) {
    case 'routineGroups':
      return validText(value.name, 80) && text('notes') && Number.isInteger(value.orderNumber) && Number(value.orderNumber) >= 1
    case 'routines':
      return (
        (value.groupId === null || validId(value.groupId)) &&
        validText(value.name, 80) &&
        text('notes') &&
        Number.isInteger(value.orderNumber) &&
        Number(value.orderNumber) >= 1
      )
    case 'exercises':
      return validText(value.name, 100) && text('muscleGroup', 'equipment', 'notes')
    case 'routineExercises':
      return (
        validId(value.routineId) &&
        validId(value.exerciseId) &&
        Number.isInteger(value.sortOrder) &&
        Number(value.sortOrder) >= 0 &&
        nonNegativeInteger('targetSets') &&
        nonNegativeInteger('targetReps') &&
        positiveNumber('targetWeight', true) &&
        nonNegativeInteger('restSeconds')
      )
    case 'sessions':
      return (
        (value.routineId === null || validId(value.routineId)) &&
        isTimestamp(value.startedAt) &&
        (value.completedAt === null || isTimestamp(value.completedAt)) &&
        text('notes')
      )
    case 'sessionExercises':
      return (
        validId(value.sessionId) &&
        validId(value.exerciseId) &&
        isTimestamp(value.startedAt) &&
        Number.isInteger(value.sortOrder) &&
        Number(value.sortOrder) >= 0 &&
        (value.restSeconds === undefined || nonNegativeInteger('restSeconds')) &&
        (value.restIntervals === undefined ||
          (Array.isArray(value.restIntervals) &&
            value.restIntervals.length <= 100 &&
            value.restIntervals.every((item) => Number.isInteger(item) && item >= 1 && item <= 3_600))) &&
        text('notes')
      )
    case 'sets':
      return (
        validId(value.sessionExerciseId) &&
        validId(value.exerciseId) &&
        isTimestamp(value.startedAt) &&
        Number.isInteger(value.setNumber) &&
        Number(value.setNumber) > 0 &&
        positiveNumber('weight', true) &&
        Number.isInteger(value.reps) &&
        Number(value.reps) >= 1 &&
        optionalRating(value.rir) &&
        optionalRating(value.rpe) &&
        text('notes') &&
        (value.isDropSet === undefined || typeof value.isDropSet === 'boolean')
      )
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
