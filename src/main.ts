// Creates the Vue application and loads its global presentation styles.
import { createApp } from 'vue'
import App from './App.vue'
import './style.css'
import { IndexedDbWorkoutRepository } from './storage/indexeddb-workout-repository'

// Opens the selected persistence adapter and injects it as the abstract repository contract.
async function startApplication(): Promise<void> {
  let repository: IndexedDbWorkoutRepository | null = null
  try {
    repository = await IndexedDbWorkoutRepository.open()
  } catch {
    // The interface mounts without persistence so it can report the unavailable local database.
  }
  createApp(App, { repository }).mount('#app')
}

// Starts the client application after attempting to establish its local persistence boundary.
void startApplication()
