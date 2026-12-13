<script setup lang="ts">
import { computed } from 'vue'
import { ChevronDown, UserRound } from 'lucide-vue-next'
import type { AssigneeOption, Task } from '../../types/domain'
import { assigneeDisplayLabel } from '../../utils/taskAssigneeDisplay'

const props = defineProps<{
  modelValue: Task['assignees']
  options: AssigneeOption[]
  disabled?: boolean
}>()
const emit = defineEmits<{ 'update:modelValue': [value: Task['assignees']] }>()

const selectedByKey = computed(() => new Map(props.modelValue.map((assignee) => [assignee.key, assignee])))
const label = computed(() => assigneeDisplayLabel({ assignees: props.modelValue }, '未分配'))
const choices = computed(() => {
  const byKey = new Map(props.options.map(({ key, name }) => [key, { key, name }]))
  for (const assignee of props.modelValue) byKey.set(assignee.key, assignee)
  return [...byKey.values()]
})

function toggle({ key, name }: Task['assignees'][number]) {
  emit('update:modelValue', selectedByKey.value.has(key)
    ? props.modelValue.filter((assignee) => assignee.key !== key)
    : [...props.modelValue, { key, name }])
}
</script>

<template>
  <details class="mobile-assignee-field">
    <summary>
      <span><UserRound :size="18" aria-hidden="true" />负责人</span>
      <span class="mobile-assignee-selection"><span>{{ label }}</span><ChevronDown :size="16" aria-hidden="true" /></span>
    </summary>
    <div class="mobile-assignee-options">
      <button type="button" class="mobile-assignee-clear" :disabled="disabled || !modelValue.length" @click="emit('update:modelValue', [])">未分配</button>
      <label v-for="assignee in choices" :key="assignee.key">
        <span>{{ assignee.name }}{{ assignee.key.startsWith('external:') ? ' · 外部' : '' }}</span>
        <input type="checkbox" :disabled="disabled" :checked="selectedByKey.has(assignee.key)" @click.prevent="toggle(assignee)">
      </label>
    </div>
  </details>
</template>
