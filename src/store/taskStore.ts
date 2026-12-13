import { defineStore } from 'pinia'
import { ref, computed, onScopeDispose } from 'vue'
import type { Task, Status, Priority } from '../types/domain'

/** 负责人筛选使用身份键；unassigned 表示空负责人。 */
export type AssigneeFilterItem = string
import { taskApi } from '../services/api/task'
import type { TaskAncestorStateChange, TaskListQuery } from '../services/api/task'
import { useAuthStore } from './authStore'
import { useAssigneeStore } from './assigneeStore'
import { userAssigneeKey } from '../utils/assigneeKey'
import type { TaskLabelWriteItem, UpdateTaskRequest } from '../services/api/types'
import { AUTH_SESSION_CHANGED_EVENT } from '../services/api/constants'
import { useProjectStore } from './projectStore'
import { useFavoriteStore } from './favoriteStore'
import { useViewModeStore } from './viewModeStore'
import { applyTaskScope, scopeStatuses } from '../utils/taskScope'
import { toApiDate } from '../utils/taskDate'
import { translate } from '../utils/i18n'
import { invalidateTaskDetailSnapshot } from '../utils/taskDetailPreload'

export interface TaskStatusUpdate {
  task: Task
  outcome: 'saving' | 'saved' | 'failed'
}

/**
 * 任务状态。后端 API 仍是最终来源；项目任务快照只用于刷新期间先渲染本地可用数据。
 */
export const useTaskStore = defineStore('taskStore', () => {
  const tasks = ref<Task[]>([])
  const taskByKeyCache = ref<Record<string, Task>>({})
  const globalScope = ref<TaskListQuery['scope']>('mine')
  const globalProjectIds = ref<number[]>([])
  const query = computed<TaskListQuery>(() => {
    const id = useProjectStore().activeProjectId
    return id != null
      ? { scope: 'all', projectIds: [id] }
      : { scope: globalScope.value, projectIds: globalProjectIds.value }
  })
  const viewKey = computed(() => JSON.stringify([
    useAuthStore().currentUser?.id, useProjectStore().activeProjectId, query.value.scope, query.value.projectIds,
    // 未限制项目时，成员资格或归档状态的变化也会改变可见集合。
    query.value.projectIds?.length ? null : useProjectStore().activeProjects.map(p => p.id).sort((a, b) => a - b)
  ]))
  // 只在同一用户、同一视角内复用内存快照，避免跨账户持久化私人内容。
  let snapshot: { key: string; tasks: Task[] } | null = null
  let requestVersion = 0
  let accountVersion = 0
  let moveVersion = 0
  const loadedViewKey = ref<string | null>(null)

  function setGlobalView(scope: TaskListQuery['scope'], projectIds: number[] = []) {
    globalScope.value = scope
    globalProjectIds.value = [...new Set(projectIds)].sort((a, b) => a - b)
  }

  function belongsToView(task: Task) {
    const { projectIds, scope } = query.value
    if (projectIds?.length && (task.projectId == null || !projectIds.includes(task.projectId))) return false
    if (useProjectStore().activeProjectId == null && useProjectStore().isArchived(task.projectId)) return false
    if (scope === 'all' || task.projectKind === 'PERSONAL') return true
    const user = useAuthStore().currentUser
    return user != null && task.assignees.some(a => a.key === userAssigneeKey(user.id))
  }
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  /** 状态操作进度与服务端结果，供任务工作区反馈与定位。 */
  const lastStatusUpdate = ref<TaskStatusUpdate | null>(null)

  const currentTaskId = ref<string | null>(null)
  const searchQuery = ref('')
  /** 按状态多选筛选，语义为 OR */
  const filterStatusList = ref<Status[]>([])
  /** 按优先级多选筛选，语义为 OR */
  const filterPriorityList = ref<Priority[]>([])
  /** 按负责人多选筛选，语义为 OR */
  const filterAssigneeList = ref<AssigneeFilterItem[]>([])
  /** 按标签 id 多选筛选，语义为 OR（至少命中其一） */
  const filterLabelIds = ref<number[]>([])
  // 跨项目同名标签只参与筛选。写入仍由单条任务的项目级标签选择器提供真实 ID。
  const filterLabelNames = ref<string[]>([])
  const labelFilterCount = computed(() => filterLabelNames.value.length + filterLabelIds.value.length)
  type TaskUpdatePatch = Partial<Omit<Task, 'id' | 'createdAt' | 'labels' | 'assignees'>> & {
    assigneeKeys?: string[]
    clearPlannedStart?: boolean
    clearDueDate?: boolean
    clearParent?: boolean
    labels?: TaskLabelWriteItem[]
  }
  type TaskCreateLabel = { id?: number; name: string }

  type DrainResult =
    | { ok: true; task: Task }
    | { ok: false; reason: 'timeout' | 'save_failed'; task: Task; lastError?: Error }

  type LaneIntent = {
    resolve: (task: Task) => void
    reject: (error: unknown) => void
  }

  type TaskSaveLane = {
    ackBase: Task | null
    inFlightPatch: TaskUpdatePatch | null
    pendingPatch: TaskUpdatePatch | null
    inFlightIntents: LaneIntent[]
    pendingIntents: LaneIntent[]
    inFlightPromise: Promise<void> | null
    lastError?: Error
    hasUnsavedFailure: boolean
  }

  const saveLanes = new Map<string, TaskSaveLane>()

  // 同一浏览器退出后再登录时，旧账号的任务不能参与深链命中或首屏快照。
  function clearSessionTasks() {
    tasks.value = []
    currentTaskId.value = null
    lastStatusUpdate.value = null
    requestVersion++
    accountVersion++
    loadedViewKey.value = null
    isLoading.value = false
    error.value = null
    setGlobalView('mine')
    taskByKeyCache.value = {}
    snapshot = null
    saveLanes.clear()
    clearIssueFilters()
    searchQuery.value = ''
  }
  if (typeof window !== 'undefined') {
    window.addEventListener(AUTH_SESSION_CHANGED_EVENT, clearSessionTasks)
    onScopeDispose(() => window.removeEventListener(AUTH_SESSION_CHANGED_EVENT, clearSessionTasks))
  }

  function mergeTaskWithCachedDetail(task: Task): Task {
    const cached = taskByKeyCache.value[task.id]
    if (!cached) return task
    if (task.description !== undefined || cached.description === undefined) return task
    return { ...cached, ...task, description: cached.description }
  }

  const currentTask = computed(() => {
    if (!currentTaskId.value) return null
    const row = tasks.value.find((t) => t.id === currentTaskId.value)
    if (row) return mergeTaskWithCachedDetail(row)
    return taskByKeyCache.value[currentTaskId.value] ?? null
  })

  function cacheTask(task: Task) {
    const next = mergeTaskWithCachedDetail(task)
    taskByKeyCache.value = {
      ...taskByKeyCache.value,
      [next.id]: next
    }
  }

  /** 批量写入项目快照，避免逐条复制整张缓存表阻塞项目切换的首帧。 */
  function cacheTasks(list: Task[]) {
    const nextCache = { ...taskByKeyCache.value }
    for (const task of list) {
      const next = mergeTaskWithCachedDetail(task)
      nextCache[next.id] = next
    }
    taskByKeyCache.value = nextCache
  }

  function syncCurrentProjectSnapshot() {
    if (loadedViewKey.value === viewKey.value) snapshot = { key: viewKey.value, tasks: tasks.value.map(cloneTask) }
  }

  function cloneTask(task: Task): Task {
    return {
      ...task,
      assignees: task.assignees.map((assignee) => ({ ...assignee })),
      labels: task.labels?.map((l) => ({ ...l }))
    }
  }

  function normalizePatch(patch: TaskUpdatePatch): TaskUpdatePatch {
    const next: TaskUpdatePatch = { ...patch }
    if (next.clearDueDate === true) delete next.dueDate
    if (next.clearPlannedStart === true) delete next.plannedStartDate
    if (next.clearParent === true) delete next.parentId
    return next
  }

  function applyPatchToTask(base: Task, patchInput: TaskUpdatePatch): Task {
    const patch = normalizePatch(patchInput)
    const next: Task = { ...base, updatedAt: Date.now() }
    if (patch.title !== undefined) next.title = patch.title
    if (patch.description !== undefined) next.description = patch.description
    if (patch.status !== undefined) next.status = patch.status
    if (patch.priority !== undefined) next.priority = patch.priority
    // 负责人名称只使用任务接口的结果，保存期间保留服务端确认的负责人。
    if (patch.clearDueDate === true) next.dueDate = undefined
    else if (patch.dueDate !== undefined) next.dueDate = patch.dueDate
    if (patch.clearPlannedStart === true) next.plannedStartDate = undefined
    else if (patch.plannedStartDate !== undefined) next.plannedStartDate = patch.plannedStartDate
    if (patch.clearParent === true) next.parentId = null
    else if (patch.parentId !== undefined) next.parentId = patch.parentId
    if (patch.progressPercent !== undefined) next.progressPercent = patch.progressPercent
    if (patch.creatorId !== undefined) next.creatorId = patch.creatorId
    if (patch.completedAt !== undefined) next.completedAt = patch.completedAt
    if (patch.labels !== undefined) {
      next.labels = patch.labels.flatMap((l) => {
        if ('id' in l) {
          const numericId = Number(l.id)
          const existingName = base.labels?.find((label) => label.id === numericId)?.name
          const fallbackName =
            typeof (l as { name?: unknown }).name === 'string' &&
            (l as { name?: string }).name?.trim()
              ? (l as { name?: string }).name!.trim()
              : String(numericId)
          return [{ id: numericId, name: existingName ?? fallbackName }]
        }
        const trimmed = l.name.trim()
        if (!trimmed) return []
        // name-only 标签在服务端返回前没有真实 id，按名称生成稳定负数占位。
        return [{ id: toOptimisticLabelId(trimmed), name: trimmed }]
      })
    }
    const completionGroupTouched = patch.status !== undefined || patch.progressPercent !== undefined
    if (completionGroupTouched && next.status !== 'done') {
      next.completedAt = null
    }
    return next
  }

  function mergePatches(
    current: TaskUpdatePatch | null,
    incoming: TaskUpdatePatch
  ): TaskUpdatePatch {
    return normalizePatch({ ...(current ?? {}), ...incoming })
  }

  function toOptimisticLabelId(name: string): number {
    let hash = 0
    for (let i = 0; i < name.length; i++) {
      hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0
    }
    const normalized = Math.abs(hash) || 1
    return -normalized
  }

  function getTaskIndexById(id: string): number {
    return tasks.value.findIndex((t) => t.id === id)
  }

  function upsertTaskRow(id: string, next: Task) {
    const index = getTaskIndexById(id)
    if (index === -1) {
      if (taskByKeyCache.value[id]) cacheTask(next)
      return
    }
    const prev = tasks.value[index]
    if (prev == null) return
    if (loadedViewKey.value === viewKey.value && !belongsToView(next)) tasks.value.splice(index, 1)
    else tasks.value[index] = next
    cacheTask(next)
    recomputeParentSubIssueProgress(prev.parentId)
    recomputeParentSubIssueProgress(next.parentId)
    if (next.favorited) useFavoriteStore().syncTask(next)
    syncCurrentProjectSnapshot()
  }

  function getOrCreateLane(id: string): TaskSaveLane {
    let lane = saveLanes.get(id)
    if (lane) return lane
    const index = getTaskIndexById(id)
    lane = {
      ackBase: index === -1 ? null : cloneTask(tasks.value[index]!),
      inFlightPatch: null,
      pendingPatch: null,
      inFlightIntents: [],
      pendingIntents: [],
      inFlightPromise: null,
      hasUnsavedFailure: false
    }
    saveLanes.set(id, lane)
    return lane
  }

  function syncLaneRow(id: string) {
    const lane = saveLanes.get(id)
    if (!lane || lane.ackBase == null) return
    let next = cloneTask(lane.ackBase)
    if (lane.inFlightPatch != null) next = applyPatchToTask(next, lane.inFlightPatch)
    if (lane.pendingPatch != null) next = applyPatchToTask(next, lane.pendingPatch)
    upsertTaskRow(id, next)
  }

  function toParentId(value: TaskUpdatePatch['parentId']): number | null | undefined {
    if (value === undefined) return undefined
    if (value === null) return null
    const n = Number(value)
    return Number.isFinite(n) ? n : undefined
  }

  function toUpdateRequest(patchInput: TaskUpdatePatch): UpdateTaskRequest {
    const patch = normalizePatch(patchInput)
    const parentId = toParentId(patch.parentId)
    const body: UpdateTaskRequest = {
      title: patch.title,
      description: patch.description,
      status: patch.status,
      priority: patch.priority,
      assigneeKeys: patch.assigneeKeys,
      dueDate: toApiDate(patch.dueDate),
      clearDueDate: patch.clearDueDate,
      clearParent: patch.clearParent,
      plannedStartDate: toApiDate(patch.plannedStartDate),
      clearPlannedStart: patch.clearPlannedStart,
      progressPercent: patch.progressPercent,
      ...(patch.labels !== undefined ? { labels: patch.labels } : {})
    }
    if (patch.clearParent === true) {
      delete body.parentId
    } else if (parentId !== undefined) {
      body.parentId = parentId
    }
    return body
  }

  const nonStatusFilteredTasks = computed(() => {
    let result = [...tasks.value].sort((a, b) => b.updatedAt - a.updatedAt)
    const titleQuery = searchQuery.value.trim().toLowerCase()
    if (titleQuery) {
      result = result.filter((t) => t.title.toLowerCase().includes(titleQuery))
    }
    const priorityList = filterPriorityList.value
    if (priorityList.length > 0) {
      const wanted = new Set(priorityList)
      result = result.filter((t) => wanted.has(t.priority))
    }
    const assigneeList = filterAssigneeList.value
    if (assigneeList.length > 0) {
      const wanted = new Set(assigneeList)
      result = result.filter((task) => task.assignees.length === 0
        ? wanted.has('unassigned')
        : task.assignees.some((assignee) => wanted.has(assignee.key)))
    }
    if (filterLabelNames.value.length) {
      const names = new Set(filterLabelNames.value)
      result = result.filter(task => task.labels?.some(label => names.has(label.name)))
    }
    const labelIds = filterLabelIds.value
    if (labelIds.length > 0) {
      const wanted = new Set(labelIds)
      result = result.filter((t) => t.labels?.some((l) => wanted.has(l.id)))
    }
    return result
  })

  // 统计与列表共享范围和其他条件；状态条件只影响列表，不缩窄其他状态的计数。
  const statusCandidates = computed(() =>
    applyTaskScope(nonStatusFilteredTasks.value, useViewModeStore().viewConfig.scope)
  )
  const statusStatistics = computed(() => {
    const counts: Record<Status, number> = {
      backlog: 0, todo: 0, in_progress: 0, in_review: 0, done: 0, canceled: 0, duplicate: 0
    }
    for (const task of statusCandidates.value) counts[task.status] += 1
    return {
      total: statusCandidates.value.length,
      items: scopeStatuses(useViewModeStore().viewConfig.scope).map((status) => ({ status, count: counts[status] }))
    }
  })
  const filteredTasks = computed(() => {
    if (filterStatusList.value.length === 0) return statusCandidates.value
    const wanted = new Set(filterStatusList.value)
    return statusCandidates.value.filter((task) => wanted.has(task.status))
  })

  const groupedTasks = computed(() => {
    const list = filteredTasks.value
    return {
      todo: list.filter((t) => t.status === 'todo'),
      in_progress: list.filter((t) => t.status === 'in_progress'),
      done: list.filter((t) => t.status === 'done')
    }
  })

  const isEmpty = computed(() => tasks.value.length === 0)
  const isFilterEmpty = computed(
    () => tasks.value.length > 0 && filteredTasks.value.length === 0
  )

  /**
   * 子任务变更后，父级详情预加载快照已经不能代表当前子任务状态。
   * 同时失效所有祖先快照，确保从任意层级面包屑返回时重新读取子任务列表。
   */
  function invalidateAncestorDetailSnapshots(parentNumericId: string | number | null | undefined) {
    let currentParentId = parentNumericId
    const visitedParentIds = new Set<string>()
    while (currentParentId != null) {
      const parentId = String(currentParentId)
      if (visitedParentIds.has(parentId)) return
      visitedParentIds.add(parentId)

      const parent = tasks.value.find(
        (task) => task.numericId != null && String(task.numericId) === parentId
      )
      if (parent == null) return
      invalidateTaskDetailSnapshot(parent.id)
      currentParentId = parent.parentId
    }
  }

  function recomputeParentSubIssueProgress(parentNumericId: string | number | null | undefined) {
    if (parentNumericId == null) return
    // 我的任务可能只含部分子任务，不能用不完整的结果覆盖服务端进度。
    if (query.value.scope === 'mine' && loadedViewKey.value === viewKey.value) {
      invalidateAncestorDetailSnapshots(parentNumericId)
      return
    }
    const parentIdStr = String(parentNumericId)
    const parentIndex = tasks.value.findIndex((task) => String(task.numericId) === parentIdStr)
    if (parentIndex === -1) return

    const children = tasks.value.filter((task) => task.parentId != null && String(task.parentId) === parentIdStr)
    const terminalStatuses = new Set<Status>(['done', 'canceled', 'duplicate'])
    const completedChildren = children.filter((task) => terminalStatuses.has(task.status)).length
    const parent = tasks.value[parentIndex]
    if (!parent) return

    tasks.value[parentIndex] = {
      ...parent,
      subIssueCount: children.length,
      completedSubIssueCount: completedChildren
    }
    invalidateAncestorDetailSnapshots(parentNumericId)
  }

  function mergeAutoCompletedAncestors(changes: TaskAncestorStateChange[]) {
    for (const change of changes) {
      const index = getTaskIndexById(change.id)
      if (index === -1) continue
      const current = tasks.value[index]
      if (current == null) continue
      const next: Task = {
        ...current,
        status: change.status,
        progressPercent: change.progressPercent,
        completedAt: change.completedAt,
        updatedAt: change.updatedAt
      }
      const lane = saveLanes.get(change.id)
      if (lane?.ackBase != null) {
        // Only acknowledge fields authored by the server-side ancestor transition;
        // unrelated optimistic edits in the current row must remain rollback-capable.
        lane.ackBase = {
          ...lane.ackBase,
          status: change.status,
          progressPercent: change.progressPercent,
          completedAt: change.completedAt,
          updatedAt: change.updatedAt
        }
        syncLaneRow(change.id)
        continue
      }
      tasks.value[index] = next
      cacheTask(next)
      recomputeParentSubIssueProgress(next.parentId)
    }
    syncCurrentProjectSnapshot()
  }

  async function fetchTasks() {
    const version = ++requestVersion
    const projects = useProjectStore()
    const unavailableFilter = projects.activeProjectId == null && globalProjectIds.value.some(id =>
      !Number.isSafeInteger(id) || id <= 0 || projects.isArchived(id)
      || (projects.loaded && !projects.activeProjects.some(project => project.id === id)))
    if (unavailableFilter) {
      tasks.value = []
      snapshot = null
      loadedViewKey.value = null
      isLoading.value = false
      error.value = translate('taskWorkspace.unavailableFilter')
      return
    }
    const key = viewKey.value
    const current = () => version === requestVersion && key === viewKey.value
    isLoading.value = true
    error.value = null
    tasks.value = snapshot?.key === key ? snapshot.tasks.map(cloneTask) : []
    try {
      const list = await taskApi.list({ ...query.value, topLevelOnly: false })
      if (!current()) return
      const mergedList = list.map(mergeTaskWithCachedDetail)
      tasks.value = mergedList
      loadedViewKey.value = key
      cacheTasks(mergedList)
      for (const task of mergedList) {
        const lane = saveLanes.get(task.id)
        if (!lane) continue
        if (lane.inFlightPatch || lane.pendingPatch) syncLaneRow(task.id)
        else lane.ackBase = cloneTask(task)
      }
      syncCurrentProjectSnapshot()
    } catch (err: unknown) {
      if (!current()) return
      error.value = err instanceof Error
        ? err.message
        : translate('taskStore.errors.loadFailed', undefined, 'Failed to load tasks.')
    } finally {
      if (current()) isLoading.value = false
    }
  }

  async function fetchTaskByKey(taskKey: string): Promise<Task> {
    const account = accountVersion
    const move = moveVersion
    const task = await taskApi.get(taskKey)
    if (account !== accountVersion || move !== moveVersion) throw new Error(translate('taskWorkspace.unavailable'))
    cacheTask(task)
    if (!belongsToView(task) || (loadedViewKey.value != null && loadedViewKey.value !== viewKey.value)) return task
    const index = tasks.value.findIndex((item) => item.id === task.id)
    if (index === -1) {
      tasks.value = [task, ...tasks.value]
    } else {
      tasks.value[index] = task
    }
    const lane = saveLanes.get(task.id)
    if (lane != null && lane.inFlightPatch == null && lane.pendingPatch == null) {
      lane.ackBase = cloneTask(task)
      lane.hasUnsavedFailure = false
    }
    return task
  }

  /** 拉取指定父任务的子任务（parentId 为父任务数据库 id） */
  async function fetchSubIssues(parentNumericId: number, projectIdOverride?: number | null): Promise<Task[]> {
    const projectStore = useProjectStore()
    const projectId = projectIdOverride ?? projectStore.activeProjectId
    if (projectId == null) return []
    const list = await taskApi.list({ scope: 'all', projectIds: [projectId], parentId: parentNumericId })
    return list
  }

  /** parentId 为父任务数据库 id（number），非 task_key */
  async function createTask(
    data: Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'parentId' | 'labels' | 'assignees'> & {
      projectId: number
      assigneeKeys: string[]
      parentId?: number | null
      labels?: TaskCreateLabel[]
    }
  ) {
    const projectId = data.projectId
    if (projectId == null) throw new Error(translate('taskStore.errors.noProject', undefined, 'No project selected.'))
    if (!data.title.trim()) throw new Error(translate('taskStore.errors.titleRequired', undefined, 'Task title is required.'))
    // 创建错误交给发起表单处理，不覆盖后台空间的加载状态。
    if (useProjectStore().isArchived(projectId)) throw new Error(translate('taskWorkspace.readOnly'))
    const account = accountVersion
    const mutation = await taskApi.create({
      projectId,
      title: data.title,
      description: data.description,
      status: data.status,
      priority: data.priority,
      assigneeKeys: data.assigneeKeys,
      dueDate: toApiDate(data.dueDate),
      plannedStartDate: toApiDate(data.plannedStartDate),
      parentId: data.parentId ?? undefined,
      progressPercent: data.progressPercent ?? 0,
      labels: data.labels?.map((label) => (label.id != null ? { id: label.id } : { name: label.name }))
    })
    const newTask = mutation.task
    if (account !== accountVersion || !belongsToView(newTask)) return newTask
    if (loadedViewKey.value != null && loadedViewKey.value !== viewKey.value) {
      if (isLoading.value) void fetchTasks()
      return newTask
    }
    tasks.value = [newTask, ...tasks.value.filter(row => row.id !== newTask.id)]
    cacheTask(newTask)
    recomputeParentSubIssueProgress(newTask.parentId)
    mergeAutoCompletedAncestors(mutation.autoCompletedAncestors)
    syncCurrentProjectSnapshot()
    if (isLoading.value) void fetchTasks()
    return newTask
  }

  async function moveTask(taskKey: string, targetProjectId: number) {
    const account = accountVersion
    const sourceProjectId = taskByKeyCache.value[taskKey]?.projectId ?? tasks.value.find(task => task.id === taskKey)?.projectId
    const projects = useProjectStore()
    if (projects.isArchived(sourceProjectId) || projects.isArchived(targetProjectId)) {
      throw new Error(translate('taskWorkspace.readOnly'))
    }
    const result = await taskApi.move(taskKey, targetProjectId)
    if (account !== accountVersion) throw new Error(translate('taskWorkspace.unavailable'))
    moveVersion++
    requestVersion++
    snapshot = null
    loadedViewKey.value = null
    isLoading.value = false
    const keys = new Set(result.tasks.map(task => task.oldTaskKey))
    const favorites = useFavoriteStore()
    for (const key of keys) {
      invalidateAncestorDetailSnapshots(taskByKeyCache.value[key]?.parentId)
      invalidateTaskDetailSnapshot(key)
      delete taskByKeyCache.value[key]
      saveLanes.delete(key)
      favorites.removeFavorite(key)
    }
    tasks.value = tasks.value.filter(task => !keys.has(task.id))
    if (currentTaskId.value && keys.has(currentTaskId.value)) currentTaskId.value = null
    lastStatusUpdate.value = null
    const assignees = useAssigneeStore()
    assignees.invalidateProjectAssignees(result.sourceProjectId)
    assignees.invalidateProjectAssignees(result.targetProjectId)
    // 导航到新编号时会拉取目标项目；原视角和收藏独立刷新。
    void fetchTasks()
    void favorites.fetchFavorites().catch(() => undefined)
    return result
  }

  /**
   * 同步合并到内存任务列表（不请求网络）。
   */
  function applyLocalTaskPatch(id: string, updates: TaskUpdatePatch) {
    const index = getTaskIndexById(id)
    if (index === -1) return
    const current = tasks.value[index]
    if (current == null) return
    const next = applyPatchToTask(current, updates)
    upsertTaskRow(id, next)
  }

  async function pumpTaskLane(id: string): Promise<void> {
    const lane = getOrCreateLane(id)
    if (lane.inFlightPromise != null || lane.pendingPatch == null || lane.ackBase == null) return

    lane.inFlightPatch = lane.pendingPatch
    lane.pendingPatch = null
    lane.inFlightIntents = lane.pendingIntents
    lane.pendingIntents = []
    syncLaneRow(id)
    const requestBody = toUpdateRequest(lane.inFlightPatch)
    const previousStatus = lane.ackBase.status
    const isStatusChange = requestBody.status !== undefined && requestBody.status !== previousStatus
    let statusUpdate: TaskStatusUpdate | null = null
    if (isStatusChange) {
      lastStatusUpdate.value = { task: cloneTask(lane.ackBase), outcome: 'saving' }
    }

    // 前一笔标题保存失败后，负责人请求须按服务端确认的标题重新校验。
    const title = requestBody.title !== undefined ? requestBody.title : lane.ackBase.title
    const needsTitle = requestBody.title !== undefined || requestBody.assigneeKeys !== undefined
    const request = needsTitle && !title.trim()
      ? Promise.reject(new Error(translate('taskStore.errors.titleRequired', undefined, 'Task title is required.')))
      : taskApi.update(id, requestBody)
    lane.inFlightPromise = request
      .then((mutation) => {
        const updated = mutation.task
        if (saveLanes.get(id) !== lane) {
          lane.inFlightIntents.splice(0).forEach(intent => intent.resolve(updated))
          return
        }
        mergeAutoCompletedAncestors(mutation.autoCompletedAncestors)
        lane.ackBase = cloneTask(updated)
        if (isStatusChange || updated.status !== previousStatus) {
          statusUpdate = { task: cloneTask(updated), outcome: 'saved' }
        }
        lane.hasUnsavedFailure = false
        lane.lastError = undefined
        const favorite = updated.favorited ?? tasks.value[getTaskIndexById(id)]?.favorited ?? false
        lane.ackBase.favorited = favorite
        syncLaneRow(id)
        const index = getTaskIndexById(id)
        const row = index === -1 ? lane.ackBase : tasks.value[index]!
        const intents = lane.inFlightIntents.splice(0)
        intents.forEach((intent) => intent.resolve(row))
      })
      .catch((err: unknown) => {
        const resolvedError =
          err instanceof Error
            ? err
            : new Error(translate('taskStore.errors.updateFailed', undefined, 'Failed to update task.'))
        lane.lastError = resolvedError
        lane.hasUnsavedFailure = true
        if (isStatusChange && lane.ackBase != null) {
          statusUpdate = { task: cloneTask(lane.ackBase), outcome: 'failed' }
        }
        const intents = lane.inFlightIntents.splice(0)
        intents.forEach((intent) => intent.reject(resolvedError))
      })
      .finally(() => {
        lane.inFlightPatch = null
        lane.inFlightPromise = null
        syncLaneRow(id)
        // 清除乐观补丁后发布结果，定位使用服务端确认后的排序与筛选结果。
        if (saveLanes.get(id) !== lane) return
        if (statusUpdate != null) lastStatusUpdate.value = statusUpdate
        if (isLoading.value) void fetchTasks()
      })

    await lane.inFlightPromise
    if (lane.pendingPatch != null) {
      await pumpTaskLane(id)
    }
  }

  function enqueueTaskUpdate(
    id: string,
    updates: TaskUpdatePatch
  ): Promise<Task> {
    const lane = getOrCreateLane(id)
    if (lane.ackBase == null) {
      const index = getTaskIndexById(id)
      if (index === -1) {
        const cached = taskByKeyCache.value[id]
        if (cached == null) {
          return Promise.reject(new Error(`Task not found: ${id}`))
        }
        lane.ackBase = cloneTask(cached)
      } else {
        lane.ackBase = cloneTask(tasks.value[index]!)
      }
    }
    if (useProjectStore().isArchived(lane.ackBase.projectId)) {
      return Promise.reject(new Error(translate('taskWorkspace.readOnly')))
    }
    // 合并队列中的标题，校验负责人变更对应的任务标题。
    let title = lane.ackBase.title
    if (lane.inFlightPatch?.title !== undefined) title = lane.inFlightPatch.title
    if (lane.pendingPatch?.title !== undefined) title = lane.pendingPatch.title
    if (updates.title !== undefined) title = updates.title
    if ((updates.title !== undefined || updates.assigneeKeys !== undefined) && !title.trim()) {
      return Promise.reject(new Error(translate('taskStore.errors.titleRequired', undefined, 'Task title is required.')))
    }
    lane.pendingPatch = mergePatches(lane.pendingPatch, updates)
    const p = new Promise<Task>((resolve, reject) => {
      lane.pendingIntents.push({ resolve, reject })
    })
    syncLaneRow(id)
    void pumpTaskLane(id)
    return p
  }

  async function updateTask(id: string, updates: TaskUpdatePatch) {
    return enqueueTaskUpdate(id, updates)
  }

  function flushTask(id: string): void {
    void pumpTaskLane(id)
  }

  async function drainTask(id: string, opts?: { timeoutMs?: number }): Promise<DrainResult> {
    const lane = saveLanes.get(id)
    const index = getTaskIndexById(id)
    if (!lane) {
      const fallback = index === -1 ? taskByKeyCache.value[id] : tasks.value[index]
      if (fallback == null) {
        throw new Error(`Task not found: ${id}`)
      }
      return { ok: true, task: fallback }
    }
    const timeoutMs = opts?.timeoutMs ?? 5000
    const startedAt = Date.now()
    while (true) {
      const idle = lane.inFlightPatch == null && lane.pendingPatch == null && lane.inFlightPromise == null
      const currentIndex = getTaskIndexById(id)
      const currentTask = currentIndex === -1 ? lane.ackBase : tasks.value[currentIndex] ?? lane.ackBase
      if (idle) {
        if (currentTask == null) {
          throw new Error(`Task not found: ${id}`)
        }
        if (lane.hasUnsavedFailure) {
          return {
            ok: false,
            reason: 'save_failed',
            task: currentTask,
            lastError: lane.lastError
          }
        }
        return { ok: true, task: currentTask }
      }
      if (Date.now() - startedAt >= timeoutMs) {
        if (currentTask == null) {
          throw new Error(`Task not found: ${id}`)
        }
        return {
          ok: false,
          reason: 'timeout',
          task: currentTask,
          lastError: lane.lastError
        }
      }
      if (lane.inFlightPromise != null) {
        await lane.inFlightPromise
      } else {
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
    }
  }

  async function transitionTask(id: string, newStatus: Status) {
    return updateTask(id, { status: newStatus })
  }

  /** 项目内删除标签定义后，从内存中所有该项目的任务上摘掉该标签 */
  function stripProjectLabelFromTasks(projectId: number, labelId: number) {
    for (let i = 0; i < tasks.value.length; i++) {
      const t = tasks.value[i]
      if (t == null || t.projectId !== projectId) continue
      const labels = t.labels
      if (labels == null || labels.length === 0) continue
      const nextLabels = labels.filter((l) => l.id !== labelId)
      if (nextLabels.length === labels.length) continue
      const next = { ...t, labels: nextLabels, updatedAt: Date.now() }
      tasks.value[i] = next
      recomputeParentSubIssueProgress(t.parentId)
      if (next.favorited) {
        useFavoriteStore().syncTask(next)
      }
    }
    filterLabelIds.value = filterLabelIds.value.filter((id) => id !== labelId)
  }

  function toggleFilterStatus(status: Status) {
    const cur = filterStatusList.value
    const i = cur.indexOf(status)
    if (i === -1) filterStatusList.value = [...cur, status]
    else filterStatusList.value = cur.filter((s) => s !== status)
  }

  function toggleFilterPriority(priority: Priority) {
    const cur = filterPriorityList.value
    const i = cur.indexOf(priority)
    if (i === -1) filterPriorityList.value = [...cur, priority]
    else filterPriorityList.value = cur.filter((p) => p !== priority)
  }

  function toggleFilterAssignee(item: AssigneeFilterItem) {
    const current = filterAssigneeList.value
    filterAssigneeList.value = current.includes(item)
      ? current.filter((candidate) => candidate !== item) : [...current, item]
  }

  function toggleFilterLabelId(labelId: number) {
    const cur = filterLabelIds.value
    const i = cur.indexOf(labelId)
    if (i === -1) filterLabelIds.value = [...cur, labelId]
    else filterLabelIds.value = cur.filter((id) => id !== labelId)
  }

  function removeFilterLabelId(labelId: number) {
    filterLabelIds.value = filterLabelIds.value.filter((id) => id !== labelId)
  }

  function clearIssueFilters() {
    searchQuery.value = ''
    filterStatusList.value = []
    filterPriorityList.value = []
    filterAssigneeList.value = []
    filterLabelIds.value = []
    filterLabelNames.value = []
  }

  return {
    tasks,
    taskByKeyCache,
    isLoading,
    error,
    lastStatusUpdate,
    currentTaskId,
    searchQuery,
    filterStatusList,
    filterPriorityList,
    filterAssigneeList,
    filterLabelIds,
    filterLabelNames,
    labelFilterCount,
    currentTask,
    filteredTasks,
    statusStatistics,
    groupedTasks,
    isEmpty,
    isFilterEmpty,
    globalScope,
    globalProjectIds,
    setGlobalView,
    moveTask,
    fetchTasks,
    fetchTaskByKey,
    fetchSubIssues,
    createTask,
    applyLocalTaskPatch,
    enqueueTaskUpdate,
    updateTask,
    flushTask,
    drainTask,
    transitionTask,
    stripProjectLabelFromTasks,
    toggleFilterStatus,
    toggleFilterPriority,
    toggleFilterAssignee,
    toggleFilterLabelId,
    removeFilterLabelId,
    clearIssueFilters
  }
})
