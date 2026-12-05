// Defines the persistence contract isolating application services and UI from IndexedDB.
import type { EntityMap, SessionExercise, SetEntry, StoreName, WorkoutSession } from '../domain/entities.ts'

// Describes a targeted store record reference for batch soft deletion inside one transaction.
export interface SoftDeleteTarget {
  store: StoreName
  id: string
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
  save<K extends StoreName>(store: K, entity: EntityMap[K]): Promise<void>
  saveMany<K extends StoreName>(store: K, entities: EntityMap[K][]): Promise<void>
  softDelete<K extends StoreName>(store: K, id: string): Promise<void>
  softDeleteMany(targets: readonly SoftDeleteTarget[]): Promise<void>
  saveWorkoutBundle(
    session: WorkoutSession,
    sessionExercises: readonly SessionExercise[],
    sets: readonly SetEntry[],
  ): Promise<void>
  exportData(): Promise<{ [K in StoreName]: EntityMap[K][] }>
  importData(data: { [K in StoreName]: EntityMap[K][] }): Promise<void>
  requestPersistentStorage(): Promise<boolean>
}
