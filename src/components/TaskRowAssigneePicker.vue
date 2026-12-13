<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AssigneeOption, Task } from '../types/domain'
import AssigneeSelect from './ui/AssigneeSelect.vue'
import { useAssigneeStore } from '../store/assigneeStore'

const props = defineProps<{
  task: Task
  saveAssigneeKeys: (keys: string[]) => Promise<unknown>
}>()

const { t } = useI18n()
const assigneeStore = useAssigneeStore()
const assignees = computed<AssigneeOption[]>(() => {
  const projectId = props.task.projectId
  return projectId == null ? [] : assigneeStore.optionsByProject[projectId] ?? []
})
const pendingSelection = ref<Task['assignees'] | null>(null)
const value = computed(() => pendingSelection.value === null ? props.task.assignees : pendingSelection.value)

function loadAssignees() {
  const id = props.task.projectId
  if (id != null) void assigneeStore.fetchProjectAssignees(id).catch(() => undefined)
}

async function pick(selection: Task['assignees']) {
  pendingSelection.value = selection
  const currentSelection = pendingSelection.value
  try {
    await props.saveAssigneeKeys(selection.map(({ key }) => key))
  } catch {
    // 失败时恢复最近一次服务端确认的负责人。
  } finally {
    await nextTick()
    if (pendingSelection.value === currentSelection) pendingSelection.value = null
  }
}
</script>

<template>
  <AssigneeSelect
    :model-value="value"
    :assignees="assignees"
    :placeholder="t('common.unassigned')"
    :aria-label="t('taskList.changeAssignee')"
    trigger-mode="avatar"
    @click.stop="loadAssignees"
    @focusin="loadAssignees"
    @update:model-value="pick"
  />
</template>
