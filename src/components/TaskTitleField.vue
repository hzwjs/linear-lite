<script setup lang="ts">
const title = defineModel<string>({ required: true })

defineProps<{
  readonly?: boolean
  inputClass: string
  placeholder: string
}>()

const emit = defineEmits<{ enter: [] }>()

function onEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  emit('enter')
}

function normalizeLineBreaks(event: Event) {
  const field = event.currentTarget as HTMLTextAreaElement
  if (!field.value.includes('\n')) return
  const caret = field.value.slice(0, field.selectionStart).replace(/\n/g, '').length
  field.value = field.value.replace(/\n/g, '')
  field.setSelectionRange(caret, caret)
}
</script>

<template>
  <div class="task-title-field" :data-title="title">
    <textarea
      v-model="title"
      :class="inputClass"
      :aria-label="placeholder"
      :placeholder="placeholder"
      rows="1"
      :readonly="readonly"
      :autofocus="!readonly"
      @input.capture="normalizeLineBreaks"
      @keydown.enter.exact="onEnter"
    />
  </div>
</template>

<style scoped>
.task-title-field {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  color: var(--color-text-primary);
}

/* 镜像文字参与网格行高计算，使标题随字段宽度换行。 */
.task-title-field::after,
.task-title-field textarea {
  grid-area: 1 / 1;
  min-width: 0;
  font: inherit;
  letter-spacing: inherit;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.task-title-field::after {
  content: attr(data-title) ' ';
  visibility: hidden;
}
.task-title-field textarea {
  width: 100%;
  min-height: 0;
  margin: 0;
  padding: 0;
  resize: none;
  overflow: hidden;
  caret-color: var(--color-accent);
}
.task-title-field textarea:focus-visible {
  outline: none;
}
</style>
