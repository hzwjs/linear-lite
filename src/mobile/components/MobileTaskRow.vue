<script setup lang="ts">
import { computed } from 'vue'
import { CalendarDays, MoreHorizontal } from 'lucide-vue-next'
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

const props = defineProps<{ task: Task }>()
defineEmits<{ open: [task: Task]; more: [task: Task] }>()

const priorityIcons = {
  urgent: PriorityUrgentIcon,
  high: PriorityHighIcon,
  medium: PriorityMediumIcon,
  low: PriorityLowIcon
} satisfies Record<Priority, typeof PriorityUrgentIcon>

const assigneeName = computed(() => assigneeDisplayLabel(props.task, '未分配'))
const avatarColor = computed(() => getAvatarColorByUsername(assigneeName.value))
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
        <span class="mobile-task-meta">
          <span class="mobile-task-key" dir="rtl"><bdi dir="ltr">{{ task.id }}</bdi></span>
          <span v-if="task.assigneeKey != null" class="mobile-avatar mobile-avatar--small" :style="avatarColor" :aria-label="`负责人：${assigneeName}`">
            {{ getInitials(assigneeName) }}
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
    <button type="button" class="mobile-task-row-more" aria-haspopup="dialog" :aria-label="`${task.title}，更多操作`" @click="$emit('more', task)">
      <MoreHorizontal :size="20" aria-hidden="true" />
    </button>
  </div>
</template>
