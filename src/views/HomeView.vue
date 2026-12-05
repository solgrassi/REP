<script setup lang="ts">
// Initial landing view with quick access to an active workout session and routine management.
import type { AppPage } from '../components/AppNavigation.vue'
import type { WorkoutSessionDraft } from '../services/session-service.ts'

defineProps<{
  activeDraft: WorkoutSessionDraft | null
  routineCount: number
}>()

const emit = defineEmits<{
  navigate: [page: AppPage]
}>()
</script>

<template>
  <!-- Primary hero presentation and quick daily workflow actions. -->
  <section id="inicio" class="welcome routine-welcome">
    <p class="eyebrow">TU ESPACIO DE ENTRENAMIENTO</p>
    <h1>Un rep más.<br /><span>Un paso adelante.</span></h1>
    <p class="intro">Tu progreso, siempre con vos.</p>
  </section>

  <section v-if="activeDraft" class="start-card active-session-banner" aria-labelledby="resume-title">
    <div>
      <p class="eyebrow">ENTRENAMIENTO EN CURSO</p>
      <h2 id="resume-title">{{ activeDraft.routineName }}</h2>
      <p>
        {{ activeDraft.exercises.length }}
        {{ activeDraft.exercises.length === 1 ? 'ejercicio' : 'ejercicios' }} listos para continuar cargando series.
      </p>
    </div>
    <button class="primary-button" type="button" @click="emit('navigate', 'hoy')">
      <span>Continuar hoy</span>
      <span aria-hidden="true">↗</span>
    </button>
  </section>

  <section class="start-card" aria-labelledby="start-title">
    <div>
      <p class="eyebrow">¿LISTO PARA HOY?</p>
      <h2 id="start-title">Prepará tu entrenamiento</h2>
      <p v-if="routineCount > 0">
        Elegí una de tus {{ routineCount }} {{ routineCount === 1 ? 'rutina guardada' : 'rutinas guardadas' }} para registrar pesos y series de hoy.
      </p>
      <p v-else>Armá una rutina suelta o un grupo para organizar tus ejercicios y registrar tus sesiones.</p>
    </div>
    <button class="primary-button" type="button" @click="emit('navigate', routineCount > 0 ? 'hoy' : 'rutinas')">
      <span>{{ routineCount > 0 ? 'Entrenar hoy' : 'Crear rutina' }}</span>
      <span aria-hidden="true">↗</span>
    </button>
  </section>
</template>
