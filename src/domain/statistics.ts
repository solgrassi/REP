// Provides pure calculations for exercise progression, 1RM estimation (Epley/Brzycki), PRs, weekly volume, and consistency.
import type { SetEntry, WorkoutSession } from './entities.ts'

export type OneRepMaxFormula = 'epley' | 'brzycki'

export interface SessionVolume {
  sessionId: string
  volume: number
}

export interface ExerciseProgress {
  date: string
  maxWeight: number
  estimatedOneRepMax: number
}

// Represents performance deltas for a session relative to the immediately preceding session.
export interface ExerciseSessionDelta {
  weight: number
  repsAtMaxWeight: number
  totalReps: number
  estimated1RM: number
  volume: number
}

// Summarizes exercise performance in a single session along with rest interval, PR flags, and prior-session deltas.
export interface ExerciseSessionEntry {
  sessionKey: string
  sessionId: string | null
  routineId: string | null
  routineName: string
  startedAt: string
  date: string
  restSeconds: number | null
  restIntervals: number[]
  restCount: number
  totalRestSeconds: number
  maxWeight: number
  repsAtMaxWeight: number
  best1RMWeight: number
  best1RMReps: number
  totalReps: number
  setCount: number
  sessionVolume: number
  estimated1RM: number
  deltaFromPrevious: ExerciseSessionDelta | null
  isWeightPR: boolean
  is1RMPR: boolean
  isVolumePR: boolean
}

// Consolidates all-time personal records achieved for an exercise.
export interface ExercisePersonalRecords {
  bestWeight: { weight: number; reps: number; date: string; routineName: string } | null
  bestEstimated1RM: { value: number; weight: number; reps: number; date: string; routineName: string } | null
  bestSessionVolume: { value: number; date: string; routineName: string } | null
}

// Represents the full chronological progression analysis report for an exercise.
export interface ExerciseProgressionReport {
  entries: ExerciseSessionEntry[]
  personalRecords: ExercisePersonalRecords
}

// Represents weekly aggregated volume for a specific routine or routine group.
export interface WeeklyVolumePoint {
  weekKey: string
  label: string
  volume: number
  sessionCount: number
}

// Represents session-to-session volume and duration progression within a single routine.
export interface RoutineSessionPoint {
  sessionId: string
  date: string
  startedAt: string
  durationSeconds: number | null
  volume: number
  deltaVolume: number | null
  deltaPercent: number | null
}

// Represents weekly workout count used to evaluate training frequency and adherence.
export interface WeeklyFrequencyPoint {
  weekKey: string
  label: string
  sessionCount: number
}

// Summarizes training frequency, streaks, duration totals, and recency consistency metrics.
export interface TrainingConsistencyReport {
  totalSessions: number
  sessionsLast7Days: number
  sessionsLast30Days: number
  averagePerWeek: number
  currentWeeklyStreak: number
  daysSinceLastSession: number | null
  averageSessionDurationSeconds: number | null
  totalTrainingSecondsLast7Days: number
  totalTrainingSecondsLast30Days: number
  weeklyFrequency: WeeklyFrequencyPoint[]
}

// Computes elapsed duration in seconds between session start and completion timestamps.
export function computeSessionDurationSeconds(startedAt: string, completedAt: string | null | undefined): number | null {
  if (!completedAt) return null
  const startMs = Date.parse(startedAt)
  const endMs = Date.parse(completedAt)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null
  return Math.round((endMs - startMs) / 1000)
}

// Computes total training volume (weight * reps) across a list of sets.
export function calculateVolume(sets: readonly Pick<SetEntry, 'weight' | 'reps' | 'isDropSet'>[]): number {
  return sets.reduce((total, set) => total + (set.isDropSet ? 0 : set.weight * set.reps), 0)
}

// Aggregates total volume per session identifier using a sessionExercise-to-session map.
export function calculateSessionVolumes(
  sets: readonly Pick<SetEntry, 'sessionExerciseId' | 'weight' | 'reps' | 'isDropSet'>[],
  sessionExerciseToSession: ReadonlyMap<string, string>,
): SessionVolume[] {
  const totals = new Map<string, number>()

  for (const set of sets) {
    if (set.isDropSet) continue
    const sessionId = sessionExerciseToSession.get(set.sessionExerciseId)
    if (!sessionId) continue
    totals.set(sessionId, (totals.get(sessionId) ?? 0) + set.weight * set.reps)
  }

  return Array.from(totals, ([sessionId, volume]) => ({ sessionId, volume }))
}

// Estimates one-repetition maximum (1RM) using the selected mathematical formula (Epley or Brzycki).
export function estimateOneRepMax(
  weight: number,
  reps: number,
  formula: OneRepMaxFormula = 'epley',
): number {
  if (!Number.isFinite(weight) || !Number.isInteger(reps) || weight < 0 || reps < 1) return 0
  if (reps === 1) return weight

  if (formula === 'brzycki') {
    // Brzycki diverges at 37 reps; above 36 reps it falls back to Epley for numerical stability.
    return reps < 37 ? weight * (36 / (37 - reps)) : weight * (1 + reps / 30)
  }

  return weight * (1 + reps / 30)
}

// Summarizes maximum weight and estimated 1RM per date for a set collection.
export function calculateExerciseProgress(
  sets: readonly Pick<SetEntry, 'startedAt' | 'weight' | 'reps' | 'isDropSet'>[],
  formula: OneRepMaxFormula = 'epley',
): ExerciseProgress[] {
  const days = new Map<string, { maxWeight: number; estimatedOneRepMax: number }>()

  for (const set of sets) {
    if (set.isDropSet) continue
    const date = set.startedAt.slice(0, 10)
    const progress = days.get(date) ?? { maxWeight: 0, estimatedOneRepMax: 0 }
    progress.maxWeight = Math.max(progress.maxWeight, set.weight)
    progress.estimatedOneRepMax = Math.max(progress.estimatedOneRepMax, estimateOneRepMax(set.weight, set.reps, formula))
    days.set(date, progress)
  }

  return Array.from(days, ([date, progress]) => ({ date, ...progress })).sort((a, b) => a.date.localeCompare(b.date))
}

// Identifies set identifiers that established a new historical weight or estimated 1RM record.
export function findPersonalRecords(
  sets: readonly Pick<SetEntry, 'id' | 'startedAt' | 'weight' | 'reps' | 'isDropSet'>[],
  formula: OneRepMaxFormula = 'epley',
): Set<string> {
  const records = new Set<string>()
  let maxWeight = -Infinity
  let maxEstimatedOneRepMax = -Infinity

  for (const set of [...sets].sort((a, b) => a.startedAt.localeCompare(b.startedAt))) {
    if (set.isDropSet) continue
    const estimatedOneRepMax = estimateOneRepMax(set.weight, set.reps, formula)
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

// Analyzes chronological progression for an exercise with prior-session deltas and PR detection.
export function analyzeExerciseProgression(
  sets: readonly Pick<SetEntry, 'sessionExerciseId' | 'startedAt' | 'setNumber' | 'weight' | 'reps' | 'isDropSet'>[],
  sessionContextBySessionExercise: ReadonlyMap<
    string,
    {
      sessionId: string
      routineId: string | null
      routineName: string
      startedAt: string
      restSeconds?: number | null
      restIntervals?: number[]
    }
  >,
  formula: OneRepMaxFormula = 'epley',
): ExerciseProgressionReport {
  interface GroupedBucket {
    sessionKey: string
    sessionId: string | null
    routineId: string | null
    routineName: string
    startedAt: string
    restSeconds: number | null
    restIntervals: number[]
    sets: Array<{ weight: number; reps: number; setNumber: number }>
  }

  const buckets = new Map<string, GroupedBucket>()
  for (const set of sets) {
    if (set.isDropSet) continue
    const context = sessionContextBySessionExercise.get(set.sessionExerciseId)
    const sessionKey = context?.sessionId ?? `${set.startedAt}::${set.sessionExerciseId}`
    const existing = buckets.get(sessionKey)
    if (existing) {
      existing.sets.push({ weight: set.weight, reps: set.reps, setNumber: set.setNumber })
    } else {
      buckets.set(sessionKey, {
        sessionKey,
        sessionId: context?.sessionId ?? null,
        routineId: context?.routineId ?? null,
        routineName: context?.routineName ?? 'Sesión registrada',
        startedAt: context?.startedAt ?? set.startedAt,
        restSeconds: context?.restSeconds ?? null,
        restIntervals: [...(context?.restIntervals ?? [])],
        sets: [{ weight: set.weight, reps: set.reps, setNumber: set.setNumber }],
      })
    }
  }

  const sortedBuckets = Array.from(buckets.values()).sort((a, b) => a.startedAt.localeCompare(b.startedAt))

  let priorMaxWeight = -Infinity
  let priorMax1RM = -Infinity
  let priorMaxVolume = -Infinity

  let bestWeightRecord: ExercisePersonalRecords['bestWeight'] = null
  let best1RMRecord: ExercisePersonalRecords['bestEstimated1RM'] = null
  let bestVolumeRecord: ExercisePersonalRecords['bestSessionVolume'] = null

  const entries: ExerciseSessionEntry[] = []

  for (let index = 0; index < sortedBuckets.length; index++) {
    const bucket = sortedBuckets[index]
    let maxWeight = -Infinity
    let repsAtMaxWeight = 0
    let best1RM = 0
    let best1RMWeight = 0
    let best1RMReps = 0
    let totalReps = 0
    let sessionVolume = 0

    for (const item of bucket.sets) {
      totalReps += item.reps
      sessionVolume += item.weight * item.reps
      if (item.weight > maxWeight || (item.weight === maxWeight && item.reps > repsAtMaxWeight)) {
        maxWeight = item.weight
        repsAtMaxWeight = item.reps
      }

      const candidate1RM = estimateOneRepMax(item.weight, item.reps, formula)
      if (candidate1RM > best1RM) {
        best1RM = candidate1RM
        best1RMWeight = item.weight
        best1RMReps = item.reps
      }
    }

    const date = bucket.startedAt.slice(0, 10)
    const isWeightPR = maxWeight > priorMaxWeight
    const is1RMPR = best1RM > priorMax1RM
    const isVolumePR = sessionVolume > priorMaxVolume

    if (isWeightPR) {
      priorMaxWeight = maxWeight
      bestWeightRecord = { weight: maxWeight, reps: repsAtMaxWeight, date, routineName: bucket.routineName }
    }
    if (is1RMPR) {
      priorMax1RM = best1RM
      best1RMRecord = {
        value: best1RM,
        weight: best1RMWeight,
        reps: best1RMReps,
        date,
        routineName: bucket.routineName,
      }
    }
    if (isVolumePR) {
      priorMaxVolume = sessionVolume
      bestVolumeRecord = { value: sessionVolume, date, routineName: bucket.routineName }
    }

    const previous = index > 0 ? entries[index - 1] : null
    const deltaFromPrevious: ExerciseSessionDelta | null = previous
      ? {
          weight: roundMetric(maxWeight - previous.maxWeight),
          repsAtMaxWeight: repsAtMaxWeight - previous.repsAtMaxWeight,
          totalReps: totalReps - previous.totalReps,
          estimated1RM: roundMetric(best1RM - previous.estimated1RM),
          volume: roundMetric(sessionVolume - previous.sessionVolume),
        }
      : null

    entries.push({
      sessionKey: bucket.sessionKey,
      sessionId: bucket.sessionId,
      routineId: bucket.routineId,
      routineName: bucket.routineName,
      startedAt: bucket.startedAt,
      date,
      restSeconds: bucket.restSeconds,
      restIntervals: bucket.restIntervals,
      restCount: bucket.restIntervals.length,
      totalRestSeconds: bucket.restIntervals.reduce((sum, sec) => sum + sec, 0),
      maxWeight,
      repsAtMaxWeight,
      best1RMWeight,
      best1RMReps,
      totalReps,
      setCount: bucket.sets.length,
      sessionVolume: roundMetric(sessionVolume),
      estimated1RM: roundMetric(best1RM),
      deltaFromPrevious,
      isWeightPR: index > 0 && isWeightPR,
      is1RMPR: index > 0 && is1RMPR,
      isVolumePR: index > 0 && isVolumePR,
    })
  }

  return {
    entries,
    personalRecords: {
      bestWeight: bestWeightRecord,
      bestEstimated1RM: best1RMRecord,
      bestSessionVolume: bestVolumeRecord,
    },
  }
}

// Computes session-to-session volume and duration progression within a single routine.
export function analyzeRoutineProgression(
  sessions: ReadonlyArray<Pick<WorkoutSession, 'id' | 'startedAt'> & { completedAt?: string | null }>,
  volumeBySession: ReadonlyMap<string, number>,
): RoutineSessionPoint[] {
  const ordered = [...sessions].sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  const points: RoutineSessionPoint[] = []

  for (let index = 0; index < ordered.length; index++) {
    const session = ordered[index]
    const volume = roundMetric(volumeBySession.get(session.id) ?? 0)
    const previous = index > 0 ? points[index - 1] : null
    const deltaVolume = previous ? roundMetric(volume - previous.volume) : null
    const deltaPercent =
      previous && previous.volume > 0 ? roundMetric(((volume - previous.volume) / previous.volume) * 100) : null

    points.push({
      sessionId: session.id,
      date: session.startedAt.slice(0, 10),
      startedAt: session.startedAt,
      durationSeconds: computeSessionDurationSeconds(session.startedAt, session.completedAt),
      volume,
      deltaVolume,
      deltaPercent,
    })
  }

  return points
}

// Groups training volume by calendar week (Monday to Sunday) for a specific routine or group.
export function calculateWeeklyVolumes(
  sessions: readonly Pick<WorkoutSession, 'id' | 'startedAt'>[],
  volumeBySession: ReadonlyMap<string, number>,
  maxWeeks = 8,
): WeeklyVolumePoint[] {
  const byWeek = new Map<string, { label: string; volume: number; sessionCount: number }>()

  for (const session of sessions) {
    const date = new Date(session.startedAt)
    if (!Number.isFinite(date.getTime())) continue
    const { weekKey, label } = getIsoWeekInfo(date)
    const entry = byWeek.get(weekKey) ?? { label, volume: 0, sessionCount: 0 }
    entry.volume += volumeBySession.get(session.id) ?? 0
    entry.sessionCount += 1
    byWeek.set(weekKey, entry)
  }

  return Array.from(byWeek.entries())
    .sort(([keyA], [keyB]) => keyA.localeCompare(keyB))
    .slice(-maxWeeks)
    .map(([weekKey, value]) => ({
      weekKey,
      label: value.label,
      volume: roundMetric(value.volume),
      sessionCount: value.sessionCount,
    }))
}

// Computes training frequency, weekly streaks, duration averages, and days elapsed since the last session.
export function calculateTrainingConsistency(
  sessions: ReadonlyArray<Pick<WorkoutSession, 'startedAt'> & { completedAt?: string | null }>,
  referenceDate = new Date(),
): TrainingConsistencyReport {
  const parsedSessions = sessions
    .map((session) => ({
      date: new Date(session.startedAt),
      durationSeconds: computeSessionDurationSeconds(session.startedAt, session.completedAt),
    }))
    .filter((entry) => Number.isFinite(entry.date.getTime()))
    .sort((a, b) => a.date.getTime() - b.date.getTime())

  const validDates = parsedSessions.map((entry) => entry.date)
  const refMs = referenceDate.getTime()
  const dayMs = 86_400_000
  const recent7 = parsedSessions.filter((entry) => refMs - entry.date.getTime() <= 7 * dayMs && entry.date.getTime() <= refMs)
  const recent30 = parsedSessions.filter((entry) => refMs - entry.date.getTime() <= 30 * dayMs && entry.date.getTime() <= refMs)
  const sessionsLast7Days = recent7.length
  const sessionsLast30Days = recent30.length

  const completedDurations = parsedSessions
    .map((entry) => entry.durationSeconds)
    .filter((duration): duration is number => duration !== null)
  const averageSessionDurationSeconds =
    completedDurations.length > 0
      ? Math.round(completedDurations.reduce((sum, duration) => sum + duration, 0) / completedDurations.length)
      : null
  const totalTrainingSecondsLast7Days = recent7.reduce((sum, entry) => sum + (entry.durationSeconds ?? 0), 0)
  const totalTrainingSecondsLast30Days = recent30.reduce((sum, entry) => sum + (entry.durationSeconds ?? 0), 0)

  const weekCounts = new Map<string, number>()
  for (const date of validDates) {
    const { weekKey } = getIsoWeekInfo(date)
    weekCounts.set(weekKey, (weekCounts.get(weekKey) ?? 0) + 1)
  }

  // Builds a continuous 8-week calendar window ending on the reference week.
  const currentMonday = getWeekMondayUtc(referenceDate)
  const weeklyFrequency: WeeklyFrequencyPoint[] = []
  for (let offset = 7; offset >= 0; offset--) {
    const monday = new Date(currentMonday.getTime() - offset * 7 * dayMs)
    const { weekKey, label } = getIsoWeekInfo(monday)
    weeklyFrequency.push({
      weekKey,
      label,
      sessionCount: weekCounts.get(weekKey) ?? 0,
    })
  }

  const last4WeeksTotal = weeklyFrequency.slice(-4).reduce((sum, item) => sum + item.sessionCount, 0)
  const averagePerWeek = roundMetric(last4WeeksTotal / 4)

  // Computes consecutive active weeks backwards starting from the current or immediately prior week.
  let currentWeeklyStreak = 0
  let cursorMonday = currentMonday
  if ((weekCounts.get(getIsoWeekInfo(cursorMonday).weekKey) ?? 0) === 0) {
    cursorMonday = new Date(cursorMonday.getTime() - 7 * dayMs)
  }
  while (true) {
    const { weekKey } = getIsoWeekInfo(cursorMonday)
    if ((weekCounts.get(weekKey) ?? 0) > 0) {
      currentWeeklyStreak += 1
      cursorMonday = new Date(cursorMonday.getTime() - 7 * dayMs)
    } else {
      break
    }
  }

  const latest = validDates[validDates.length - 1]
  const daysSinceLastSession = latest
    ? Math.max(0, Math.floor((startOfUtcDay(referenceDate) - startOfUtcDay(latest)) / dayMs))
    : null

  return {
    totalSessions: validDates.length,
    sessionsLast7Days,
    sessionsLast30Days,
    averagePerWeek,
    currentWeeklyStreak,
    daysSinceLastSession,
    averageSessionDurationSeconds,
    totalTrainingSecondsLast7Days,
    totalTrainingSecondsLast30Days,
    weeklyFrequency,
  }
}

function getWeekMondayUtc(date: Date): Date {
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const day = utc.getUTCDay()
  const diffToMonday = day === 0 ? -6 : 1 - day
  utc.setUTCDate(utc.getUTCDate() + diffToMonday)
  return utc
}

function getIsoWeekInfo(date: Date): { weekKey: string; label: string } {
  const monday = getWeekMondayUtc(date)
  const weekKey = monday.toISOString().slice(0, 10)
  const month = String(monday.getUTCMonth() + 1).padStart(2, '0')
  const day = String(monday.getUTCDate()).padStart(2, '0')
  return { weekKey, label: `${day}/${month}` }
}

function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}

function roundMetric(value: number): number {
  return Math.round(value * 10) / 10
}
