// Defines the persistence contract isolating application services and UI from IndexedDB.
import type { EntityMap, SessionExercise, SetEntry, StoreName, WorkoutSession } from '../domain/entities.ts'

// Describes a targeted store record reference for batch soft deletion inside one transaction.
export interface SoftDeleteTarget {
  store: StoreName
  id: string
}

// Defines an opaque local session draft payload isolated from persisted training history.
export interface ActiveSessionDraftRecord {
  id: string
  payload: string
}

// Exposes indexed read, atomic write, soft-delete, and local backup operations.
export interface WorkoutRepository {
  get<K extends StoreName>(store: K, id: string): Promise<EntityMap[K] | undefined>
  getAll<K extends StoreName>(store: K, includeDeleted?: boolean): Promise<EntityMap[K][]>
  getByIndex<K extends StoreName>(
    store: K,
    index: string,
    key: IDBValidKey | IDBKeyRange,
  ): Promise<EntityMap[K][]>
  // Reads session headers in a closed ISO timestamp interval using the startedAt index.
  getSessionsBetween(startedAt: string, endedAt: string): Promise<WorkoutSession[]>
  save<K extends StoreName>(store: K, entity: EntityMap[K]): Promise<void>
  saveMany<K extends StoreName>(store: K, entities: EntityMap[K][]): Promise<void>
  softDelete<K extends StoreName>(store: K, id: string): Promise<void>
  softDeleteMany(targets: readonly SoftDeleteTarget[]): Promise<void>
  saveWorkoutBundle(
    session: WorkoutSession,
    sessionExercises: readonly SessionExercise[],
    sets: readonly SetEntry[],
  ): Promise<void>
  // Persists an in-progress session independently from completed session analytics.
  saveActiveSessionDraft(record: ActiveSessionDraftRecord): Promise<void>
  // Retrieves the single locally active session draft without scanning workout stores.
  getActiveSessionDraft(): Promise<ActiveSessionDraftRecord | undefined>
  // Removes a saved draft after completion or explicit discard.
  clearActiveSessionDraft(id: string): Promise<void>
  exportData(): Promise<{ [K in StoreName]: EntityMap[K][] }>
  importData(data: { [K in StoreName]: EntityMap[K][] }): Promise<void>
  requestPersistentStorage(): Promise<boolean>
}
