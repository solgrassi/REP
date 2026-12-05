// Tests full workout session logging flow and latest exercise reference lookups.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getRoutineView, saveRoutine } from '../src/services/routine-service.ts'
import {
  addSetToExerciseDraft,
  applyExerciseBulkWeight,
  copyExerciseFirstSetToAll,
  createSessionDraftFromRoutine,
  removeSetFromExerciseDraft,
  saveWorkoutSession,
} from '../src/services/session-service.ts'
import { InMemoryWorkoutRepository } from './in-memory-repository.ts'

describe('session-service', () => {
  it('inicia sesión desde rutina, edita series distintas, aplica acciones masivas y persiste', async () => {
    const repo = new InMemoryWorkoutRepository()
    const routine = await saveRoutine(repo, {
      groupId: null,
      name: 'Fuerza Base',
      orderNumber: 1,
      exercises: [{ name: 'Sentadilla', targetSets: 2 }, { name: 'Press militar', targetSets: 1 }],
    })
    const view = await getRoutineView(repo, routine.id)
    assert.ok(view)

    const draft = await createSessionDraftFromRoutine(repo, view, new Date('2026-12-05T10:00:00.000Z'))
    assert.equal(draft.exercises.length, 2)
    assert.equal(draft.exercises[0].sets.length, 2)

    let squat = addSetToExerciseDraft(draft.exercises[0])
    assert.equal(squat.sets.length, 3)
    squat = {
      ...squat,
      sets: squat.sets.map((s, idx) => ({
        ...s,
        weight: [80, 90, 95][idx],
        reps: [8, 6, 5][idx],
      })),
    }

    squat = applyExerciseBulkWeight(squat, 85)
    assert.deepEqual(
      squat.sets.map((s) => [s.weight, s.reps]),
      [[85, 8], [85, 6], [85, 5]],
    )

    let press = addSetToExerciseDraft(draft.exercises[1])
    press.sets[0] = { ...press.sets[0], weight: 40, reps: 10 }
    press = copyExerciseFirstSetToAll(press)
    assert.equal(press.sets[1].weight, 40)
    press = removeSetFromExerciseDraft(press, press.sets[0].localId)
    assert.equal(press.sets.length, 1)
    assert.equal(press.sets[0].setNumber, 1)

    draft.exercises[0] = squat
    draft.exercises[1] = press
    draft.notes = 'Sesión sólida'

    const savedSession = await saveWorkoutSession(repo, draft, new Date('2026-12-05T11:00:00.000Z'))
    assert.equal(savedSession.routineId, routine.id)

    const savedSets = await repo.getAll('sets')
    assert.equal(savedSets.length, 4)

    const nextDraft = await createSessionDraftFromRoutine(repo, view)
    assert.equal(nextDraft.exercises[0].lastSummary, '85 kg × 5')
  })

  it('rechaza guardar sesiones sin series o con datos incompletos', async () => {
    const repo = new InMemoryWorkoutRepository()
    const routine = await saveRoutine(repo, {
      groupId: null,
      name: 'Vacía',
      orderNumber: 1,
      exercises: [{ name: 'Remo' }],
    })
    const view = (await getRoutineView(repo, routine.id))!
    const draft = await createSessionDraftFromRoutine(repo, view)

    await assert.rejects(() => saveWorkoutSession(repo, draft), /Completá peso y repeticiones/)
  })
})
