<script setup lang="ts">
import { inject, onMounted, onUnmounted, computed, watch, ref, defineAsyncComponent, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useTaskStore } from '../store/taskStore'
import { useProjectStore } from '../store/projectStore'
import { useViewModeStore } from '../store/viewModeStore'
import { useIssuePanelStore } from '../store/issuePanelStore'
import TaskStatusNavigation from '../components/TaskStatusNavigation.vue'
import { useAssigneeStore } from '../store/assigneeStore'
import type { TaskScope } from '../utils/taskScope'
import AddIssueFilterMenu from '../components/issue-filters/AddIssueFilterMenu.vue'
import CustomSelect from '../components/ui/CustomSelect.vue'
import type { CustomSelectOption } from '../components/ui/CustomSelect.vue'
import { projectApi } from '../services/api/project'
import type { Task, User } from '../types/domain'
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  BarChart3,
  Circle,
  Filter,
  X,
  Plus,
  SlidersHorizontal,
  Tag,
  Type as TypeIcon,
  User as UserIcon
} from 'lucide-vue-next'
import { getPriorityLabel, getStatusLabel } from '../utils/enumLabels'
import type { GroupBy, OrderBy, ViewType, VisibleProperty } from '../utils/viewPreference'
import {
  readProjectBoard,
  writeProjectBoard,
  type ProjectBoardSnapshot
} from '../utils/projectBoardPreferences'
import { buildTaskRoute, getRouteProjectId, getRouteTaskId } from '../utils/taskRoute'
import { tryRecoverDynamicImport } from '../utils/dynamicImportRecovery'
import { preloadTaskDetail } from '../utils/taskDetailPreload'

// 路由外壳加载后立即预取任务内容分片，让首屏接口请求与 JS 分片下载并行。
const boardViewContentModule = import('./BoardViewContent.vue')
const BoardViewContent = defineAsyncComponent({
  loader: () => boardViewContentModule,
  onError(error, retry, fail, attempts) {
    if (tryRecoverDynamicImport(error)) return
    if (attempts <= 1) {
      retry()
      return
    }
    fail()
  }
})

const store = useTaskStore()
const projectStore = useProjectStore()
const viewModeStore = useViewModeStore()
const issuePanelStore = useIssuePanelStore()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const users = ref<User[]>([])
const assigneeStore = useAssigneeStore()
const global = computed(() => route.name === 'global-tasks')
const readOnly = computed(() => projectStore.isArchived(projectStore.activeProjectId))
const newPersonalTask = inject<(() => void) | undefined>('newPersonalTask', undefined)
const workspaceScopes = ['mine', 'all'] as const
const projectOptions = computed(() => projectStore.activeProjects.map(p => ({
  id: p.id, name: p.kind === 'PERSONAL' ? t('sidebar.private') : p.name
})))
const selectedProjects = computed(() => global.value ? store.globalProjectIds : [])
const projectNames = computed(() => projectOptions.value
  .filter(p => selectedProjects.value.includes(p.id)).map(p => p.name).join(', '))
const assignees = computed(() => {
  if (global.value) return [...new Map(store.tasks.flatMap(task => task.assignees.map(a => [a.key, a] as const))).values()]
  const id = projectStore.activeProjectId
  return id == null ? [] : assigneeStore.optionsByProject[id] ?? []
})

function changeWorkspace(scope: 'mine' | 'all', projectIds: number[]) {
  void router.push({
    path: '/tasks',
    query: {
      ...(scope === 'all' ? { scope } : {}),
      ...(projectIds.length ? { projectIds: projectIds.join(',') } : {})
    }
  })
}

function setProjectFilter(ids: number[]) {
  changeWorkspace(store.globalScope, ids)
}

function clearLabelFilters() {
  store.filterLabelIds = []
  store.filterLabelNames = []
}
const filterPopoverOpen = ref(false)
const displayPopoverOpen = ref(false)
const filterTriggerRef = ref<HTMLElement | null>(null)
const displayTriggerRef = ref<HTMLElement | null>(null)
const filterPopoverRef = ref<HTMLElement | null>(null)
const addIssueFilterMenuRef = ref<InstanceType<typeof AddIssueFilterMenu> | null>(null)
const displayPopoverRef = ref<HTMLElement | null>(null)
const deepLinkResolveSeq = ref(0)
const detailUnavailable = ref(false)

// 命令栏在任务详情（右侧抽屉）打开时隐藏
const routeTaskId = computed(() => getRouteTaskId(route))
const routeProjectId = computed(() => getRouteProjectId(route))
const isEditorOpen = computed(() => routeTaskId.value != null)

const applyingBoardPrefs = ref(false)
let boardProjectId: number | null = null
let boardPrefsSaveTimer: ReturnType<typeof setTimeout> | null = null

function buildBoardSnapshot(): ProjectBoardSnapshot {
  const vc = viewModeStore.viewConfig
  return {
    filters: {
      searchQuery: store.searchQuery,
      filterStatusList: [...store.filterStatusList],
      filterPriorityList: [...store.filterPriorityList],
      filterAssigneeList: [...store.filterAssigneeList],
      filterLabelIds: [...store.filterLabelIds]
    },
    view: {
      ...vc,
      visibleProperties: [...vc.visibleProperties]
    }
  }
}

function applyBoardSnapshot(snap: ProjectBoardSnapshot) {
  applyingBoardPrefs.value = true
  try {
    store.searchQuery = snap.filters.searchQuery
    store.filterStatusList = [...snap.filters.filterStatusList]
    store.filterPriorityList = [...snap.filters.filterPriorityList]
    store.filterAssigneeList = [...snap.filters.filterAssigneeList]
    store.filterLabelIds = [...snap.filters.filterLabelIds]
    // 看板/列表/甘特模式为全局偏好：切换项目或重新登录时沿用上次选择，不被项目快照覆盖
    viewModeStore.hydrateViewConfig({ ...snap.view, layout: viewModeStore.viewConfig.layout })
  } finally {
    applyingBoardPrefs.value = false
  }
}

function resetBoardFiltersForProject() {
  applyingBoardPrefs.value = true
  try {
    store.searchQuery = ''
    store.clearIssueFilters()
  } finally {
    applyingBoardPrefs.value = false
  }
}

function flushSaveProjectBoard(projectId: number | null | undefined) {
  if (projectId == null) return
  writeProjectBoard(projectId, buildBoardSnapshot())
}

function scheduleSaveBoardPrefs() {
  const pid = projectStore.activeProjectId
  if (pid == null || applyingBoardPrefs.value) return
  if (boardPrefsSaveTimer != null) clearTimeout(boardPrefsSaveTimer)
  boardPrefsSaveTimer = setTimeout(() => {
    boardPrefsSaveTimer = null
    flushSaveProjectBoard(pid)
  }, 280)
}

const activeFilterCount = computed(() => {
  let n = 0
  if (store.searchQuery.trim().length > 0) n++
  if (store.filterStatusList.length > 0) n++
  if (store.filterPriorityList.length > 0) n++
  if (store.filterAssigneeList.length > 0) n++
  if (store.labelFilterCount > 0) n++
  if (selectedProjects.value.length) n++
  return n
})

// 看板按状态分组时，列头已经展示状态与数量，不再重复显示状态导航。
const showStatusNavigation = computed(
  () => !(viewModeStore.viewType === 'board' && viewModeStore.groupBy === 'status')
)
const hasActiveFilters = computed(() => activeFilterCount.value > 0)

const LABEL_COLORS = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899'
]
function labelColor(id: number): string {
  return LABEL_COLORS[id % LABEL_COLORS.length] ?? '#6366f1'
}

function clearAllFilters() {
  store.clearIssueFilters()
  if (selectedProjects.value.length) setProjectFilter([])
}

const statusFilterLabel = computed(() => {
  const list = store.filterStatusList
  if (list.length === 1 && list[0]) return getStatusLabel(list[0])
  return `${list.length} ${t('boardView.statusCount')}`
})

const priorityFilterLabel = computed(() => {
  const list = store.filterPriorityList
  if (list.length === 1 && list[0]) return getPriorityLabel(list[0])
  return `${list.length} ${t('boardView.priorityCount')}`
})

const assigneeFilterLabel = computed(() => {
  const list = store.filterAssigneeList
  if (list.length === 1) {
    const item = list[0]
    if (item === 'unassigned') return t('common.unassigned')
    const assignee = assignees.value.find((option) => option.key === item)
    return assignee ? assignee.name : ''
  }
  return `${list.length} ${t('boardView.assigneeCount')}`
})

function clearAssigneeFilter() {
  store.filterAssigneeList = []
}

const filterButtonAria = computed(() =>
  activeFilterCount.value > 0
    ? t('boardView.filterButtonAriaActive', { n: activeFilterCount.value })
    : t('common.filter')
)

function onFilterPanelKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  e.preventDefault()
  if (addIssueFilterMenuRef.value?.closeSubmenu()) return
  closeFilterPopover()
  nextTick(() => filterTriggerRef.value?.querySelector<HTMLButtonElement>('button')?.focus())
}

function onDisplayPanelKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  e.preventDefault()
  closeDisplayPopover()
  nextTick(() => displayTriggerRef.value?.querySelector<HTMLButtonElement>('button')?.focus())
}

const groupBy = computed({
  get: () => viewModeStore.groupBy,
  set: (value) => viewModeStore.setGroupBy(value as GroupBy)
})
const orderBy = computed({
  get: () => viewModeStore.viewConfig.orderBy,
  set: (value) => viewModeStore.setOrderBy(value as OrderBy)
})
const showEmptyGroups = computed({
  get: () => viewModeStore.viewConfig.showEmptyGroups,
  set: (value) => viewModeStore.setShowEmptyGroups(value)
})

const groupingOptions = computed<CustomSelectOption[]>(() => [
  { value: 'none', label: t('common.none') },
  { value: 'status', label: t('common.status') },
  { value: 'priority', label: t('common.priority') },
  { value: 'assignee', label: t('common.assignee') },
  { value: 'project', label: t('common.project') }
])
const orderOptions = computed<CustomSelectOption[]>(() => [
  { value: 'updatedAt', label: t('common.updated') },
  { value: 'createdAt', label: t('common.created') },
  { value: 'priority', label: t('common.priority') },
  { value: 'dueDate', label: t('common.dueDate') },
  { value: 'title', label: t('common.title') }
])
const visiblePropertyOptions = computed<Array<{ value: VisibleProperty; label: string }>>(() => [
  { value: 'id', label: t('boardView.id') },
  ...(viewModeStore.viewType === 'list' ? [] : [{ value: 'status' as const, label: t('common.status') }]),
  { value: 'priority', label: t('common.priority') },
  { value: 'assignee', label: t('common.assignee') },
  { value: 'project', label: t('common.project') },
  { value: 'labels', label: t('common.labels') },
  { value: 'dueDate', label: t('common.dueDate') },
  { value: 'plannedStart', label: t('boardView.plannedStart') },
  { value: 'progress', label: t('boardView.progress') },
  { value: 'updatedAt', label: t('common.updated') }
])

async function ensureTaskProjectResolved(taskId: string, projectIdHint: number | null): Promise<Task | null> {
  const seq = ++deepLinkResolveSeq.value
  try {
    if (projectIdHint != null && projectStore.activeProjectId !== projectIdHint) {
      projectStore.setActiveProject(projectIdHint)
    }

    const task = await store.fetchTaskByKey(taskId)
    if (deepLinkResolveSeq.value !== seq || routeTaskId.value !== taskId) return null
    if (task.projectId == null) {
      console.error(`Task ${taskId} has no projectId`)
      return null
    }
    if (projectStore.activeProjectId !== task.projectId) {
      projectStore.setActiveProject(task.projectId)
    }

    if (deepLinkResolveSeq.value !== seq || routeTaskId.value !== taskId) return null
    const canonicalPath = buildTaskRoute(taskId, task.projectId, projectStore.personalProject?.id)
    if (route.path !== canonicalPath) {
      await router.replace({ path: canonicalPath, query: route.query })
    }
    return task
  } catch (e) {
    console.error(`Failed to resolve deep-link task ${taskId}:`, e)
    return null
  }
}

// Deep link: 任务详情由 taskKey 单点加载，项目上下文由任务本身确定，避免跨项目兜底扫描
watch(
  () => [routeTaskId.value, routeProjectId.value] as const,
  async ([taskId, projectId]) => {
    detailUnavailable.value = false
    const attempt = deepLinkResolveSeq.value + 1
    if (taskId) {
      // 路由切换时先撤下旧详情，按真实任务重新鉴权，避免借用另一空间的缓存。
      if (store.currentTaskId !== taskId) store.currentTaskId = null
      const task = await ensureTaskProjectResolved(taskId, projectId)
      if (routeTaskId.value !== taskId || attempt !== deepLinkResolveSeq.value) return
      if (task == null) {
        detailUnavailable.value = true
        store.currentTaskId = null
        return
      }
      detailUnavailable.value = false

      // 任务主体只依赖单任务接口；评论、附件、活动和子任务属于详情附属数据，
      // 不能让其中任一请求阻塞编辑器挂载，否则深链页面会长期停留在空白加载态。
      store.currentTaskId = taskId
      issuePanelStore.openWorkspace(taskId)
      void preloadTaskDetail(task, store.fetchSubIssues).catch((e) => {
        console.error(`Failed to preload task detail ${taskId}:`, e)
      })
    } else {
      deepLinkResolveSeq.value += 1
      store.currentTaskId = null
      issuePanelStore.closeWorkspace()
    }
  },
  { immediate: true }
)

async function loadProjectMembers(projectId: number | null) {
  if (projectId == null) {
    users.value = []
    return
  }
  try {
    const list = await projectApi.listMembers(projectId)
    if (projectStore.activeProjectId === projectId) users.value = list
  } catch (e) {
    if (projectStore.activeProjectId !== projectId) return
    console.error('Failed to load project members:', e)
    users.value = []
  }
}

async function loadProjectAssignees(projectId: number | null) {
  if (projectId == null) return
  try {
    await assigneeStore.fetchProjectAssignees(projectId)
  } catch (error) {
    console.error('Failed to load project assignees:', error)
  }
}

// 全局仅依据 URL 和当前身份查询。项目筛选不改变写入目标。
watch(
  [global, () => projectStore.activeProjectId, () => route.query.scope, () => route.query.projectIds,
    () => global.value ? JSON.stringify([projectStore.loaded, projectStore.activeProjects.map(p => [p.id, p.name])]) : ''],
  ([aggregate, id]) => {
    if (aggregate) {
      const ids = route.query.projectIds == null ? [] : String(route.query.projectIds).split(',').map(Number)
      store.setGlobalView(route.query.scope === 'all' ? 'all' : 'mine', ids)
    }
    if (aggregate || id != null) void store.fetchTasks()
  },
  { immediate: true }
)
watch(
  () => projectStore.activeProjectId,
  id => {
    void loadProjectMembers(id)
    void loadProjectAssignees(id)
  }, { immediate: true }
)

watch(
  () => projectStore.activeProjectId,
  (id, prev) => {
    if (boardPrefsSaveTimer != null) clearTimeout(boardPrefsSaveTimer)
    boardProjectId = id
    if (prev != null && prev !== id) flushSaveProjectBoard(prev)
    if (id == null) {
      resetBoardFiltersForProject()
      if (global.value) viewModeStore.setScope('all')
      return
    }
    const snap = readProjectBoard(id)
    store.filterLabelNames = []
    if (snap) applyBoardSnapshot(snap)
    else resetBoardFiltersForProject()
  },
  { immediate: true }
)

watch(
  () => ({
    q: store.searchQuery,
    fsl: store.filterStatusList,
    fpl: store.filterPriorityList,
    fal: store.filterAssigneeList,
    fl: store.filterLabelIds,
    vc: viewModeStore.viewConfig
  }),
  () => {
    if (applyingBoardPrefs.value) return
    scheduleSaveBoardPrefs()
  },
  { deep: true }
)


watch(filterPopoverOpen, (open) => {
  if (!open) return
  nextTick(() => {
    addIssueFilterMenuRef.value?.focusMenuSearch()
  })
})

watch(displayPopoverOpen, (open) => {
  if (!open) return
  nextTick(() => {
    const pop = displayPopoverRef.value
    if (!pop) return
    pop.querySelector<HTMLElement>('button, input')?.focus()
  })
})

function openCreateEditor() {
  if (global.value) return newPersonalTask?.()
  if (readOnly.value || projectStore.activeProjectId == null) return
  issuePanelStore.openComposer({ projectId: projectStore.activeProjectId })
}

const viewType = computed(() => viewModeStore.viewType)

function setView(v: ViewType) {
  viewModeStore.setView(v)
}

onMounted(() => {
  window.addEventListener('click', onClickOutsideFilter, true)
  window.addEventListener('click', onClickOutsideDisplay, true)
})
onUnmounted(() => {
  deepLinkResolveSeq.value += 1
  if (boardPrefsSaveTimer != null) {
    clearTimeout(boardPrefsSaveTimer)
    boardPrefsSaveTimer = null
  }
  flushSaveProjectBoard(boardProjectId)
  window.removeEventListener('click', onClickOutsideFilter, true)
  window.removeEventListener('click', onClickOutsideDisplay, true)
})

function toggleVisibleProperty(property: VisibleProperty) {
  viewModeStore.toggleVisibleProperty(property)
}

function isVisibleProperty(property: VisibleProperty) {
  return viewModeStore.visibleProperties.includes(property)
}

function toggleOrderDirection() {
  viewModeStore.setOrderDirection(
    viewModeStore.viewConfig.orderDirection === 'asc' ? 'desc' : 'asc'
  )
}

const scopeTab = computed(() => viewModeStore.viewConfig.scope)

function setScopeTab(scope: TaskScope) {
  store.filterStatusList = []
  viewModeStore.setScope(scope)
}

function closeFilterPopover() {
  filterPopoverOpen.value = false
}
function closeDisplayPopover() {
  displayPopoverOpen.value = false
}

function onClickOutsideFilter(event: MouseEvent) {
  const el = filterPopoverRef.value
  const trigger = filterTriggerRef.value
  const target = event.target as HTMLElement | null
  if (el?.contains(target) || trigger?.contains(target)) return
  if (target?.closest('[data-filter-submenu]')) return
  closeFilterPopover()
}
function onClickOutsideDisplay(event: MouseEvent) {
  const el = displayPopoverRef.value
  const trigger = displayTriggerRef.value
  const popoverId = (event.target as Element | null)?.closest('.custom-select-list')?.id
  if (popoverId && Array.from(el?.querySelectorAll('[aria-controls]') ?? [])
    .some(option => option.getAttribute('aria-controls') === popoverId)) return
  if (el?.contains(event.target as Node) || trigger?.contains(event.target as Node)) return
  closeDisplayPopover()
}

</script>

<template>
  <div class="board-view" :class="{ 'board-view--inline-editor': isEditorOpen }">
    <div
      v-if="!isEditorOpen"
      class="board-toolbar board-toolbar--single-row"
    >
      <div class="toolbar-scope">
        <div v-if="global" class="scope-tabs">
          <button v-for="scope in workspaceScopes" :key="scope" type="button" class="scope-tab"
            :class="{ active: scope === store.globalScope }" :aria-pressed="scope === store.globalScope"
            @click="changeWorkspace(scope, store.globalProjectIds)">
            {{ t('taskWorkspace.' + scope) }}
          </button>
        </div>
        <div v-else class="scope-tabs">
          <button
            type="button"
            class="scope-tab"
            :class="{ active: scopeTab === 'all' }"
            :aria-pressed="scopeTab === 'all'"
            @click="setScopeTab('all')"
          >
            {{ t('boardView.allIssues') }}
          </button>
          <button
            type="button"
            class="scope-tab"
            :class="{ active: scopeTab === 'active' }"
            :aria-pressed="scopeTab === 'active'"
            @click="setScopeTab('active')"
          >
            {{ t('boardView.active') }}
          </button>
          <button
            type="button"
            class="scope-tab"
            :class="{ active: scopeTab === 'backlog' }"
            :aria-pressed="scopeTab === 'backlog'"
            @click="setScopeTab('backlog')"
          >
            {{ t('boardView.backlog') }}
          </button>
        </div>
      </div>
      <div v-if="!readOnly" class="toolbar-actions">
        <button class="btn-create" :disabled="global && !projectStore.personalProject" @click="openCreateEditor">
          <Plus class="icon-14" stroke-width="2.2" aria-hidden="true" />
          <span>{{ t('boardView.newIssue') }}</span>
        </button>
      </div>
      <div class="toolbar-options">
        <div ref="filterTriggerRef" class="popover-anchor popover-anchor-right">
          <button
            type="button"
            class="command-btn command-btn-filter"
            :class="{ active: filterPopoverOpen, 'has-active-filters': activeFilterCount > 0 }"
            :aria-label="filterButtonAria"
            aria-haspopup="true"
            :aria-expanded="filterPopoverOpen"
            :title="t('common.filter')"
            @click="filterPopoverOpen ? closeFilterPopover() : filterPopoverOpen = true"
          >
            <Filter class="icon-14" />
            <span class="command-label">{{ t('common.filter') }}</span>
            <span v-if="activeFilterCount > 0" class="filter-active-badge" aria-hidden="true">
              {{ activeFilterCount }}
            </span>
          </button>
          <div
            v-if="filterPopoverOpen"
            ref="filterPopoverRef"
            class="popover popover-filter"
            role="dialog"
            :aria-label="t('boardView.filterOptions')"
            @keydown="onFilterPanelKeydown"
          >
            <AddIssueFilterMenu
              ref="addIssueFilterMenuRef"
              :project-id="projectStore.activeProjectId"
              :assignees="assignees"
              :projects="global ? projectOptions : undefined"
              @projects="setProjectFilter"
            />
            <div v-if="activeFilterCount > 0" class="popover-section popover-section-clear">
              <button type="button" class="btn-clear-issue-filters" @click="clearAllFilters">
                {{ t('boardView.clearIssueFilters') }}
              </button>
            </div>

          </div>
        </div>
        <div ref="displayTriggerRef" class="popover-anchor popover-anchor-right">
          <button
            type="button"
            class="command-btn"
            :class="{ active: displayPopoverOpen }"
            :aria-label="t('common.display')"
            aria-haspopup="true"
            :aria-expanded="displayPopoverOpen"
            :title="t('common.display')"
            @click="displayPopoverOpen = !displayPopoverOpen"
          >
            <SlidersHorizontal class="icon-14" />
            <span class="command-label">{{ t('common.display') }}</span>
          </button>
          <div
            v-if="displayPopoverOpen"
            ref="displayPopoverRef"
            class="popover popover-display"
            role="dialog"
            :aria-label="t('boardView.displayOptions')"
            @keydown="onDisplayPanelKeydown"
          >
            <div class="popover-divider" role="separator" />
            <h3 class="popover-section-title">{{ t('boardView.viewSectionTitle') }}</h3>
            <div class="popover-section">
              <label class="popover-label">{{ t('boardView.groupBy') }}</label>
              <CustomSelect
                v-model="groupBy"
                :options="groupingOptions"
                :placeholder="t('boardView.group')"
                :aria-label="t('boardView.groupTasks')"
                trigger-class="popover-select"
              />
            </div>
            <div class="popover-section">
              <label class="popover-label">{{ t('boardView.sort') }}</label>
              <CustomSelect
                v-model="orderBy"
                :options="orderOptions"
                :placeholder="t('boardView.sort')"
                :aria-label="t('boardView.orderTasks')"
                trigger-class="popover-select"
              />
            </div>
            <div class="popover-section popover-section-row">
              <button
                type="button"
                class="command-btn small order-dir-btn"
                :title="
                  viewModeStore.viewConfig.orderDirection === 'asc'
                    ? t('boardView.orderAscTitle')
                    : t('boardView.orderDescTitle')
                "
                @click="toggleOrderDirection"
              >
                <ArrowUpWideNarrow
                  v-if="viewModeStore.viewConfig.orderDirection === 'asc'"
                  class="icon-14"
                  aria-hidden="true"
                />
                <ArrowDownWideNarrow v-else class="icon-14" aria-hidden="true" />
                <span>{{
                  viewModeStore.viewConfig.orderDirection === 'asc'
                    ? t('boardView.orderAsc')
                    : t('boardView.orderDesc')
                }}</span>
              </button>
              <label v-if="groupBy !== 'none'" class="filter-check">
                <input v-model="showEmptyGroups" type="checkbox" />
                <span>{{ t('boardView.emptyGroups') }}</span>
              </label>
            </div>
            <div class="popover-divider" role="separator" />
            <div class="popover-section">
              <span class="popover-label">{{ t('boardView.showOnIssue') }}</span>
            </div>
            <div class="popover-display-options">
              <label
                v-for="option in visiblePropertyOptions"
                :key="option.value"
                class="popover-display-option"
              >
                <input
                  type="checkbox"
                  :checked="isVisibleProperty(option.value)"
                  @change="toggleVisibleProperty(option.value)"
                />
                <span>{{ option.label }}</span>
              </label>
            </div>
            <div class="popover-section popover-section--sub">
              <span class="popover-label">{{ t('boardView.subIssues') }}</span>
              <label class="popover-display-option">
                <input
                  type="checkbox"
                  :checked="viewModeStore.viewConfig.showSubIssues"
                  @change="viewModeStore.setShowSubIssues(!viewModeStore.viewConfig.showSubIssues)"
                />
                <span>{{ t('boardView.showSubIssues') }}</span>
              </label>
              <label
                v-if="viewModeStore.viewConfig.showSubIssues"
                class="popover-display-option"
              >
                <input
                  type="checkbox"
                  :checked="viewModeStore.viewConfig.nestedSubIssues"
                  @change="viewModeStore.setNestedSubIssues(!viewModeStore.viewConfig.nestedSubIssues)"
                />
                <span>{{ t('boardView.nestedSubIssues') }}</span>
              </label>
            </div>
          </div>
        </div>
      </div>
      <div class="toolbar-view">
        <div class="view-toggle">
          <button
            type="button"
            class="toggle-btn"
            :class="{ active: viewType === 'board' }"
            :aria-pressed="viewType === 'board'"
            @click="setView('board')"
          >
            {{ t('common.board') }}
          </button>
          <button
            type="button"
            class="toggle-btn"
            :class="{ active: viewType === 'list' }"
            :aria-pressed="viewType === 'list'"
            @click="setView('list')"
          >
            {{ t('common.list') }}
          </button>
          <button
            type="button"
            class="toggle-btn"
            :class="{ active: viewType === 'gantt' }"
            :aria-pressed="viewType === 'gantt'"
            @click="setView('gantt')"
          >
            {{ t('common.gantt') }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="!isEditorOpen && (showStatusNavigation || hasActiveFilters)" class="status-filter-row">
      <TaskStatusNavigation
        v-if="showStatusNavigation"
        :statistics="store.statusStatistics"
        :selected-statuses="store.filterStatusList"
        :loading="store.isLoading"
        @select="store.filterStatusList = $event == null ? [] : [$event]"
      />
      <div v-if="hasActiveFilters" class="filter-bar" role="group" :aria-label="t('boardView.activeFilterChipsAria')">
        <div class="filter-bar-conditions">
          <div v-if="store.searchQuery.trim()" class="filter-condition">
            <TypeIcon class="filter-condition-icon" />
            <span class="filter-condition-dim">{{ t('common.title') }}</span>
            <span class="filter-condition-op">{{ t('boardView.filterOp.contains') }}</span>
            <span class="filter-condition-value" :title="store.searchQuery.trim()">{{ store.searchQuery.trim() }}</span>
            <button
              type="button"
              class="filter-condition-remove"
              :aria-label="t('boardView.clearTitleFilter')"
              @click="store.searchQuery = ''"
            >
              <X class="icon-12" />
            </button>
          </div>
          <div v-if="selectedProjects.length" class="filter-condition">
            <span class="filter-condition-dim">{{ t('common.project') }}</span>
            <span class="filter-condition-value" :title="projectNames">{{ projectNames }}</span>
            <button type="button" class="filter-condition-remove" :aria-label="t('boardView.removeFilter', { field: t('common.project') })" @click="setProjectFilter([])">
              <X class="icon-12" />
            </button>
          </div>
          <div v-if="store.filterStatusList.length > 0" class="filter-condition">
            <Circle class="filter-condition-icon" />
            <span class="filter-condition-dim">{{ t('common.status') }}</span>
            <span class="filter-condition-op">{{ t('boardView.filterOp.includeAnyOf') }}</span>
            <span class="filter-condition-value">{{ statusFilterLabel }}</span>
            <button type="button" class="filter-condition-remove" :aria-label="t('boardView.removeFilter', { field: t('common.status') })" @click="store.filterStatusList = []">
              <X class="icon-12" />
            </button>
          </div>
          <div v-if="store.filterPriorityList.length > 0" class="filter-condition">
            <BarChart3 class="filter-condition-icon" />
            <span class="filter-condition-dim">{{ t('common.priority') }}</span>
            <span class="filter-condition-op">{{ t('boardView.filterOp.includeAnyOf') }}</span>
            <span class="filter-condition-value">{{ priorityFilterLabel }}</span>
            <button type="button" class="filter-condition-remove" :aria-label="t('boardView.removeFilter', { field: t('common.priority') })" @click="store.filterPriorityList = []">
              <X class="icon-12" />
            </button>
          </div>
          <div v-if="store.filterAssigneeList.length > 0" class="filter-condition">
            <UserIcon class="filter-condition-icon" />
            <span class="filter-condition-dim">{{ t('common.assignee') }}</span>
            <span class="filter-condition-op">{{ t('boardView.filterOp.includeAnyOf') }}</span>
            <span class="filter-condition-value" :title="assigneeFilterLabel">{{ assigneeFilterLabel }}</span>
            <button type="button" class="filter-condition-remove" :aria-label="t('boardView.removeFilter', { field: t('common.assignee') })" @click="clearAssigneeFilter">
              <X class="icon-12" />
            </button>
          </div>
          <div v-if="store.labelFilterCount > 0" class="filter-condition">
            <Tag class="filter-condition-icon" />
            <span class="filter-condition-dim">{{ t('boardView.labels') }}</span>
            <span class="filter-condition-op">{{ t('boardView.filterOp.includeAnyOf') }}</span>
            <span class="filter-condition-value filter-condition-labels">
              <span
                v-for="lid in store.filterLabelIds.slice(0, 3)"
                :key="lid"
                class="filter-label-dot"
                :style="{ background: labelColor(lid) }"
              />
              <span>{{ global ? store.filterLabelNames.join(', ') : store.labelFilterCount + ' ' + t('boardView.labelsCount') }}</span>
            </span>
            <button type="button" class="filter-condition-remove" :aria-label="t('boardView.removeFilter', { field: t('boardView.labels') })" @click="clearLabelFilters">
              <X class="icon-12" />
            </button>
          </div>
          <button type="button" class="filter-add-more" :aria-label="t('boardView.addFilterPlaceholder')" @click="filterPopoverOpen = true">
            <Plus class="icon-12" />
          </button>
        </div>
        <div class="filter-bar-actions">
          <button type="button" class="filter-bar-clear" @click="clearAllFilters">
            {{ t('boardView.clearFilters') }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="detailUnavailable" class="board-content board-content--loading" role="alert">
      <p>{{ t('taskWorkspace.unavailable') }}</p>
      <router-link to="/tasks">{{ t('taskWorkspace.mine') }}</router-link>
    </div>
    <Suspense v-else>
      <BoardViewContent :users="users" />
      <template #fallback>
        <div class="board-content board-content--loading">
          <p class="loading-placeholder">{{ t('boardView.loadingTasks') }}</p>
        </div>
      </template>
    </Suspense>
  </div>
</template>

<style scoped>
/* P6-2: 顶部工具栏与页面层级 — 命令带化、内容优先 */
.board-view {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
/* /tasks/:id 内联编辑器：避免再裁切描述区块级 chrome（与 board-content--inline-editor 一致） */
.board-view--inline-editor {
  overflow: visible;
}
/* 顶部工具栏：透明铺于冰雾底板之上，无硬底边框 */
.board-toolbar {
  --board-toolbar-control-height: 32px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas:
    "scope options view"
    "actions options view";
  align-items: center;
  gap: 8px 12px;
  min-height: 72px;
  padding: 8px 16px 6px;
  background: transparent;
  border-bottom: none;
}
.board-toolbar--single-row {
  grid-template-columns: auto auto minmax(12px, 1fr) auto auto;
  grid-template-areas: "scope actions spacer options view";
  gap: 8px;
  min-height: 48px;
  padding: 10px 18px 6px;
  background: transparent;
}
.toolbar-actions {
  grid-area: actions;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
  padding-left: 10px;
  border-left: 1px solid var(--color-border);
}
.toolbar-scope {
  grid-area: scope;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.toolbar-options {
  grid-area: options;
  display: flex;
  align-items: center;
  justify-self: end;
  gap: 6px;
  min-width: 0;
}
.toolbar-view {
  grid-area: view;
  display: flex;
  justify-self: end;
  min-width: 0;
}
.btn-create {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--color-accent);
  color: var(--color-text-on-accent);
  padding: 5px 14px;
  min-height: var(--board-toolbar-control-height);
  border-radius: var(--radius-md);
  font-size: var(--font-size-caption);
  font-weight: var(--font-weight-semibold);
  box-shadow: var(--shadow-subtle);
  transition: background var(--transition-fast), transform var(--transition-fast);
}
.btn-create:active {
  transform: scale(0.97);
}
.btn-create:hover {
  background: var(--color-accent-hover);
}
.scope-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background: var(--color-bg-tray);
}
.scope-tab {
  padding: 3px 11px;
  min-height: calc(var(--board-toolbar-control-height) - 6px);
  font-size: var(--font-size-caption);
  color: var(--color-text-muted);
  background: transparent;
  border: 1px solid transparent;
  cursor: pointer;
  border-radius: var(--radius-sm);
  transition: background var(--transition-fast), color var(--transition-fast), border-color var(--transition-fast), box-shadow var(--transition-fast);
}
.scope-tab:hover {
  color: var(--color-text-primary);
}
.scope-tab.active {
  color: var(--color-text-primary);
  background: var(--color-bg-elevated);
  border-color: var(--color-border-specular);
  box-shadow: var(--shadow-pill);
  font-weight: var(--font-weight-medium);
}
.scope-tab:focus-visible,
.toggle-btn:focus-visible {
  outline-offset: -2px;
}
.scope-tab:active,
.toggle-btn:active {
  transform: scale(0.98);
}
.icon-14 {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.status-filter-row {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border-bottom: none;
}
.status-filter-row :deep(.status-navigation) {
  min-width: 0;
  border-bottom: 0;
}
.filter-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 40px;
  padding: 4px 20px;
}
.status-filter-row :deep(.status-navigation) + .filter-bar {
  border-top: 1px solid var(--color-border-subtle);
}
.filter-bar-conditions {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding-block: 2px;
  overflow-x: auto;
  scrollbar-width: thin;
}
.filter-condition {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  white-space: nowrap;
  gap: 6px;
  padding: 4px 8px 4px 10px;
  background: var(--color-accent-muted);
  border: 1px solid var(--color-accent-muted-border);
  border-radius: 6px;
  font-size: var(--font-size-caption);
  color: var(--color-text-secondary);
}
.filter-condition-icon {
  width: 14px;
  height: 14px;
  color: var(--color-text-muted);
  flex-shrink: 0;
}
.filter-condition-dim {
  color: var(--color-text-muted);
}
.filter-condition-op {
  color: var(--color-text-muted);
  font-size: 11px;
}
.filter-condition-value {
  max-inline-size: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--color-accent-text);
  font-weight: var(--font-weight-medium);
}
.filter-condition-labels {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.filter-label-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.filter-condition-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  min-height: 20px;
  margin-left: 2px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
  border-radius: 4px;
  transition: background var(--transition-fast), color var(--transition-fast);
}
.filter-condition-remove:hover {
  background: var(--color-bg-hover);
  color: var(--color-text-secondary);
}
.filter-add-more {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  min-height: 24px;
  padding: 0;
  border: 1px dashed var(--color-border-subtle);
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
  border-radius: 6px;
  transition: border-color var(--transition-fast), color var(--transition-fast);
}
.filter-add-more:hover {
  border-color: var(--color-border-strong);
  color: var(--color-text-secondary);
}
.filter-bar-actions {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
}
.filter-bar-clear {
  white-space: nowrap;
  padding: 4px 8px;
  font-size: var(--font-size-caption);
  color: var(--color-text-muted);
  background: transparent;
  border: none;
  cursor: pointer;
  border-radius: 4px;
  transition: background var(--transition-fast), color var(--transition-fast);
}
.filter-bar-clear:hover {
  background: var(--color-bg-hover);
  color: var(--color-text-secondary);
}
.filter-active-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  max-width: min(420px, 55vw);
}
.filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 140px;
  padding: 2px 6px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  background: var(--color-bg-base);
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}
.filter-chip span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.filter-chip:hover {
  background: var(--color-bg-hover);
  color: var(--color-text-primary);
}
.icon-12 {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}
.popover-anchor {
  position: relative;
}
.popover-anchor-right .popover {
  left: auto;
  right: 0;
}
.command-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  white-space: nowrap;
  padding: 5px 9px;
  min-height: var(--board-toolbar-control-height);
  border-radius: var(--radius-lg);
  border: none;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: var(--font-size-caption);
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}
.command-btn:hover {
  color: var(--color-text-secondary);
  background: var(--color-bg-hover);
}
.command-btn:active {
  transform: scale(0.97);
}
.command-btn.active {
  color: var(--color-text-primary);
  background: var(--color-bg-active);
}
.command-btn.small {
  padding: 2px 6px;
  font-size: var(--font-size-xs);
}

.popover {
  position: absolute;
  top: 100%;
  left: 0;
  margin-top: 6px;
  min-width: 200px;
  padding: 10px 12px;
  background: var(--color-bg-elevated);
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-popover);
  z-index: 50;
}
.popover-filter {
  width: min(210px, calc(100vw - 24px));
  box-sizing: border-box;
  padding: 0;
}
.popover-filter .popover-section-clear {
  padding: 8px 12px;
}
.popover-filter .popover-divider {
  margin: 0;
}
.popover-filter .popover-section-title {
  padding: 8px 12px 4px;
  margin: 0;
}
.popover-filter .popover-section {
  padding: 0 12px 8px;
  margin: 0;
}
.popover-filter .popover-section-row {
  padding: 4px 12px 8px;
}
.popover-filter .popover-section {
  min-width: 0;
}
.popover-filter :deep(.custom-select) {
  display: block;
  width: 100%;
}
.popover-filter :deep(.custom-select-trigger) {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
.popover-filter :deep(.trigger-label) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.popover-section-title {
  margin: 0 0 6px;
  font-size: var(--font-size-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
  letter-spacing: 0.02em;
}
.popover-filter .popover-section-title:not(:first-child) {
  margin-top: 2px;
}
.popover-divider {
  height: 1px;
  margin: 10px 0 12px;
  background: var(--color-border-subtle);
}
.popover-hint {
  margin: 6px 0 0;
  font-size: 10px;
  line-height: 1.45;
  color: var(--color-text-muted);
}
.btn-clear-issue-filters {
  width: 100%;
  padding: 6px 10px;
  font-size: var(--font-size-caption);
  color: var(--color-text-secondary);
  background: var(--color-bg-muted);
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.btn-clear-issue-filters:hover {
  color: var(--color-text-primary);
  background: var(--color-bg-hover);
}
.command-btn-filter.has-active-filters {
  color: var(--color-accent-text);
  background: var(--color-accent-muted);
}
.filter-active-badge {
  min-inline-size: 17px;
  padding: 1px 4px;
  color: var(--color-text-on-accent);
  background: var(--color-accent);
  border-radius: var(--radius-full);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  text-align: center;
}
.order-dir-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.popover-display {
  width: min(240px, calc(100vw - 24px));
  max-height: calc(100dvh - var(--header-height) - 32px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.popover-display :deep(.custom-select),
.popover-display :deep(.custom-select-trigger) { width: 100%; min-width: 0; }
.popover-section {
  margin-bottom: 8px;
}
.popover-section:last-child {
  margin-bottom: 0;
}
.popover-section-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  width: 100%;
  box-sizing: border-box;
}
.popover-label {
  display: block;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-secondary);
  margin-bottom: 4px;
}
.popover-select {
  width: 100%;
  background: var(--color-bg-muted);
  border: 1px solid var(--color-border-subtle);
  color: var(--color-text-primary);
  padding: 4px 8px;
  min-height: 26px;
  border-radius: var(--radius-sm);
  font-size: var(--font-size-caption);
}
.popover-select:focus {
  outline: none;
  border-color: var(--color-border);
  background: var(--color-bg-base);
}
.popover-display-options {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.popover-display-option {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 4px;
  border-radius: var(--radius-xs);
  font-size: var(--font-size-caption);
  color: var(--color-text-primary);
  cursor: pointer;
  transition: background var(--transition-fast);
}
.popover-display-option:hover {
  background: var(--color-bg-hover);
}
.popover-display-option input[type="checkbox"],
.filter-check input[type="checkbox"] {
  appearance: none;
  -webkit-appearance: none;
  position: relative;
  width: 15px;
  height: 15px;
  margin: 0;
  flex-shrink: 0;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-xs);
  background: var(--color-bg-base);
  cursor: pointer;
  transition: background var(--transition-fast), border-color var(--transition-fast);
}
.popover-display-option input[type="checkbox"]:checked,
.filter-check input[type="checkbox"]:checked {
  border-color: var(--color-accent);
  background: var(--color-accent);
}
.popover-display-option input[type="checkbox"]:checked::after,
.filter-check input[type="checkbox"]:checked::after {
  content: "";
  position: absolute;
  left: 4px;
  top: 1px;
  width: 4px;
  height: 8px;
  border: solid var(--color-text-on-accent);
  border-width: 0 1.8px 1.8px 0;
  transform: rotate(45deg);
}
.filter-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 2px;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  cursor: pointer;
}

/* Suspense fallback 与内容区占位 */
.board-content {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.board-content--loading {
  align-items: center;
  justify-content: center;
  padding: 8px 12px;
}
.loading-placeholder {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-size-caption);
}
.workspace-shell {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-lg);
  background: var(--color-bg-base);
}
.workspace-shell--list {
  border: none;
  border-radius: 0;
}
.workspace-inline-editor {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
  background: var(--color-bg-base);
}
.workspace-primary {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.workspace-overlay {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: rgba(15, 23, 42, 0.16);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: stretch;
  justify-content: center;
  padding: 28px 24px 24px 280px;
}

.view-toggle {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background: var(--color-bg-tray);
}
.toggle-btn {
  padding: 3px 11px;
  min-height: calc(var(--board-toolbar-control-height) - 6px);
  font-size: var(--font-size-caption);
  background: transparent;
  color: var(--color-text-muted);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast), border-color var(--transition-fast), box-shadow var(--transition-fast);
}
.toggle-btn:hover {
  color: var(--color-text-primary);
}
.toggle-btn.active {
  background: var(--color-bg-elevated);
  color: var(--color-text-primary);
  border-color: var(--color-border-specular);
  box-shadow: var(--shadow-pill);
  font-weight: var(--font-weight-medium);
}
.list-wrap {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--color-bg-base);
}
/* P4-6.4: 线分栏，主区统一画布；列间 1px 竖线，去掉独立圆角卡片 */
.board-columns {
  display: flex;
  gap: 0;
  height: 100%;
  background: transparent;
}
.column {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 0 12px;
  border-left: 1px solid var(--color-border-subtle);
  transition: background-color var(--transition-fast);
}
.column-first {
  border-left: none;
}
.column:hover {
  background: var(--color-bg-hover);
}
.column-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
  border-bottom: 1px solid var(--color-border-subtle);
  margin-bottom: 8px;
}
.column-header h3 {
  margin: 0;
  font-size: var(--font-size-body);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-primary);
  display: flex;
  align-items: center;
  gap: 6px;
}
.column-add-btn {
  padding: 2px 6px;
  font-size: var(--font-size-subhead);
  line-height: 1;
  color: var(--color-text-muted);
  background: transparent;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background var(--transition-fast), color var(--transition-fast);
}
.column-add-btn:hover {
  color: var(--color-accent);
  background: var(--color-bg-hover);
}
.column-header span {
  font-size: var(--font-size-xs);
  color: var(--color-text-muted);
  background: var(--color-bg-muted);
  padding: 2px 5px;
  border-radius: var(--radius-xs);
}
/* P4-6.2: 列区域 150ms 过渡（卡片 hover 在 TaskCard 中已用 --transition-fast） */
.column-list {
  flex: 1;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
  transition: scrollbar-color var(--transition-fast);
}
/* P4-6.3: 列区滚动条收敛，hover 列时显现 */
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

.empty-state, .error-state, .loading-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--color-text-secondary);
  gap: 16px;
}
.btn-text {
  color: var(--color-accent);
}
.btn-text:hover { text-decoration: underline; }
.btn-retry {
  border: 1px solid var(--color-border-subtle);
  padding: var(--control-padding-y) var(--control-padding-x);
  border-radius: var(--radius-sm);
}
.btn-retry:hover {
  background: var(--color-bg-hover);
}

@media (max-width: 1099px) {
  .board-toolbar,
  .board-toolbar--single-row {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      "scope"
      "actions"
      "options"
      "view";
    min-height: auto;
    align-items: stretch;
  }

  .toolbar-actions,
  .toolbar-scope,
  .toolbar-view {
    flex-wrap: wrap;
  }

  .toolbar-options,
  .toolbar-view {
    justify-self: stretch;
  }

  .toolbar-options,
  .toolbar-view {
    justify-content: flex-start;
  }

  .display-bar {
    padding: 6px 16px 8px;
    align-items: flex-start;
    flex-direction: column;
  }

  .board-content {
    padding: 12px 16px;
  }

  .workspace-shell {
    flex-direction: column;
  }

  .workspace-overlay {
    padding: 16px;
  }
}
</style>
