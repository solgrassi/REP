// Implements pure rules for consecutive ordering, uniqueness checks, search filtering, and bulk set updates.
import type { Routine, RoutineGroup } from './entities.ts'
import { validateOrderNumber, validateWeight } from '../security/input-validation.ts'

// Defines the minimal shape required to filter routines and their exercises in memory.
export interface SearchableRoutine {
  id: string
  name: string
  orderNumber: number
  exercises: ReadonlyArray<{ exercise: { name: string } }>
}

// Defines the minimal group shape used for in-memory filtering and ordering.
export interface SearchableGroup<TRoutine extends SearchableRoutine = SearchableRoutine> {
  id: string
  name: string
  orderNumber: number
  routines: readonly TRoutine[]
}

// Defines the minimal editable set fields used during session recording.
export interface EditableSetFields {
  weight: number | null
  reps: number | null
}

// Represents the result of rebalancing consecutive order numbers within a group or standalone list.
export interface RebalancedOrderResult<T> {
  ordered: T[]
  changedPeers: T[]
  assignedOrder: number
}

// Verifies that no other active routine shares the same order number within the same group or standalone list.
export function ensureUniqueRoutineOrder(
  routines: readonly Pick<Routine, 'id' | 'groupId' | 'orderNumber' | 'deletedAt'>[],
  targetGroupId: string | null,
  orderNumber: number,
  excludeRoutineId?: string,
): number {
  const validated = validateOrderNumber(orderNumber, 'El orden de la rutina')
  const duplicate = routines.some(
    (routine) =>
      routine.deletedAt === null &&
      routine.id !== excludeRoutineId &&
      routine.groupId === targetGroupId &&
      routine.orderNumber === validated,
  )

  if (duplicate) {
    const scopeLabel = targetGroupId === null ? 'la lista de rutinas sueltas' : 'este grupo'
    throw new Error(`Ya existe una rutina con el orden ${validated} en ${scopeLabel}.`)
  }

  return validated
}

// Verifies that no other active group shares the same order number.
export function ensureUniqueGroupOrder(
  groups: readonly Pick<RoutineGroup, 'id' | 'orderNumber' | 'deletedAt'>[],
  orderNumber: number,
  excludeGroupId?: string,
): number {
  const validated = validateOrderNumber(orderNumber, 'El orden del grupo')
  const duplicate = groups.some(
    (group) => group.deletedAt === null && group.id !== excludeGroupId && group.orderNumber === validated,
  )

  if (duplicate) {
    throw new Error(`Ya existe un grupo con el orden ${validated}.`)
  }

  return validated
}

// Inserts or repositions an item at requestedOrder while automatically shifting neighboring indices without duplicates.
export function rebalanceConsecutiveOrder<T extends { id: string; orderNumber: number; name: string }>(
  existingItems: readonly T[],
  targetItem: T,
  requestedOrder: number,
): RebalancedOrderResult<T> {
  const validatedOrder = validateOrderNumber(requestedOrder, 'El número de orden')
  const others = sortByOrderNumber(existingItems.filter((item) => item.id !== targetItem.id))
  const insertIndex = Math.max(0, Math.min(others.length, validatedOrder - 1))

  const combined = [...others]
  combined.splice(insertIndex, 0, targetItem)

  const ordered: T[] = []
  const changedPeers: T[] = []

  combined.forEach((item, index) => {
    const nextOrder = index + 1
    const updated = item.orderNumber === nextOrder ? item : { ...item, orderNumber: nextOrder }
    ordered.push(updated)
    if (item.id !== targetItem.id && item.orderNumber !== nextOrder) {
      changedPeers.push(updated)
    }
  })

  return {
    ordered,
    changedPeers,
    assignedOrder: insertIndex + 1,
  }
}

// Compacts remaining items to consecutive 1..N numbering after removing or moving an item out of scope.
export function compactConsecutiveOrder<T extends { id: string; orderNumber: number; name: string }>(
  remainingItems: readonly T[],
): T[] {
  const sorted = sortByOrderNumber(remainingItems)
  const changed: T[] = []

  sorted.forEach((item, index) => {
    const expectedOrder = index + 1
    if (item.orderNumber !== expectedOrder) {
      changed.push({ ...item, orderNumber: expectedOrder })
    }
  })

  return changed
}

// Computes the next available positive integer order number without colliding with existing values.
export function nextAvailableOrderNumber(existingOrders: readonly number[]): number {
  let maximum = 0
  for (const order of existingOrders) {
    if (Number.isInteger(order) && order > maximum) maximum = order
  }
  return maximum + 1
}

// Sorts entities ascending by orderNumber and breaks ties alphabetically by name.
export function sortByOrderNumber<T extends { orderNumber: number; name: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.orderNumber - b.orderNumber || a.name.localeCompare(b.name, 'es'))
}

// Swaps order numbers between two adjacent items in an ordered list without introducing duplicates.
export function computeSwappedOrderPair<T extends { id: string; orderNumber: number }>(
  orderedItems: readonly T[],
  index: number,
  direction: -1 | 1,
): [T, T] | null {
  const targetIndex = index + direction
  if (index < 0 || index >= orderedItems.length || targetIndex < 0 || targetIndex >= orderedItems.length) {
    return null
  }

  const current = orderedItems[index]
  const adjacent = orderedItems[targetIndex]
  return [
    { ...current, orderNumber: adjacent.orderNumber },
    { ...adjacent, orderNumber: current.orderNumber },
  ]
}

// Normalizes text for case- and diacritic-insensitive search matching.
export function normalizeSearchText(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

// Filters groups and standalone routines by matching routine name, group name, or exercise name.
export function filterRoutineCatalog<
  TRoutine extends SearchableRoutine,
  TGroup extends SearchableGroup<TRoutine>,
>(
  groups: readonly TGroup[],
  standaloneRoutines: readonly TRoutine[],
  rawQuery: string,
): { groups: TGroup[]; standaloneRoutines: TRoutine[] } {
  const query = normalizeSearchText(rawQuery)
  if (!query) {
    return {
      groups: [...groups],
      standaloneRoutines: [...standaloneRoutines],
    }
  }

  const matchesRoutine = (routine: TRoutine): boolean =>
    normalizeSearchText(routine.name).includes(query) ||
    routine.exercises.some((item) => normalizeSearchText(item.exercise.name).includes(query))

  const filteredGroups: TGroup[] = []
  for (const group of groups) {
    const groupMatches = normalizeSearchText(group.name).includes(query)
    if (groupMatches) {
      filteredGroups.push(group)
      continue
    }

    const matchingRoutines = group.routines.filter(matchesRoutine)
    if (matchingRoutines.length > 0) {
      filteredGroups.push({ ...group, routines: matchingRoutines })
    }
  }

  return {
    groups: filteredGroups,
    standaloneRoutines: standaloneRoutines.filter(matchesRoutine),
  }
}

// Applies a validated weight to all sets of an exercise while preserving individual repetition counts.
export function applyBulkWeightToSets<T extends EditableSetFields>(sets: readonly T[], weight: number): T[] {
  const validatedWeight = validateWeight(weight)
  return sets.map((set) => ({ ...set, weight: validatedWeight }))
}

// Copies weight and repetitions from the first set to all subsequent sets of the exercise.
export function copyFirstSetToAll<T extends EditableSetFields>(sets: readonly T[]): T[] {
  if (sets.length <= 1) return [...sets]
  const [first] = sets
  return sets.map((set, index) => (index === 0 ? set : { ...set, weight: first.weight, reps: first.reps }))
}
