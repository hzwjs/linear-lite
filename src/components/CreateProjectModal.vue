<script setup lang="ts">
import { ref, watch } from 'vue'
import WorkspaceDialog from './WorkspaceDialog.vue'
import { useProjectStore } from '../store/projectStore'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  close: []
  created: []
}>()

const projectStore = useProjectStore()
const { t } = useI18n()
const name = ref('')
const identifier = ref('')
const isSubmitting = ref(false)
const error = ref('')

watch(
  () => props.open,
  (open) => {
    if (open) {
      name.value = ''
      identifier.value = ''
      error.value = ''
    }
  }
)

async function submit() {
  if (isSubmitting.value) return
  const n = name.value.trim()
  const id = identifier.value.trim().toUpperCase()
  if (!n || !id) {
    error.value = t('projectModal.validation.nameAndIdentifierRequired')
    return
  }
  if (id.length > 16) {
    error.value = t('projectModal.validation.identifierTooLong')
    return
  }
  isSubmitting.value = true
  error.value = ''
  try {
    await projectStore.createProject({ name: n, identifier: id })
    emit('created')
    emit('close')
  } catch (e) {
    error.value = e instanceof Error ? e.message : t('projectModal.validation.createFailed')
  } finally {
    isSubmitting.value = false
  }
}

</script>

<template>
  <WorkspaceDialog v-if="open" :heading="t('projectModal.title')" :pending="isSubmitting" :error="error"
    :action="t(isSubmitting ? 'projectModal.buttons.creating' : 'projectModal.buttons.create')"
    @confirm="submit" @close="emit('close')">
    <form @submit.prevent="submit">
      <label>
        {{ t('projectModal.form.nameLabel') }}
        <input v-model="name" type="text" :placeholder="t('projectModal.form.namePlaceholder')" autofocus />
      </label>
      <label>
        {{ t('projectModal.form.identifierLabel') }}
        <input v-model="identifier" type="text" :placeholder="t('projectModal.form.identifierPlaceholder')" maxlength="16" />
      </label>
      <button type="submit" hidden :disabled="isSubmitting">{{ t('projectModal.buttons.create') }}</button>
    </form>
  </WorkspaceDialog>
</template>

<style scoped>
form, label { display: grid; grid-template-columns: minmax(0, 1fr); }
form { gap: var(--dialog-gap); }
label { gap: var(--control-padding-y); color: var(--color-text-secondary); }
input {
  width: 100%;
  min-width: 0;
  min-height: var(--dialog-control);
  padding: var(--control-padding-y) var(--control-padding-x);
  font-size: inherit;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  color: var(--color-text-primary);
}
input:focus-visible { outline: 2px solid var(--color-focus-ring); }
</style>
