<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Gantt, { type FrappeGanttTask } from 'frappe-gantt'
import '../styles/frappe-gantt.css'
import type { Task } from '../types/domain'
import { useTaskStore } from '../store/taskStore'
import { useViewModeStore } from '../store/viewModeStore'
import { useIssuePanelStore } from '../store/issuePanelStore'
import { dateRangeToTaskPatch, getGanttRows } from '../utils/ganttChart'
import { frappeGanttTaskId } from '../utils/ganttTaskMap'
import { getTaskDueState, getTaskDueTone } from '../utils/taskDueState'
import { getStatusLabel, getTaskDueHint } from '../utils/enumLabels'
import { formatDateInputValue, parseDateInputValue, todayDateInputValue } from '../utils/taskDate'

const UPDATE_DEBOUNCE_MS = 320
const SVG_NS = 'http://www.w3.org/2000/svg'

let nextChartId = 0

const props = defineProps<{ today: Date; global?: boolean; readOnly?: boolean }>()
const emit = defineEmits<{ open: [task: Task] }>()
const store = useTaskStore()
const viewModeStore = useViewModeStore()
const issuePanel = useIssuePanelStore()
const { t, locale } = useI18n()
const chartHostRef = ref<HTMLElement | null>(null)
const chartId = `gantt-chart-${++nextChartId}`
const ganttRef = shallowRef<Gantt | null>(null)
const ganttFlatRoots = computed(
  () =>
    props.global || store.searchQuery.trim().length > 0 ||
    store.filterStatusList.length > 0 ||
    store.filterPriorityList.length > 0 ||
    store.filterAssigneeList.length > 0 ||
    store.labelFilterCount > 0
)

const tasksByBarId = computed(() => new Map(store.filteredTasks.map(task => [frappeGanttTaskId(task.id), task])))
const rows = computed(() => {
  const layout = getGanttRows(store.filteredTasks, viewModeStore.viewConfig, ganttFlatRoots.value)
  // Frappe 将 name 插入 SVG innerHTML，并据此测量条内外文字。用文本节点保留标题原文。
  const label = document.createElementNS(SVG_NS, 'text')
  return layout.map(row => {
    const task = tasksByBarId.value.get(row.id)!
    const due = getTaskDueState(task.dueDate, props.today)
    const tone = getTaskDueTone(task.status, due)
    const projectName = task.projectKind === 'PERSONAL' ? t('sidebar.private') : task.projectName
    label.textContent = props.global ? projectName + ' · ' + row.name : row.name
    if (tone !== 'neutral') {
      const hint = document.createElementNS(SVG_NS, 'tspan')
      hint.dataset.tone = tone
      hint.textContent = ` · ${getTaskDueHint(tone, due.dayCount)}`
      label.append(hint)
    }
    return { ...row, name: label.innerHTML }
  })
})
const hasRows = computed(() => rows.value.length > 0)

let persistTimer: ReturnType<typeof setTimeout> | null = null
let pendingDateUpdate:
  | {
      taskId: string
      patch: ReturnType<typeof dateRangeToTaskPatch>
    }
  | null = null

const displayRows = shallowRef<FrappeGanttTask[]>([])
let frozenIds: string[] | null = null
const TODAY_ANCHOR_ID = '__gantt_today_anchor__'
const GANTT_DAY_PADDING_MS = 7 * 24 * 60 * 60 * 1000

// Unlock sorting when user actively changes view configurations or filters
watch(
  () => [
    store.searchQuery,
    store.filterStatusList,
    store.filterPriorityList,
    store.filterAssigneeList,
    store.filterLabelIds,
    store.filterLabelNames,
    store.globalScope,
    store.globalProjectIds,
    viewModeStore.viewConfig
  ],
  () => {
    frozenIds = null
  },
  { deep: true }
)

function refreshChart(nextRows = displayRows.value) {
  if (!ganttRef.value) return
  ganttRef.value.refresh(nextRows)
}

const barsByTaskId = new Map<string, SVGGElement>()
function prepareBars() {
  barsByTaskId.clear()
  for (const bar of chartHostRef.value?.querySelectorAll<SVGGElement>('.bar-wrapper[data-id]') ?? []) {
    const task = tasksByBarId.value.get(bar.dataset.id!)
    if (!task) continue // 用于定位今天的锚点不是任务。
    barsByTaskId.set(task.id, bar)
    bar.dataset.taskStatus = task.status
    bar.setAttribute('role', 'button')
    bar.setAttribute('tabindex', '0')
    bar.setAttribute('aria-pressed', String(issuePanel.selectedTaskId === task.id))
    const title = document.createElementNS(SVG_NS, 'title')
    const parts = [task.title, getStatusLabel(task.status)]
    if (props.global && task.projectName) parts.unshift(task.projectKind === 'PERSONAL' ? t('sidebar.private') : task.projectName)
    if (task.dueDate != null) parts.push(`${t('common.dueDate')} ${formatDateInputValue(task.dueDate)}`)
    const hint = bar.querySelector('tspan[data-tone]')?.textContent
    title.textContent = parts.join(' · ') + (hint ?? '')
    bar.prepend(title)
    bar.setAttribute('aria-label', title.textContent)
  }
}

watch(() => issuePanel.selectedTaskId, (selected, previous) => {
  if (previous != null) barsByTaskId.get(previous)?.setAttribute('aria-pressed', 'false')
  if (selected != null) barsByTaskId.get(selected)?.setAttribute('aria-pressed', 'true')
})

function selectBar(event: Event) {
  const bar = event.target instanceof Element ? event.target.closest<SVGGElement>('.bar-wrapper[data-task-status]') : null
  if (!bar) return
  const task = tasksByBarId.value.get(bar.dataset.id!)
  if (!task) return
  if (event instanceof KeyboardEvent) event.preventDefault()
  issuePanel.setSelectedTask(task.id)
  if (event.type === 'dblclick' || (event instanceof KeyboardEvent && event.key === 'Enter')) emit('open', task)
}

function scrollToToday() {
  const chart = ganttRef.value
  if (!chart || displayRows.value.length === 0) return

  const today = parseDateInputValue(todayDateInputValue())!
  const taskStartDates = displayRows.value.map((row) =>
    parseDateInputValue(formatDateInputValue(new Date(row.start).getTime()))!
  )
  const taskEndDates = displayRows.value.map((row) =>
    parseDateInputValue(formatDateInputValue(new Date(row.end).getTime()))!
  )
  const firstDate = Math.min(...taskStartDates)
  const lastDate = Math.max(...taskEndDates)
  const todayIsOutsideRange =
    today < firstDate - GANTT_DAY_PADDING_MS || today > lastDate + GANTT_DAY_PADDING_MS

  if (todayIsOutsideRange) {
    // Frappe Gantt refuses to scroll when today is outside its task range; add a
    // hidden anchor so its normal date lookup can locate today's column.
    const anchor = {
      id: TODAY_ANCHOR_ID,
      name: '',
      start: todayDateInputValue(),
      end: todayDateInputValue(),
      progress: 0,
      custom_class: 'today-anchor'
    }
    displayRows.value = [...displayRows.value, anchor]
    chart.refresh(displayRows.value)
  }

  chart.scroll_current()
  scrollCanvasToToday()
}

function scrollCanvasToToday() {
  const canvas = chartHostRef.value
  const todayCell = canvas?.querySelector<HTMLElement>(`.date_${todayDateInputValue()}`)
  if (!canvas || !todayCell) return

  // The project keeps the outer canvas as the scroll container so the Gantt
  // header can remain sticky; Frappe's internal container cannot be scrolled.
  const left = todayCell.offsetLeft - (canvas.clientWidth - todayCell.offsetWidth) / 2
  canvas.scrollTo({ left: Math.max(0, left), behavior: 'smooth' })
}

async function flushPendingDateUpdate() {
  const current = pendingDateUpdate
  pendingDateUpdate = null
  if (!current) return

  try {
    await store.updateTask(current.taskId, current.patch)
  } catch {
    await store.fetchTasks()
    refreshChart(displayRows.value)
  }
}

function scheduleDateUpdate(taskId: string, start: Date, end: Date) {
  pendingDateUpdate = {
    taskId,
    patch: dateRangeToTaskPatch(start, end)
  }

  if (persistTimer != null) clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    persistTimer = null
    void flushPendingDateUpdate()
  }, UPDATE_DEBOUNCE_MS)
}

onMounted(() => {
  displayRows.value = rows.value
  ganttRef.value = new Gantt(`#${chartId}`, displayRows.value, {
    view_mode: 'Day',
    language: locale.value,
    // 默认 true：在 scrollLeft 处于前半段时任意 mousewheel 都会向过去扩展并重绘，
    // 横向滑动也会被当成触发条件，表现为只能往更早日期跑、无法稳定滑向未来。
    infinite_padding: false,
    // 「今天」若不在任务时间范围内时 scroll 行为怪异；对齐到时间轴起点（含视图 padding）
    scroll_to: 'start',
    today_button: false,
    readonly: props.readOnly,
    readonly_progress: true,
    popup: false,
    on_view_change: prepareBars,
    on_date_change(task, start, end) {
      const source = tasksByBarId.value.get(task.id)
      if (props.readOnly || !source) return
      // Freeze the sorting order so the adjusted task doesn't visually jump to a new row
      if (!frozenIds && displayRows.value.length > 0) {
        frozenIds = displayRows.value.map(r => r.id)
      }
      scheduleDateUpdate(source.id, start, end)
    }
  })
  // 任务常在 fetch 完成后才写入 store，首帧可能为空，需与当前 rows 对齐
  refreshChart(displayRows.value)
})

watch(() => props.readOnly, readonly => ganttRef.value?.update_options({ readonly }))

watch(locale, (language) => {
  ganttRef.value?.update_options({ language })
})

watch(
  rows,
  (nextRows) => {
    // Break the visual freeze if collection size changes (add/delete)
    if (frozenIds && frozenIds.length !== nextRows.length) {
      frozenIds = null
    }

    let finalRows = nextRows
    if (frozenIds) {
      const rowMap = new Map(nextRows.map(r => [r.id, r]))
      const preserved: typeof nextRows = []
      for (const id of frozenIds) {
        const row = rowMap.get(id)
        if (row) {
          preserved.push(row)
          rowMap.delete(id)
        }
      }
      // append any unmatched rows at the end just in case
      for (const r of rowMap.values()) {
        preserved.push(r)
      }
      finalRows = preserved
    }

    displayRows.value = finalRows
    refreshChart(finalRows)
  },
  { flush: 'post', immediate: true }
)

onUnmounted(() => {
  if (persistTimer != null) {
    clearTimeout(persistTimer)
    persistTimer = null
  }

  const activeElement = document.activeElement
  if (activeElement instanceof HTMLElement && chartHostRef.value?.contains(activeElement)) {
    activeElement.blur()
  }

  ganttRef.value?.clear?.()
  ganttRef.value = null
  pendingDateUpdate = null
})
</script>

<template>
  <div class="gantt-chart">
    <button type="button" class="gantt-chart__today" :disabled="!hasRows" @click="scrollToToday">
      {{ t('datePicker.today') }}
    </button>
    <div v-if="!hasRows" class="gantt-chart__empty">
      {{ t('boardView.ganttEmpty') }}
    </div>
    <div :id="chartId" ref="chartHostRef" class="gantt-chart__canvas"
      @click="selectBar" @dblclick="selectBar" @keydown.enter="selectBar" @keydown.space="selectBar" />
  </div>
</template>

<style scoped>
.gantt-chart {
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  width: 100%;
  display: flex;
  position: relative;
  background: var(--color-bg-base);

  --g-arrow-color: var(--color-text-secondary);
  --g-bar-color: var(--color-bg-base);
  --g-bar-border: var(--color-border-strong);
  --g-tick-color-thick: var(--color-border);
  --g-tick-color: var(--color-border-subtle);
  --g-actions-background: var(--color-bg-muted);
  --g-border-color: var(--color-border-subtle);
  --g-text-muted: var(--color-text-muted);
  --g-text-light: var(--color-text-primary);
  --g-text-dark: var(--color-text-primary);
  --g-progress-color: var(--color-accent-muted);
  --g-handle-color: var(--color-accent);
  --g-weekend-label-color: var(--color-bg-muted);
  --g-expected-progress: var(--color-accent-muted);
  --g-header-background: var(--color-bg-base);
  --g-row-color: var(--color-bg-base);
  --g-row-border-color: var(--color-border-subtle);
  --g-today-highlight: var(--color-accent);
  --g-popup-actions: var(--color-bg-muted);
  --g-weekend-highlight-color: var(--color-bg-subtle);
}

.gantt-chart__today {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 1001;
  padding: 5px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-bg-subtle);
  color: var(--color-text-primary);
  font-size: var(--font-size-body);
}
.gantt-chart__today:hover:not(:disabled) { background: var(--color-bg-hover); }
.gantt-chart__today:focus-visible { outline: 2px solid var(--color-focus-ring); outline-offset: 2px; }
.gantt-chart__today:disabled { opacity: 0.5; cursor: not-allowed; }

.gantt-chart__canvas {
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  width: 100%;
  overflow: auto;
  overscroll-behavior: contain;
}

.gantt-chart__empty {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-text-secondary);
  pointer-events: none;
  z-index: 1;
}

.gantt-chart :deep(.gantt-container) {
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  border-radius: 0;
  background: transparent;
  overflow: visible !important; /* Forces sticky children to stick to .gantt-chart__canvas */
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
}

.gantt-chart :deep(.gantt-container .grid-header) {
  border-bottom-color: var(--color-border-subtle);
}

.gantt-chart :deep(.gantt .bar-label) {
  font-family: inherit;
  font-weight: var(--font-weight-medium);
}

.gantt-chart :deep(.bar-wrapper[data-task-status]) {
  --g-bar-color: color-mix(in srgb, var(--task-status-color) 9%, var(--color-bg-base));
  --g-bar-border: var(--task-status-color);
  --g-progress-color: color-mix(in srgb, var(--task-status-color) 22%, var(--color-bg-base));
}
.gantt-chart :deep(.bar-wrapper[aria-pressed='true']) {
  --g-bar-color: var(--color-accent-muted);
  --g-bar-border: var(--color-accent);
  --gantt-bar-stroke-width: 3px;
}
.gantt-chart :deep(.bar-wrapper:focus-visible) {
  outline: 2px solid var(--color-focus-ring);
  outline-offset: 2px;
}
.gantt-chart :deep(.bar-label [data-tone='attention']) { fill: var(--color-attention); }
.gantt-chart :deep(.bar-label [data-tone='danger']) { fill: var(--color-danger); }
.gantt-chart :deep(.gantt .bar-wrapper .bar) {
  stroke-width: var(--gantt-bar-stroke-width, 1px);
  stroke: var(--g-bar-border);
  outline: none;
  rx: 4px;
  ry: 4px;
}

.gantt-chart :deep(.gantt .today-anchor) {
  pointer-events: none;
}
.gantt-chart :deep(.gantt .today-anchor .bar),
.gantt-chart :deep(.gantt .today-anchor .bar-label),
.gantt-chart :deep(.gantt .today-anchor .handle-group) {
  display: none;
}

.gantt-chart :deep(.gantt-container .current-highlight) {
  width: 1px;
  background-color: var(--g-today-highlight);
}
.gantt-chart :deep(.gantt-container .current-date-highlight) {
  background-color: var(--g-today-highlight);
  color: var(--color-text-on-accent);
  font-weight: bold;
  border-radius: 4px;
  padding: 2px 6px;
}
.gantt-chart :deep(.gantt-container .current-ball-highlight) {
  background-color: var(--g-today-highlight);
  width: 6px !important;
  height: 6px !important;
  margin-left: -2.5px;
}

.gantt-chart :deep(.gantt .arrow) {
  stroke-width: 1.5px !important;
  stroke: var(--g-arrow-color) !important;
}

.gantt-chart :deep(.gantt-container button:focus-visible),
.gantt-chart :deep(.gantt-container select:focus-visible) {
  outline: 2px solid var(--color-focus-ring);
  outline-offset: 2px;
}
</style>
