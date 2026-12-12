// Tests group operations, standalone routines, automatic order rebalancing, plain-text import, and soft delete.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseRoutineText } from '../src/domain/routine-parser.ts'
import {
  deleteRoutine,
  deleteRoutineGroup,
  getRoutineView,
  loadRoutineCatalog,
  reorderRoutine,
  reorderRoutineGroup,
  saveImportedRoutines,
  saveRoutine,
  saveRoutineGroup,
} from '../src/services/routine-service.ts'
import { InMemoryWorkoutRepository } from './in-memory-repository.ts'

describe('routine-service', () => {
  // Assigns newly created groups the next persisted order when the form omits an editable order value.
  it('automatically appends groups when their order is not supplied', async () => {
    const repo = new InMemoryWorkoutRepository()
    const first = await saveRoutineGroup(repo, { name: 'Fuerza' })
    const second = await saveRoutineGroup(repo, { name: 'Movilidad' })
    assert.equal(first.orderNumber, 1)
    assert.equal(second.orderNumber, 2)
  })

  it('reajusta automáticamente posiciones ocupadas y compacta al eliminar rutinas sueltas', async () => {
    const repo = new InMemoryWorkoutRepository()

    const r1 = await saveRoutine(repo, {
      groupId: null,
      name: 'Empuje',
      orderNumber: 1,
      exercises: [{ name: 'Press plano' }, { name: 'Fondos' }],
    })
    const r2 = await saveRoutine(repo, {
      groupId: null,
      name: 'Tirón',
      orderNumber: 2,
      exercises: [{ name: 'Dominadas' }, { name: 'press plano' }],
    })
    // Inserts a third routine directly at position 1, shifting existing routines in a single step.
    const r3 = await saveRoutine(repo, {
      groupId: null,
      name: 'Piernas',
      orderNumber: 1,
      exercises: [{ name: 'Sentadilla' }],
    })

    let catalog = await loadRoutineCatalog(repo)
    assert.deepEqual(
      catalog.standaloneRoutines.map((r) => `${r.orderNumber}:${r.name}`),
      ['1:Piernas', '2:Empuje', '3:Tirón'],
    )

    // Verifies normalized exercise reuse without duplicating entries.
    const allExercises = await repo.getAll('exercises')
    assert.equal(allExercises.length, 4)

    // Reorders via adjacent swap and moves r2 to position 1 via direct edit.
    await reorderRoutine(repo, r1.id, -1)
    await saveRoutine(repo, {
      id: r2.id,
      groupId: null,
      name: 'Tirón',
      orderNumber: 1,
      exercises: [{ name: 'Dominadas' }],
    })
    catalog = await loadRoutineCatalog(repo)
    assert.deepEqual(
      catalog.standaloneRoutines.map((r) => `${r.orderNumber}:${r.name}`),
      ['1:Tirón', '2:Empuje', '3:Piernas'],
    )

    // Verifies point lookup and consecutive compaction after soft-deleting routine 1.
    const single = await getRoutineView(repo, r3.id)
    assert.ok(single)
    await deleteRoutine(repo, r2.id)

    catalog = await loadRoutineCatalog(repo)
    assert.deepEqual(
      catalog.standaloneRoutines.map((r) => `${r.orderNumber}:${r.name}`),
      ['1:Empuje', '2:Piernas'],
    )
    const deletedRow = await repo.get('routines', r2.id)
    assert.ok(deletedRow?.deletedAt !== null)
  })

  it('reajusta grupos de rutinas, importa texto plano y compacta al eliminar un grupo', async () => {
    const repo = new InMemoryWorkoutRepository()

    const g1 = await saveRoutineGroup(repo, { name: 'Tren Superior', orderNumber: 1 })
    const g2 = await saveRoutineGroup(repo, { name: 'Cardio', orderNumber: 1 })
    await reorderRoutineGroup(repo, g1.id, -1)

    const blocks = parseRoutineText('Sentadilla\nPrensa\n\nPeso muerto rumano\nHip thrust')
    await saveImportedRoutines(
      repo,
      blocks.map((exercises, idx) => ({
        name: `Piernas ${idx + 1}`,
        orderNumber: idx + 1,
        exercises: exercises.map((name) => ({ name })),
      })),
      { mode: 'new-group', newGroupName: 'Tren Inferior' },
    )

    let catalog = await loadRoutineCatalog(repo)
    assert.deepEqual(catalog.groups.map((g) => `${g.orderNumber}:${g.name}`), [
      '1:Tren Superior',
      '2:Cardio',
      '3:Tren Inferior',
    ])

    // Deletes the middle group (Cardio) and verifies Tren Inferior compacts to order 2.
    await deleteRoutineGroup(repo, g2.id)
    catalog = await loadRoutineCatalog(repo)
    assert.deepEqual(catalog.groups.map((g) => `${g.orderNumber}:${g.name}`), [
      '1:Tren Superior',
      '2:Tren Inferior',
    ])
  })

  it('mueve una rutina entre lista suelta y grupo reajustando ambos ámbitos sin colisiones', async () => {
    const repo = new InMemoryWorkoutRepository()
    const group = await saveRoutineGroup(repo, { name: 'Empuje', orderNumber: 1 })
    await saveRoutine(repo, {
      groupId: group.id,
      name: 'Empuje A',
      orderNumber: 1,
      exercises: [{ name: 'Press banca' }],
    })
    const s1 = await saveRoutine(repo, {
      groupId: null,
      name: 'Empuje B',
      orderNumber: 1,
      exercises: [{ name: 'Press inclinado' }],
    })
    await saveRoutine(repo, {
      groupId: null,
      name: 'Suelta restante',
      orderNumber: 2,
      exercises: [{ name: 'Remo' }],
    })

    // Moves s1 to position 1 of group Empuje: Empuje A shifts to 2 and remaining standalone compacts to 1.
    await saveRoutine(repo, {
      id: s1.id,
      groupId: group.id,
      name: 'Empuje B',
      orderNumber: 1,
      exercises: [{ name: 'Press inclinado' }],
    })

    const catalog = await loadRoutineCatalog(repo)
    assert.deepEqual(
      catalog.standaloneRoutines.map((r) => `${r.orderNumber}:${r.name}`),
      ['1:Suelta restante'],
    )
    assert.deepEqual(
      catalog.groups[0].routines.map((r) => `${r.orderNumber}:${r.name}`),
      ['1:Empuje B', '2:Empuje A'],
    )
  })
})
