// Verifies bounded session history, actual exercise frequency, and inferred skipped template exercises.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getRoutineView, saveRoutine } from '../src/services/routine-service.ts'
import { createSessionDraftFromRoutine, saveWorkoutSession } from '../src/services/session-service.ts'
import { loadRecentSessionHistory, loadUsageAnalytics } from '../src/services/session-history-service.ts'
import { InMemoryWorkoutRepository } from './in-memory-repository.ts'

describe('session-history-service', () => {
  // Filters indexed session headers to fifteen calendar days and detects unperformed planned exercises.
  it('returns recent history and ranks used and skipped routine exercises', async () => {
    const repository = new InMemoryWorkoutRepository()
    const routine = await saveRoutine(repository, {
      groupId: null,
      name: 'Piernas',
      orderNumber: 1,
      exercises: [{ name: 'Sentadilla' }, { name: 'Prensa' }],
    })
    const view = (await getRoutineView(repository, routine.id))!
    const recent = await createSessionDraftFromRoutine(repository, view, new Date('2026-12-10T10:00:00.000Z'))
    recent.exercises[0].sets[0] = { ...recent.exercises[0].sets[0], weight: 80, reps: 8 }
    await saveWorkoutSession(repository, recent, new Date('2026-12-10T10:30:00.000Z'))

    const old = await createSessionDraftFromRoutine(repository, view, new Date('2026-11-01T10:00:00.000Z'))
    old.exercises[0].sets[0] = { ...old.exercises[0].sets[0], weight: 75, reps: 8 }
    await saveWorkoutSession(repository, old, new Date('2026-11-01T10:30:00.000Z'))

    const history = await loadRecentSessionHistory(repository, new Date('2026-12-11T12:00:00.000Z'))
    assert.equal(history.length, 1)
    assert.equal(history[0].routineName, 'Piernas')
    assert.equal(history[0].setCount, 1)
    assert.equal(history[0].volume, 640)
    assert.deepEqual(history[0].exercises.map((exercise) => ({ name: exercise.name, sets: exercise.sets })), [
      { name: 'Sentadilla', sets: [{ setNumber: 1, weight: 80, reps: 8, isDropSet: false }] },
    ])

    const usage = await loadUsageAnalytics(repository, new Date('2026-12-11T12:00:00.000Z'))
    assert.equal(usage.periodSessionCount, 1)
    assert.deepEqual(usage.exerciseFrequency.map((entry) => [entry.name, entry.count]), [['Sentadilla', 1]])
    assert.deepEqual(usage.skippedExercises.map((entry) => [entry.name, entry.count]), [['Prensa', 1]])
    assert.deepEqual(usage.skippedRoutines.map((entry) => [entry.name, entry.count]), [['Piernas', 1]])
  })
})
