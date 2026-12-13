<script lang="ts">
export function resolveWorkspaceSourceLabel(
  taskId: string,
  groups: Array<{
    label: string
    tasks: Array<{ id: string }>
    rows?: Array<{ task: { id: string } }>
  }>
): string | null {
  const group = groups.find((candidate) => {
    if (candidate.tasks.some((task) => task.id === taskId)) return true
    return candidate.rows?.some((row) => row.task.id === taskId) ?? false
  })
  return group?.label ?? null
}
</script>

<script setup lang="ts">
import {
  computed,
  inject,
  ref,
  watch,
  nextTick,
  onUnmounted,
  defineAsyncComponent,
  type Component,
  type ComponentPublicInstance
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useTaskStore } from '../store/taskStore'
import type { TaskStatusUpdate } from '../store/taskStore'
import { X } from 'lucide-vue-next'
import { useProjectStore } from '../store/projectStore'
import { useViewModeStore } from '../store/viewModeStore'
import { useOverlayStore } from '../store/overlayStore'
import { useIssuePanelStore } from '../store/issuePanelStore'
import TaskCard from '../components/TaskCard.vue'
import TaskCardPreview from '../components/TaskCardPreview.vue'
import TaskStatusIcon from '../components/TaskStatusIcon.vue'
import TaskListView from '../components/TaskListView.vue'
import type { User } from '../types/domain'
import type { Status, Task } from '../types/domain'
import { getPriorityLabel, getStatusLabel } from '../utils/enumLabels'
import { buildTaskGroups, filterVisibleTaskRows, getAdjacentTaskIds } from '../utils/taskView'
import { buildTaskRoute, displayTaskKey, getRouteTaskId } from '../utils/taskRoute'
import { tryRecoverDynamicImport } from '../utils/dynamicImportRecovery'
import { taskApi, type TaskMoveResult } from '../services/api/task'
import MoveProjectDialog from '../components/MoveProjectDialog.vue'
import { preloadTaskDetail } from '../utils/taskDetailPreload'

function resilientAsyncComponent<T extends Component>(loader: () => Promise<T>) {
  return defineAsyncComponent({
    loader,
    onError(error, retry, fail, attempts) {
      if (tryRecoverDynamicImport(error)) return
      if (attempts <= 1) {
        retry()
        return
      }
      fail()
    }
  })
}

const TaskEditor = resilientAsyncComponent(() => import('../components/TaskEditor.vue'))
// 新建任务编辑器同样只在用户点击“新建任务”后需要，避免首屏预加载编辑器运行时。
const IssueComposer = resilientAsyncComponent(() => import('../components/IssueComposer.vue'))
const GanttChart = resilientAsyncComponent(() => import('../components/GanttChart.vue'))

const props = defineProps<{
  users: User[]
}>()

const store = useTaskStore()
const projectStore = useProjectStore()
const viewModeStore = useViewModeStore()
const overlayStore = useOverlayStore()
const issuePanelStore = useIssuePanelStore()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const listSubtaskExpanded = ref<Record<string, boolean>>({})
const openingTaskId = ref<string | null>(null)
const listRef = ref<InstanceType<typeof TaskListView> | null>(null)
const boardRef = ref<HTMLElement | null>(null)
let returnToTask: { id: string; scroll?: { top: number; left: number } } | null = null
const draggedTask = ref<Task | null>(null)
const dropColumn = ref<Status | null>(null)
interface BulkStatusSummary {
  status: Status
  total: number
  saved: number
  failed: number
}
const statusFeedback = ref<(TaskStatusUpdate & { summary?: BulkStatusSummary }) | null>(null)
const bulkStatusTaskIds = new Set<string>()
let feedbackTimer: ReturnType<typeof setTimeout> | null = null
const taskEditorRef = ref<
  ComponentPublicInstance & { flushPendingSave?: (requireSaved?: boolean) => Promise<void> }
 | null
>(null)

const DRAWER_OVERLAY_ID = 'task-editor-drawer'
const COMPOSER_OVERLAY_ID = 'issue-composer'

const global = computed(() => route.name === 'global-tasks')
const readOnly = computed(() => projectStore.isArchived(projectStore.activeProjectId))
const newPersonalTask = inject<(() => void) | undefined>('newPersonalTask', undefined)
const moving = ref<{ id: string; title: string; projectId: number } | null>(null)

async function beginMove() {
  const task = store.currentTask
  if (task?.projectId == null || readOnly.value) return
  try {
    await taskEditorRef.value?.flushPendingSave?.(true)
    if (task.id !== store.currentTask?.id) return
    moving.value = { id: task.id, title: store.currentTask.title, projectId: task.projectId }
  } catch {
    // 编辑器负责显示保存失败状态，不允许将未确认的修改带入移动事务。
  }
}

function previewMove(targetId: number) {
  return taskApi.previewMove(moving.value!.id, targetId)
}

function moveTask(targetId: number) {
  return store.moveTask(moving.value!.id, targetId)
}

function finishMove(result: TaskMoveResult) {
  moving.value = null
  const root = result.tasks[0]!
  void router.replace(buildTaskRoute(root.newTaskKey, root.projectId, projectStore.personalProject?.id))
}

const routeTaskId = computed(() => getRouteTaskId(route))
const isEditorOpen = computed(() => routeTaskId.value != null)
const editorMode = computed<'create' | 'edit'>(() => (routeTaskId.value ? 'edit' : 'create'))

const viewType = computed(() => viewModeStore.viewType)
const workspaceToday = ref(new Date())
watch(viewType, (layout, _, onCleanup) => {
  if (layout !== 'board' && layout !== 'gantt') return
  // 看板和甘特图按本地零点更新截止日期提示。
  let timer: ReturnType<typeof setTimeout>
  function refreshDay() {
    const now = new Date()
    workspaceToday.value = now
    const midnight = new Date(now).setHours(24, 0, 0, 0)
    timer = setTimeout(refreshDay, midnight - now.getTime())
  }
  refreshDay()
  onCleanup(() => clearTimeout(timer))
}, { immediate: true })

const taskGroups = computed(() =>
  buildTaskGroups(store.filteredTasks, viewModeStore.effectiveViewConfig, props.users, {
    searchActive: store.searchQuery.trim().length > 0,
    taskFiltersActive:
      global.value ||
      store.filterStatusList.length > 0 ||
      store.filterPriorityList.length > 0 ||
      store.filterAssigneeList.length > 0 ||
      store.labelFilterCount > 0
  })
)
const localizedTaskGroups = computed(() =>
  taskGroups.value.map((group) => {
    let label = group.label
    switch (viewModeStore.groupBy) {
      case 'status':
        label = getStatusLabel(group.key)
        break
      case 'priority':
        label = getPriorityLabel(group.key)
        break
      case 'assignee':
        if (group.key === 'unassigned') label = t('common.unassigned')
        break
      case 'project':
        if (group.tasks[0]?.projectKind === 'PERSONAL') label = t('sidebar.private')
        break
      case 'none':
        label = t({
          all: 'boardView.allIssues',
          active: 'boardView.active',
          backlog: 'boardView.backlog'
        }[viewModeStore.viewConfig.scope])
        break
      default:
        break
    }
    return { ...group, label }
  })
)
const flatTaskIds = computed(() =>
  [...new Set(taskGroups.value.flatMap((group) => {
    const rows = group.rows ?? group.tasks.map((t) => ({ task: t, depth: 0 }))
    const visible = filterVisibleTaskRows(rows, listSubtaskExpanded.value)
    return visible.map((r) => r.task.id)
  }))]
)
const adjacentTaskIds = computed(() =>
  getAdjacentTaskIds(flatTaskIds.value, store.currentTaskId)
)

const feedbackTaskInView = computed(() => {
  const taskId = statusFeedback.value?.task.id
  return taskGroups.value.some((group) => group.rows != null
    ? group.rows.some((row) => row.task.id === taskId)
    : group.tasks.some((task) => task.id === taskId))
})
const statusFeedbackMessage = computed(() => {
  const feedback = statusFeedback.value
  if (!feedback) return ''
  if (feedback.summary) {
    const summary = feedback.summary
    if (feedback.outcome === 'saving') return t('taskList.bulkStatusSaving', { n: summary.total })
    return t(summary.failed > 0 ? 'taskList.bulkStatusPartialFailure' : 'taskList.bulkStatusSaved', {
      saved: summary.saved,
      failed: summary.failed,
      status: getStatusLabel(summary.status)
    })
  }
  const key = displayTaskKey(feedback.task.id, feedback.task.projectKind === 'PERSONAL')
  if (feedback.outcome === 'saving') return t('taskList.statusSaving', { key })
  if (feedback.outcome === 'failed') return t('taskList.statusSaveFailed', { key })
  return t(feedbackTaskInView.value ? 'taskList.statusSaved' : 'taskList.statusSavedOutsideView', {
    key,
    status: getStatusLabel(feedback.task.status)
  })
})

function dismissStatusFeedback() {
  statusFeedback.value = null
  if (feedbackTimer != null) clearTimeout(feedbackTimer)
  feedbackTimer = null
}

watch(() => route.fullPath, () => { moving.value = null })
watch([() => projectStore.activeProjectId, () => store.globalScope, () => store.globalProjectIds], dismissStatusFeedback)
watch(() => store.lastStatusUpdate, (update) => {
  if (!update) return
  if (global.value ? !store.tasks.some(row => row.id === update.task.id) : update.task.projectId !== projectStore.activeProjectId) return
  if (bulkStatusTaskIds.has(update.task.id)) return
  statusFeedback.value = update
})

async function changeBulkStatus(taskIds: string[], status: Status) {
  const context = route.fullPath
  const tasks = store.tasks.filter(task => taskIds.includes(task.id))
  const first = tasks[0]
  if (!first) return
  tasks.forEach(task => bulkStatusTaskIds.add(task.id))
  const summary: BulkStatusSummary = { status, total: tasks.length, saved: 0, failed: 0 }
  statusFeedback.value = { task: first, outcome: 'saving', summary }
  const results = await Promise.allSettled(tasks.map(task => store.transitionTask(task.id, status)))
  // 保存 lane 在回写确认状态后发布逐项结果；汇总在同轮更新结束后替代它们。
  await nextTick()
  tasks.forEach(task => bulkStatusTaskIds.delete(task.id))
  if (route.fullPath !== context) return
  const failedTasks: Task[] = []
  const savedTasks: Task[] = []
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') savedTasks.push(result.value)
    else failedTasks.push(tasks[index]!)
  })
  summary.saved = savedTasks.length
  summary.failed = failedTasks.length
  // 失败项留在用户的操作位置，成功项遵守当前排序与筛选。
  const ordered = [...failedTasks, ...savedTasks]
  statusFeedback.value = {
    task: ordered[0]!, outcome: summary.failed > 0 ? 'failed' : 'saved', summary
  }
}
watch([statusFeedback, isEditorOpen, viewType], async ([feedback, editorOpen, layout]) => {
  if (feedbackTimer != null) clearTimeout(feedbackTimer)
  feedbackTimer = null
  if (!feedback || editorOpen || feedback.outcome === 'saving') return
  await nextTick()
  if (feedback !== statusFeedback.value || isEditorOpen.value) return
  if (layout === 'list' && feedbackTaskInView.value) {
    issuePanelStore.setSelectedTask(feedback.task.id)
    await listRef.value?.locateTask(feedback.task.id)
  } else if (layout === 'list' && issuePanelStore.selectedTaskId) {
    await listRef.value?.locateTask(issuePanelStore.selectedTaskId)
  }
  // 离开筛选结果的操作反馈保留到用户关闭，避免空列表时丢失去向。
  if (feedback.outcome === 'saved' && feedbackTaskInView.value) {
    feedbackTimer = setTimeout(dismissStatusFeedback, 6000)
  }
}, { flush: 'post' })

const emptyFilterHint = computed(() => {
  const hasSearch = store.searchQuery.trim().length > 0
  const hasIssueFilters =
    store.filterStatusList.length > 0 ||
    store.filterPriorityList.length > 0 ||
    store.filterAssigneeList.length > 0 ||
    store.labelFilterCount > 0
  if (hasSearch && hasIssueFilters) return t('boardView.noTasksMatchSearchAndFilters')
  if (hasSearch) return t('boardView.noTasksMatchSearchOnly')
  if (!hasIssueFilters) return t('boardView.noTasksMatchFilters')
  return t('boardView.noTasksMatchIssueFiltersOnly')
})

function openCreateEditor(defaultStatus?: Status, parent?: Task) {
  if (!parent && global.value) return newPersonalTask?.()
  const projectId = parent ? parent.projectId : projectStore.activeProjectId
  if (projectId == null || readOnly.value || (parent && parent.numericId == null)) return
  issuePanelStore.openComposer({ status: defaultStatus, projectId, parentNumericId: parent?.numericId })
}

function taskLocation(taskId: string, projectId?: number) {
  const path = buildTaskRoute(taskId, projectId, projectStore.personalProject?.id)
  if (global.value || route.query.from === 'tasks') return { path, query: { ...route.query, from: 'tasks' } }
  return { path }
}

function findWorkspaceSourceLabel(taskId: string) {
  return resolveWorkspaceSourceLabel(taskId, localizedTaskGroups.value)
}

async function openEditEditor(task: { id: string }, sourceLabel?: string | null) {
  if (openingTaskId.value != null) return
  if (!isEditorOpen.value) {
    const board = boardRef.value
    const column = board?.querySelector(`.task-card[data-task-id="${CSS.escape(task.id)}"]`)?.closest('.column-list')
    returnToTask = {
      id: task.id,
      scroll: listRef.value?.getScrollOffset() ?? (board && column
        ? { top: column.scrollTop, left: board.scrollLeft }
        : undefined)
    }
  }
  openingTaskId.value = task.id
  issuePanelStore.setSelectedTask(task.id)
  issuePanelStore.workspaceSourceLabel = sourceLabel ?? findWorkspaceSourceLabel(task.id)
  try {
    const detailTask = store.tasks.find((candidate) => candidate.id === task.id)
      ?? await store.fetchTaskByKey(task.id)
    store.currentTaskId = task.id
    await router.push(taskLocation(task.id, detailTask.projectId))
    // 先挂载任务主体，详情附属数据在后台预取；编辑器自身也会按任务上下文加载它们。
    void preloadTaskDetail(detailTask, store.fetchSubIssues).catch((error) => {
      console.error(`Failed to preload task detail ${task.id}:`, error)
    })
  } catch (error) {
    console.error(`Failed to open task detail ${task.id}:`, error)
  } finally {
    openingTaskId.value = null
  }
}

async function closeEditor() {
  try {
    await taskEditorRef.value?.flushPendingSave?.()
  } catch {
    overlayStore.push(DRAWER_OVERLAY_ID, closeEditor)
    return
  }
  issuePanelStore.closeWorkspace()
  if (route.query.from === 'tasks') {
    const { scope, projectIds } = route.query
    await router.push({ path: '/tasks', query: { scope, projectIds } })
    return
  }
  if (projectStore.activeProjectId != null) router.push(projectStore.spacePath(projectStore.activeProjectId) + '/tasks')
}

function closeComposer() {
  issuePanelStore.closeComposer()
}

function handleCreated(taskId: string) {
  const projectId = issuePanelStore.composerDefaults.projectId
  void store.fetchTasks()
  issuePanelStore.openWorkspace(taskId)
  void router.push(taskLocation(taskId, projectId))
}

function createStatusDefault(groupKey: string): Status | undefined {
  return viewModeStore.groupBy === 'status' ? groupKey as Status : undefined
}

function startStatusDrag(event: DragEvent, task: Task) {
  if (readOnly.value || viewModeStore.groupBy !== 'status' || !event.dataTransfer) return
  draggedTask.value = task
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', task.id)
}

function endStatusDrag() {
  draggedTask.value = null
  dropColumn.value = null
}

function onColumnDragOver(event: DragEvent, key: string) {
  if (!draggedTask.value || draggedTask.value.status === key || viewModeStore.groupBy !== 'status') return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dropColumn.value = key as Status
}

function onColumnDragLeave(event: DragEvent, key: string) {
  const column = event.currentTarget as HTMLElement
  if (dropColumn.value === key && !(event.relatedTarget instanceof Node && column.contains(event.relatedTarget))) {
    dropColumn.value = null
  }
}

function onColumnDrop(event: DragEvent, key: string) {
  const task = draggedTask.value
  const target = dropColumn.value
  endStatusDrag()
  if (readOnly.value || !task || target !== key || target === task.status) return
  event.preventDefault()
  changeBoardStatus(task.id, target)
}

function changeBoardStatus(taskId: string, status: Status) {
  void store.transitionTask(taskId, status).catch(() => {
    // 保存结果由现有状态反馈区展示。
  })
}

function onWorkspaceKeydown(event: KeyboardEvent) {
  if (viewType.value !== 'list') return
  if (event.defaultPrevented) return
  const target = event.target
  if (target instanceof Element && target.closest('button, input, select, textarea, [role="slider"], [contenteditable="true"]')) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    issuePanelStore.moveSelection(flatTaskIds.value, 1)
    const taskId = issuePanelStore.selectedTaskId
    if (taskId) void listRef.value?.locateTask(taskId)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    issuePanelStore.moveSelection(flatTaskIds.value, -1)
    const taskId = issuePanelStore.selectedTaskId
    if (taskId) void listRef.value?.locateTask(taskId)
    return
  }
  if (event.key === 'Enter' && issuePanelStore.selectedTaskId) {
    event.preventDefault()
    openEditEditor({ id: issuePanelStore.selectedTaskId })
  }
}

async function navigateWorkspace(taskId: string) {
  try {
    await taskEditorRef.value?.flushPendingSave?.()
  } catch {
    return
  }
  openEditEditor({ id: taskId })
}

watch(
  isEditorOpen,
  async (open) => {
    if (open) {
      overlayStore.push(DRAWER_OVERLAY_ID, closeEditor)
    } else {
      overlayStore.remove(DRAWER_OVERLAY_ID)
      const entry = returnToTask
      returnToTask = null
      if (!entry) return
      issuePanelStore.setSelectedTask(entry.id)
      await nextTick()
      if (listRef.value) {
        await listRef.value.locateTask(entry.id, true, entry.scroll)
      } else if (boardRef.value) {
        const board = boardRef.value
        const card = board.querySelector<HTMLElement>(`.task-card[data-task-id="${CSS.escape(entry.id)}"]`)
        if (entry.scroll) {
          board.scrollLeft = entry.scroll.left
          const column = card?.closest('.column-list')
          if (column) column.scrollTop = entry.scroll.top
        }
        card?.focus({ preventScroll: true })
      }
    }
  },
  { immediate: true }
)
watch(
  () => issuePanelStore.isComposerOpen,
  (open) => {
    if (open) {
      overlayStore.push(COMPOSER_OVERLAY_ID, closeComposer)
    } else {
      overlayStore.remove(COMPOSER_OVERLAY_ID)
    }
  },
  { immediate: true }
)
watch(
  flatTaskIds,
  (taskIds, previousTaskIds) => {
    const selected = issuePanelStore.selectedTaskId
    const update = store.lastStatusUpdate
    const selectedStatusChanged = update?.task.id === selected &&
      update?.task.projectId === projectStore.activeProjectId
    if (selected && selectedStatusChanged && previousTaskIds && !taskIds.includes(selected)) {
      const index = previousTaskIds.indexOf(selected)
      if (index >= 0) {
        issuePanelStore.setSelectedTask(taskIds[Math.min(index, taskIds.length - 1)] ?? null)
        return
      }
    }
    issuePanelStore.syncSelection(taskIds)
  },
  { immediate: true }
)

function clearFilters() {
  store.searchQuery = ''
  store.clearIssueFilters()
  if (global.value && store.globalProjectIds.length) {
    void router.push({ path: '/tasks', query: store.globalScope === 'all' ? { scope: 'all' } : {} })
  }
  viewModeStore.setScope('all')
}

onUnmounted(() => {
  dismissStatusFeedback()
  overlayStore.remove(DRAWER_OVERLAY_ID)
  overlayStore.remove(COMPOSER_OVERLAY_ID)
})
</script>

<template>
  <main
    class="board-content"
    :class="{ 'board-content--list': viewType === 'list', 'board-content--inline-editor': isEditorOpen }"
  >
    <div v-if="!isEditorOpen && store.error" class="error-state">
      <p>{{ store.error }}</p>
      <button class="btn-retry" @click="store.fetchTasks()">{{ t('common.retry') }}</button>
    </div>

    <!-- 详情路由优先于 loading/empty：刷新或切项目时任务列表短暂清空，不应把已打开详情盖掉 -->
    <div v-else-if="isEditorOpen" class="workspace-inline-editor">
      <div v-if="editorMode === 'edit' && !store.currentTask" class="loading-state">
        <p>{{ t('boardView.loadingTasks') }}</p>
      </div>
      <TaskEditor
        v-else
        ref="taskEditorRef"
        variant="inline"
        :mode="editorMode"
        :task="store.currentTask"
        :previous-task-id="adjacentTaskIds.previousTaskId"
        :next-task-id="adjacentTaskIds.nextTaskId"
        :position="adjacentTaskIds.position"
        :total="adjacentTaskIds.total"
        @close="closeEditor"
        @navigate="navigateWorkspace"
        @move="beginMove"
      />
    </div>

    <div v-else-if="store.isLoading && store.tasks.length === 0" class="loading-state">
      <p>{{ t('boardView.loadingTasks') }}</p>
    </div>

    <div v-else-if="store.isEmpty" class="empty-state">
      <p>{{ t('boardView.noTasks') }}</p>
      <button v-if="!readOnly" class="btn-create" :disabled="global && !projectStore.personalProject" @click="() => openCreateEditor()">{{ t('boardView.createFirstTask') }}</button>
    </div>
    <div v-else-if="store.isFilterEmpty || (viewType === 'list' && !taskGroups.some(group => group.tasks.length > 0))" class="empty-state">
      <p>{{ emptyFilterHint }}</p>
      <button type="button" class="btn-text" @click="clearFilters">
        {{ t('boardView.clearFilters') }}
      </button>
    </div>
    <div v-else class="workspace-shell" :class="{ 'workspace-shell--list': viewType === 'list', 'workspace-shell--board': viewType === 'board' }">
      <section class="workspace-primary" tabindex="0" @keydown="onWorkspaceKeydown">
        <div v-if="viewType === 'board'" ref="boardRef" class="board-columns">
          <div
            v-for="(group, idx) in localizedTaskGroups"
            :key="group.key"
            class="column"
            :class="{ 'column-first': idx === 0, 'column--drop-target': dropColumn === group.key }"
            @dragover="onColumnDragOver($event, group.key)"
            @dragleave="onColumnDragLeave($event, group.key)"
            @drop="onColumnDrop($event, group.key)"
          >
            <div class="column-header">
              <h3>
                <TaskStatusIcon v-if="viewModeStore.groupBy === 'status'" :status="group.key as Status" :size="14" />
                <span class="column-title">{{ group.label }}</span>
                <span class="column-count">{{ group.tasks.length }}</span>
              </h3>
              <button
                type="button"
                v-if="!readOnly"
                :disabled="global && !projectStore.personalProject"
                class="column-add-btn"
                :title="t('boardView.addIssue')"
                :aria-label="t('boardView.addIssueToColumn')"
                @click.stop="() => openCreateEditor(createStatusDefault(group.key))"
              >
                +
              </button>
            </div>
            <div class="column-list">
              <div v-if="group.tasks.length === 0" class="column-empty">{{ t('boardView.emptyColumn') }}</div>
              <TaskCardPreview
                v-for="task in group.tasks"
                :key="task.id"
                :task="task"
                :today="workspaceToday"
              >
                <TaskCard
                  :personal="task.projectKind === 'PERSONAL'"
                  :read-only="readOnly"
                  :show-project="global"
                  :task="task"
                  :today="workspaceToday"
                  :visible-properties="viewModeStore.visibleProperties"
                  :selected="issuePanelStore.selectedTaskId === task.id"
                  :opening="openingTaskId === task.id"
                  :draggable="!readOnly && viewModeStore.groupBy === 'status'"
                  @dragstart="startStatusDrag($event, task)"
                  @dragend="endStatusDrag"
                  @click="openEditEditor"
                  @transition="changeBoardStatus"
                />
              </TaskCardPreview>
            </div>
          </div>
        </div>
        <div v-else-if="viewType === 'list'" class="list-wrap">
          <TaskListView
            ref="listRef"
            v-model:subtask-expanded="listSubtaskExpanded"
            :project-id="projectStore.activeProjectId"
            :groups="localizedTaskGroups"
            :grouped="viewModeStore.groupBy !== 'none'"
            :global="global"
            :expand-groups-on-entry="global || viewModeStore.viewConfig.scope === 'active'"
            :visible-properties="viewModeStore.visibleProperties"
            :selected-task-id="issuePanelStore.selectedTaskId"
            :opening-task-id="openingTaskId"
            @row-click="openEditEditor"
            @create-in-status="openCreateEditor"
            @add-sub-issue="(task) => openCreateEditor(undefined, task)"
            @bulk-status-change="changeBulkStatus"
          />
        </div>
        <div v-else-if="viewType === 'gantt'" class="gantt-wrap">
          <GanttChart :today="workspaceToday" :global="global" :read-only="readOnly" @open="openEditEditor" />
        </div>
      </section>
    </div>
    <div
      v-if="statusFeedback && !isEditorOpen && viewType !== 'gantt'"
      class="status-feedback"
      :class="{ 'status-feedback--error': statusFeedback.outcome === 'failed' }"
      :role="statusFeedback.outcome === 'failed' ? 'alert' : 'status'"
      :aria-busy="statusFeedback.outcome === 'saving'"
    >
      <span>{{ statusFeedbackMessage }}</span>
      <button type="button" @click="openEditEditor(statusFeedback.task)">{{ t('taskList.openTask') }}</button>
      <button type="button" :aria-label="t('common.close')" @click="dismissStatusFeedback"><X :size="14" /></button>
    </div>
  </main>

  <MoveProjectDialog
    v-if="moving"
    kind="task"
    :title="moving.title"
    :source-project-id="moving.projectId"
    :preview="previewMove"
    :move="moveTask"
    @close="moving = null"
    @moved="finishMove"
  />
  <IssueComposer
    v-if="!readOnly && issuePanelStore.isComposerOpen && issuePanelStore.composerDefaults.projectId != null"
    :project-id="issuePanelStore.composerDefaults.projectId"
    :open="issuePanelStore.isComposerOpen"
    :default-status="issuePanelStore.composerDefaults.status"
    :parent-numeric-id="issuePanelStore.composerDefaults.parentNumericId"
    @close="closeComposer"
    @created="handleCreated"
  />
</template>

<style scoped>
.status-feedback {
  --feedback-inset: 12px;
  position: absolute;
  inset-inline: var(--feedback-inset);
  bottom: var(--feedback-inset);
  z-index: 5;
  display: flex;
  align-items: center;
  gap: var(--feedback-inset);
  width: fit-content;
  max-width: calc(100% - var(--feedback-inset) * 2);
  margin-inline: auto;
  padding: 10px var(--feedback-inset);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg-base);
  color: var(--color-text-primary);
  box-shadow: var(--shadow-popover);
  font-size: var(--font-size-caption);
}
.status-feedback span { min-width: 0; overflow-wrap: anywhere; }
.status-feedback--error { color: var(--color-danger); }
.status-feedback button {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  padding: var(--control-padding-y);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  cursor: pointer;
}
.status-feedback button:hover { background: var(--color-bg-hover); }
.status-feedback button:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
.board-content {
  flex: 1;
  min-height: 0;
  padding: 6px 18px 18px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  position: relative;
}
.board-content--list {
  padding: 6px 18px 18px;
}
/* 内联任务编辑器：避免多层 overflow:hidden 裁切 BlockNote 块侧栏，且由 TaskEditor 自身掌控外边距避免双重留白 */
.board-content--inline-editor {
  padding: 0;
  overflow: visible;
}
.workspace-shell {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-tray);
  background: var(--color-bg-tray);
}
.workspace-shell--list,
.workspace-shell--board {
  border: none;
  border-radius: 0;
  background: transparent;
}
.workspace-inline-editor {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow-x: hidden;
  overflow-y: auto;
  background: var(--color-bg-base);
}
.workspace-primary {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.list-wrap {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--color-bg-tray);
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-tray);
}
.gantt-wrap {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--color-bg-elevated);
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-tray);
  box-shadow: var(--shadow-card);
}
/* 紧凑工作区给三列留出完整宽度，更多列沿用横向滚动。 */
.board-columns {
  container-type: inline-size;
  --board-column-gap: 16px;
  display: flex;
  gap: var(--board-column-gap);
  height: 100%;
  padding: 2px 0 4px;
  overflow-x: auto;
  overflow-y: hidden;
  background: transparent;
  scrollbar-width: thin;
}
.column {
  --board-column-width: clamp(260px, calc((100cqw - var(--board-column-gap) * 2) / 3), 312px);
  flex: 0 0 var(--board-column-width);
  width: var(--board-column-width);
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-tray);
  background: var(--color-bg-tray);
  padding: 4px 2px;
}
.column-first {
  border-color: var(--color-border-specular);
}
.column--drop-target {
  background: var(--color-accent-muted);
  box-shadow: inset 0 0 0 1.5px var(--color-accent-muted-border);
  border-radius: var(--radius-tray);
}
.column-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 12px 2px 14px;
  border-bottom: none;
  margin: 0 4px 0;
}
.column-header h3 {
  margin: 0;
  min-width: 0;
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-primary);
  display: flex;
  align-items: center;
  gap: 8px;
}
.column-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.column-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: var(--radius-xs);
  background: var(--color-bg-chip);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-secondary);
  font-variant-numeric: tabular-nums;
}
.column-add-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  font-size: var(--font-size-subhead);
  line-height: 1;
  color: var(--color-text-muted);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}
.column-add-btn:hover {
  color: var(--color-text-primary);
  background: var(--color-bg-active);
}
.column-empty {
  padding: 16px 0;
  text-align: center;
  font-size: var(--font-size-xs);
  color: var(--color-text-muted);
}
.column-list {
  flex: 1;
  min-height: 0;
  padding: 10px 8px 16px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
  transition: scrollbar-color var(--transition-fast);
  -webkit-mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 12px,
    #000 calc(100% - 16px),
    transparent 100%
  );
  mask-image: linear-gradient(
    to bottom,
    transparent 0,
    #000 12px,
    #000 calc(100% - 16px),
    transparent 100%
  );
}
.column:hover .column-list {
  scrollbar-color: var(--color-border-subtle) transparent;
}
.column-list::-webkit-scrollbar {
  width: 6px;
}
.column-list::-webkit-scrollbar-track {
  background: transparent;
}
.column-list::-webkit-scrollbar-thumb {
  border-radius: var(--radius-xs);
  background: transparent;
  transition: background var(--transition-fast);
}
.column:hover .column-list::-webkit-scrollbar-thumb {
  background: var(--color-border-subtle);
}
.column:hover .column-list::-webkit-scrollbar-thumb:hover {
  background: var(--color-text-muted);
}
.empty-state,
.error-state,
.loading-state {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--color-text-secondary);
  gap: 16px;
}
.btn-text {
  color: var(--color-accent);
}
.btn-text:hover {
  text-decoration: underline;
}
.btn-retry {
  border: 1px solid var(--color-border-subtle);
  padding: var(--control-padding-y) var(--control-padding-x);
  border-radius: var(--radius-sm);
}
.btn-retry:hover {
  background: var(--color-bg-hover);
}
.btn-create {
  background: var(--color-accent);
  color: var(--color-text-on-accent);
  padding: 4px 10px;
  min-height: 26px;
  border-radius: var(--radius-sm);
  font-size: var(--font-size-caption);
  font-weight: var(--font-weight-semibold);
  transition: background var(--transition-fast);
}
.btn-create:hover {
  background: var(--color-accent-hover);
}
@media (max-width: 1100px) {
  .board-content {
    padding: 12px 16px;
  }
  .workspace-shell {
    flex-direction: column;
  }
}
</style>
