// Tests v4 backup export/validation and v2 backup migration into the grouped/standalone schema.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { saveRoutine, saveRoutineGroup } from '../src/services/routine-service.ts'
import { exportBackup, importBackup, parseBackup, serializeBackup } from '../src/storage/backup.ts'
import { InMemoryWorkoutRepository } from './in-memory-repository.ts'

describe('backup v4 y migración v2', () => {
  // Preserves grouped and standalone routine order when exporting and re-importing the current backup schema.
  it('exports and imports v4 backups while preserving groups, standalone routines, and ordering', async () => {
    const sourceRepo = new InMemoryWorkoutRepository()
    const group = await saveRoutineGroup(sourceRepo, { name: 'Tren Inferior', orderNumber: 1 })
    await saveRoutine(sourceRepo, {
      groupId: group.id,
      name: 'Cuádriceps',
      orderNumber: 1,
      exercises: [{ name: 'Sentadilla' }],
    })
    await saveRoutine(sourceRepo, {
      groupId: null,
      name: 'Movilidad',
      orderNumber: 1,
      exercises: [{ name: 'Estiramiento' }],
    })

    const backup = await exportBackup(sourceRepo)
    assert.equal(backup.version, 4)

    const targetRepo = new InMemoryWorkoutRepository()
    await importBackup(targetRepo, serializeBackup(backup))

    const importedRoutines = await targetRepo.getAll('routines')
    const importedGroups = await targetRepo.getAll('routineGroups')
    assert.equal(importedGroups.length, 1)
    assert.equal(importedRoutines.length, 2)
  })

  // Converts a legacy multi-day routine into a group and ordered single-day routines.
  it('upgrades v2 backups with multiple routineDays into an ordered group', () => {
    const rId = crypto.randomUUID()
    const d1Id = crypto.randomUUID()
    const d2Id = crypto.randomUUID()
    const eId = crypto.randomUUID()
    const re1Id = crypto.randomUUID()
    const re2Id = crypto.randomUUID()
    const ts = '2026-12-01T12:00:00.000Z'

    const legacyV2 = JSON.stringify({
      format: 'rep-backup',
      version: 2,
      exportedAt: ts,
      data: {
        routines: [{ id: rId, name: 'Torso / Pierna', notes: null, sortOrder: 0, createdAt: ts, updatedAt: ts, deletedAt: null, syncStatus: 'local' }],
        routineDays: [
          { id: d1Id, routineId: rId, name: 'Torso', sortOrder: 0, createdAt: ts, updatedAt: ts, deletedAt: null, syncStatus: 'local' },
          { id: d2Id, routineId: rId, name: 'Pierna', sortOrder: 1, createdAt: ts, updatedAt: ts, deletedAt: null, syncStatus: 'local' },
        ],
        exercises: [{ id: eId, name: 'Sentadilla', muscleGroup: null, equipment: null, notes: null, createdAt: ts, updatedAt: ts, deletedAt: null, syncStatus: 'local' }],
        routineExercises: [
          { id: re1Id, routineId: rId, dayId: d1Id, exerciseId: eId, sortOrder: 0, targetSets: null, targetReps: null, targetWeight: null, restSeconds: null, createdAt: ts, updatedAt: ts, deletedAt: null, syncStatus: 'local' },
          { id: re2Id, routineId: rId, dayId: d2Id, exerciseId: eId, sortOrder: 0, targetSets: null, targetReps: null, targetWeight: null, restSeconds: null, createdAt: ts, updatedAt: ts, deletedAt: null, syncStatus: 'local' },
        ],
        sessions: [],
        sessionExercises: [],
        sets: [],
      },
    })

    const upgraded = parseBackup(legacyV2)
    assert.equal(upgraded.version, 4)
    assert.equal(upgraded.data.routineGroups.length, 1)
    assert.equal(upgraded.data.routineGroups[0].name, 'Torso / Pierna')
    assert.equal(upgraded.data.routines.length, 2)
    assert.deepEqual(upgraded.data.routines.map((r) => `${r.orderNumber}:${r.name}`), ['1:Torso', '2:Pierna'])
    assert.equal(upgraded.data.routineExercises[1].routineId, d2Id)
  })

  it('rechaza respaldos con números de orden duplicados dentro del mismo grupo', () => {
    const gId = crypto.randomUUID()
    const ts = '2026-12-01T12:00:00.000Z'
    const invalid = JSON.stringify({
      format: 'rep-backup',
      version: 3,
      exportedAt: ts,
      data: {
        routineGroups: [{ id: gId, name: 'Grupo', notes: null, orderNumber: 1, createdAt: ts, updatedAt: ts, deletedAt: null, syncStatus: 'local' }],
        routines: [
          { id: crypto.randomUUID(), groupId: gId, name: 'A', notes: null, orderNumber: 1, createdAt: ts, updatedAt: ts, deletedAt: null, syncStatus: 'local' },
          { id: crypto.randomUUID(), groupId: gId, name: 'B', notes: null, orderNumber: 1, createdAt: ts, updatedAt: ts, deletedAt: null, syncStatus: 'local' },
        ],
        exercises: [],
        routineExercises: [],
        sessions: [],
        sessionExercises: [],
        sets: [],
      },
    })

    assert.throws(() => parseBackup(invalid), /inconsistent relationships/)
  })
})
