// Verifies pure 1RM formulas (Epley/Brzycki), progression deltas, PRs, weekly volume, and consistency metrics.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  analyzeExerciseProgression,
  analyzeRoutineProgression,
  calculateExerciseProgress,
  calculateSessionVolumes,
  calculateTrainingConsistency,
  calculateVolume,
  calculateWeeklyVolumes,
  computeSessionDurationSeconds,
  estimateOneRepMax,
  findPersonalRecords,
} from '../src/domain/statistics.ts'

describe('statistics', () => {
  // Keeps drop-set work out of base training volume calculations.
  it('excludes marked drop sets from base volume', () => {
    assert.equal(calculateVolume([
      { weight: 80, reps: 8, isDropSet: false },
      { weight: 40, reps: 12, isDropSet: true },
    ]), 640)
  })
  it('estima 1RM mediante Epley y Brzycki de forma estable', () => {
    assert.equal(estimateOneRepMax(100, 1, 'epley'), 100)
    assert.equal(estimateOneRepMax(100, 1, 'brzycki'), 100)
    assert.equal(estimateOneRepMax(60, 15, 'epley'), 90)
    // Brzycki for 100 kg x 7 reps: 100 * (36 / (37 - 7)) = 120
    assert.equal(estimateOneRepMax(100, 7, 'brzycki'), 120)
    assert.equal(estimateOneRepMax(60, 0, 'brzycki'), 0)
  })

  it('analiza progresión por ejercicio con deltas respecto a la sesión previa y récords personales', () => {
    const context = new Map([
      ['se1', { sessionId: 's1', routineId: 'r1', routineName: 'Piernas A', startedAt: '2026-11-20T10:00:00.000Z' }],
      ['se2', { sessionId: 's2', routineId: 'r1', routineName: 'Piernas A', startedAt: '2026-11-27T10:00:00.000Z' }],
      ['se3', { sessionId: 's3', routineId: 'r1', routineName: 'Piernas A', startedAt: '2026-12-04T10:00:00.000Z' }],
    ])

    const report = analyzeExerciseProgression(
      [
        { sessionExerciseId: 'se1', startedAt: '2026-11-20T10:00:00.000Z', setNumber: 1, weight: 80, reps: 8 },
        { sessionExerciseId: 'se2', startedAt: '2026-11-27T10:00:00.000Z', setNumber: 1, weight: 85, reps: 8 },
        { sessionExerciseId: 'se3', startedAt: '2026-12-04T10:00:00.000Z', setNumber: 1, weight: 85, reps: 10 },
      ],
      context,
      'epley',
    )

    assert.equal(report.entries.length, 3)
    assert.equal(report.entries[0].deltaFromPrevious, null)
    assert.equal(report.entries[0].isWeightPR, false)

    // Session 2 exceeds both weight and estimated 1RM compared to session 1.
    assert.equal(report.entries[1].deltaFromPrevious?.weight, 5)
    assert.equal(report.entries[1].isWeightPR, true)
    assert.equal(report.entries[1].is1RMPR, true)

    // Session 3 keeps the same weight (85 kg) while increasing reps (+2), achieving new 1RM and volume PRs.
    assert.equal(report.entries[2].deltaFromPrevious?.weight, 0)
    assert.equal(report.entries[2].deltaFromPrevious?.repsAtMaxWeight, 2)
    assert.equal(report.entries[2].isWeightPR, false)
    assert.equal(report.entries[2].is1RMPR, true)
    assert.equal(report.entries[2].isVolumePR, true)
    assert.equal(report.personalRecords.bestWeight?.weight, 85)
    assert.equal(report.personalRecords.bestEstimated1RM?.reps, 10)
  })

  it('calcula progresión de una rutina, duración, volumen semanal específico y consistencia', () => {
    const sessions = [
      { id: 's1', startedAt: '2026-11-23T10:00:00.000Z', completedAt: '2026-11-23T10:40:00.000Z' },
      { id: 's2', startedAt: '2026-11-30T10:00:00.000Z', completedAt: '2026-11-30T10:50:00.000Z' },
      { id: 's3', startedAt: '2026-12-03T10:00:00.000Z', completedAt: '2026-12-03T11:00:00.000Z' },
    ]
    const volumes = new Map([
      ['s1', 2000],
      ['s2', 2200],
      ['s3', 2400],
    ])

    assert.equal(computeSessionDurationSeconds(sessions[0].startedAt, sessions[0].completedAt), 2400)
    assert.equal(computeSessionDurationSeconds(sessions[0].startedAt, null), null)

    const routineProg = analyzeRoutineProgression(sessions, volumes)
    assert.equal(routineProg[1].deltaVolume, 200)
    assert.equal(routineProg[1].deltaPercent, 10)
    assert.equal(routineProg[1].durationSeconds, 3000)

    const weekly = calculateWeeklyVolumes(sessions, volumes, 8)
    assert.equal(weekly.length, 2)
    assert.equal(weekly[0].volume, 2000)
    assert.equal(weekly[1].volume, 4600)

    const consistency = calculateTrainingConsistency(sessions, new Date('2026-12-05T12:00:00.000Z'))
    assert.equal(consistency.totalSessions, 3)
    assert.equal(consistency.sessionsLast7Days, 2)
    assert.equal(consistency.currentWeeklyStreak, 2)
    assert.equal(consistency.daysSinceLastSession, 2)
    assert.equal(consistency.averageSessionDurationSeconds, 3000)
    assert.equal(consistency.totalTrainingSecondsLast7Days, 6600)
    assert.equal(consistency.totalTrainingSecondsLast30Days, 9000)
  })

  it('mantiene utilidades base de volumen, progreso y récords', () => {
    const sets = [
      { sessionExerciseId: 'se1', weight: 100, reps: 5 },
      { sessionExerciseId: 'se2', weight: 50, reps: 10 },
    ]
    assert.equal(calculateVolume(sets), 1000)
    assert.deepEqual(
      calculateSessionVolumes(sets, new Map([['se1', 's1'], ['se2', 's2']])),
      [{ sessionId: 's1', volume: 500 }, { sessionId: 's2', volume: 500 }],
    )
    assert.equal(
      calculateExerciseProgress([{ startedAt: '2026-12-01T10:00:00.000Z', weight: 60, reps: 10 }]).length,
      1,
    )
    assert.equal(
      findPersonalRecords([{ id: '1', startedAt: '2026-12-01T10:00:00.000Z', weight: 60, reps: 10 }]).size,
      1,
    )
  })
})
