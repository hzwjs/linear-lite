<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ heading: string; action: string; pending?: boolean; disabled?: boolean; error?: string }>()
const emit = defineEmits<{ close: []; confirm: [] }>()
const { t } = useI18n()
const headingId = useId()
const dialog = ref<HTMLDialogElement>()
let previous: HTMLElement | null

onMounted(() => {
  previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
  dialog.value?.showModal()
})
onBeforeUnmount(() => {
  dialog.value?.close()
  previous?.focus()
})
function close() {
  if (!props.pending) emit('close')
}
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="workspace-dialog" role="dialog" aria-modal="true" :aria-labelledby="headingId"
      :aria-busy="pending" @cancel.prevent="close" @keydown.stop>
      <h2 :id="headingId">{{ heading }}</h2>
      <slot />
      <p v-if="error" role="alert">{{ error }}</p>
      <footer>
        <button type="button" :disabled="pending" @click="close">{{ t('common.cancel') }}</button>
        <button type="button" class="confirm" :disabled="disabled || pending" @click="emit('confirm')">{{ action }}</button>
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped>
.workspace-dialog {
  --dialog-padding: clamp(16px, 4vw, 24px);
  --dialog-gap: 14px;
  --dialog-control: 36px;
  width: min(460px, calc(100vw - 28px));
  max-height: calc(100dvh - 48px);
  margin: auto;
  padding: var(--dialog-padding);
  border: 1px solid var(--color-border);
  background: var(--color-bg-elevated);
  color: var(--color-text-primary);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  line-height: 1.6;
  font-size: var(--font-size-body);
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
}
.workspace-dialog[open] { display: grid; gap: var(--dialog-gap); grid-template-columns: minmax(0, 1fr); }
.workspace-dialog::backdrop { background: var(--color-scrim); }
h2 { margin: 0; font-size: 1.25em; font-weight: var(--font-weight-semibold); }
p { margin: 0; color: var(--color-danger); }
footer { display: flex; gap: var(--radius-sm); justify-content: flex-end; align-items: center; }
footer button {
  padding: var(--control-padding-y) var(--dialog-gap);
  border-radius: var(--radius-sm);
  min-height: var(--dialog-control);
  font-weight: var(--font-weight-medium);
}
footer button:hover:not(:disabled) { background: var(--color-bg-active); }
footer button.confirm { background: var(--color-accent); color: var(--color-text-on-accent); }
footer button.confirm:hover:not(:disabled) { background: var(--color-accent-hover); }
footer button:disabled { opacity: .55; }
@media (max-width: 1099px), (pointer: coarse) {
  .workspace-dialog { --dialog-control: 44px; font-size: var(--font-size-subhead); }
}
</style>
