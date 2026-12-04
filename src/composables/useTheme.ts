// Keeps the selected color theme in sync with the document and browser storage.
import { ref, watch } from 'vue'

export type Theme = 'light' | 'dark'

const STORAGE_KEY = 'rep-theme'

function getInitialTheme(): Theme {
  try {
    const savedTheme = localStorage.getItem(STORAGE_KEY)
    if (savedTheme === 'light' || savedTheme === 'dark') return savedTheme
  } catch {
    // The operating system preference remains available when browser storage is blocked.
  }

  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export function useTheme() {
  const theme = ref<Theme>(getInitialTheme())

  watch(theme, (value) => {
    document.documentElement.dataset.theme = value
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute(
      'content', value === 'dark' ? '#090e17' : '#f4f0e7',
    )

    try {
      localStorage.setItem(STORAGE_KEY, value)
    } catch {
      // The active theme still applies for the current page when storage is unavailable.
    }
  }, { immediate: true })

  function toggleTheme(): void {
    theme.value = theme.value === 'dark' ? 'light' : 'dark'
  }

  return { theme, toggleTheme }
}
