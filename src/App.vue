<script setup lang="ts">
// Provides the initial mobile-first landing screen for the REP application.
import { useTheme } from './composables/useTheme'

const sections = ['Entrenamiento', 'Rutinas', 'Progreso']
const { theme, toggleTheme } = useTheme()
</script>

<template>
  <main class="shell">
    <header class="topbar">
      <a class="brand" href="#inicio" aria-label="REP, inicio">REP<span>.</span></a>
      <button
        class="icon-button"
        type="button"
        :aria-label="theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'"
        :aria-pressed="theme === 'light'"
        :title="theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'"
        @click="toggleTheme"
      >
        <span aria-hidden="true">{{ theme === 'dark' ? '☼' : '☾' }}</span>
      </button>
    </header>

    <section id="inicio" class="welcome">
      <p class="eyebrow">TU ESPACIO DE ENTRENAMIENTO</p>
      <h1>Un rep más.<br /><span>Un paso adelante.</span></h1>
      <p class="intro">Tu progreso, siempre con vos.</p>
    </section>

    <section class="start-card" aria-labelledby="start-title">
      <div>
        <p class="eyebrow">¿LISTO PARA HOY?</p>
        <h2 id="start-title">Empezá una sesión</h2>
        <p>Registrá tus ejercicios y seguí tu progreso.</p>
      </div>
      <button class="primary-button" type="button">Comenzar <span aria-hidden="true">↗</span></button>
    </section>

    <section class="section-heading">
      <div>
        <p class="eyebrow">TODO EN UN SOLO LUGAR</p>
        <h2>Tu entrenamiento</h2>
      </div>
    </section>

    <nav class="feature-list" aria-label="Secciones principales">
      <a v-for="(section, index) in sections" :key="section" class="feature-row" href="#">
        <span class="feature-index">0{{ index + 1 }}</span>
        <span>{{ section }}</span>
        <span class="feature-arrow" aria-hidden="true">↗</span>
      </a>
    </nav>

    <p class="local-note"><span aria-hidden="true">●</span> Tus datos se guardan en este dispositivo</p>
  </main>
</template>
