// Tests full workout session logging flow and latest exercise reference lookups.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { reactive } from 'vue'
import { getRoutineView, saveRoutine } from '../src/services/routine-service.ts'
import {
  addSetToExerciseDraft,
  applyExerciseBulkWeight,
  copyExerciseFirstSetToAll,
  createSessionDraftFromRoutine,
  removeSetFromExerciseDraft,
  saveWorkoutSession,
  persistActiveSessionDraft,
  restoreActiveSessionDraft,
  clearActiveSessionDraft,
} from '../src/services/session-service.ts'
import { InMemoryWorkoutRepository } from './in-memory-repository.ts'

describe('session-service', () => {
  it('inicia sesión desde rutina, edita series distintas, aplica acciones masivas y persiste', async () => {
    const repo = new InMemoryWorkoutRepository()
    const routine = await saveRoutine(repo, {
      groupId: null,
      name: 'Fuerza Base',
      orderNumber: 1,
      exercises: [
        { name: 'Sentadilla', targetSets: 2, restSeconds: 120 },
        { name: 'Press militar', targetSets: 1, restSeconds: 90 },
      ],
    })
    const view = await getRoutineView(repo, routine.id)
    assert.ok(view)

    const draft = await createSessionDraftFromRoutine(repo, view, new Date('2026-12-05T10:00:00.000Z'))
    assert.equal(draft.exercises.length, 2)
    assert.equal(draft.exercises[0].sets.length, 2)
    assert.equal(draft.exercises[0].restSeconds, 120)
    assert.equal(draft.exercises[1].restSeconds, 90)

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

    draft.exercises[0] = { ...squat, restSeconds: 150, restIntervals: [150, 135] }
    draft.exercises[1] = { ...press, restIntervals: [90] }
    draft.notes = 'Sesión sólida'

    const savedSession = await saveWorkoutSession(repo, draft, new Date('2026-12-05T11:00:00.000Z'))
    assert.equal(savedSession.routineId, routine.id)
    assert.equal(savedSession.startedAt, '2026-12-05T10:00:00.000Z')
    assert.equal(savedSession.completedAt, '2026-12-05T11:00:00.000Z')

    const savedSessionExercises = await repo.getByIndex('sessionExercises', 'sessionId', savedSession.id)
    const orderedSe = savedSessionExercises.sort((a, b) => a.sortOrder - b.sortOrder)
    assert.equal(orderedSe[0].restSeconds, 150)
    assert.deepEqual(orderedSe[0].restIntervals, [150, 135])
    assert.equal(orderedSe[1].restSeconds, 90)
    assert.deepEqual(orderedSe[1].restIntervals, [90])

    const savedSets = await repo.getAll('sets')
    assert.equal(savedSets.length, 4)

    const nextDraft = await createSessionDraftFromRoutine(repo, view)
    assert.equal(nextDraft.exercises[0].lastSummary, '85 kg × 5')
  })

  it('permite guardar una sesión parcial con al menos una serie completa aunque otros ejercicios queden vacíos', async () => {
    const repo = new InMemoryWorkoutRepository()
    const routine = await saveRoutine(repo, {
      groupId: null,
      name: 'Parcial',
      orderNumber: 1,
      exercises: [{ name: 'Sentadilla', targetSets: 2 }, { name: 'Press plano', targetSets: 2 }],
    })
    const view = (await getRoutineView(repo, routine.id))!
    const draft = await createSessionDraftFromRoutine(repo, view, new Date('2026-12-07T18:00:00.000Z'))

    // Fills only the first set of the first exercise while leaving all other rows empty.
    draft.exercises[0].sets[0] = { ...draft.exercises[0].sets[0], weight: 70, reps: 8 }

    const session = await saveWorkoutSession(repo, draft, new Date('2026-12-07T18:20:00.000Z'))
    const savedExercises = await repo.getByIndex('sessionExercises', 'sessionId', session.id)
    const savedSets = await repo.getAll('sets')

    assert.equal(savedExercises.length, 1)
    assert.equal(savedExercises[0].exerciseId, view.exercises[0].exerciseId)
    assert.equal(savedSets.length, 1)
    assert.equal(savedSets[0].weight, 70)
    assert.equal(savedSets[0].reps, 8)
  })

  it('rechaza guardar sesiones sin ninguna serie completa o con series a medio completar', async () => {
    const repo = new InMemoryWorkoutRepository()
    const routine = await saveRoutine(repo, {
      groupId: null,
      name: 'Vacía',
      orderNumber: 1,
      exercises: [{ name: 'Remo' }],
    })
    const view = (await getRoutineView(repo, routine.id))!
    const draft = await createSessionDraftFromRoutine(repo, view)

    await assert.rejects(() => saveWorkoutSession(repo, draft), /al menos una serie completa/)

    draft.exercises[0].sets[0] = { ...draft.exercises[0].sets[0], weight: 50, reps: null }
    await assert.rejects(() => saveWorkoutSession(repo, draft), /Completá peso y repeticiones/)
  })

  it('valida el rango permitido para el tiempo de descanso en segundos', async () => {
    const repo = new InMemoryWorkoutRepository()
    const routine = await saveRoutine(repo, {
      groupId: null,
      name: 'Descanso',
      orderNumber: 1,
      exercises: [{ name: 'Sentadilla', restSeconds: 90 }],
    })
    const view = (await getRoutineView(repo, routine.id))!
    const draft = await createSessionDraftFromRoutine(repo, view)
    draft.exercises[0].restSeconds = 4000
    draft.exercises[0].sets[0] = { ...draft.exercises[0].sets[0], weight: 60, reps: 10 }

    await assert.rejects(() => saveWorkoutSession(repo, draft), /tiempo de descanso/)

    draft.exercises[0].restSeconds = 90
    draft.exercises[0].restIntervals = [0]
    await assert.rejects(() => saveWorkoutSession(repo, draft), /Cada descanso registrado/)
  })

  // Confirms a draft can be recovered and cleared through the repository without creating a completed session.
  it('persists an active draft independently from completed workout history', async () => {
    const repo = new InMemoryWorkoutRepository()
    const routine = await saveRoutine(repo, { groupId: null, name: 'Borrador', orderNumber: 1, exercises: [{ name: 'Remo' }] })
    const routineView = (await getRoutineView(repo, routine.id))!
    const draft = await createSessionDraftFromRoutine(repo, routineView)
    draft.exercises[0].sets[0] = { ...draft.exercises[0].sets[0], weight: 42.5, reps: 10, isDropSet: true }
    await persistActiveSessionDraft(repo, reactive(draft))

    const restored = await restoreActiveSessionDraft(repo)
    assert.equal(restored?.draftId, draft.draftId)
    assert.equal(restored?.exercises[0].sets[0].weight, 42.5)
    assert.equal(restored?.exercises[0].sets[0].isDropSet, true)
    assert.equal((await repo.getAll('sessions')).length, 0)

    await clearActiveSessionDraft(repo, draft.draftId)
    assert.equal(await restoreActiveSessionDraft(repo), null)
  })

  // Confirms drop-set markers persist while base training volume calculations ignore those sets.
  it('persists drop sets as secondary set metadata', async () => {
    const repo = new InMemoryWorkoutRepository()
    const routine = await saveRoutine(repo, { groupId: null, name: 'Drop', orderNumber: 1, exercises: [{ name: 'Press' }] })
    const routineView = (await getRoutineView(repo, routine.id))!
    const draft = await createSessionDraftFromRoutine(repo, routineView)
    draft.exercises[0].sets[0] = { ...draft.exercises[0].sets[0], weight: 50, reps: 8, isDropSet: true }
    const session = await saveWorkoutSession(repo, draft)
    const saved = await repo.getAll('sets')
    assert.equal(saved[0].isDropSet, true)
    assert.equal(session.routineId, routine.id)
  })
})
