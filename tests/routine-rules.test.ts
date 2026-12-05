// Verifies pure rules for text parsing, consecutive order rebalancing, search filtering, and bulk set edits.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createMetadata, type Routine, type RoutineGroup } from '../src/domain/entities.ts'
import { parseRoutineText } from '../src/domain/routine-parser.ts'
import {
  applyBulkWeightToSets,
  compactConsecutiveOrder,
  computeSwappedOrderPair,
  copyFirstSetToAll,
  ensureUniqueGroupOrder,
  ensureUniqueRoutineOrder,
  filterRoutineCatalog,
  nextAvailableOrderNumber,
  rebalanceConsecutiveOrder,
  sortByOrderNumber,
} from '../src/domain/routine-rules.ts'

describe('parseRoutineText', () => {
  it('separa bloques por líneas en blanco y ejercicios por salto de línea', () => {
    const parsed = parseRoutineText('Sentadilla\nHip thrust\n\n\nPress plano\nRemo con barra\n')
    assert.deepEqual(parsed, [
      ['Sentadilla', 'Hip thrust'],
      ['Press plano', 'Remo con barra'],
    ])
  })

  it('rechaza entradas vacías o solo con espacios', () => {
    assert.throws(() => parseRoutineText('   \n\n  '), /Ingresá al menos un ejercicio/)
  })
})

describe('rebalanceo y compactación consecutiva de orden', () => {
  it('desplaza automáticamente los demás elementos al insertar o mover a una posición ocupada', () => {
    const items = [
      { id: 'r1', name: 'Uno', orderNumber: 1 },
      { id: 'r2', name: 'Dos', orderNumber: 2 },
      { id: 'r3', name: 'Tres', orderNumber: 3 },
    ]

    // Moves r3 to position 1 occupied by r1: r3->1, r1->2, r2->3.
    const moved = rebalanceConsecutiveOrder(items, items[2], 1)
    assert.equal(moved.assignedOrder, 1)
    assert.deepEqual(
      moved.ordered.map((i) => `${i.orderNumber}:${i.id}`),
      ['1:r3', '2:r1', '3:r2'],
    )
    assert.deepEqual(moved.changedPeers.map((i) => i.id), ['r1', 'r2'])

    // Inserts a new item at position 2 and shifts subsequent items.
    const inserted = rebalanceConsecutiveOrder(items, { id: 'r4', name: 'Cuatro', orderNumber: 2 }, 2)
    assert.equal(inserted.assignedOrder, 2)
    assert.deepEqual(
      inserted.ordered.map((i) => `${i.orderNumber}:${i.id}`),
      ['1:r1', '2:r4', '3:r2', '4:r3'],
    )

    // Clamps out-of-range numbers while preserving consecutive numbering without gaps.
    const clamped = rebalanceConsecutiveOrder(items, { id: 'r5', name: 'Cinco', orderNumber: 99 }, 99)
    assert.equal(clamped.assignedOrder, 4)
  })

  it('compacta los órdenes restantes a 1..N tras eliminar un elemento intermedio', () => {
    const compacted = compactConsecutiveOrder([
      { id: 'a', name: 'A', orderNumber: 1 },
      { id: 'c', name: 'C', orderNumber: 4 },
      { id: 'd', name: 'D', orderNumber: 7 },
    ])
    assert.deepEqual(
      compacted.map((i) => `${i.orderNumber}:${i.id}`),
      ['2:c', '3:d'],
    )
  })

  it('mantiene validadores de unicidad para importación íntegra de respaldos', () => {
    const groupA = crypto.randomUUID()
    const routines: Routine[] = [
      { ...createMetadata(), id: 'r1', groupId: null, name: 'Suelta 1', notes: null, orderNumber: 1 },
      { ...createMetadata(), id: 'r2', groupId: groupA, name: 'Pierna 1', notes: null, orderNumber: 1 },
    ]
    const groups: RoutineGroup[] = [
      { ...createMetadata(), id: groupA, name: 'Tren Inferior', notes: null, orderNumber: 1 },
    ]

    assert.throws(() => ensureUniqueRoutineOrder(routines, null, 1), /Ya existe una rutina con el orden 1/)
    assert.throws(() => ensureUniqueGroupOrder(groups, 1), /Ya existe un grupo con el orden 1/)
    assert.equal(ensureUniqueRoutineOrder(routines, groupA, 2), 2)
    assert.equal(ensureUniqueGroupOrder(groups, 2), 2)
  })

  it('ordena ascendentemente, calcula siguiente orden e intercambia posiciones sin duplicados', () => {
    const items = sortByOrderNumber([
      { id: 'b', orderNumber: 3, name: 'B' },
      { id: 'a', orderNumber: 1, name: 'A' },
      { id: 'c', orderNumber: 2, name: 'C' },
    ])
    assert.deepEqual(items.map((item) => item.id), ['a', 'c', 'b'])
    assert.equal(nextAvailableOrderNumber(items.map((item) => item.orderNumber)), 4)

    const swapped = computeSwappedOrderPair(items, 0, 1)
    assert.ok(swapped)
    assert.equal(swapped[0].orderNumber, 2)
    assert.equal(swapped[1].orderNumber, 1)
  })
})

describe('filterRoutineCatalog', () => {
  const standalone = [
    {
      id: 's1',
      name: 'Full Body Express',
      orderNumber: 1,
      exercises: [{ exercise: { name: 'Dominadas' } }, { exercise: { name: 'Flexiones' } }],
    },
  ]
  const groups = [
    {
      id: 'g1',
      name: 'Tren Inferior',
      orderNumber: 1,
      routines: [
        {
          id: 'r1',
          name: 'Día Cuádriceps',
          orderNumber: 1,
          exercises: [{ exercise: { name: 'Sentadilla Búlgara' } }],
        },
        {
          id: 'r2',
          name: 'Día Posterior',
          orderNumber: 2,
          exercises: [{ exercise: { name: 'Peso Muerto Rumano' } }],
        },
      ],
    },
  ]

  it('filtra por nombre de rutina, grupo o ejercicio ignorando tildes', () => {
    const byGroup = filterRoutineCatalog(groups, standalone, 'tren inferior')
    assert.equal(byGroup.groups.length, 1)
    assert.equal(byGroup.groups[0].routines.length, 2)

    const byExercise = filterRoutineCatalog(groups, standalone, 'bulgara')
    assert.equal(byExercise.groups[0].routines.map((r) => r.id).join(','), 'r1')
  })
})

describe('acciones masivas de series', () => {
  it('copia peso y serie 1 al resto preservando o igualando valores', () => {
    assert.deepEqual(
      applyBulkWeightToSets([{ weight: 60, reps: 10 }, { weight: null, reps: 6 }], 72.5),
      [{ weight: 72.5, reps: 10 }, { weight: 72.5, reps: 6 }],
    )
    assert.deepEqual(
      copyFirstSetToAll([{ weight: 80, reps: 8 }, { weight: 60, reps: 12 }]),
      [{ weight: 80, reps: 8 }, { weight: 80, reps: 8 }],
    )
  })
})
