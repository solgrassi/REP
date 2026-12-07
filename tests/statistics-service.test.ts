// Verifies that statistics-service queries only scoped indexes without scanning the full sets store.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { getRoutineView, saveRoutine, saveRoutineGroup } from '../src/services/routine-service.ts'
import {
  createSessionDraftFromRoutine,
  saveWorkoutSession,
} from '../src/services/session-service.ts'
import {
  computeExerciseReportFromCache,
  loadExerciseAnalyticsCache,
  loadScopedRoutineAnalytics,
  loadStatisticsContext,
} from '../src/services/statistics-service.ts'
import { InMemoryWorkoutRepository } from './in-memory-repository.ts'

describe('statistics-service', () => {
  it('aisla métricas por rutina/grupo y ejercicio usando consultas indexadas sin escaneo total de series', async () => {
    const repo = new InMemoryWorkoutRepository()
    const group = await saveRoutineGroup(repo, { name: 'Tren Inferior', orderNumber: 1 })
    const lowerA = await saveRoutine(repo, {
      groupId: group.id,
      name: 'Piernas A',
      orderNumber: 1,
      exercises: [{ name: 'Sentadilla', restSeconds: 120 }],
    })
    const upper = await saveRoutine(repo, {
      groupId: null,
      name: 'Torso',
      orderNumber: 1,
      exercises: [{ name: 'Press plano', restSeconds: 90 }],
    })

    const lowerView = (await getRoutineView(repo, lowerA.id))!
    const upperView = (await getRoutineView(repo, upper.id))!

    // Session 1 for Piernas A: Squat 80x8, 40 minutes, 2 rests of 120s
    const d1 = await createSessionDraftFromRoutine(repo, lowerView, new Date('2026-11-25T10:00:00.000Z'))
    d1.exercises[0].restIntervals = [120, 120]
    d1.exercises[0].sets = [{ localId: '1', setNumber: 1, weight: 80, reps: 8, rir: null, rpe: null, notes: null }]
    await saveWorkoutSession(repo, d1, new Date('2026-11-25T10:40:00.000Z'))

    // Session 2 for Piernas A: Squat 85x8 (weight PR and +5 kg over prior session), 50 minutes, rests 150s + 180s
    const d2 = await createSessionDraftFromRoutine(repo, lowerView, new Date('2026-12-02T10:00:00.000Z'))
    d2.exercises[0].restSeconds = 150
    d2.exercises[0].restIntervals = [150, 180]
    d2.exercises[0].sets = [{ localId: '2', setNumber: 1, weight: 85, reps: 8, rir: null, rpe: null, notes: null }]
    await saveWorkoutSession(repo, d2, new Date('2026-12-02T10:50:00.000Z'))

    // Session for Torso: must not contaminate Piernas A or Tren Inferior group volume.
    const d3 = await createSessionDraftFromRoutine(repo, upperView, new Date('2026-12-03T10:00:00.000Z'))
    d3.exercises[0].sets = [{ localId: '3', setNumber: 1, weight: 100, reps: 10, rir: null, rpe: null, notes: null }]
    await saveWorkoutSession(repo, d3, new Date('2026-12-03T11:00:00.000Z'))

    repo.getAllCalls = 0
    repo.getByIndexCalls = 0

    const context = await loadStatisticsContext(repo, new Date('2026-12-05T12:00:00.000Z'))
    // loadStatisticsContext reads only 4 metadata/session stores, never sets or sessionExercises.
    assert.equal(repo.getAllCalls, 4)
    assert.equal(context.consistency.totalSessions, 3)

    const lowerScope = context.scopeOptions.find((option) => option.key === `routine:${lowerA.id}`)!
    const scoped = await loadScopedRoutineAnalytics(repo, context, lowerScope, 'epley')

    assert.equal(scoped.sessionProgression.length, 2)
    assert.equal(scoped.sessionProgression[0].volume, 640)
    assert.equal(scoped.sessionProgression[0].durationSeconds, 2400)
    assert.equal(scoped.sessionProgression[1].volume, 680)
    assert.equal(scoped.sessionProgression[1].deltaVolume, 40)
    assert.equal(scoped.sessionProgression[1].durationSeconds, 3000)
    assert.equal(scoped.averageDurationSeconds, 2700)
    assert.equal(scoped.minDurationSeconds, 2400)
    assert.equal(scoped.maxDurationSeconds, 3000)
    assert.equal(scoped.totalRestCount, 4)
    assert.equal(scoped.totalRestSeconds, 570)
    assert.equal(scoped.averageRestSeconds, 143)
    assert.equal(scoped.exerciseComparisons[0].deltaWeight, 5)
    assert.equal(scoped.exerciseComparisons[0].isWeightPR, true)
    assert.equal(scoped.exerciseComparisons[0].restSeconds, 150)
    assert.equal(scoped.exerciseComparisons[0].restCount, 2)
    assert.deepEqual(scoped.exerciseComparisons[0].restIntervals, [150, 180])

    const squatOption = context.exerciseOptions.find((item) => item.name === 'Sentadilla')!
    const getAllBeforeExercise = repo.getAllCalls
    const cache = await loadExerciseAnalyticsCache(repo, context, squatOption.id)
    assert.equal(repo.getAllCalls, getAllBeforeExercise)
    assert.ok(repo.getByIndexCalls >= 2)

    const epleyReport = computeExerciseReportFromCache(cache, null, 'epley')
    const brzyckiReport = computeExerciseReportFromCache(cache, null, 'brzycki')
    assert.equal(epleyReport.entries.length, 2)
    assert.equal(epleyReport.entries[0].restSeconds, 120)
    assert.equal(epleyReport.entries[0].restCount, 2)
    assert.deepEqual(epleyReport.entries[0].restIntervals, [120, 120])
    assert.equal(epleyReport.entries[1].restSeconds, 150)
    assert.equal(epleyReport.entries[1].restCount, 2)
    assert.deepEqual(epleyReport.entries[1].restIntervals, [150, 180])
    assert.ok(epleyReport.personalRecords.bestEstimated1RM!.value !== brzyckiReport.personalRecords.bestEstimated1RM!.value)
  })
})
