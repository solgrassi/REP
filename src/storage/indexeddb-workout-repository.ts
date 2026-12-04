// Persists workout entities in IndexedDB and owns the local database schema.
import type { EntityMap, StoreName } from '../domain/entities'
import type { WorkoutRepository } from './workout-repository'

const DATABASE_NAME = 'rep-workouts'
const DATABASE_VERSION = 1

const STORE_NAMES: StoreName[] = [
  'routines', 'exercises', 'routineExercises', 'sessions', 'sessionExercises', 'sets',
]

export class IndexedDbWorkoutRepository implements WorkoutRepository {
  private constructor(private readonly database: IDBDatabase) {}

  static async open(): Promise<IndexedDbWorkoutRepository> {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)

      request.onupgradeneeded = () => {
        const db = request.result
        const transaction = request.transaction!
        const routines = createStore(db, transaction, 'routines')
        createIndex(routines, 'updatedAt', 'updatedAt')
        createIndex(routines, 'deletedAt', 'deletedAt')

        const exercises = createStore(db, transaction, 'exercises')
        createIndex(exercises, 'name', 'name')
        createIndex(exercises, 'updatedAt', 'updatedAt')
        createIndex(exercises, 'deletedAt', 'deletedAt')

        const routineExercises = createStore(db, transaction, 'routineExercises')
        createIndex(routineExercises, 'routineId', 'routineId')
        createIndex(routineExercises, 'exerciseId', 'exerciseId')
        createIndex(routineExercises, 'routineOrder', ['routineId', 'sortOrder'])
        createIndex(routineExercises, 'deletedAt', 'deletedAt')

        const sessions = createStore(db, transaction, 'sessions')
        createIndex(sessions, 'startedAt', 'startedAt')
        createIndex(sessions, 'routineId', 'routineId')
        createIndex(sessions, 'updatedAt', 'updatedAt')
        createIndex(sessions, 'deletedAt', 'deletedAt')

        const sessionExercises = createStore(db, transaction, 'sessionExercises')
        createIndex(sessionExercises, 'sessionId', 'sessionId')
        createIndex(sessionExercises, 'exerciseId', 'exerciseId')
        createIndex(sessionExercises, 'exerciseStartedAt', ['exerciseId', 'startedAt'])
        createIndex(sessionExercises, 'sessionOrder', ['sessionId', 'sortOrder'])
        createIndex(sessionExercises, 'deletedAt', 'deletedAt')

        const sets = createStore(db, transaction, 'sets')
        createIndex(sets, 'sessionExerciseId', 'sessionExerciseId')
        createIndex(sets, 'exerciseId', 'exerciseId')
        createIndex(sets, 'exerciseStartedAt', ['exerciseId', 'startedAt'])
        createIndex(sets, 'sessionExerciseSetNumber', ['sessionExerciseId', 'setNumber'])
        createIndex(sets, 'deletedAt', 'deletedAt')
      }

      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Unable to open the local database.'))
      request.onblocked = () => reject(new Error('The database upgrade is blocked by another open tab.'))
    })

    return new IndexedDbWorkoutRepository(database)
  }

  async get<K extends StoreName>(store: K, id: string): Promise<EntityMap[K] | undefined> {
    return this.request(store, (objectStore) => objectStore.get(id))
  }

  async getAll<K extends StoreName>(store: K, includeDeleted = false): Promise<EntityMap[K][]> {
    const entries = await this.request(store, (objectStore) => objectStore.getAll())
    return includeDeleted ? entries : entries.filter((entry) => entry.deletedAt === null)
  }

  async getByIndex<K extends StoreName>(
    store: K,
    index: string,
    key: IDBValidKey | IDBKeyRange,
  ): Promise<EntityMap[K][]> {
    const entries = await this.request(store, (objectStore) => objectStore.index(index).getAll(key))
    return entries.filter((entry) => entry.deletedAt === null)
  }

  async save<K extends StoreName>(store: K, entity: EntityMap[K]): Promise<void> {
    const transaction = this.database.transaction(store, 'readwrite')
    transaction.objectStore(store).put(entity)
    await transactionDone(transaction)
  }

  async saveMany<K extends StoreName>(store: K, entities: EntityMap[K][]): Promise<void> {
    const transaction = this.database.transaction(store, 'readwrite')
    const objectStore = transaction.objectStore(store)
    for (const entity of entities) objectStore.put(entity)
    await transactionDone(transaction)
  }

  async softDelete<K extends StoreName>(store: K, id: string): Promise<void> {
    const transaction = this.database.transaction(store, 'readwrite')
    const objectStore = transaction.objectStore(store)
    const request = objectStore.get(id)
    request.onsuccess = () => {
      const entry = request.result as EntityMap[typeof store] | undefined
      if (!entry) return
      const timestamp = new Date().toISOString()
      objectStore.put({ ...entry, deletedAt: timestamp, updatedAt: timestamp, syncStatus: 'pending' })
    }
    await transactionDone(transaction)
  }

  async requestPersistentStorage(): Promise<boolean> {
    if (!navigator.storage?.persist) return false
    return navigator.storage.persist()
  }

  async exportData(): Promise<{ [K in StoreName]: EntityMap[K][] }> {
    const pairs = await Promise.all(STORE_NAMES.map(async (store) => [store, await this.getAll(store, true)] as const))
    return Object.fromEntries(pairs) as { [K in StoreName]: EntityMap[K][] }
  }

  async importData(data: { [K in StoreName]: EntityMap[K][] }): Promise<void> {
    const transaction = this.database.transaction(STORE_NAMES, 'readwrite')
    for (const store of STORE_NAMES) {
      const objectStore = transaction.objectStore(store)
      objectStore.clear()
      for (const entity of data[store]) objectStore.put(entity)
    }
    await transactionDone(transaction)
  }

  close(): void {
    this.database.close()
  }

  private request<K extends StoreName, R>(
    store: K,
    run: (objectStore: IDBObjectStore) => IDBRequest<R>,
  ): Promise<R> {
    return new Promise((resolve, reject) => {
      const transaction = this.database.transaction(store, 'readonly')
      const request = run(transaction.objectStore(store))
      let result: R
      let requestCompleted = false
      request.onsuccess = () => {
        result = request.result
        requestCompleted = true
      }
      request.onerror = () => reject(request.error ?? new Error('The local database request failed.'))
      transaction.oncomplete = () => {
        if (requestCompleted) resolve(result)
        else reject(new Error('The local database transaction completed without a result.'))
      }
      transaction.onabort = () => reject(transaction.error ?? new Error('The local database transaction failed.'))
      transaction.onerror = () => reject(transaction.error ?? new Error('The local database transaction failed.'))
    })
  }
}

function createStore(database: IDBDatabase, transaction: IDBTransaction, name: StoreName): IDBObjectStore {
  return database.objectStoreNames.contains(name)
    ? transaction.objectStore(name)
    : database.createObjectStore(name, { keyPath: 'id' })
}

function createIndex(store: IDBObjectStore, name: string, keyPath: string | string[]): void {
  if (!store.indexNames.contains(name)) store.createIndex(name, keyPath)
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('The local database transaction was aborted.'))
    transaction.onerror = () => reject(transaction.error ?? new Error('The local database transaction failed.'))
  })
}
