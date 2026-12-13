import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useViewModeStore } from './viewModeStore'
import { useProjectStore } from './projectStore'
import { useAuthStore } from './authStore'
import { useFavoriteStore } from './favoriteStore'
import { useTaskStore } from './taskStore'
import { taskApi } from '../services/api/task'
import type { TaskMutationResult } from '../services/api/task'
import type { Task } from '../types/domain'
import { invalidateTaskDetailSnapshot } from '../utils/taskDetailPreload'

const mutation = (task: Task): TaskMutationResult => ({
  task,
  autoCompletedAncestors: []
})

async function flushStatusUpdateEvents() {
  await Promise.resolve()
  await Promise.resolve()
}

vi.mock('../services/api/task', () => ({
  taskApi: {
    get: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    listFavorites: vi.fn(),
    move: vi.fn(),
    update: vi.fn()
  }
}))

vi.mock('../utils/taskDetailPreload', () => ({
  invalidateTaskDetailSnapshot: vi.fn()
}))

describe('taskStore', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    useViewModeStore().setScope('all')
    vi.mocked(taskApi.list).mockReset()
    vi.mocked(taskApi.get).mockReset()
    vi.mocked(taskApi.create).mockReset()
    vi.mocked(taskApi.listFavorites).mockReset()
    vi.mocked(taskApi.move).mockReset()
    vi.mocked(taskApi.update).mockReset()
    vi.mocked(invalidateTaskDetailSnapshot).mockReset()
  })

  it('updates parent sub-issue progress immediately after a child transitions to done', async () => {
    const projectStore = useProjectStore()
    projectStore.setActiveProject(1)

    const store = useTaskStore()
    const parentTask = {
      id: 'ENG-1',
      numericId: 101,
      title: 'Parent',
      status: 'todo' as const,
      priority: 'medium' as const,
      assignees: [], createdAt: 1,
      updatedAt: 1,
      subIssueCount: 1,
      completedSubIssueCount: 0
    }
    const childTask = {
      id: 'ENG-2',
      numericId: 102,
      title: 'Child',
      status: 'todo' as const,
      priority: 'medium' as const,
      assignees: [], createdAt: 1,
      updatedAt: 1,
      parentId: '101'
    }
    store.tasks = [parentTask, childTask]

    vi.mocked(taskApi.update).mockResolvedValue(mutation({
      ...childTask,
      status: 'done',
      updatedAt: 2,
      completedAt: 2
    }))

    await store.transitionTask('ENG-2', 'done')

    expect(store.tasks.find((task) => task.id === 'ENG-1')).toMatchObject({
      subIssueCount: 1,
      completedSubIssueCount: 1
    })
  })

  it('publishes saving and saved feedback around a confirmed status transition', async () => {
    const store = useTaskStore()
    const task: Task = {
      id: 'ENG-STATUS-SAVE', title: 'Review task', status: 'todo', priority: 'medium',
      projectId: 1, assignees: [], createdAt: 1, updatedAt: 10
    }
    store.tasks = [task]
    let resolveApi!: (result: TaskMutationResult) => void
    vi.mocked(taskApi.update).mockReturnValue(new Promise((resolve) => { resolveApi = resolve }))

    const update = store.transitionTask(task.id, 'in_review')

    expect(store.lastStatusUpdate).toMatchObject({
      outcome: 'saving',
      task: { id: task.id, status: 'todo', updatedAt: 10 }
    })
    resolveApi(mutation({ ...task, status: 'in_review', updatedAt: 200 }))
    await update
    await flushStatusUpdateEvents()

    expect(store.lastStatusUpdate).toMatchObject({
      outcome: 'saved',
      task: { id: task.id, status: 'in_review', updatedAt: 200 }
    })
    expect(store.tasks[0]).toMatchObject({ status: 'in_review', updatedAt: 200 })
  })

  it('publishes failed status feedback after restoring the acknowledged state', async () => {
    const store = useTaskStore()
    const task: Task = {
      id: 'ENG-STATUS-FAIL', title: 'Review task', status: 'todo', priority: 'medium',
      assignees: [], createdAt: 1, updatedAt: 10
    }
    store.tasks = [task]
    vi.mocked(taskApi.update).mockRejectedValueOnce(new Error('network'))

    await expect(store.transitionTask(task.id, 'in_review')).rejects.toThrow('network')
    await flushStatusUpdateEvents()

    expect(store.lastStatusUpdate).toMatchObject({
      outcome: 'failed',
      task: { id: task.id, status: 'todo', updatedAt: 10 }
    })
    expect(store.tasks[0]).toMatchObject({ status: 'todo', updatedAt: 10 })
  })

  it('does not publish status feedback for an unrelated title save', async () => {
    const store = useTaskStore()
    const task: Task = {
      id: 'ENG-TITLE-SAVE', title: 'Before', status: 'todo', priority: 'medium',
      assignees: [], createdAt: 1, updatedAt: 10
    }
    store.tasks = [task]
    vi.mocked(taskApi.update).mockResolvedValueOnce(mutation({ ...task, title: 'After', updatedAt: 200 }))

    await store.updateTask(task.id, { title: 'After' })
    await flushStatusUpdateEvents()

    expect(store.lastStatusUpdate).toBeNull()
    expect(store.tasks[0]).toMatchObject({ title: 'After', updatedAt: 200 })
  })

  it('invalidates the parent detail snapshot after a child status transition', async () => {
    const projectStore = useProjectStore()
    projectStore.setActiveProject(1)

    const store = useTaskStore()
    const parent: Task = {
      id: 'ENG-PARENT',
      numericId: 101,
      title: 'Parent',
      status: 'todo',
      priority: 'medium',
      assignees: [], createdAt: 1,
      updatedAt: 1
    }
    const child: Task = {
      id: 'ENG-CHILD',
      numericId: 102,
      title: 'Child',
      status: 'todo',
      priority: 'medium',
      parentId: '101',
      assignees: [], createdAt: 1,
      updatedAt: 1
    }
    store.tasks = [parent, child]
    vi.mocked(taskApi.update).mockResolvedValueOnce(mutation({ ...child, status: 'done', updatedAt: 2 }))

    await store.transitionTask(child.id, 'done')

    expect(invalidateTaskDetailSnapshot).toHaveBeenCalledWith(parent.id)
  })

  it('merges server-confirmed ancestor completion and counts all terminal child statuses', async () => {
    const projectStore = useProjectStore()
    projectStore.setActiveProject(1)
    const store = useTaskStore()
    const parent: Task = {
      id: 'ENG-1', numericId: 101, title: 'Parent', status: 'todo', priority: 'medium',
      progressPercent: 20, assignees: [], createdAt: 1, updatedAt: 1, subIssueCount: 3, completedSubIssueCount: 2
    }
    const child: Task = {
      id: 'ENG-2', numericId: 102, title: 'Child', status: 'todo', priority: 'medium',
      parentId: '101', assignees: [], createdAt: 1, updatedAt: 1
    }
    const canceled: Task = {
      id: 'ENG-3', numericId: 103, title: 'Canceled', status: 'canceled', priority: 'medium',
      parentId: '101', assignees: [], createdAt: 1, updatedAt: 1
    }
    const duplicate: Task = {
      id: 'ENG-4', numericId: 104, title: 'Duplicate', status: 'duplicate', priority: 'medium',
      parentId: '101', assignees: [], createdAt: 1, updatedAt: 1
    }
    store.tasks = [parent, child, canceled, duplicate]
    vi.mocked(taskApi.update).mockResolvedValue({
      task: {
        ...child,
        status: 'done',
        progressPercent: 100,
        completedAt: 200,
        updatedAt: 200
      },
      autoCompletedAncestors: [{
        numericId: 101,
        id: 'ENG-1',
        status: 'done',
        progressPercent: 100,
        completedAt: 200,
        updatedAt: 200
      }]
    })

    await store.transitionTask('ENG-2', 'done')

    expect(store.tasks.find((task) => task.id === 'ENG-1')).toMatchObject({
      status: 'done',
      progressPercent: 100,
      completedSubIssueCount: 3
    })
  })

  it('serializes due date as local midnight when updating unrelated fields', async () => {
    const store = useTaskStore()
    const task: Task = {
      id: 'ENG-3',
      numericId: 103,
      title: 'Task',
      status: 'todo',
      priority: 'medium',
      dueDate: new Date('2026-03-10T00:00:00+08:00').getTime(),
      assignees: [], createdAt: 1,
      updatedAt: 1
    }
    store.tasks = [task]

    vi.mocked(taskApi.update).mockResolvedValue(mutation({
      ...task,
      assignees: [{ key: 'user:2', name: 'User 2' }],
      updatedAt: 2
    }))

    await store.updateTask('ENG-3', {
      assigneeKeys: ['user:2'],
      dueDate: task.dueDate
    })

    expect(taskApi.update).toHaveBeenCalledWith('ENG-3', expect.objectContaining({
      dueDate: '2026-03-10'
    }))
  })

  it('applies local task patch before API resolves', async () => {
    const store = useTaskStore()
    const task: Task = {
      id: 'ENG-4',
      numericId: 104,
      title: 'Old',
      status: 'todo',
      priority: 'medium',
      assignees: [], createdAt: 1,
      updatedAt: 100
    }
    store.tasks = [task]
    let resolveApi!: (value: TaskMutationResult) => void
    const deferred = new Promise<TaskMutationResult>((resolve) => {
      resolveApi = resolve
    })
    vi.mocked(taskApi.update).mockReturnValue(deferred)

    const done = store.updateTask('ENG-4', { title: 'New' })
    const row0 = () => store.tasks[0]
    expect(row0()).toBeDefined()
    expect(row0()!.title).toBe('New')
    expect(row0()!.updatedAt).toBeGreaterThanOrEqual(100)
    resolveApi(mutation({ ...task, title: 'New', updatedAt: 200 }))
    await done
    expect(row0()!.title).toBe('New')
    expect(row0()!.updatedAt).toBe(200)
  })

  const baseTask = (overrides: Partial<Task> & Pick<Task, 'id'>): Task => ({
    title: 'T',
    status: 'todo',
    priority: 'medium',
    assignees: [], createdAt: 1,
    updatedAt: 1,
    ...overrides
  })

  it('keeps the latest account, scope and project selection when requests finish out of order', async () => {
    const store = useTaskStore()
    const auth = useAuthStore()
    auth.currentUser = { id: 1, username: 'One' }
    let finish!: (tasks: Task[]) => void
    vi.mocked(taskApi.list).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const pending = store.fetchTasks()
    expect(taskApi.list).toHaveBeenCalledWith({ scope: 'mine', projectIds: [], topLevelOnly: false })
    store.setGlobalView('all', [3, 2, 2])
    vi.mocked(taskApi.list).mockResolvedValueOnce([baseTask({ id: 'ENG-1', projectId: 2 })])
    await store.fetchTasks()
    expect(taskApi.list).toHaveBeenLastCalledWith({ scope: 'all', projectIds: [2, 3], topLevelOnly: false })
    finish([baseTask({ id: 'OLD-1', projectId: 1 })])
    await pending
    expect(store.tasks.map(task => task.id)).toEqual(['ENG-1'])
    auth.currentUser = { id: 2, username: 'Two' }
    vi.mocked(taskApi.list).mockRejectedValueOnce(new Error('Forbidden'))
    const next = store.fetchTasks()
    expect(store.tasks).toEqual([])
    await next
    expect(store.error).toBe('Forbidden')
    expect(store.tasks).toEqual([])
  })

  it('does not reuse a global snapshot after project access is revoked or broaden an invalid filter', async () => {
    const store = useTaskStore()
    const projects = useProjectStore()
    projects.loaded = true
    projects.projects = [{ id: 2, kind: 'STANDARD', name: 'Team', identifier: 'ENG',
      pinned: false, archivedAt: null, createdAt: '2025-01-01', creatorId: 1 }]
    store.setGlobalView('all')
    vi.mocked(taskApi.list).mockResolvedValueOnce([baseTask({ id: 'ENG-1', projectId: 2 })])
    await store.fetchTasks()
    projects.projects = []
    vi.mocked(taskApi.list).mockRejectedValueOnce(new Error('Offline'))
    const refreshing = store.fetchTasks()
    expect(store.tasks).toEqual([])
    await refreshing
    for (const ids of [[2], [Number.NaN], [-1]]) {
      store.setGlobalView('all', ids)
      await store.fetchTasks()
      expect(store.error).toBeTruthy()
      expect(store.tasks).toEqual([])
    }
    expect(taskApi.list).toHaveBeenCalledTimes(2)
  })

  it('keeps unassigned personal tasks and drops a team row after its final matching assignee leaves', async () => {
    useAuthStore().currentUser = { id: 5, username: 'Me' }
    const store = useTaskStore()
    const personal = baseTask({ id: 'P-1', projectId: 1, projectKind: 'PERSONAL' })
    const team = baseTask({ id: 'ENG-2', projectId: 2, projectKind: 'STANDARD',
      assignees: [{ key: 'user:5', name: 'Me' }, { key: 'user:8', name: 'Me' }] })
    vi.mocked(taskApi.list).mockResolvedValueOnce([team, personal])
    await store.fetchTasks()
    const reassigned = { ...team, assignees: [{ key: 'user:8', name: 'Me' }] }
    vi.mocked(taskApi.update).mockResolvedValueOnce(mutation(reassigned))
    await store.updateTask(team.id, { assigneeKeys: ['user:8'] })
    vi.mocked(taskApi.get).mockResolvedValueOnce(reassigned)
    await store.fetchTaskByKey(team.id)
    store.currentTaskId = team.id
    expect(store.currentTask?.projectId).toBe(2)
    expect(store.tasks.map(task => task.id)).toEqual([personal.id])
    vi.mocked(taskApi.update).mockResolvedValueOnce(mutation({ ...personal, title: 'New title' }))
    await store.updateTask(personal.id, { title: 'New title' })
    expect(store.tasks[0]?.title).toBe('New title')
  })

  it('keeps personal creations and their errors separate from a filtered team list', async () => {
    const store = useTaskStore()
    store.setGlobalView('all', [2])
    const team = baseTask({ id: 'ENG-2', projectId: 2 })
    vi.mocked(taskApi.list).mockResolvedValueOnce([team])
    await store.fetchTasks()
    const payload = { title: 'New', projectId: 1, assigneeKeys: [] as string[], priority: 'medium' as const, status: 'todo' as const }
    vi.mocked(taskApi.create).mockResolvedValueOnce(mutation(baseTask({ id: 'P-1', projectId: 1, projectKind: 'PERSONAL' })))
    await store.createTask(payload)
    vi.mocked(taskApi.create).mockRejectedValueOnce(new Error('Failed'))
    await expect(store.createTask(payload)).rejects.toThrow('Failed')
    expect(store.tasks.map(task => task.id)).toEqual([team.id])
    expect(store.error).toBeNull()
  })

  it('uses label names across projects without merging their write IDs', () => {
    const store = useTaskStore()
    store.tasks = [
      baseTask({ id: 'A-1', projectId: 1, labels: [{ id: 42, name: 'UI' }] }),
      baseTask({ id: 'B-2', projectId: 2, labels: [{ id: 9, name: 'UI' }] }),
      baseTask({ id: 'C-3', projectId: 3, labels: [{ id: 5, name: 'UX' }] })
    ]
    store.filterLabelNames = ['UI']
    expect(store.filteredTasks.map(task => task.labels?.[0]?.id)).toEqual([42, 9])
    store.clearIssueFilters()
    expect(store.labelFilterCount).toBe(0)
    expect(store.filteredTasks).toHaveLength(3)
  })

  it('clears moved subtree keys, including a late detail response, only after confirmation', async () => {
    const store = useTaskStore()
    const favorites = useFavoriteStore()
    useProjectStore().setActiveProject(2)
    const root = baseTask({ id: 'ENG-1', numericId: 10, projectId: 2 })
    const child = baseTask({ id: 'ENG-2', numericId: 11, parentId: '10', projectId: 2 })
    vi.mocked(taskApi.list).mockResolvedValueOnce([root, child]).mockResolvedValue([])
    vi.mocked(taskApi.listFavorites).mockResolvedValue([])
    await store.fetchTasks()
    favorites.upsertFavorite(child)
    store.currentTaskId = child.id
    vi.mocked(taskApi.move).mockRejectedValueOnce(new Error('Blocked'))
    await expect(store.moveTask(root.id, 3)).rejects.toThrow('Blocked')
    expect(store.currentTask?.id).toBe(child.id)
    expect(favorites.isFavorite(child.id)).toBe(true)
    let finish!: (task: Task) => void
    vi.mocked(taskApi.get).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const pending = store.fetchTaskByKey(root.id)
    const moved = { sourceProjectId: 2, targetProjectId: 3, descendantCount: 1, attachmentCount: 0,
      removedAssignees: [], tasks: [
        { id: 10, oldTaskKey: root.id, newTaskKey: 'NEW-3', projectId: 3 },
        { id: 11, oldTaskKey: child.id, newTaskKey: 'NEW-4', projectId: 3 }
      ] }
    vi.mocked(taskApi.move).mockResolvedValueOnce(moved)
    await expect(store.moveTask(root.id, 3)).resolves.toEqual(moved)
    expect(store.currentTaskId).toBeNull()
    expect(favorites.isFavorite(child.id)).toBe(false)
    finish(root)
    await expect(pending).rejects.toThrow()
    for (const key of [root.id, child.id]) {
      expect(invalidateTaskDetailSnapshot).toHaveBeenCalledWith(key)
      store.currentTaskId = key
      expect(store.currentTask).toBeNull()
    }
    expect(taskApi.listFavorites).toHaveBeenCalledTimes(1)
    expect(taskApi.list).toHaveBeenCalledTimes(2)
    expect(store.tasks).toEqual([])
  })

  it('allows archived single-project reads but blocks writes and aggregate selection', async () => {
    const store = useTaskStore()
    const projects = useProjectStore()
    projects.projects = [{ id: 2, kind: 'STANDARD', name: 'Team', identifier: 'ENG',
      pinned: false, archivedAt: '2026-01-01', createdAt: '2025-01-01', creatorId: 1 }]
    projects.setActiveProject(2)
    vi.mocked(taskApi.list).mockResolvedValueOnce([baseTask({ id: 'ENG-1', projectId: 2 })])
    await store.fetchTasks()
    expect(taskApi.list).toHaveBeenCalledWith({ scope: 'all', projectIds: [2], topLevelOnly: false })
    await expect(store.updateTask('ENG-1', { title: 'Modified' })).rejects.toThrow()
    await expect(store.createTask({ title: 'New', projectId: 2, assigneeKeys: [], priority: 'medium', status: 'todo' })).rejects.toThrow()
    await expect(store.moveTask('ENG-1', 3)).rejects.toThrow()
    await expect(store.moveTask('OTHER-1', 2)).rejects.toThrow()
    expect(taskApi.move).not.toHaveBeenCalled()
    expect(taskApi.update).not.toHaveBeenCalled()
    expect(taskApi.create).not.toHaveBeenCalled()
    projects.setActiveProject(null)
    store.setGlobalView('all', [2])
    await store.fetchTasks()
    expect(store.tasks).toEqual([])
    expect(store.error).toBeTruthy()
    expect(taskApi.list).toHaveBeenCalledTimes(1)
  })

  it('filters tasks by any assignee and includes unassigned tasks when selected', () => {
    const store = useTaskStore()
    store.tasks = [
      baseTask({ id: 'A', assignees: [{ key: 'user:1', name: 'One' }, { key: 'user:2', name: 'Two' }] }),
      baseTask({ id: 'B', assignees: [{ key: 'user:3', name: 'Three' }] }),
      baseTask({ id: 'C' })
    ]
    store.filterAssigneeList = ['user:2', 'unassigned']
    expect(new Set(store.filteredTasks.map((task) => task.id))).toEqual(new Set(['A', 'C']))
  })

  it('sends the complete assignee selection and displays the server result', async () => {
    const store = useTaskStore()
    const task = baseTask({ id: 'A', assignees: [{ key: 'user:1', name: 'One' }] })
    store.tasks = [task]
    let resolveUpdate!: (result: TaskMutationResult) => void
    vi.mocked(taskApi.update).mockReturnValueOnce(new Promise((resolve) => { resolveUpdate = resolve }))
    const update = store.updateTask('A', { assigneeKeys: ['user:1', 'user:2'] })
    expect(store.tasks[0]?.assignees).toEqual([{ key: 'user:1', name: 'One' }])
    const confirmed = [{ key: 'user:1', name: 'One' }, { key: 'user:2', name: 'Two' }]
    resolveUpdate(mutation({ ...task, assignees: confirmed }))
    await update
    expect(taskApi.update).toHaveBeenCalledWith('A', expect.objectContaining({ assigneeKeys: ['user:1', 'user:2'] }))
    expect(store.tasks[0]?.assignees).toEqual(confirmed)

    vi.mocked(taskApi.update).mockResolvedValueOnce(mutation({ ...task, assignees: [] }))
    await store.updateTask('A', { assigneeKeys: [] })
    expect(taskApi.update).toHaveBeenLastCalledWith('A', expect.objectContaining({ assigneeKeys: [] }))
    expect(store.tasks[0]?.assignees).toEqual([])
  })

  it('filters by single label id (OR)', () => {
    const store = useTaskStore()
    store.tasks = [
      baseTask({ id: 'A', labels: [{ id: 1, name: 'Bug' }] }),
      baseTask({ id: 'B', labels: [{ id: 2, name: 'Feat' }] }),
      baseTask({ id: 'C', labels: [] })
    ]
    store.filterLabelIds = [1]
    expect(store.filteredTasks.map((t) => t.id)).toEqual(['A'])
  })

  it('filters by multiple label ids as OR', () => {
    const store = useTaskStore()
    store.tasks = [
      baseTask({ id: 'A', labels: [{ id: 1, name: 'Bug' }] }),
      baseTask({ id: 'B', labels: [{ id: 2, name: 'Feat' }] }),
      baseTask({ id: 'C', labels: [] })
    ]
    store.filterLabelIds = [1, 2]
    expect(new Set(store.filteredTasks.map((t) => t.id))).toEqual(new Set(['A', 'B']))
  })

  it('combines label filter with status', () => {
    const store = useTaskStore()
    store.tasks = [
      baseTask({ id: 'A', status: 'todo', labels: [{ id: 1, name: 'Bug' }] }),
      baseTask({ id: 'B', status: 'done', labels: [{ id: 1, name: 'Bug' }] })
    ]
    store.filterLabelIds = [1]
    store.filterStatusList = ['todo']
    expect(store.filteredTasks.map((t) => t.id)).toEqual(['A'])
  })

  it('clearIssueFilters clears label ids', () => {
    const store = useTaskStore()
    store.filterLabelIds = [1]
    store.clearIssueFilters()
    expect(store.filterLabelIds).toEqual([])
  })

  it('stripProjectLabelFromTasks removes label id from filter selection', () => {
    const store = useTaskStore()
    store.tasks = [
      baseTask({ id: 'A', projectId: 10, labels: [{ id: 1, name: 'Bug' }] })
    ]
    store.filterLabelIds = [1]
    store.stripProjectLabelFromTasks(10, 1)
    expect(store.filterLabelIds).toEqual([])
  })

  it('fetchTasks clears tasks immediately and ignores stale responses after project switch', async () => {
    const projectStore = useProjectStore()
    projectStore.setActiveProject(1)

    let resolveP1!: (v: Task[]) => void
    const p1 = new Promise<Task[]>((r) => {
      resolveP1 = r
    })
    let resolveP2!: (v: Task[]) => void
    const p2 = new Promise<Task[]>((r) => {
      resolveP2 = r
    })
    vi.mocked(taskApi.list)
      .mockImplementationOnce(() => p1)
      .mockImplementationOnce(() => p2)

    const store = useTaskStore()
    store.tasks = [baseTask({ id: 'OLD', projectId: 1 })]

    const first = store.fetchTasks()
    expect(store.tasks).toEqual([])
    expect(store.isLoading).toBe(true)

    projectStore.setActiveProject(2)
    const second = store.fetchTasks()
    expect(store.tasks).toEqual([])
    expect(store.isLoading).toBe(true)

    resolveP2([baseTask({ id: 'P2', projectId: 2 })])
    await second
    expect(store.tasks.map((t) => t.id)).toEqual(['P2'])
    expect(store.isLoading).toBe(false)

    resolveP1([baseTask({ id: 'P1-STALE', projectId: 1 })])
    await first
    expect(store.tasks.map((t) => t.id)).toEqual(['P2'])
  })

  it('fetchTasks keeps cached tasks for the active project while refreshing', async () => {
    const projectStore = useProjectStore()
    projectStore.setActiveProject(1)

    const store = useTaskStore()
    const cached = baseTask({ id: 'CACHED', projectId: 1, updatedAt: 10 })
    vi.mocked(taskApi.list).mockResolvedValueOnce([cached])
    await store.fetchTasks()

    let resolveRefresh!: (v: Task[]) => void
    const refresh = new Promise<Task[]>((resolve) => {
      resolveRefresh = resolve
    })
    vi.mocked(taskApi.list).mockReturnValueOnce(refresh)

    const pending = store.fetchTasks()
    expect(store.tasks.map((t) => t.id)).toEqual(['CACHED'])
    expect(store.isLoading).toBe(true)

    resolveRefresh([baseTask({ id: 'FRESH', projectId: 1, updatedAt: 11 })])
    await pending
    expect(store.tasks.map((t) => t.id)).toEqual(['FRESH'])
    expect(store.isLoading).toBe(false)
  })

  it('does not hydrate another project snapshot before its fresh task request', async () => {
    const projectStore = useProjectStore()
    projectStore.setActiveProject(1)

    const store = useTaskStore()
    const firstTask = baseTask({ id: 'P1', projectId: 1 })
    vi.mocked(taskApi.list).mockResolvedValueOnce([firstTask])
    await store.fetchTasks()

    const cachedTask = baseTask({ id: 'P2-CACHED', projectId: 2 })
    localStorage.setItem('linear-lite:tasks:v1:2', JSON.stringify([cachedTask]))
    let resolveRefresh!: (tasks: Task[]) => void
    vi.mocked(taskApi.list).mockReturnValueOnce(new Promise<Task[]>((resolve) => {
      resolveRefresh = resolve
    }))

    projectStore.setActiveProject(2)
    const pending = store.fetchTasks()

    expect(store.tasks).toEqual([])

    resolveRefresh([baseTask({ id: 'P2-FRESH', projectId: 2 })])
    await pending
    expect(store.tasks.map((task) => task.id)).toEqual(['P2-FRESH'])
  })

  it('createTask displays the server-confirmed task after the API resolves', async () => {
    const projectStore = useProjectStore()
    projectStore.setActiveProject(1)

    const store = useTaskStore()
    let resolveCreate!: (v: TaskMutationResult) => void
    const create = new Promise<TaskMutationResult>((resolve) => {
      resolveCreate = resolve
    })
    vi.mocked(taskApi.create).mockReturnValueOnce(create)

    const done = store.createTask({
      projectId: 1,
      title: 'New task',
      description: '',
      status: 'todo',
      priority: 'medium',
      progressPercent: 0,
      assigneeKeys: []
    })

    expect(store.tasks).toEqual([])

    resolveCreate(mutation(baseTask({ id: 'ENG-NEW', title: 'New task', projectId: 1, updatedAt: 2 })))
    await done

    expect(store.tasks.map((t) => t.id)).toEqual(['ENG-NEW'])
  })

  it('rejects a blank title before creating a task with an assignee', async () => {
    useProjectStore().setActiveProject(1)
    const store = useTaskStore()

    await expect(store.createTask({
      projectId: 1,
      title: '  ', status: 'todo', priority: 'medium', assigneeKeys: ['user:2']
    })).rejects.toThrow()

    expect(taskApi.create).not.toHaveBeenCalled()
    expect(store.tasks).toEqual([])
  })

  it('rejects blank titles before updating or assigning a task', async () => {
    const store = useTaskStore()
    const task = baseTask({ id: 'ENG-BLANK', title: '  ' })
    store.tasks = [task]

    await expect(store.updateTask(task.id, { title: ' ', assigneeKeys: ['user:2'] })).rejects.toThrow()
    await expect(store.updateTask(task.id, { assigneeKeys: ['user:2'] })).rejects.toThrow()
    expect(taskApi.update).not.toHaveBeenCalled()

    vi.mocked(taskApi.update).mockResolvedValueOnce(mutation({ ...task, title: 'Valid', assignees: [{ key: 'user:2', name: 'User 2' }] }))
    await store.updateTask(task.id, { title: 'Valid', assigneeKeys: ['user:2'] })
    expect(taskApi.update).toHaveBeenCalledWith(task.id, expect.objectContaining({ title: 'Valid', assigneeKeys: ['user:2'] }))
  })

  it('does not insert personal tasks into the background team list', async () => {
    useProjectStore().setActiveProject(1)
    const store = useTaskStore()
    store.tasks = [baseTask({ id: 'TEAM-1', projectId: 1 })]
    vi.mocked(taskApi.create).mockResolvedValueOnce(mutation(baseTask({ id: 'PRIVATE-1', projectId: 9 })))
    await store.createTask({ projectId: 9, title: 'note', status: 'todo', priority: 'medium', assigneeKeys: [] })
    expect(taskApi.create).toHaveBeenCalledWith(expect.objectContaining({ projectId: 9 }))
    expect(store.tasks.map(t => t.id)).toEqual(['TEAM-1'])
  })

  it('createTask preserves the list when API fails', async () => {
    const projectStore = useProjectStore()
    projectStore.setActiveProject(1)

    const store = useTaskStore()
    store.tasks = [baseTask({ id: 'EXISTING', projectId: 1 })]
    vi.mocked(taskApi.create).mockRejectedValueOnce(new Error('create failed'))

    await expect(
      store.createTask({
        projectId: 1,
        title: 'New task',
        description: '',
        status: 'todo',
        priority: 'medium',
        progressPercent: 0,
        assigneeKeys: []
      })
    ).rejects.toThrow('create failed')

    expect(store.tasks.map((t) => t.id)).toEqual(['EXISTING'])
  })

  it('rolls back local optimistic patch without turning a save failure into a board load error', async () => {
    const store = useTaskStore()
    const task: Task = {
      id: 'ENG-ROLL',
      numericId: 901,
      title: 'Before',
      status: 'todo',
      priority: 'medium',
      assignees: [], createdAt: 1,
      updatedAt: 1
    }
    store.tasks = [task]
    vi.mocked(taskApi.update).mockRejectedValueOnce(new Error('network'))

    await expect(store.updateTask('ENG-ROLL', { title: 'After' })).rejects.toThrow('network')

    expect(store.tasks[0]?.title).toBe('Before')
    expect(store.error).toBeNull()
  })

  it('rolls back parentId optimistic patch and restores parent sub-issue counts on API failure', async () => {
    const projectStore = useProjectStore()
    projectStore.setActiveProject(1)

    const store = useTaskStore()
    const parent = {
      id: 'ENG-P',
      numericId: 201,
      title: 'Parent',
      status: 'todo' as const,
      priority: 'medium' as const,
      assignees: [], createdAt: 1,
      updatedAt: 1,
      subIssueCount: 1,
      completedSubIssueCount: 0
    }
    const child = {
      id: 'ENG-C',
      numericId: 202,
      title: 'Child',
      status: 'todo' as const,
      priority: 'medium' as const,
      assignees: [], createdAt: 1,
      updatedAt: 1,
      parentId: '201' as const
    }
    store.tasks = [parent, child]

    vi.mocked(taskApi.update).mockRejectedValueOnce(new Error('fail'))

    await expect(store.updateTask('ENG-C', { parentId: null })).rejects.toThrow('fail')

    expect(store.tasks.find((t) => t.id === 'ENG-C')?.parentId).toBe('201')
    expect(store.tasks.find((t) => t.id === 'ENG-P')).toMatchObject({
      subIssueCount: 1,
      completedSubIssueCount: 0
    })
  })

  it('clears private tasks and details on account change', async () => {
    const store = useTaskStore()
    vi.mocked(taskApi.get).mockResolvedValueOnce(baseTask({ id: 'PRIVATE-1', projectId: 9 }))
    await store.fetchTaskByKey('PRIVATE-1')
    store.currentTaskId = 'PRIVATE-1'
    expect(store.currentTask?.id).toBe('PRIVATE-1')
    window.dispatchEvent(new Event('linear-lite-auth-session-changed'))
    expect(store.tasks).toEqual([])
    expect(store.taskByKeyCache).toEqual({})
    expect(store.currentTask).toBeNull()
  })

  it('fetchTaskByKey upserts task by key', async () => {
    const store = useTaskStore()
    store.setGlobalView('all')
    store.tasks = [baseTask({ id: 'ENG-1', title: 'Old' })]

    vi.mocked(taskApi.get).mockResolvedValueOnce(baseTask({ id: 'ENG-1', title: 'Updated', projectId: 9 }))
    vi.mocked(taskApi.get).mockResolvedValueOnce(baseTask({ id: 'ENG-2', title: 'New', projectId: 9 }))

    const updated = await store.fetchTaskByKey('ENG-1')
    const created = await store.fetchTaskByKey('ENG-2')

    expect(updated.title).toBe('Updated')
    expect(created.title).toBe('New')
    expect(store.tasks.find((task) => task.id === 'ENG-1')?.title).toBe('Updated')
    expect(store.tasks.some((task) => task.id === 'ENG-2')).toBe(true)
  })

  it('keeps currentTask resolvable from cache when task list is temporarily cleared', async () => {
    const store = useTaskStore()
    store.currentTaskId = 'ENG-9'
    vi.mocked(taskApi.get).mockResolvedValueOnce(baseTask({ id: 'ENG-9', title: 'Detail', projectId: 7 }))

    await store.fetchTaskByKey('ENG-9')
    expect(store.currentTask?.id).toBe('ENG-9')

    store.tasks = []
    expect(store.currentTask?.id).toBe('ENG-9')
  })

  it('keeps cached task description when a lightweight list refresh arrives after detail', async () => {
    const projectStore = useProjectStore()
    projectStore.setActiveProject(7)
    const store = useTaskStore()
    store.currentTaskId = 'ENG-9'
    const detail = baseTask({
      id: 'ENG-9',
      title: 'Detail title',
      description: 'Large detail body',
      projectId: 7,
      updatedAt: 10
    })
    vi.mocked(taskApi.get).mockResolvedValueOnce(detail)
    vi.mocked(taskApi.list).mockResolvedValueOnce([
      baseTask({
        id: 'ENG-9',
        title: 'List title',
        description: undefined,
        projectId: 7,
        updatedAt: 11
      })
    ])

    await store.fetchTaskByKey('ENG-9')
    await store.fetchTasks()

    expect(store.currentTask).toMatchObject({
      id: 'ENG-9',
      title: 'List title',
      description: 'Large detail body',
      updatedAt: 11
    })
    expect(store.tasks[0]?.description).toBe('Large detail body')
  })

  it('keeps newer pending optimistic fields after older request succeeds', async () => {
    const store = useTaskStore()
    const task: Task = {
      id: 'ENG-L1',
      numericId: 1001,
      title: 'Init',
      status: 'todo',
      priority: 'medium',
      assignees: [], createdAt: 1,
      updatedAt: 1
    }
    store.tasks = [task]
    let resolveA!: (value: TaskMutationResult) => void
    const reqA = new Promise<TaskMutationResult>((resolve) => {
      resolveA = resolve
    })
    vi.mocked(taskApi.update).mockReturnValueOnce(reqA).mockResolvedValueOnce(mutation({
      ...task,
      title: 'B',
      updatedAt: 3
    }))

    const pA = store.updateTask('ENG-L1', { title: 'A' })
    const pB = store.updateTask('ENG-L1', { title: 'B' })
    expect(store.tasks[0]?.title).toBe('B')

    resolveA(mutation({ ...task, title: 'A', updatedAt: 2 }))
    await pA
    expect(store.tasks[0]?.title).toBe('B')
    await pB
    expect(store.tasks[0]?.title).toBe('B')
  })

  it('keeps pending optimistic fields after older request fails', async () => {
    const store = useTaskStore()
    const task: Task = {
      id: 'ENG-L2',
      numericId: 1002,
      title: 'Init',
      status: 'todo',
      priority: 'medium',
      assignees: [], createdAt: 1,
      updatedAt: 1
    }
    store.tasks = [task]
    let rejectA!: (reason?: unknown) => void
    const reqA = new Promise<TaskMutationResult>((_resolve, reject) => {
      rejectA = reject
    })
    vi.mocked(taskApi.update).mockReturnValueOnce(reqA).mockResolvedValueOnce(mutation({
      ...task,
      title: 'B',
      updatedAt: 3
    }))

    const pA = store.updateTask('ENG-L2', { title: 'A' })
    const pB = store.updateTask('ENG-L2', { title: 'B' })
    rejectA(new Error('fail A'))
    await expect(pA).rejects.toThrow('fail A')
    expect(store.tasks[0]?.title).toBe('B')
    await pB
    expect(store.tasks[0]?.title).toBe('B')
  })

  it('rejects queued assignment if the title update it depended on fails', async () => {
    const store = useTaskStore()
    const task = baseTask({ id: 'ENG-EMPTY', title: '  ', assignees: [] })
    store.tasks = [task]
    let rejectTitle!: (reason?: unknown) => void
    vi.mocked(taskApi.update).mockReturnValueOnce(new Promise((_resolve, reject) => { rejectTitle = reject }))

    const titleUpdate = store.updateTask(task.id, { title: 'Valid' })
    const assignment = store.updateTask(task.id, { assigneeKeys: ['user:2'] })
    const priority = store.updateTask(task.id, { priority: 'high' })
    const rejectedTitle = expect(titleUpdate).rejects.toThrow('title failed')
    const rejectedAssignment = expect(assignment).rejects.toThrow()
    const rejectedPriority = expect(priority).rejects.toThrow()
    rejectTitle(new Error('title failed'))
    await Promise.all([rejectedTitle, rejectedAssignment, rejectedPriority])

    expect(taskApi.update).toHaveBeenCalledTimes(1)
    expect(store.tasks[0]).toMatchObject({ title: '  ', assignees: [], priority: task.priority })
    expect(await store.drainTask(task.id)).toMatchObject({ ok: false, reason: 'save_failed' })
  })

  it('clears completedAt in optimistic overlay when status turns non-done', async () => {
    const store = useTaskStore()
    const doneTask: Task = {
      id: 'ENG-DERIVE',
      numericId: 1003,
      title: 'T',
      status: 'done',
      priority: 'medium',
      progressPercent: 100,
      completedAt: 999,
      assignees: [], createdAt: 1,
      updatedAt: 1
    }
    store.tasks = [doneTask]
    let resolveA!: (value: TaskMutationResult) => void
    const reqA = new Promise<TaskMutationResult>((resolve) => {
      resolveA = resolve
    })
    vi.mocked(taskApi.update).mockReturnValueOnce(reqA).mockResolvedValueOnce(mutation({
      ...doneTask,
      status: 'todo',
      progressPercent: 0,
      completedAt: null,
      updatedAt: 3
    }))

    const pA = store.updateTask('ENG-DERIVE', { status: 'done' })
    const pB = store.updateTask('ENG-DERIVE', { status: 'todo', progressPercent: 0 })
    resolveA(mutation({ ...doneTask, status: 'done', progressPercent: 100, completedAt: 1200, updatedAt: 2 }))
    await pA
    expect(store.tasks[0]?.status).toBe('todo')
    expect(store.tasks[0]?.completedAt).toBeFalsy()
    await pB
  })

  it('drainTask returns save_failed only when final intent remains unsaved', async () => {
    const store = useTaskStore()
    const task: Task = {
      id: 'ENG-DRAIN',
      numericId: 1004,
      title: 'Init',
      status: 'todo',
      priority: 'medium',
      assignees: [], createdAt: 1,
      updatedAt: 1
    }
    store.tasks = [task]

    vi.mocked(taskApi.update).mockRejectedValueOnce(new Error('x'))
    void store.updateTask('ENG-DRAIN', { title: 'X' }).catch(() => {})
    const r1 = await store.drainTask('ENG-DRAIN', { timeoutMs: 100 })
    expect(r1.ok).toBe(false)
    if (!r1.ok) expect(r1.reason).toBe('save_failed')

    vi.mocked(taskApi.update).mockRejectedValueOnce(new Error('a')).mockResolvedValueOnce(mutation({
      ...task,
      title: 'B',
      updatedAt: 3
    }))
    void store.updateTask('ENG-DRAIN', { title: 'A' }).catch(() => {})
    void store.updateTask('ENG-DRAIN', { title: 'B' }).catch(() => {})
    const r2 = await store.drainTask('ENG-DRAIN', { timeoutMs: 1000 })
    expect(r2.ok).toBe(true)
  })

  it('prefers clearParent over parentId in update payload', async () => {
    const store = useTaskStore()
    const task: Task = {
      id: 'ENG-PARENT',
      numericId: 1005,
      title: 'T',
      status: 'todo',
      priority: 'medium',
      parentId: '200',
      assignees: [], createdAt: 1,
      updatedAt: 1
    }
    store.tasks = [task]
    vi.mocked(taskApi.update).mockResolvedValueOnce(mutation({
      ...task,
      parentId: null,
      updatedAt: 2
    }))

    await store.updateTask('ENG-PARENT', { parentId: '300', clearParent: true })

    expect(taskApi.update).toHaveBeenCalledWith(
      'ENG-PARENT',
      expect.objectContaining({
        clearParent: true
      })
    )
    const body = vi.mocked(taskApi.update).mock.calls.at(-1)?.[1]
    expect(body).toBeDefined()
    expect(body?.parentId).toBeUndefined()
  })

  it('keeps optimistic labels valid when payload mixes {id} and {name}', async () => {
    const store = useTaskStore()
    const task: Task = {
      id: 'ENG-LABEL',
      numericId: 1006,
      title: 'T',
      status: 'todo',
      priority: 'medium',
      labels: [{ id: 1, name: 'Bug' }],
      assignees: [], createdAt: 1,
      updatedAt: 1
    }
    store.tasks = [task]
    let resolveApi!: (value: TaskMutationResult) => void
    const deferred = new Promise<TaskMutationResult>((resolve) => {
      resolveApi = resolve
    })
    vi.mocked(taskApi.update).mockReturnValueOnce(deferred)

    const done = store.updateTask('ENG-LABEL', {
      labels: [{ id: 1 }, { name: 'New Label' }]
    })

    const optimisticLabels = store.tasks[0]?.labels ?? []
    expect(optimisticLabels).toHaveLength(2)
    expect(optimisticLabels[0]).toEqual({ id: 1, name: 'Bug' })
    expect(optimisticLabels[1]?.name).toBe('New Label')
    expect(Number.isFinite(optimisticLabels[1]?.id)).toBe(true)
    expect(optimisticLabels[1]?.id).toBeLessThan(0)

    resolveApi(mutation({
      ...task,
      labels: [
        { id: 1, name: 'Bug' },
        { id: 2, name: 'New Label' }
      ],
      updatedAt: 2
    }))
    await done
  })
})
