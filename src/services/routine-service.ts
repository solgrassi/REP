// Coordinates routine groups, single-day routines, and exercise template operations via WorkoutRepository.
import {
  createMetadata,
  type Exercise,
  type Routine,
  type RoutineExercise,
  type RoutineGroup,
} from '../domain/entities.ts'
import {
  compactConsecutiveOrder,
  computeSwappedOrderPair,
  nextAvailableOrderNumber,
  rebalanceConsecutiveOrder,
  sortByOrderNumber,
} from '../domain/routine-rules.ts'
import { normalizeText, requireText, validateRestSeconds } from '../security/input-validation.ts'
import type { SoftDeleteTarget, WorkoutRepository } from '../storage/workout-repository.ts'

// Defines the editable exercise fields within a routine draft.
export interface RoutineExerciseDraft {
  id?: string
  name: string
  targetSets?: number | null
  targetReps?: number | null
  targetWeight?: number | null
  restSeconds?: number | null
}

// Defines the editable routine group shape used in memory.
export interface RoutineGroupDraft {
  id?: string
  name: string
  notes?: string | null
  orderNumber?: number
}

// Defines the editable standalone or grouped routine shape used in memory.
export interface RoutineDraft {
  id?: string
  groupId: string | null
  name: string
  notes?: string | null
  orderNumber: number
  exercises: RoutineExerciseDraft[]
}

// Defines the hydrated read model for an exercise assigned to a routine.
export interface RoutineExerciseView extends RoutineExercise {
  exercise: Exercise
}

// Defines the hydrated read model for an ordered routine and its ordered exercises.
export interface RoutineView extends Routine {
  exercises: RoutineExerciseView[]
}

// Defines the hydrated read model for an ordered routine group and its ordered routines.
export interface RoutineGroupView extends RoutineGroup {
  routines: RoutineView[]
}

// Collects ordered routine groups and ordered standalone routines for in-memory rendering.
export interface RoutineCatalog {
  groups: RoutineGroupView[]
  standaloneRoutines: RoutineView[]
}

// Configures the destination when importing multiple plain-text blocks as routines.
export interface ImportRoutinesTarget {
  mode: 'standalone' | 'existing-group' | 'new-group'
  groupId?: string | null
  newGroupName?: string
}

// Loads the full catalog in four parallel reads and assembles relationships in O(N) memory lookups.
export async function loadRoutineCatalog(repository: WorkoutRepository): Promise<RoutineCatalog> {
  const [groups, routines, routineExercises, exercises] = await Promise.all([
    repository.getAll('routineGroups'),
    repository.getAll('routines'),
    repository.getAll('routineExercises'),
    repository.getAll('exercises'),
  ])

  const exercisesById = new Map(exercises.map((exercise) => [exercise.id, exercise]))
  const itemsByRoutine = new Map<string, RoutineExerciseView[]>()

  for (const item of routineExercises) {
    const exercise = exercisesById.get(item.exerciseId)
    if (!exercise) continue
    const list = itemsByRoutine.get(item.routineId) ?? []
    list.push({ ...item, exercise })
    itemsByRoutine.set(item.routineId, list)
  }

  const routinesByGroup = new Map<string, RoutineView[]>()
  const standalone: RoutineView[] = []

  for (const routine of routines) {
    const orderedItems = (itemsByRoutine.get(routine.id) ?? []).sort((a, b) => a.sortOrder - b.sortOrder)
    const view: RoutineView = { ...routine, exercises: orderedItems }

    if (routine.groupId === null) {
      standalone.push(view)
    } else {
      const list = routinesByGroup.get(routine.groupId) ?? []
      list.push(view)
      routinesByGroup.set(routine.groupId, list)
    }
  }

  const orderedGroups: RoutineGroupView[] = sortByOrderNumber(groups).map((group) => ({
    ...group,
    routines: sortByOrderNumber(routinesByGroup.get(group.id) ?? []),
  }))

  return {
    groups: orderedGroups,
    standaloneRoutines: sortByOrderNumber(standalone),
  }
}

// Fetches a single routine using point and indexed queries without loading the full catalog.
export async function getRoutineView(
  repository: WorkoutRepository,
  routineId: string,
): Promise<RoutineView | undefined> {
  const routine = await repository.get('routines', routineId)
  if (!routine || routine.deletedAt !== null) return undefined

  const items = await repository.getByIndex('routineExercises', 'routineId', routineId)
  const orderedItems = items.sort((a, b) => a.sortOrder - b.sortOrder)
  const uniqueExerciseIds = Array.from(new Set(orderedItems.map((item) => item.exerciseId)))
  const exerciseEntries = await Promise.all(
    uniqueExerciseIds.map(async (id) => [id, await repository.get('exercises', id)] as const),
  )
  const exercisesById = new Map(
    exerciseEntries.filter(
      (entry): entry is readonly [string, Exercise] => Boolean(entry[1] && entry[1].deletedAt === null),
    ),
  )

  const hydratedExercises: RoutineExerciseView[] = []
  for (const item of orderedItems) {
    const exercise = exercisesById.get(item.exerciseId)
    if (exercise) hydratedExercises.push({ ...item, exercise })
  }

  return { ...routine, exercises: hydratedExercises }
}

// Creates or updates a routine group, automatically shifting neighboring groups when the order is occupied.
export async function saveRoutineGroup(
  repository: WorkoutRepository,
  draft: RoutineGroupDraft,
): Promise<RoutineGroup> {
  const now = new Date().toISOString()
  const existingGroups = await repository.getAll('routineGroups')
  const existing = draft.id ? existingGroups.find((group) => group.id === draft.id) : undefined
  const requestedOrder =
    draft.orderNumber ?? existing?.orderNumber ?? nextAvailableOrderNumber(existingGroups.map((g) => g.orderNumber))

  const baseGroup: RoutineGroup = {
    ...(existing ?? createMetadata()),
    name: requireText(draft.name, 80, 'El nombre del grupo'),
    notes: draft.notes ? normalizeText(draft.notes, 500) || null : null,
    orderNumber: requestedOrder,
    updatedAt: now,
    deletedAt: null,
    syncStatus: 'pending',
  }

  const rebalanced = rebalanceConsecutiveOrder(existingGroups, baseGroup, requestedOrder)
  const savedGroup: RoutineGroup = { ...baseGroup, orderNumber: rebalanced.assignedOrder }
  const modifiedPeers = rebalanced.changedPeers.map((peer) => ({
    ...peer,
    updatedAt: now,
    syncStatus: 'pending' as const,
  }))

  await repository.saveMany('routineGroups', [savedGroup, ...modifiedPeers])
  return savedGroup
}

// Swaps a group's order with its immediate neighbor without introducing duplicate order numbers.
export async function reorderRoutineGroup(
  repository: WorkoutRepository,
  groupId: string,
  direction: -1 | 1,
): Promise<boolean> {
  const ordered = sortByOrderNumber(await repository.getAll('routineGroups'))
  const index = ordered.findIndex((group) => group.id === groupId)
  const swapped = computeSwappedOrderPair(ordered, index, direction)
  if (!swapped) return false

  const now = new Date().toISOString()
  await repository.saveMany(
    'routineGroups',
    swapped.map((group) => ({ ...group, updatedAt: now, syncStatus: 'pending' as const })),
  )
  return true
}

// Soft-deletes a group and its child routines while compacting remaining active group order numbers.
export async function deleteRoutineGroup(repository: WorkoutRepository, groupId: string): Promise<void> {
  const [routines, allGroups] = await Promise.all([
    repository.getByIndex('routines', 'groupId', groupId),
    repository.getAll('routineGroups'),
  ])
  const exerciseLists = await Promise.all(
    routines.map((routine) => repository.getByIndex('routineExercises', 'routineId', routine.id)),
  )

  const targets: SoftDeleteTarget[] = [
    { store: 'routineGroups', id: groupId },
    ...routines.map((routine) => ({ store: 'routines' as const, id: routine.id })),
    ...exerciseLists.flat().map((item) => ({ store: 'routineExercises' as const, id: item.id })),
  ]

  await repository.softDeleteMany(targets)

  const remainingGroups = allGroups.filter((group) => group.id !== groupId)
  const compacted = compactConsecutiveOrder(remainingGroups)
  if (compacted.length > 0) {
    const now = new Date().toISOString()
    await repository.saveMany(
      'routineGroups',
      compacted.map((group) => ({ ...group, updatedAt: now, syncStatus: 'pending' as const })),
    )
  }
}

// Creates or updates a routine while automatically rebalancing consecutive order numbers in destination and source scopes.
export async function saveRoutine(repository: WorkoutRepository, draft: RoutineDraft): Promise<Routine> {
  const now = new Date().toISOString()
  const name = requireText(draft.name, 80, 'El nombre de la rutina')
  const normalizedExercises = draft.exercises.map((item) => ({
    ...item,
    name: requireText(item.name, 100, 'El ejercicio'),
  }))
  if (normalizedExercises.length === 0) {
    throw new Error('La rutina debe tener al menos un ejercicio.')
  }

  if (draft.groupId !== null) {
    const group = await repository.get('routineGroups', draft.groupId)
    if (!group || group.deletedAt !== null) {
      throw new Error('El grupo seleccionado no existe.')
    }
  }

  const existing = draft.id ? await repository.get('routines', draft.id) : undefined
  const activeExisting = existing && existing.deletedAt === null ? existing : undefined
  const groupChanged = activeExisting !== undefined && activeExisting.groupId !== draft.groupId

  const destinationPeers = await loadScopeRoutines(repository, draft.groupId)
  const sourcePeers = groupChanged ? await loadScopeRoutines(repository, activeExisting.groupId) : []

  const baseRoutine: Routine = {
    ...(activeExisting ?? createMetadata()),
    groupId: draft.groupId,
    name,
    notes: draft.notes ? normalizeText(draft.notes, 500) || null : null,
    orderNumber: draft.orderNumber,
    updatedAt: now,
    deletedAt: null,
    syncStatus: 'pending',
  }

  const rebalancedDest = rebalanceConsecutiveOrder(destinationPeers, baseRoutine, draft.orderNumber)
  const savedRoutine: Routine = { ...baseRoutine, orderNumber: rebalancedDest.assignedOrder }
  const modifiedDestPeers = rebalancedDest.changedPeers.map((peer) => ({
    ...peer,
    updatedAt: now,
    syncStatus: 'pending' as const,
  }))

  const modifiedSourcePeers = groupChanged
    ? compactConsecutiveOrder(sourcePeers.filter((peer) => peer.id !== savedRoutine.id)).map((peer) => ({
        ...peer,
        updatedAt: now,
        syncStatus: 'pending' as const,
      }))
    : []

  const [oldItems, allExercises] = await Promise.all([
    activeExisting ? repository.getByIndex('routineExercises', 'routineId', savedRoutine.id) : Promise.resolve([]),
    repository.getAll('exercises'),
  ])

  const exercisesByKey = new Map<string, Exercise>()
  for (const exercise of allExercises) {
    exercisesByKey.set(exercise.name.toLocaleLowerCase(), exercise)
  }

  const newExercises: Exercise[] = []
  const savedItems: RoutineExercise[] = []
  const reusedItemIds = new Set<string>()

  for (const [index, itemDraft] of normalizedExercises.entries()) {
    const key = itemDraft.name.toLocaleLowerCase()
    let exercise = exercisesByKey.get(key)
    if (!exercise) {
      exercise = {
        ...createMetadata(),
        name: itemDraft.name,
        muscleGroup: null,
        equipment: null,
        notes: null,
        syncStatus: 'pending',
      }
      exercisesByKey.set(key, exercise)
      newExercises.push(exercise)
    }

    const priorItem =
      (itemDraft.id ? oldItems.find((old) => old.id === itemDraft.id) : undefined) ??
      oldItems.find((old) => !reusedItemIds.has(old.id) && old.exerciseId === exercise.id)

    const resolvedId = priorItem?.id ?? createMetadata().id
    reusedItemIds.add(resolvedId)

    savedItems.push({
      ...(priorItem ?? createMetadata()),
      id: resolvedId,
      routineId: savedRoutine.id,
      exerciseId: exercise.id,
      sortOrder: index,
      targetSets: itemDraft.targetSets ?? priorItem?.targetSets ?? null,
      targetReps: itemDraft.targetReps ?? priorItem?.targetReps ?? null,
      targetWeight: itemDraft.targetWeight ?? priorItem?.targetWeight ?? null,
      restSeconds:
        itemDraft.restSeconds !== undefined
          ? validateRestSeconds(itemDraft.restSeconds)
          : (priorItem?.restSeconds ?? null),
      updatedAt: now,
      deletedAt: null,
      syncStatus: 'pending',
    })
  }

  const removedItems = oldItems
    .filter((old) => !reusedItemIds.has(old.id))
    .map((old) => ({ ...old, deletedAt: now, updatedAt: now, syncStatus: 'pending' as const }))

  await repository.saveMany('routines', [savedRoutine, ...modifiedDestPeers, ...modifiedSourcePeers])
  await repository.saveMany('exercises', newExercises)
  await repository.saveMany('routineExercises', [...savedItems, ...removedItems])

  return savedRoutine
}

// Imports multiple routines from plain-text drafts while rebalancing consecutive order numbers in the target scope.
export async function saveImportedRoutines(
  repository: WorkoutRepository,
  drafts: readonly Omit<RoutineDraft, 'groupId'>[],
  target: ImportRoutinesTarget,
): Promise<Routine[]> {
  if (drafts.length === 0) {
    throw new Error('No hay rutinas preparadas para importar.')
  }

  const validatedDrafts = drafts.map((draft, index) => {
    const name = requireText(draft.name, 80, `El nombre de la rutina ${index + 1}`)
    const exercises = draft.exercises.map((item) => ({
      ...item,
      name: requireText(item.name, 100, 'El ejercicio'),
    }))
    if (exercises.length === 0) {
      throw new Error(`La rutina "${name}" necesita al menos un ejercicio.`)
    }
    return { ...draft, name, exercises }
  })

  let resolvedGroupId: string | null = null
  let createdGroup: RoutineGroup | null = null

  if (target.mode === 'existing-group') {
    if (!target.groupId) throw new Error('Seleccioná un grupo destino.')
    const group = await repository.get('routineGroups', target.groupId)
    if (!group || group.deletedAt !== null) throw new Error('El grupo destino no existe.')
    resolvedGroupId = group.id
  } else if (target.mode === 'new-group') {
    const existingGroups = await repository.getAll('routineGroups')
    createdGroup = {
      ...createMetadata(),
      name: requireText(target.newGroupName ?? '', 80, 'El nombre del nuevo grupo'),
      notes: null,
      orderNumber: nextAvailableOrderNumber(existingGroups.map((group) => group.orderNumber)),
      syncStatus: 'pending',
    }
    resolvedGroupId = createdGroup.id
  }

  const existingScopeRoutines =
    createdGroup === null ? await loadScopeRoutines(repository, resolvedGroupId) : []

  const now = new Date().toISOString()
  let simulatedScope = existingScopeRoutines.map((routine) => ({ ...routine }))
  const createdIds = new Set<string>()
  const changedPeerIds = new Set<string>()

  const orderedDrafts = [...validatedDrafts].sort((a, b) => a.orderNumber - b.orderNumber)
  const draftByRoutineId = new Map<string, (typeof validatedDrafts)[number]>()

  for (const draft of orderedDrafts) {
    const candidate: Routine = {
      ...createMetadata(),
      groupId: resolvedGroupId,
      name: draft.name,
      notes: draft.notes ? normalizeText(draft.notes, 500) || null : null,
      orderNumber: draft.orderNumber,
      updatedAt: now,
      deletedAt: null,
      syncStatus: 'pending',
    }
    const rebalanced = rebalanceConsecutiveOrder(simulatedScope, candidate, draft.orderNumber)
    createdIds.add(candidate.id)
    draftByRoutineId.set(candidate.id, draft)
    for (const peer of rebalanced.changedPeers) {
      if (!createdIds.has(peer.id)) changedPeerIds.add(peer.id)
    }
    simulatedScope = rebalanced.ordered
  }

  if (createdGroup) {
    await repository.save('routineGroups', createdGroup)
  }

  const allExercises = await repository.getAll('exercises')
  const exercisesByKey = new Map<string, Exercise>()
  for (const exercise of allExercises) {
    exercisesByKey.set(exercise.name.toLocaleLowerCase(), exercise)
  }

  const newExercises: Exercise[] = []
  const routinesToSave: Routine[] = []
  const newRoutineExercises: RoutineExercise[] = []
  const createdRoutines: Routine[] = []

  for (const routine of simulatedScope) {
    if (createdIds.has(routine.id)) {
      routinesToSave.push(routine)
      createdRoutines.push(routine)

      const sourceDraft = draftByRoutineId.get(routine.id)!
      sourceDraft.exercises.forEach((item, index) => {
        const key = item.name.toLocaleLowerCase()
        let exercise = exercisesByKey.get(key)
        if (!exercise) {
          exercise = {
            ...createMetadata(),
            name: item.name,
            muscleGroup: null,
            equipment: null,
            notes: null,
            syncStatus: 'pending',
          }
          exercisesByKey.set(key, exercise)
          newExercises.push(exercise)
        }

        newRoutineExercises.push({
          ...createMetadata(),
          routineId: routine.id,
          exerciseId: exercise.id,
          sortOrder: index,
          targetSets: item.targetSets ?? null,
          targetReps: item.targetReps ?? null,
          targetWeight: item.targetWeight ?? null,
          restSeconds: item.restSeconds ?? null,
          updatedAt: now,
          deletedAt: null,
          syncStatus: 'pending',
        })
      })
    } else if (changedPeerIds.has(routine.id)) {
      routinesToSave.push({ ...routine, updatedAt: now, syncStatus: 'pending' })
    }
  }

  await repository.saveMany('exercises', newExercises)
  await repository.saveMany('routines', routinesToSave)
  await repository.saveMany('routineExercises', newRoutineExercises)

  return createdRoutines
}

// Reorders a routine within its group or standalone list by swapping orderNumber with an adjacent peer.
export async function reorderRoutine(
  repository: WorkoutRepository,
  routineId: string,
  direction: -1 | 1,
): Promise<boolean> {
  const target = await repository.get('routines', routineId)
  if (!target || target.deletedAt !== null) return false

  const peers = await loadScopeRoutines(repository, target.groupId)
  const ordered = sortByOrderNumber(peers)
  const index = ordered.findIndex((routine) => routine.id === routineId)
  const swapped = computeSwappedOrderPair(ordered, index, direction)
  if (!swapped) return false

  const now = new Date().toISOString()
  await repository.saveMany(
    'routines',
    swapped.map((routine) => ({ ...routine, updatedAt: now, syncStatus: 'pending' as const })),
  )
  return true
}

// Soft-deletes a routine and its template exercises while compacting remaining peers' order numbers.
export async function deleteRoutine(repository: WorkoutRepository, routineId: string): Promise<void> {
  const target = await repository.get('routines', routineId)
  const [items, peers] = await Promise.all([
    repository.getByIndex('routineExercises', 'routineId', routineId),
    target ? loadScopeRoutines(repository, target.groupId) : Promise.resolve([]),
  ])

  await repository.softDeleteMany([
    { store: 'routines', id: routineId },
    ...items.map((item) => ({ store: 'routineExercises' as const, id: item.id })),
  ])

  const compacted = compactConsecutiveOrder(peers.filter((peer) => peer.id !== routineId))
  if (compacted.length > 0) {
    const now = new Date().toISOString()
    await repository.saveMany(
      'routines',
      compacted.map((routine) => ({ ...routine, updatedAt: now, syncStatus: 'pending' as const })),
    )
  }
}

// Queries active routines for a specific group via index, or standalone routines when groupId is null.
async function loadScopeRoutines(repository: WorkoutRepository, groupId: string | null): Promise<Routine[]> {
  if (groupId !== null) {
    return repository.getByIndex('routines', 'groupId', groupId)
  }
  const all = await repository.getAll('routines')
  return all.filter((routine) => routine.groupId === null)
}
