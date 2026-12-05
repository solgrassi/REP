<script setup lang="ts">
// Accessible modal dialog for confirming destructive actions without blocking the main thread.
import { nextTick, ref, watch } from 'vue'

const props = defineProps<{
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
}>()

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()

const cancelButtonRef = ref<HTMLButtonElement | null>(null)

// Focuses the cancel button automatically on open to prevent accidental confirmation.
watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) return
    await nextTick()
    cancelButtonRef.value?.focus()
  },
)
</script>

<template>
  <!-- Modal overlay supporting Escape dismissal and backdrop click cancellation. -->
  <div
    v-if="open"
    class="dialog-backdrop"
    role="presentation"
    @click.self="emit('cancel')"
    @keydown.escape.prevent="emit('cancel')"
  >
    <div
      class="confirm-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-message"
    >
      <p class="eyebrow danger-eyebrow">CONFIRMAR ACCIÓN</p>
      <h3 id="confirm-dialog-title">{{ title }}</h3>
      <p id="confirm-dialog-message" class="confirm-message">{{ message }}</p>
      <div class="confirm-actions">
        <button ref="cancelButtonRef" type="button" class="secondary-button" @click="emit('cancel')">
          {{ cancelLabel ?? 'Cancelar' }}
        </button>
        <button type="button" class="danger-button" @click="emit('confirm')">
          {{ confirmLabel ?? 'Eliminar' }}
        </button>
      </div>
    </div>
  </div>
</template>
