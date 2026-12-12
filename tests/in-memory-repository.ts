// Implements WorkoutRepository in memory to execute unit tests isolated from IndexedDB.
import type { EntityMap, SessionExercise, SetEntry, StoreName, WorkoutSession } from '../src/domain/entities.ts'
import type { ActiveSessionDraftRecord, SoftDeleteTarget, WorkoutRepository } from '../src/storage/workout-repository.ts'

// Simulates local storage while honoring deletedAt filtering and secondary indexes used by services.
export class InMemoryWorkoutRepository implements WorkoutRepository {
  private readonly stores: { [K in StoreName]: Map<string, EntityMap[K]> } = {
    routineGroups: new Map(),
    routines: new Map(),
    exercises: new Map(),
    routineExercises: new Map(),
    sessions: new Map(),
    sessionExercises: new Map(),
    sets: new Map(),
  }

  public getAllCalls = 0
  public getByIndexCalls = 0
  private activeDraft: ActiveSessionDraftRecord | undefined

  // Stores the single serialized draft outside completed workout records.
  async saveActiveSessionDraft(record: ActiveSessionDraftRecord): Promise<void> {
    this.activeDraft = structuredClone(record)
  }

  // Returns the current resumable draft without scanning entity maps.
  async getActiveSessionDraft(): Promise<ActiveSessionDraftRecord | undefined> {
    return this.activeDraft ? structuredClone(this.activeDraft) : undefined
  }

  // Clears the current resumable draft when its identifier matches.
  async clearActiveSessionDraft(id: string): Promise<void> {
    if (this.activeDraft?.id === id) this.activeDraft = undefined
  }

  async get<K extends StoreName>(store: K, id: string): Promise<EntityMap[K] | undefined> {
    const entry = this.stores[store].get(id)
    return entry ? structuredClone(entry) : undefined
  }

  async getAll<K extends StoreName>(store: K, includeDeleted = false): Promise<EntityMap[K][]> {
    this.getAllCalls += 1
    const all = Array.from(this.stores[store].values()).map((entry) => structuredClone(entry))
    return includeDeleted ? all : all.filter((entry) => entry.deletedAt === null)
  }

  async getByIndex<K extends StoreName>(
    store: K,
    index: string,
    key: IDBValidKey | IDBKeyRange,
  ): Promise<EntityMap[K][]> {
    this.getByIndexCalls += 1
    const all = Array.from(this.stores[store].values()).filter((entry) => entry.deletedAt === null)
    const filtered = all.filter((entry) => {
      const record = entry as unknown as Record<string, unknown>
      if (index === 'routineOrder') {
        return Array.isArray(key) && record.routineId === key[0] && record.sortOrder === key[1]
      }
      return record[index] === key
    })
    return filtered.map((entry) => structuredClone(entry))
  }

  // Filters sessions by ISO timestamp bounds to model the startedAt index query.
  async getSessionsBetween(startedAt: string, endedAt: string): Promise<EntityMap['sessions'][]> {
    return (await this.getAll('sessions')).filter((session) => session.startedAt >= startedAt && session.startedAt <= endedAt)
  }

  async save<K extends StoreName>(store: K, entity: EntityMap[K]): Promise<void> {
    this.stores[store].set(entity.id, structuredClone(entity))
  }

  async saveMany<K extends StoreName>(store: K, entities: EntityMap[K][]): Promise<void> {
    for (const entity of entities) {
      this.stores[store].set(entity.id, structuredClone(entity))
    }
  }

  async softDelete<K extends StoreName>(store: K, id: string): Promise<void> {
    const entry = this.stores[store].get(id)
    if (!entry) return
    const timestamp = new Date().toISOString()
    this.stores[store].set(id, {
      ...structuredClone(entry),
      deletedAt: timestamp,
      updatedAt: timestamp,
      syncStatus: 'pending',
    })
  }

  async softDeleteMany(targets: readonly SoftDeleteTarget[]): Promise<void> {
    const timestamp = new Date().toISOString()
    for (const target of targets) {
      this.markDeletedAt(target.store, target.id, timestamp)
    }
  }

  private markDeletedAt<K extends StoreName>(store: K, id: string, timestamp: string): void {
    const entry = this.stores[store].get(id)
    if (!entry) return
    this.stores[store].set(id, {
      ...structuredClone(entry),
      deletedAt: timestamp,
      updatedAt: timestamp,
      syncStatus: 'pending',
    })
  }

  async saveWorkoutBundle(
    session: WorkoutSession,
    sessionExercises: readonly SessionExercise[],
    sets: readonly SetEntry[],
  ): Promise<void> {
    await this.save('sessions', session)
    await this.saveMany('sessionExercises', [...sessionExercises])
    await this.saveMany('sets', [...sets])
  }

  async exportData(): Promise<{ [K in StoreName]: EntityMap[K][] }> {
    return {
      routineGroups: await this.getAll('routineGroups', true),
      routines: await this.getAll('routines', true),
      exercises: await this.getAll('exercises', true),
      routineExercises: await this.getAll('routineExercises', true),
      sessions: await this.getAll('sessions', true),
      sessionExercises: await this.getAll('sessionExercises', true),
      sets: await this.getAll('sets', true),
    }
  }

  async importData(data: { [K in StoreName]: EntityMap[K][] }): Promise<void> {
    for (const store of Object.keys(this.stores) as StoreName[]) {
      this.replaceStore(store, data[store])
    }
  }

  private replaceStore<K extends StoreName>(store: K, entities: readonly EntityMap[K][]): void {
    this.stores[store].clear()
    for (const entity of entities) {
      this.stores[store].set(entity.id, structuredClone(entity))
    }
  }

  async requestPersistentStorage(): Promise<boolean> {
    return true
  }
}
