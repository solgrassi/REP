// Provides pure calculations for workout volume, strength progress, and personal records.
import type { SetEntry } from './entities'

export interface SessionVolume {
  sessionId: string
  volume: number
}

export interface ExerciseProgress {
  date: string
  maxWeight: number
  estimatedOneRepMax: number
}

export function calculateVolume(sets: readonly Pick<SetEntry, 'weight' | 'reps'>[]): number {
  return sets.reduce((total, set) => total + set.weight * set.reps, 0)
}

export function calculateSessionVolumes(
  sets: readonly Pick<SetEntry, 'sessionExerciseId' | 'weight' | 'reps'>[],
  sessionExerciseToSession: ReadonlyMap<string, string>,
): SessionVolume[] {
  const totals = new Map<string, number>()

  for (const set of sets) {
    const sessionId = sessionExerciseToSession.get(set.sessionExerciseId)
    if (!sessionId) continue
    totals.set(sessionId, (totals.get(sessionId) ?? 0) + set.weight * set.reps)
  }

  return Array.from(totals, ([sessionId, volume]) => ({ sessionId, volume }))
}

export function estimateOneRepMax(weight: number, reps: number): number {
  if (!Number.isFinite(weight) || !Number.isInteger(reps) || weight < 0 || reps < 1) return 0
  return reps === 1 ? weight : weight * (1 + reps / 30)
}

export function calculateExerciseProgress(
  sets: readonly Pick<SetEntry, 'startedAt' | 'weight' | 'reps'>[],
): ExerciseProgress[] {
  const days = new Map<string, { maxWeight: number; estimatedOneRepMax: number }>()

  for (const set of sets) {
    const date = set.startedAt.slice(0, 10)
    const progress = days.get(date) ?? { maxWeight: 0, estimatedOneRepMax: 0 }
    progress.maxWeight = Math.max(progress.maxWeight, set.weight)
    progress.estimatedOneRepMax = Math.max(progress.estimatedOneRepMax, estimateOneRepMax(set.weight, set.reps))
    days.set(date, progress)
  }

  return Array.from(days, ([date, progress]) => ({ date, ...progress })).sort((a, b) => a.date.localeCompare(b.date))
}

export function findPersonalRecords(
  sets: readonly Pick<SetEntry, 'id' | 'startedAt' | 'weight' | 'reps'>[],
): Set<string> {
  const records = new Set<string>()
  let maxWeight = -Infinity
  let maxEstimatedOneRepMax = -Infinity

  for (const set of [...sets].sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
    const estimatedOneRepMax = estimateOneRepMax(set.weight, set.reps)
    if (set.weight > maxWeight) {
      records.add(set.id)
      maxWeight = set.weight
    }
    if (estimatedOneRepMax > maxEstimatedOneRepMax) {
      records.add(set.id)
      maxEstimatedOneRepMax = estimatedOneRepMax
    }
  }

  return records
}
