// Defines the persistence boundary used by application services and UI code.
import type { EntityMap, StoreName } from '../domain/entities'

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
  exportData(): Promise<{ [K in StoreName]: EntityMap[K][] }>
  importData(data: { [K in StoreName]: EntityMap[K][] }): Promise<void>
  requestPersistentStorage(): Promise<boolean>
}
