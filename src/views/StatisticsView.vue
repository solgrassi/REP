<script setup lang="ts">
// Sports analytics view focused on per-exercise progression, 1RM formulas, PRs, scoped volume, and consistency.
import { computed, ref, watch } from 'vue'
import type { ExerciseProgressionReport, OneRepMaxFormula } from '../domain/statistics.ts'
import {
  computeExerciseReportFromCache,
  type ExerciseAnalyticsCache,
  type ScopedRoutineAnalytics,
  type StatisticsContext,
} from '../services/statistics-service.ts'
import type { UsageAnalytics } from '../services/session-history-service.ts'

const props = defineProps<{
  context: StatisticsContext | null
  scopedAnalytics: ScopedRoutineAnalytics | null
  exerciseCache: ExerciseAnalyticsCache | null
  selectedScopeKey: string
  selectedExerciseId: string
  loadingScope: boolean
  loadingExercise: boolean
  usageAnalytics: UsageAnalytics | null
  loading: boolean
}>()

const emit = defineEmits<{
  selectScope: [scopeKey: string]
  selectExercise: [exerciseId: string]
}>()

const formula = ref<OneRepMaxFormula>('epley')
const routineFilterId = ref<string>('all')

// Resets the routine context filter whenever the inspected exercise changes.
watch(
  () => props.selectedExerciseId,
  () => {
    routineFilterId.value = 'all'
  },
)

// Computes exercise progression in memory from the indexed cache and selected 1RM formula.
const exerciseReport = computed<ExerciseProgressionReport | null>(() => {
  if (!props.exerciseCache) return null
  const filterId = routineFilterId.value === 'all' ? null : routineFilterId.value
  return computeExerciseReportFromCache(props.exerciseCache, filterId, formula.value)
})

// Extracts routines present in the exercise history to filter progression within a single routine.
const exerciseRoutineFilters = computed(() => {
  if (!props.exerciseCache) return []
  const seen = new Map<string, string>()
  for (const ctx of props.exerciseCache.sessionContextBySessionExercise.values()) {
    if (ctx.routineId && !seen.has(ctx.routineId)) {
      seen.set(ctx.routineId, ctx.routineName)
    }
  }
  return Array.from(seen, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'es'))
})

// Reverses chronological exercise entries so the most recent session appears first.
const reverseExerciseEntries = computed(() => {
  if (!exerciseReport.value) return []
  return [...exerciseReport.value.entries].reverse()
})

// Reverses scoped routine/group sessions so the latest entries appear first.
const reverseScopeSessions = computed(() => {
  if (!props.scopedAnalytics) return []
  return [...props.scopedAnalytics.sessionProgression].reverse()
})

function formatNumber(value: number, decimals = 0): string {
  return new Intl.NumberFormat('es-AR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(value)
}

function formatSignedDelta(value: number, suffix: string, decimals = 1): string {
  if (value === 0) return `0 ${suffix}`
  const sign = value > 0 ? '+' : ''
  return `${sign}${formatNumber(value, decimals)} ${suffix}`
}

// Formats a duration in seconds into concise seconds, minutes, or hours+minutes.
function formatDuration(seconds: number | null): string {
  if (seconds === null) return '—'
  if (seconds < 60) return `${seconds}s`
  const totalMinutes = Math.round(seconds / 60)
  if (totalMinutes < 60) return `${totalMinutes} min`
  const hours = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
}

// Formats rest intervals cleanly as seconds or minutes+seconds.
function formatRest(seconds: number | null): string {
  if (seconds === null) return '—'
  if (seconds < 60) return `${seconds}s`
  const mins = Math.floor(seconds / 60)
  const rem = seconds % 60
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`
}

// Formats a list of completed rest intervals into a concise summary string.
function formatRestSummary(intervals: readonly number[]): string {
  return intervals.map((sec) => formatRest(sec)).join(', ')
}

function deltaToneClass(value: number | null): string {
  if (value === null || value === 0) return 'delta-neutral'
  return value > 0 ? 'delta-positive' : 'delta-negative'
}

function barHeight(value: number, maxValue: number): string {
  const safeMax = Math.max(maxValue, 1)
  return `${Math.max(10, (value / safeMax) * 100)}%`
}

const maxWeeklyFrequency = computed(() =>
  Math.max(...(props.context?.consistency.weeklyFrequency.map((item) => item.sessionCount) ?? [1]), 1),
)

const maxScopedWeeklyVolume = computed(() =>
  Math.max(...(props.scopedAnalytics?.weeklyVolumes.map((item) => item.volume) ?? [1]), 1),
)
</script>

<template>
  <!-- Sports analytics segmented into weekly consistency, routine/group progression, and per-exercise progression. -->
  <section class="statistics-page" aria-labelledby="statistics-title">
    <div class="section-heading routine-heading">
      <div>
        <p class="eyebrow">ANÁLISIS DEPORTIVO</p>
        <h2 id="statistics-title">Progreso y consistencia</h2>
      </div>
    </div>

    <template v-if="context">
      <!-- Summarizes real routine and exercise frequency and inferred skipped template exercises. -->
      <article v-if="usageAnalytics" class="chart-card usage-analytics">
        <div class="editor-title"><div><p class="eyebrow">USO REAL · ÚLTIMOS 30 DÍAS</p><h3>Frecuencia y ejercicios salteados</h3></div><span class="volume-pill">{{ usageAnalytics.periodSessionCount }} sesiones</span></div>
        <div class="usage-columns">
          <section><p class="eyebrow">EJERCICIOS MÁS ENTRENADOS</p><ol v-if="usageAnalytics.exerciseFrequency.length" class="usage-list"><li v-for="item in usageAnalytics.exerciseFrequency" :key="item.id"><span>{{ item.name }}</span><strong>{{ item.count }}×</strong></li></ol><p v-else class="hint">Aún no hay ejercicios registrados.</p></section>
          <section><p class="eyebrow">RUTINAS MÁS USADAS</p><ol v-if="usageAnalytics.routineFrequency.length" class="usage-list"><li v-for="item in usageAnalytics.routineFrequency" :key="item.id"><span>{{ item.name }}</span><strong>{{ item.count }}×</strong></li></ol><p v-else class="hint">Aún no hay rutinas entrenadas.</p></section>
          <section><p class="eyebrow">EJERCICIOS SALTEADOS</p><ol v-if="usageAnalytics.skippedExercises.length" class="usage-list"><li v-for="item in usageAnalytics.skippedExercises" :key="item.id"><span>{{ item.name }}</span><strong>{{ item.count }}×</strong></li></ol><p v-else class="hint">No hay ejercicios salteados detectados.</p></section>
          <section><p class="eyebrow">RUTINAS INCOMPLETAS</p><ol v-if="usageAnalytics.skippedRoutines.length" class="usage-list"><li v-for="item in usageAnalytics.skippedRoutines" :key="item.id"><span>{{ item.name }}</span><strong>{{ item.count }}×</strong></li></ol><p v-else class="hint">No hay sesiones incompletas detectadas.</p></section>
        </div>
      </article>
      <!-- Section 1: Training frequency and weekly consistency -->
      <article class="chart-card">
        <div class="editor-title">
          <div>
            <p class="eyebrow">FRECUENCIA Y CONSISTENCIA</p>
            <h3>Adherencia semanal</h3>
          </div>
          <span v-if="context.consistency.daysSinceLastSession !== null" class="volume-pill">
            {{ context.consistency.daysSinceLastSession === 0 ? 'Entrenaste hoy' : `Hace ${context.consistency.daysSinceLastSession} d` }}
          </span>
        </div>

        <div class="consistency-grid">
          <div class="mini-stat">
            <span class="eyebrow">ÚLT. 7 DÍAS</span>
            <strong>{{ context.consistency.sessionsLast7Days }}</strong>
            <small>sesiones</small>
          </div>
          <div class="mini-stat">
            <span class="eyebrow">PROMEDIO (4 SEM)</span>
            <strong>{{ formatNumber(context.consistency.averagePerWeek, 1) }}</strong>
            <small>ses / sem</small>
          </div>
          <div class="mini-stat">
            <span class="eyebrow">RACHA SEMANAL</span>
            <strong>{{ context.consistency.currentWeeklyStreak }}</strong>
            <small>{{ context.consistency.currentWeeklyStreak === 1 ? 'semana' : 'semanas' }}</small>
          </div>
          <div class="mini-stat">
            <span class="eyebrow">ÚLT. 30 DÍAS</span>
            <strong>{{ context.consistency.sessionsLast30Days }}</strong>
            <small>sesiones</small>
          </div>
          <div class="mini-stat">
            <span class="eyebrow">DURACIÓN PROM.</span>
            <strong>{{ formatDuration(context.consistency.averageSessionDurationSeconds) }}</strong>
            <small>por sesión</small>
          </div>
          <div class="mini-stat">
            <span class="eyebrow">TIEMPO (7 D / 30 D)</span>
            <strong>{{ formatDuration(context.consistency.totalTrainingSecondsLast7Days) }}</strong>
            <small>{{ formatDuration(context.consistency.totalTrainingSecondsLast30Days) }} en 30 d</small>
          </div>
        </div>

        <div class="volume-chart compact-chart" role="img" aria-label="Sesiones por semana en las últimas 8 semanas">
          <div
            v-for="week in context.consistency.weeklyFrequency"
            :key="week.weekKey"
            class="volume-column"
            :title="`Semana ${week.label}: ${week.sessionCount} sesiones`"
          >
            <span class="volume-value">{{ week.sessionCount }}</span>
            <div class="volume-bar-track">
              <div class="volume-bar" :style="{ height: week.sessionCount > 0 ? barHeight(week.sessionCount, maxWeeklyFrequency) : '4%' }"></div>
            </div>
            <time>{{ week.label }}</time>
          </div>
        </div>
      </article>

      <!-- Section 2: Weekly volume and session progression scoped to a single routine or group -->
      <article class="chart-card">
        <p class="eyebrow">VOLUMEN Y PROGRESIÓN POR ÁMBITO</p>
        <h3>Progreso en rutina o grupo</h3>

        <label v-if="context.scopeOptions.length" class="field-label">
          Seleccionar rutina o grupo
          <select
            :value="selectedScopeKey"
            @change="emit('selectScope', ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="option in context.scopeOptions" :key="option.key" :value="option.key">
              {{ option.label }} ({{ option.sessionCount }} {{ option.sessionCount === 1 ? 'sesión' : 'sesiones' }})
            </option>
          </select>
        </label>

        <p v-if="loadingScope" class="hint">Calculando evolución de la rutina…</p>

        <template v-else-if="scopedAnalytics && scopedAnalytics.weeklyVolumes.length">
          <p class="hint">Volumen semanal específico de {{ scopedAnalytics.scope.label }} (sin mezclar rutinas externas).</p>

          <div v-if="scopedAnalytics.averageDurationSeconds !== null || scopedAnalytics.averageRestSeconds !== null || scopedAnalytics.totalRestCount > 0" class="scope-time-pills">
            <span v-if="scopedAnalytics.averageDurationSeconds !== null" class="delta-pill delta-neutral">
              Duración prom: {{ formatDuration(scopedAnalytics.averageDurationSeconds) }}
            </span>
            <span v-if="scopedAnalytics.minDurationSeconds !== null && scopedAnalytics.maxDurationSeconds !== null && scopedAnalytics.minDurationSeconds !== scopedAnalytics.maxDurationSeconds" class="delta-pill delta-neutral">
              Rango: {{ formatDuration(scopedAnalytics.minDurationSeconds) }} – {{ formatDuration(scopedAnalytics.maxDurationSeconds) }}
            </span>
            <span v-if="scopedAnalytics.totalRestCount > 0" class="delta-pill delta-neutral">
              Descansos: {{ scopedAnalytics.totalRestCount }} ({{ formatDuration(scopedAnalytics.totalRestSeconds) }})
            </span>
            <span v-if="scopedAnalytics.averageRestSeconds !== null" class="delta-pill delta-neutral">
              Descanso prom: {{ formatRest(scopedAnalytics.averageRestSeconds) }}
            </span>
          </div>

          <div class="volume-chart" role="img" :aria-label="`Volumen semanal de ${scopedAnalytics.scope.label}`">
            <div
              v-for="week in scopedAnalytics.weeklyVolumes"
              :key="week.weekKey"
              class="volume-column"
              :title="`Semana ${week.label}: ${formatNumber(week.volume)} kg×reps (${week.sessionCount} ses.)`"
            >
              <span class="volume-value">{{ formatNumber(week.volume) }}</span>
              <div class="volume-bar-track">
                <div class="volume-bar" :style="{ height: barHeight(week.volume, maxWeeklyFrequency > 0 ? maxScopedWeeklyVolume : 1) }"></div>
              </div>
              <time>{{ week.label }}</time>
            </div>
          </div>

          <div v-if="scopedAnalytics.exerciseComparisons.length" class="subsection-block">
            <p class="eyebrow">ÚLTIMA SESIÓN VS. ANTERIOR EN ESTA RUTINA</p>
            <ul class="comparison-list">
              <li v-for="item in scopedAnalytics.exerciseComparisons" :key="item.exerciseId" class="comparison-row">
                <div>
                  <strong>
                    {{ item.exerciseName }}
                    <span v-if="item.isWeightPR" class="pr-badge">PR</span>
                  </strong>
                  <span>
                    Máx: {{ formatNumber(item.latestWeight, 1) }} kg × {{ item.latestReps }} · 1RM est: {{ formatNumber(item.latest1RM, 1) }} kg<template v-if="item.restCount > 0"> · {{ item.restCount }} {{ item.restCount === 1 ? 'descanso' : 'descansos' }} ({{ formatRestSummary(item.restIntervals) }})</template><template v-else-if="item.restSeconds !== null"> · Desc. obj: {{ formatRest(item.restSeconds) }}</template>
                  </span>
                </div>
                <div class="delta-stack">
                  <span v-if="item.deltaWeight !== null" class="delta-pill" :class="deltaToneClass(item.deltaWeight)">
                    {{ formatSignedDelta(item.deltaWeight, 'kg', 1) }}
                  </span>
                  <span v-if="item.deltaReps !== null" class="delta-pill" :class="deltaToneClass(item.deltaReps)">
                    {{ formatSignedDelta(item.deltaReps, 'reps', 0) }}
                  </span>
                  <span v-if="item.deltaWeight === null" class="delta-pill delta-neutral">Base</span>
                </div>
              </li>
            </ul>
          </div>

          <div v-if="reverseScopeSessions.length" class="subsection-block">
            <p class="eyebrow">HISTORIAL DE SESIONES DEL ÁMBITO</p>
            <ul class="recent-sessions-list">
              <li v-for="session in reverseScopeSessions.slice(0, 6)" :key="session.sessionId" class="recent-session-row">
                <div>
                  <strong>{{ session.date }} · {{ session.routineName }}</strong>
                  <span>
                    Volumen: {{ formatNumber(session.volume) }} kg×reps<template v-if="session.durationSeconds !== null"> · Duración: {{ formatDuration(session.durationSeconds) }}</template>
                  </span>
                </div>
                <span
                  v-if="session.deltaVolume !== null"
                  class="delta-pill"
                  :class="deltaToneClass(session.deltaVolume)"
                >
                  {{ formatSignedDelta(session.deltaVolume, 'kg', 0) }}
                </span>
                <span v-else class="delta-pill delta-neutral">Base</span>
              </li>
            </ul>
          </div>
        </template>

        <div v-else class="chart-empty">
          <p>Todavía no hay sesiones guardadas para esta rutina o grupo.</p>
        </div>
      </article>

      <!-- Section 3: Detailed per-exercise progression, estimated 1RM (Epley/Brzycki), and personal records -->
      <article class="chart-card">
        <div class="editor-title">
          <div>
            <p class="eyebrow">PROGRESIÓN POR EJERCICIO</p>
            <h3>Carga, 1RM estimado y PRs</h3>
          </div>
          <div class="formula-toggle" role="group" aria-label="Fórmula matemática de 1RM">
            <button
              type="button"
              class="chip-button"
              :class="{ 'active-chip': formula === 'epley' }"
              title="Fórmula matemática de Epley: peso × (1 + reps / 30)"
              @click="formula = 'epley'"
            >
              Epley
            </button>
            <button
              type="button"
              class="chip-button"
              :class="{ 'active-chip': formula === 'brzycki' }"
              title="Fórmula matemática de Brzycki: peso × 36 / (37 - reps)"
              @click="formula = 'brzycki'"
            >
              Brzycki
            </button>
          </div>
        </div>
        <p class="hint">
          <strong>Epley</strong> y <strong>Brzycki</strong> son fórmulas matemáticas que estiman tu <strong>1RM</strong> (el peso máximo teórico que podrías levantar en una sola repetición) a partir de la carga y las repeticiones realizadas.
        </p>

        <div v-if="context.exerciseOptions.length" class="editor-grid">
          <label class="field-label">
            Ejercicio
            <select
              :value="selectedExerciseId"
              @change="emit('selectExercise', ($event.target as HTMLSelectElement).value)"
            >
              <option v-for="exercise in context.exerciseOptions" :key="exercise.id" :value="exercise.id">
                {{ exercise.name }}
              </option>
            </select>
          </label>

          <label v-if="exerciseRoutineFilters.length > 1" class="field-label">
            Contexto de rutina
            <select v-model="routineFilterId">
              <option value="all">Todas las rutinas donde aparece</option>
              <option v-for="item in exerciseRoutineFilters" :key="item.id" :value="item.id">
                Solo en {{ item.name }}
              </option>
            </select>
          </label>
        </div>

        <p v-if="loadingExercise" class="hint">Cargando historial del ejercicio…</p>

        <template v-else-if="exerciseReport && exerciseReport.entries.length">
          <div class="pr-grid">
            <div v-if="exerciseReport.personalRecords.bestWeight" class="mini-stat pr-card">
              <span class="eyebrow">PR CARGA MÁXIMA</span>
              <strong>{{ formatNumber(exerciseReport.personalRecords.bestWeight.weight, 1) }} kg</strong>
              <small>{{ exerciseReport.personalRecords.bestWeight.reps }} reps · {{ exerciseReport.personalRecords.bestWeight.date }}</small>
            </div>
            <div v-if="exerciseReport.personalRecords.bestEstimated1RM" class="mini-stat pr-card">
              <span class="eyebrow">PR 1RM ({{ formula.toUpperCase() }})</span>
              <strong>{{ formatNumber(exerciseReport.personalRecords.bestEstimated1RM.value, 1) }} kg</strong>
              <small>{{ formatNumber(exerciseReport.personalRecords.bestEstimated1RM.weight, 1) }}×{{ exerciseReport.personalRecords.bestEstimated1RM.reps }} · {{ exerciseReport.personalRecords.bestEstimated1RM.date }}</small>
            </div>
            <div v-if="exerciseReport.personalRecords.bestSessionVolume" class="mini-stat pr-card pr-wide">
              <span class="eyebrow">PR VOLUMEN EN SESIÓN</span>
              <strong>{{ formatNumber(exerciseReport.personalRecords.bestSessionVolume.value) }} kg×reps</strong>
              <small>{{ exerciseReport.personalRecords.bestSessionVolume.date }} · {{ exerciseReport.personalRecords.bestSessionVolume.routineName }}</small>
            </div>
          </div>

          <ul class="exercise-history-list">
            <li v-for="entry in reverseExerciseEntries" :key="entry.sessionKey" class="exercise-history-row">
              <div class="exercise-history-top">
                <div>
                  <strong>
                    {{ entry.date }} · {{ formatNumber(entry.maxWeight, 1) }} kg × {{ entry.repsAtMaxWeight }}
                  </strong>
                  <span>
                    {{ entry.routineName }} · {{ entry.setCount }} series · {{ entry.totalReps }} reps totales · 1RM: {{ formatNumber(entry.estimated1RM, 1) }} kg<template v-if="entry.restCount > 0"> · {{ entry.restCount }} {{ entry.restCount === 1 ? 'descanso' : 'descansos' }} ({{ formatRestSummary(entry.restIntervals) }})</template><template v-else-if="entry.restSeconds !== null"> · Desc. obj: {{ formatRest(entry.restSeconds) }}</template>
                  </span>
                </div>
                <div class="badge-row">
                  <span v-if="entry.isWeightPR" class="pr-badge">PR Peso</span>
                  <span v-if="entry.is1RMPR" class="pr-badge">PR 1RM</span>
                </div>
              </div>

              <div v-if="entry.deltaFromPrevious" class="delta-inline">
                <span class="delta-pill" :class="deltaToneClass(entry.deltaFromPrevious.weight)">
                  Carga {{ formatSignedDelta(entry.deltaFromPrevious.weight, 'kg', 1) }}
                </span>
                <span class="delta-pill" :class="deltaToneClass(entry.deltaFromPrevious.repsAtMaxWeight)">
                  Reps {{ formatSignedDelta(entry.deltaFromPrevious.repsAtMaxWeight, '', 0) }}
                </span>
                <span class="delta-pill" :class="deltaToneClass(entry.deltaFromPrevious.estimated1RM)">
                  1RM {{ formatSignedDelta(entry.deltaFromPrevious.estimated1RM, 'kg', 1) }}
                </span>
              </div>
              <p v-else class="hint">Sesión de referencia inicial</p>
            </li>
          </ul>
        </template>

        <div v-else class="chart-empty">
          <p>Este ejercicio todavía no tiene series registradas para analizar su progresión.</p>
        </div>
      </article>
    </template>

    <!-- Keeps analytics sections visible during the initial query and when no session data exists. -->
    <template v-else>
      <p class="hint stats-loading-note" role="status">
        {{ loading ? 'Cargando tus datos locales…' : 'Todavía no hay sesiones guardadas. Estos paneles se completarán cuando registres entrenamientos.' }}
      </p>
      <div class="stats-placeholder-grid">
        <article class="chart-card">
          <p class="eyebrow">FRECUENCIA Y CONSISTENCIA</p><h3>Adherencia semanal</h3>
          <div class="consistency-grid"><div v-for="label in ['Últimos 7 días', 'Promedio semanal', 'Racha semanal', 'Últimos 30 días']" :key="label" class="mini-stat"><span class="eyebrow">{{ label }}</span><strong>—</strong><small>sesiones</small></div></div>
          <div class="placeholder-chart" aria-hidden="true"><span v-for="index in 8" :key="index" :style="{ height: `${18 + (index % 3) * 12}%` }"></span></div>
          <p class="hint">Sesiones por semana y constancia a lo largo del tiempo.</p>
        </article>
        <article class="chart-card">
          <p class="eyebrow">VOLUMEN Y PROGRESIÓN</p><h3>Progreso por rutina</h3>
          <div class="placeholder-chart" aria-hidden="true"><span v-for="index in 6" :key="index" :style="{ height: `${22 + (index % 4) * 13}%` }"></span></div>
          <p class="hint">Volumen semanal, duración y cambios entre sesiones de cada rutina.</p>
        </article>
        <article class="chart-card">
          <p class="eyebrow">PROGRESIÓN POR EJERCICIO</p><h3>Carga, 1RM estimado y récords</h3>
          <div class="placeholder-chart progression-placeholder" aria-hidden="true"><span v-for="index in 6" :key="index" :style="{ height: `${25 + index * 9}%` }"></span></div>
          <p class="hint">Evolución de cargas y repeticiones, estimación de 1RM y récords personales.</p>
        </article>
        <article class="chart-card">
          <p class="eyebrow">USO REAL · ÚLTIMOS 30 DÍAS</p><h3>Frecuencia y ejercicios salteados</h3>
          <ul class="placeholder-list" aria-hidden="true"><li v-for="index in 4" :key="index"><span></span><span></span></li></ul>
          <p class="hint">Rutinas más usadas, ejercicios entrenados y ejercicios planificados que quedaron sin registrar.</p>
        </article>
      </div>
    </template>
  </section>
</template>
