<script setup lang="ts">
import { displayTaskKey } from '../../utils/taskRoute'
import { computed } from 'vue'
import { CalendarDays, CornerLeftUp, MoreHorizontal } from 'lucide-vue-next'
import type { Priority, Task } from '../../types/domain'
import {
  PriorityHighIcon,
  PriorityLowIcon,
  PriorityMediumIcon,
  PriorityUrgentIcon
} from '../../components/icons/PriorityIcons'
import { getInitials, getAvatarColorByUsername } from '../../utils/avatar'
import { getPriorityLabel } from '../../utils/enumLabels'
import { getTaskDueState, getTaskDueTone } from '../../utils/taskDueState'
import { assigneeDisplayLabel } from '../../utils/taskAssigneeDisplay'
import MobileStatusGlyph from './MobileStatusGlyph.vue'

const props = defineProps<{ personal?: boolean; task: Task; readOnly?: boolean; spaceLabel?: string; showParent?: boolean }>()
defineEmits<{ open: [task: Task]; more: [task: Task]; parent: [key: string, projectId: number] }>()

const priorityIcons = {
  urgent: PriorityUrgentIcon,
  high: PriorityHighIcon,
  medium: PriorityMediumIcon,
  low: PriorityLowIcon
} satisfies Record<Priority, typeof PriorityUrgentIcon>

const assigneeAvatarLimit = 2
const visibleAssignees = computed(() => props.task.assignees.slice(0, assigneeAvatarLimit))
const assigneeOverflow = computed(() => props.task.assignees.length - visibleAssignees.value.length)
const assigneeNames = computed(() => assigneeDisplayLabel(props.task, '未分配'))
const dueState = computed(() => getTaskDueState(props.task.dueDate))
const dueTone = computed(() => getTaskDueTone(props.task.status, dueState.value))
const dueLabel = computed(() => {
  if (!props.task.dueDate) return ''
  if (dueState.value.isToday) return '今天'
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' }).format(props.task.dueDate)
})
</script>

<template>
  <div class="mobile-task-row">
    <button type="button" class="mobile-task-row-main" @click="$emit('open', task)">
      <MobileStatusGlyph :status="task.status" :size="19" />
      <span class="mobile-task-copy">
        <span class="mobile-task-title">{{ task.title }}</span>
        <span v-if="spaceLabel" class="mobile-row-context">{{ spaceLabel }}</span>
        <span class="mobile-task-meta">
          <span class="mobile-task-key" dir="rtl"><bdi dir="ltr">{{ displayTaskKey(task.id, personal) }}</bdi></span>
          <span v-if="visibleAssignees.length" class="mobile-assignee-avatars" role="img" :aria-label="`负责人：${assigneeNames}`">
            <span v-for="assignee in visibleAssignees" :key="assignee.key" class="mobile-avatar mobile-avatar--small" :style="getAvatarColorByUsername(assignee.name)" aria-hidden="true">
              {{ getInitials(assignee.name) }}
            </span>
            <span v-if="assigneeOverflow > 0" class="mobile-avatar mobile-avatar--small" aria-hidden="true">+{{ assigneeOverflow }}</span>
          </span>
          <component
            :is="priorityIcons[task.priority]"
            class="mobile-priority-icon"
            :size="16"
            :aria-label="`优先级：${getPriorityLabel(task.priority)}`"
          />
          <span v-if="dueLabel" class="mobile-task-due" :class="`is-${dueTone}`">
            <CalendarDays :size="14" aria-hidden="true" />{{ dueLabel }}
          </span>
        </span>
      </span>
    </button>
    <button
      v-if="showParent && task.parentTaskKey && task.projectId != null"
      class="mobile-icon-button mobile-row-parent"
      type="button"
      :aria-label="`查看父任务 ${displayTaskKey(task.parentTaskKey, personal)}`"
      @click="$emit('parent', task.parentTaskKey, task.projectId)"
    ><CornerLeftUp :size="17" aria-hidden="true" /></button>
    <button v-if="!readOnly" type="button" class="mobile-task-row-more" aria-haspopup="dialog" :aria-label="`${task.title}，更多操作`" @click="$emit('more', task)">
      <MoreHorizontal :size="20" aria-hidden="true" />
    </button>
  </div>
</template>
