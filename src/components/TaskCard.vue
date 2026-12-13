<script setup lang="ts">
import { displayTaskKey } from '../utils/taskRoute'
import { computed } from 'vue'
import { translate } from '../utils/i18n'
import { ArrowRight, Calendar, Loader2 } from 'lucide-vue-next'
import type { Task, Status, Priority } from '../types/domain'
import type { VisibleProperty } from '../utils/viewPreference'
import { getInitials, getAvatarColorByUsername } from '../utils/avatar'
import { assigneeDisplayLabel } from '../utils/taskAssigneeDisplay'
import { formatBeijingShortDate } from '../utils/beijingTime'
import { getPriorityLabel, getStatusLabel } from '../utils/enumLabels'
import TaskCardDate from './TaskCardDate.vue'
import TaskStatusIcon from './TaskStatusIcon.vue'
import {
  PriorityUrgentIcon,
  PriorityHighIcon,
  PriorityMediumIcon,
  PriorityLowIcon
} from './icons/PriorityIcons'
import UnassignedAvatarIcon from './icons/UnassignedAvatarIcon.vue'

const props = defineProps<{
  personal?: boolean
  readOnly?: boolean
  showProject?: boolean
  task: Task
  today: Date
  visibleProperties?: VisibleProperty[]
  selected?: boolean
  opening?: boolean
}>()

const emit = defineEmits<{
  click: [task: Task]
  transition: [taskId: string, nextStatus: Status]
}>()

const priorityIcons: Record<Priority, typeof PriorityUrgentIcon> = {
  urgent: PriorityUrgentIcon,
  high: PriorityHighIcon,
  medium: PriorityMediumIcon,
  low: PriorityLowIcon
}
const projectLabel = computed(() => props.personal ? translate('sidebar.private') : props.task.projectName)
const priorityLabel = computed(() => getPriorityLabel(props.task.priority))
const statusLabel = computed(() => getStatusLabel(props.task.status))

const assigneeDisplay = computed(() =>
  assigneeDisplayLabel(props.task, 'Unassigned')
)

const assigneeAvatarLimit = 3
const visibleAssignees = computed(() => props.task.assignees.slice(0, assigneeAvatarLimit))
const assigneeOverflow = computed(() => props.task.assignees.length - visibleAssignees.value.length)

const show = (property: VisibleProperty) => props.visibleProperties?.includes(property) ?? false

const startDate = computed(() => show('plannedStart') ? props.task.plannedStartDate : null)
const dueDate = computed(() => show('dueDate') ? props.task.dueDate : null)
const updatedText = computed(() =>
  startDate.value == null && dueDate.value == null && show('updatedAt') ? formatBeijingShortDate(props.task.updatedAt) : null
)

const visibleLabels = computed(() => (show('labels') ? props.task.labels ?? [] : []))

const TERMINAL_STATUSES: Status[] = ['done', 'canceled', 'duplicate']
const isTerminal = computed(() => TERMINAL_STATUSES.includes(props.task.status))

const progressPercentClamped = computed(() => {
  const n = props.task.progressPercent ?? 0
  return Math.min(100, Math.max(0, n))
})
// 0% 与已结束任务的进度没有信息量，只在推进中展示
const showProgress = computed(() =>
  show('progress') && progressPercentClamped.value > 0 && !isTerminal.value
)

const hasMeta = computed(() =>
  startDate.value != null || dueDate.value != null || updatedText.value != null || visibleLabels.value.length > 0
)

const getNextStatus = (current: Status): Status | null => {
  if (current === 'backlog') return 'todo'
  if (current === 'todo') return 'in_progress'
  if (current === 'in_progress') return 'in_review'
  if (current === 'in_review') return 'done'
  return null
}

const handleTransition = (e: Event) => {
  e.stopPropagation()
  const next = getNextStatus(props.task.status)
  if (next) {
    emit('transition', props.task.id, next)
  }
}
</script>

<template>
  <div
    class="task-card"
    :data-task-id="task.id"
    tabindex="0"
    :class="{ selected, 'task-card--opening': opening, 'task-card--terminal': isTerminal }"
    :aria-busy="opening"
    @click="emit('click', task)"
    @keydown.enter.self.prevent="emit('click', task)"
    @keydown.space.self.prevent="emit('click', task)"
  >
    <div v-if="showProject || show('project') || show('id') || show('priority') || show('assignee') || opening" class="card-header">
      <span
        v-if="show('priority')"
        class="priority"
        :class="`priority--${task.priority}`"
        :title="priorityLabel"
      >
        <component :is="priorityIcons[task.priority]" :size="14" />
        <span v-if="task.priority === 'urgent' || task.priority === 'high'" class="priority-text">{{ priorityLabel }}</span>
      </span>
      <span v-if="show('id')" class="taskId">{{ displayTaskKey(task.id, personal) }}</span>
      <span v-if="(showProject || show('project')) && projectLabel" class="meta-label card-project" :title="projectLabel">{{ projectLabel }}</span>
      <Loader2 v-if="opening" class="task-opening-spinner" :size="14" aria-label="正在打开任务" />
      <span
        v-if="show('assignee')"
        class="avatar-group"
        role="img"
        :title="assigneeDisplay"
        :aria-label="assigneeDisplay"
      >
        <span v-if="!visibleAssignees.length" class="avatar placeholder" aria-hidden="true"><UnassignedAvatarIcon /></span>
        <span
          v-for="assignee in visibleAssignees"
          :key="assignee.key"
          class="avatar"
          :style="assignee.key.startsWith('user:') ? getAvatarColorByUsername(assignee.name) : undefined"
          aria-hidden="true"
        >{{ getInitials(assignee.name) }}</span>
        <span v-if="assigneeOverflow > 0" class="avatar" aria-hidden="true">+{{ assigneeOverflow }}</span>
      </span>
    </div>
    <div class="card-title-row">
      <span class="card-status" role="img" :aria-label="statusLabel" :title="statusLabel">
        <TaskStatusIcon :status="task.status" :size="14" />
        <span v-if="show('status')">{{ statusLabel }}</span>
      </span>
      <div class="card-title" :title="task.title">{{ task.title }}</div>
    </div>
    <div v-if="showProgress" class="card-progress" :title="`${progressPercentClamped}%`">
      <span class="card-progress-track" aria-hidden="true">
        <span class="card-progress-fill" :style="{ width: `${progressPercentClamped}%` }" />
      </span>
      <span class="card-progress-pct">{{ progressPercentClamped }}%</span>
    </div>
    <div v-if="hasMeta" class="card-meta">
      <span v-if="startDate != null || dueDate != null" class="meta-date">
        <Calendar class="meta-icon" stroke-width="2" aria-hidden="true" />
        <TaskCardDate v-if="startDate != null" :value="startDate" :today="today" compact />
        <span v-if="startDate != null && dueDate != null" aria-hidden="true">→</span>
        <TaskCardDate v-if="dueDate != null" :value="dueDate" :due-status="task.status" :today="today" compact />
      </span>
      <span v-else-if="updatedText" class="meta-date">{{ updatedText }}</span>
      <span v-for="label in visibleLabels" :key="label.id" class="meta-label" :title="label.name">
        {{ label.name }}
      </span>
    </div>
    <button
      v-if="!readOnly && getNextStatus(task.status)"
      type="button"
      class="transition-btn no-tight"
      title="Move to next status"
      aria-label="Move to next status"
      @click="handleTransition"
    >
      <ArrowRight :size="13" stroke-width="2" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.card-project {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 看板卡片：纯白浮起触感面 + 柔扩散阴影 + 编号胶囊 */
.task-card {
  position: relative;
  background: var(--color-bg-elevated);
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-lg);
  padding: 12px 14px;
  cursor: pointer;
  box-shadow: var(--shadow-card);
  transition: transform var(--transition-fast), box-shadow var(--transition-fast), border-color var(--transition-fast);
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 10px;
}
.task-card:hover {
  border-color: var(--color-border);
  box-shadow: var(--shadow-popover);
  transform: translateY(-1px);
}
.task-card.selected,
.task-card--opening {
  background: var(--color-bg-elevated);
  border-color: var(--color-accent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-accent) 28%, transparent), var(--shadow-card);
}
.task-card:is(.selected, .task-card--opening) :is(.card-meta, .taskId, .card-progress-pct, .card-status) {
  color: var(--color-text-secondary);
}
.task-card--terminal .card-title {
  color: var(--color-text-secondary);
}
.task-opening-spinner {
  color: var(--color-text-muted);
  animation: task-opening-spin 700ms linear infinite;
}
@keyframes task-opening-spin {
  to { transform: rotate(360deg); }
}
@media (prefers-reduced-motion: reduce) {
  .task-opening-spinner { animation: none; }
}

.card-header {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 20px;
  font-size: var(--font-size-xs);
}
.taskId {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  background: var(--color-bg-base);
  border: 1px solid var(--color-border-subtle);
  color: var(--color-text-secondary);
  font-family: var(--font-family-mono);
  font-weight: var(--font-weight-medium);
}
.priority {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  color: var(--color-text-muted);
  font-weight: var(--font-weight-medium);
}
.priority--urgent { color: var(--color-danger); }
.priority--high { color: var(--color-attention); }

.avatar-group {
  margin-left: auto;
  display: inline-flex;
  flex: 0 0 auto;
}
.avatar-group .avatar + .avatar { margin-left: -4px; }
.avatar {
  width: 24px;
  height: 24px;
  min-width: 24px;
  border-radius: 50%;
  border: 1px solid var(--color-avatar-border);
  box-shadow: var(--shadow-subtle);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--color-avatar-bg);
  color: var(--color-avatar-text);
  font-size: 10px;
  font-weight: var(--font-weight-medium);
  letter-spacing: -0.02em;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  flex-shrink: 0;
}
.avatar.placeholder {
  background: var(--color-bg-hover);
  border: 1px dashed var(--color-border-strong);
  box-shadow: none;
  color: var(--color-text-muted);
}
.avatar.placeholder :deep(svg) { width: 13px; height: 13px; }

.card-title-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}
.card-status {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  min-height: calc(var(--font-size-body) * 1.45);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
}
.card-title {
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-medium);
  line-height: 1.45;
  letter-spacing: var(--letter-spacing);
  color: var(--color-text-primary);
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.card-progress {
  display: flex;
  align-items: center;
  gap: 8px;
}
.card-progress-track {
  flex: 1;
  min-width: 0;
  height: 4px;
  border-radius: 999px;
  background: var(--color-bg-tray);
  overflow: hidden;
}
.card-progress-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--color-accent);
  transition: width var(--transition-fast);
}
.card-progress-pct {
  flex: 0 0 auto;
  font-size: var(--font-size-xs);
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}

.card-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
  font-size: var(--font-size-xs);
  color: var(--color-text-muted);
}
.meta-date {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.meta-icon {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}
.meta-label {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0 6px;
  line-height: 18px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  color: var(--color-text-secondary);
}

/* 悬停时浮在右下角，与右上角 24px 头像右缘对齐，不挤压进度文案 */
.transition-btn {
  position: absolute;
  right: 12px;
  bottom: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  min-width: 24px;
  min-height: 24px;
  padding: 0;
  border-radius: var(--radius-full);
  background: var(--color-bg-elevated);
  border: 1px solid var(--color-border);
  box-shadow: var(--shadow-pill);
  color: var(--color-text-secondary);
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--transition-fast), color var(--transition-fast), background var(--transition-fast), border-color var(--transition-fast), transform var(--transition-fast);
}
.task-card:hover .transition-btn,
.task-card:focus-within .transition-btn,
.transition-btn:focus-visible { opacity: 1; pointer-events: auto; }
.transition-btn:hover {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-text-on-accent);
  transform: translateX(1px);
}
</style>
