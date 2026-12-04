// Configures Vue compilation, the development server, and PWA asset generation.
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ mode }) => ({
  base: mode === 'github-pages' ? '/REP/' : '/',
  plugins: [
    vue(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['rep-favicon-v2.svg'],
      manifest: {
        name: 'REP — Entrenamientos',
        short_name: 'REP',
        description: 'Registro local de entrenamientos y progreso.',
        lang: 'es-AR',
        theme_color: '#090e17',
        background_color: '#090e17',
        display: 'standalone',
        scope: './',
        start_url: './',
        icons: [
          { src: 'rep-app-icon-v2.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: 'index.html',
      },
    }),
  ],
}))
