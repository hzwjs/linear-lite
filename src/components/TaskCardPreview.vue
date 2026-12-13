<script setup lang="ts">
import { displayTaskKey } from '../utils/taskRoute'
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Task } from '../types/domain'
import { taskApi } from '../services/api/task'
import { assigneeDisplayLabel } from '../utils/taskAssigneeDisplay'
import { getStatusLabel } from '../utils/enumLabels'
import { renderBody } from '../utils/blockNoteHtml'
import { renderMarkdown } from '../utils/markdown'
import TaskStatusIcon from './TaskStatusIcon.vue'
import TaskCardDate from './TaskCardDate.vue'

const props = defineProps<{ task: Task; today: Date }>()
const { t } = useI18n()
const trigger = ref<HTMLElement | null>(null)
const panel = ref<HTMLElement | null>(null)
const detail = ref<Task | null>(null)
const position = ref({ left: 0, top: 0, width: 0 })
let openTimer: ReturnType<typeof setTimeout> | undefined
let closeTimer: ReturnType<typeof setTimeout> | undefined
let requestId = 0
const OPEN_DELAY = 400
const CLOSE_DELAY = 150
const VIEWPORT_MARGIN = 8
const PANEL_GAP = 6
const PANEL_WIDTH = 320

const description = computed(() => {
  if (!detail.value?.description) return ''
  return renderBody(detail.value.description, renderMarkdown)
})

function close() {
  clearTimeout(openTimer)
  clearTimeout(closeTimer)
  requestId++
  detail.value = null
  window.removeEventListener('scroll', onScroll, true)
  window.removeEventListener('resize', close)
  window.removeEventListener('dragstart', close)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('task-preview-enter', close)
}

function scheduleClose() {
  clearTimeout(openTimer)
  if (!detail.value) requestId++
  closeTimer = setTimeout(close, CLOSE_DELAY)
}

function keepOpen() {
  clearTimeout(closeTimer)
}

function enter() {
  clearTimeout(closeTimer)
  if (detail.value) return
  window.dispatchEvent(new Event('task-preview-enter'))
  window.addEventListener('task-preview-enter', close)
  window.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', close)
  window.addEventListener('dragstart', close)
  window.addEventListener('keydown', onKeydown)
  clearTimeout(openTimer)
  openTimer = setTimeout(async () => {
    const id = ++requestId
    try {
      const task = await taskApi.get(props.task.id)
      if (id !== requestId || !trigger.value) return
      const rect = trigger.value.getBoundingClientRect()
      const width = Math.min(PANEL_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2)
      const preferredLeft = rect.right + PANEL_GAP + width <= window.innerWidth - VIEWPORT_MARGIN
        ? rect.right + PANEL_GAP : rect.left - width - PANEL_GAP
      const left = Math.max(VIEWPORT_MARGIN, Math.min(preferredLeft, window.innerWidth - width - VIEWPORT_MARGIN))
      position.value = { left, top: rect.top, width }
      detail.value = task
      await nextTick()
      if (panel.value) {
        position.value.top = Math.max(VIEWPORT_MARGIN, Math.min(rect.top, window.innerHeight - panel.value.offsetHeight - VIEWPORT_MARGIN))
      }
    } catch {
      // 详情加载失败时保留卡片的点击入口。
    }
  }, OPEN_DELAY)
}

function onScroll(event: Event) {
  if (event.target instanceof Node && panel.value?.contains(event.target)) return
  close()
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') close()
}

onBeforeUnmount(close)
</script>

<template>
  <div ref="trigger" @mouseenter="enter" @mouseleave="scheduleClose" @mousedown="close">
    <slot />
  </div>
  <Teleport to="body">
    <aside
      v-if="detail"
      ref="panel"
      class="task-preview"
      :style="{ left: `${position.left}px`, top: `${position.top}px`, width: `${position.width}px` }"
      @mouseenter="keepOpen"
      @mouseleave="scheduleClose"
    >
      <div class="preview-heading">
        <span class="preview-title">{{ detail.title }}</span>
        <span class="preview-id">{{ displayTaskKey(detail.id, detail.projectKind === 'PERSONAL') }}</span>
      </div>
      <div class="preview-fields">
        <div class="preview-field-row">
          <span class="preview-status"><TaskStatusIcon :status="detail.status" :size="14" />{{ getStatusLabel(detail.status) }}</span>
          <span><span class="preview-label">{{ t('common.assignee') }}</span> {{ assigneeDisplayLabel(detail, t('common.unassigned')) }}</span>
          <span><span class="preview-label">{{ t('fieldLabel.progressPercent') }}</span> {{ detail.progressPercent }}%</span>
        </div>
        <div v-if="detail.plannedStartDate != null || detail.dueDate != null" class="preview-field-row">
          <span v-if="detail.plannedStartDate != null">
            <span class="preview-label">{{ t('common.plannedStartDate') }}</span>
            <TaskCardDate :value="detail.plannedStartDate" :today="today" />
          </span>
          <span v-if="detail.dueDate != null">
            <span class="preview-label">{{ t('common.dueDate') }}</span>
            <TaskCardDate :value="detail.dueDate" :due-status="detail.status" :today="today" />
          </span>
        </div>
      </div>
      <div v-if="description" class="preview-description" v-html="description" />
    </aside>
  </Teleport>
</template>

<style scoped>
.task-preview {
  position: fixed;
  z-index: 1000;
  box-sizing: border-box;
  max-height: calc(100vh - 16px);
  overflow: auto;
  padding: 14px;
  background: var(--color-bg-base);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-popover);
  color: var(--color-text-primary);
}
.preview-id { color: var(--color-text-muted); font-size: var(--font-size-xs); }
.preview-heading { display: grid; gap: 4px; }
.preview-title {
  font-size: var(--font-size-subhead);
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}
.preview-fields { display: grid; gap: 4px; margin-top: 8px; font-size: var(--font-size-caption); }
.preview-field-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
.preview-label { color: var(--color-text-muted); }
.preview-label + time { margin-inline-start: 4px; }
.preview-status { display: inline-flex; align-items: center; gap: 5px; }
.preview-description {
  max-block-size: min(150px, 28vh);
  margin-block-start: 10px;
  padding: 9px 5px 0 0;
  border-block-start: 1px solid var(--color-border-subtle);
  overflow-y: auto;
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  color: var(--color-text-secondary);
  font-size: var(--font-size-caption);
  line-height: 1.5;
}
.preview-description :deep(h1),
.preview-description :deep(h2),
.preview-description :deep(h3) {
  margin: 0 0 4px;
  color: var(--color-text-primary);
  font-size: var(--font-size-body);
}
.preview-description :deep(p),
.preview-description :deep(ul),
.preview-description :deep(ol) { margin: 0 0 6px; }
.preview-description :deep(ul), .preview-description :deep(ol) { padding-left: 20px; }
.preview-description :deep(ul) { list-style: disc; }
.preview-description :deep(ol) { list-style: decimal; }
.preview-description :deep(img) { max-width: 100%; }
</style>
