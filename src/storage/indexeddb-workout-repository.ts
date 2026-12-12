// Persists workout entities in IndexedDB and owns the versioned local database schema and migrations.
import type { EntityMap, SessionExercise, SetEntry, StoreName, WorkoutSession } from '../domain/entities.ts'
import type { ActiveSessionDraftRecord, SoftDeleteTarget, WorkoutRepository } from './workout-repository.ts'

const DATABASE_NAME = 'rep-workouts'
const DATABASE_VERSION = 4

const STORE_NAMES: StoreName[] = [
  'routineGroups',
  'routines',
  'exercises',
  'routineExercises',
  'sessions',
  'sessionExercises',
  'sets',
]

interface LegacyRoutineRecord {
  id: string
  name: string
  notes: string | null
  sortOrder?: number
  orderNumber?: number
  groupId?: string | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  syncStatus: EntityMap['routines']['syncStatus']
}

interface LegacyRoutineDayRecord {
  id: string
  routineId: string
  name: string
  sortOrder: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  syncStatus: EntityMap['routines']['syncStatus']
}

interface LegacyRoutineExerciseRecord {
  id: string
  routineId: string
  dayId?: string
  exerciseId: string
  sortOrder: number
  targetSets: number | null
  targetReps: number | null
  targetWeight: number | null
  restSeconds: number | null
  createdAt: string
  updatedAt: string
  deletedAt: string | null
  syncStatus: EntityMap['routineExercises']['syncStatus']
}

// Adapts local IndexedDB persistence to the decoupled repository contract.
export class IndexedDbWorkoutRepository implements WorkoutRepository {
  private constructor(private readonly database: IDBDatabase) {}

  // Opens the local database and runs versioned migrations whenever the schema version advances.
  static async open(): Promise<IndexedDbWorkoutRepository> {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)

      request.onupgradeneeded = (event) => {
        const db = request.result
        const transaction = request.transaction!

        const routineGroups = createStore(db, transaction, 'routineGroups')
        createIndex(routineGroups, 'orderNumber', 'orderNumber')
        createIndex(routineGroups, 'updatedAt', 'updatedAt')
        createIndex(routineGroups, 'deletedAt', 'deletedAt')

        const routines = createStore(db, transaction, 'routines')
        createIndex(routines, 'groupId', 'groupId')
        createIndex(routines, 'orderNumber', 'orderNumber')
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

        // Stores one resumable draft separately so incomplete work never enters completed analytics.
        if (!db.objectStoreNames.contains('activeSessionDraft')) {
          db.createObjectStore('activeSessionDraft', { keyPath: 'slot' })
        }

        // Migrates legacy schemas (< v3) using sortOrder or routineDays to the flat/grouped v3 model.
        if (event.oldVersion > 0 && event.oldVersion < 3) {
          migrateLegacyRoutinesToV3(db, transaction, routineGroups, routines, routineExercises)
        }
      }

      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Unable to open the local database.'))
      request.onblocked = () => reject(new Error('The database upgrade is blocked by another open tab.'))
    })

    return new IndexedDbWorkoutRepository(database)
  }

  // Retrieves a single entity by its primary UUID key.
  async get<K extends StoreName>(store: K, id: string): Promise<EntityMap[K] | undefined> {
    return this.request(store, (objectStore) => objectStore.get(id))
  }

  // Reads all records from the store, filtering out soft-deleted entries unless requested.
  async getAll<K extends StoreName>(store: K, includeDeleted = false): Promise<EntityMap[K][]> {
    const entries = await this.request(store, (objectStore) => objectStore.getAll())
    return includeDeleted ? entries : entries.filter((entry) => entry.deletedAt === null)
  }

  // Queries active records through a secondary index without scanning the full object store.
  async getByIndex<K extends StoreName>(
    store: K,
    index: string,
    key: IDBValidKey | IDBKeyRange,
  ): Promise<EntityMap[K][]> {
    const entries = await this.request(store, (objectStore) => objectStore.index(index).getAll(key))
    return entries.filter((entry) => entry.deletedAt === null)
  }

  // Retrieves only sessions whose ISO timestamps fall inside the indexed date interval.
  async getSessionsBetween(startedAt: string, endedAt: string): Promise<WorkoutSession[]> {
    return this.request('sessions', (store) => store.index('startedAt').getAll(IDBKeyRange.bound(startedAt, endedAt)))
      .then((entries) => entries.filter((entry) => entry.deletedAt === null))
  }

  // Inserts or updates a single entity inside a read-write transaction.
  async save<K extends StoreName>(store: K, entity: EntityMap[K]): Promise<void> {
    const transaction = this.database.transaction(store, 'readwrite')
    transaction.objectStore(store).put(entity)
    await transactionDone(transaction)
  }

  // Inserts or updates multiple entities in a single transaction; skips empty batches.
  async saveMany<K extends StoreName>(store: K, entities: EntityMap[K][]): Promise<void> {
    if (entities.length === 0) return
    const transaction = this.database.transaction(store, 'readwrite')
    const objectStore = transaction.objectStore(store)
    for (const entity of entities) objectStore.put(entity)
    await transactionDone(transaction)
  }

  // Marks a single record with deletedAt and pending syncStatus without physical removal.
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

  // Marks multiple records across stores inside a single atomic read-write transaction.
  async softDeleteMany(targets: readonly SoftDeleteTarget[]): Promise<void> {
    if (targets.length === 0) return
    const stores = Array.from(new Set(targets.map((target) => target.store)))
    const transaction = this.database.transaction(stores, 'readwrite')
    const timestamp = new Date().toISOString()

    for (const target of targets) {
      const objectStore = transaction.objectStore(target.store)
      const request = objectStore.get(target.id)
      request.onsuccess = () => {
        const entry = request.result as EntityMap[typeof target.store] | undefined
        if (!entry) return
        objectStore.put({ ...entry, deletedAt: timestamp, updatedAt: timestamp, syncStatus: 'pending' })
      }
    }

    await transactionDone(transaction)
  }

  // Atomically persists a workout session, its session exercises, and its sets in one transaction.
  async saveWorkoutBundle(
    session: WorkoutSession,
    sessionExercises: readonly SessionExercise[],
    sets: readonly SetEntry[],
  ): Promise<void> {
    const transaction = this.database.transaction(['sessions', 'sessionExercises', 'sets'], 'readwrite')
    transaction.objectStore('sessions').put(session)

    const sessionExercisesStore = transaction.objectStore('sessionExercises')
    for (const item of sessionExercises) sessionExercisesStore.put(item)

    const setsStore = transaction.objectStore('sets')
    for (const setEntry of sets) setsStore.put(setEntry)

    await transactionDone(transaction)
  }

  // Replaces the single active draft in one short local transaction.
  async saveActiveSessionDraft(record: ActiveSessionDraftRecord): Promise<void> {
    const transaction = this.database.transaction('activeSessionDraft', 'readwrite')
    transaction.objectStore('activeSessionDraft').put({ ...record, slot: 'active' })
    await transactionDone(transaction)
  }

  // Reads the single active draft by its deterministic object-store key.
  async getActiveSessionDraft(): Promise<ActiveSessionDraftRecord | undefined> {
    return this.requestStore('activeSessionDraft', (store) => store.get('active'))
  }

  // Clears the active draft only when its stored identifier still matches the caller's draft.
  async clearActiveSessionDraft(id: string): Promise<void> {
    const transaction = this.database.transaction('activeSessionDraft', 'readwrite')
    const store = transaction.objectStore('activeSessionDraft')
    const request = store.get('active')
    request.onsuccess = () => {
      if ((request.result as ActiveSessionDraftRecord | undefined)?.id === id) store.delete('active')
    }
    await transactionDone(transaction)
  }

  // Requests persistent browser storage to reduce eviction risk for local data.
  async requestPersistentStorage(): Promise<boolean> {
    if (!navigator.storage?.persist) return false
    return navigator.storage.persist()
  }

  // Exports all stores including soft-deleted records for complete backups.
  async exportData(): Promise<{ [K in StoreName]: EntityMap[K][] }> {
    const pairs = await Promise.all(STORE_NAMES.map(async (store) => [store, await this.getAll(store, true)] as const))
    return Object.fromEntries(pairs) as { [K in StoreName]: EntityMap[K][] }
  }

  // Replaces all object store contents using a validated backup payload.
  async importData(data: { [K in StoreName]: EntityMap[K][] }): Promise<void> {
    const transaction = this.database.transaction(STORE_NAMES, 'readwrite')
    for (const store of STORE_NAMES) {
      const objectStore = transaction.objectStore(store)
      objectStore.clear()
      for (const entity of data[store]) objectStore.put(entity)
    }
    await transactionDone(transaction)
  }

  // Explicitly closes the open IndexedDB database connection.
  close(): void {
    this.database.close()
  }

  // Executes a readonly request and resolves after transaction completion to guarantee durability.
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

  // Executes a readonly request against an auxiliary store outside the synchronized entity map.
  private requestStore<R>(storeName: string, run: (store: IDBObjectStore) => IDBRequest<R>): Promise<R> {
    return new Promise((resolve, reject) => {
      const transaction = this.database.transaction(storeName, 'readonly')
      const request = run(transaction.objectStore(storeName))
      let result: R
      request.onsuccess = () => { result = request.result }
      request.onerror = () => reject(request.error ?? new Error('The local database request failed.'))
      transaction.oncomplete = () => resolve(result)
      transaction.onabort = () => reject(transaction.error ?? new Error('The local database transaction failed.'))
      transaction.onerror = () => reject(transaction.error ?? new Error('The local database transaction failed.'))
    })
  }
}

// Migrates v1 and v2 routines with sortOrder or routineDays into the v3 grouped/standalone schema.
function migrateLegacyRoutinesToV3(
  db: IDBDatabase,
  transaction: IDBTransaction,
  routineGroupsStore: IDBObjectStore,
  routinesStore: IDBObjectStore,
  routineExercisesStore: IDBObjectStore,
): void {
  const hasRoutineDays = db.objectStoreNames.contains('routineDays')
  const routinesRequest = routinesStore.getAll()

  routinesRequest.onsuccess = () => {
    const legacyRoutines = (routinesRequest.result as LegacyRoutineRecord[]).sort(
      (a, b) => (a.orderNumber ?? a.sortOrder ?? 0) - (b.orderNumber ?? b.sortOrder ?? 0),
    )
    const exercisesRequest = routineExercisesStore.getAll()

    exercisesRequest.onsuccess = () => {
      const legacyExercises = exercisesRequest.result as LegacyRoutineExerciseRecord[]

      if (!hasRoutineDays) {
        legacyRoutines.forEach((routine, index) => {
          routinesStore.put({
            id: routine.id,
            groupId: routine.groupId ?? null,
            name: routine.name,
            notes: routine.notes ?? null,
            orderNumber: routine.orderNumber ?? index + 1,
            createdAt: routine.createdAt,
            updatedAt: routine.updatedAt,
            deletedAt: routine.deletedAt,
            syncStatus: routine.syncStatus,
          })
        })
        return
      }

      const routineDaysStore = transaction.objectStore('routineDays')
      const daysRequest = routineDaysStore.getAll()

      daysRequest.onsuccess = () => {
        const legacyDays = daysRequest.result as LegacyRoutineDayRecord[]
        const daysByRoutine = new Map<string, LegacyRoutineDayRecord[]>()
        for (const day of legacyDays) {
          const list = daysByRoutine.get(day.routineId) ?? []
          list.push(day)
          daysByRoutine.set(day.routineId, list)
        }

        let nextStandaloneOrder = 1
        let nextGroupOrder = 1

        for (const routine of legacyRoutines) {
          const days = (daysByRoutine.get(routine.id) ?? []).sort((a, b) => a.sortOrder - b.sortOrder)

          if (days.length <= 1) {
            const orderNumber = routine.deletedAt === null ? nextStandaloneOrder++ : 1
            routinesStore.put({
              id: routine.id,
              groupId: null,
              name: routine.name,
              notes: routine.notes ?? null,
              orderNumber,
              createdAt: routine.createdAt,
              updatedAt: routine.updatedAt,
              deletedAt: routine.deletedAt,
              syncStatus: routine.syncStatus,
            })

            const items = legacyExercises
              .filter((item) => item.routineId === routine.id)
              .sort((a, b) => a.sortOrder - b.sortOrder)
            items.forEach((item, idx) => {
              const { dayId: _dayId, ...rest } = item
              routineExercisesStore.put({ ...rest, sortOrder: idx })
            })
          } else {
            const groupOrder = routine.deletedAt === null ? nextGroupOrder++ : 1
            routineGroupsStore.put({
              id: routine.id,
              name: routine.name,
              notes: routine.notes ?? null,
              orderNumber: groupOrder,
              createdAt: routine.createdAt,
              updatedAt: routine.updatedAt,
              deletedAt: routine.deletedAt,
              syncStatus: routine.syncStatus,
            })
            routinesStore.delete(routine.id)

            days.forEach((day, dayIndex) => {
              routinesStore.put({
                id: day.id,
                groupId: routine.id,
                name: day.name,
                notes: null,
                orderNumber: dayIndex + 1,
                createdAt: day.createdAt,
                updatedAt: day.updatedAt,
                deletedAt: day.deletedAt,
                syncStatus: day.syncStatus,
              })

              const dayItems = legacyExercises
                .filter((item) => item.dayId === day.id)
                .sort((a, b) => a.sortOrder - b.sortOrder)
              dayItems.forEach((item, idx) => {
                const { dayId: _dayId, ...rest } = item
                routineExercisesStore.put({ ...rest, routineId: day.id, sortOrder: idx })
              })
            })
          }
        }

        if (db.objectStoreNames.contains('routineDays')) {
          db.deleteObjectStore('routineDays')
        }
      }
    }
  }
}

// Creates or opens an object store keyed by id inside the active versionchange transaction.
function createStore(database: IDBDatabase, transaction: IDBTransaction, name: StoreName): IDBObjectStore {
  return database.objectStoreNames.contains(name)
    ? transaction.objectStore(name)
    : database.createObjectStore(name, { keyPath: 'id' })
}

// Creates a secondary index only if it does not already exist on the object store.
function createIndex(store: IDBObjectStore, name: string, keyPath: string | string[]): void {
  if (!store.indexNames.contains(name)) store.createIndex(name, keyPath)
}

// Wraps IndexedDB transaction completion, abort, and error callbacks in a Promise.
function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('The local database transaction was aborted.'))
    transaction.onerror = () => reject(transaction.error ?? new Error('The local database transaction failed.'))
  })
}
