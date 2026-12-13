import { createApp, nextTick, reactive } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Task } from '../../types/domain'
import MobileTaskDetailView from './MobileTaskDetailView.vue'

const fixtures = vi.hoisted(() => ({
  task: {
    id: 'PROJ-1', projectId: 1,
    title: '项目任务',
    status: 'todo',
    priority: 'medium',
    assignees: [{ key: 'user:1', name: 'Alice' }],
    dueDate: new Date(2020, 0, 1, 12).getTime(),
    createdAt: 0,
    updatedAt: 0
  },
  archivedAt: null as string | null,
  taskStore: {} as Record<string, unknown>
}))

vi.mock('../../store/taskStore', () => ({ useTaskStore: () => fixtures.taskStore }))
vi.mock('../../store/projectStore', () => ({
  useProjectStore: () => ({ activeProjectId: 77, projects: [{ id: 1, name: 'Team', archivedAt: fixtures.archivedAt }] })
}))
vi.mock('../../store/favoriteStore', () => ({
  useFavoriteStore: () => ({ isFavorite: () => false })
}))
vi.mock('../../store/assigneeStore', () => ({
  useAssigneeStore: () => ({
    optionsByProject: { 1: [{ key: 'user:1', name: 'Alice' }, { key: 'external:2', name: 'Bob' }] },
    fetchProjectAssignees: vi.fn().mockResolvedValue([])
  })
}))
vi.mock('../../services/api/taskComments', () => ({
  taskCommentsApi: { list: vi.fn().mockResolvedValue([]) }
}))
vi.mock('../../services/api/attachments', () => ({
  attachmentsApi: { list: vi.fn().mockResolvedValue([]) }
}))

afterEach(() => {
  fixtures.archivedAt = null
  document.body.innerHTML = ''
})

describe('mobile task detail assignees', () => {
  it('adds an external owner without removing the current owner and clears the set on request', async () => {
    const task = reactive({ ...fixtures.task }) as Task
    const updateTask = vi.fn(async (_taskId: string, patch: { assigneeKeys: string[] }) => {
      task.assignees = patch.assigneeKeys.map((key) => ({ key, name: key === 'user:1' ? 'Alice' : 'Bob' }))
      return task
    })
    fixtures.taskStore = {
      tasks: [task], taskByKeyCache: { [task.id]: task }, fetchTaskByKey: vi.fn().mockResolvedValue(task), updateTask
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(MobileTaskDetailView, { taskId: task.id })
    app.mount(host)
    try {
      await vi.waitFor(() => expect(host.querySelector('.mobile-task-facts')).not.toBeNull())
      host.querySelector<HTMLButtonElement>('.mobile-task-facts')!.click()
      await nextTick()
      const field = document.querySelector<HTMLDetailsElement>('.mobile-assignee-field')!
      field.open = true
      const bob = [...field.querySelectorAll('label')].find((item) => item.textContent?.includes('Bob'))!
      bob.querySelector<HTMLInputElement>('input')!.click()
      await vi.waitFor(() => expect(field.querySelector('summary')?.textContent).toContain('Alice, Bob'))
      expect(updateTask).toHaveBeenNthCalledWith(1, task.id, { assigneeKeys: ['user:1', 'external:2'] })

      field.querySelector<HTMLButtonElement>('.mobile-assignee-clear')!.click()
      await vi.waitFor(() => expect(field.querySelector('summary')?.textContent).toContain('未分配'))
      expect(updateTask).toHaveBeenNthCalledWith(2, task.id, { assigneeKeys: [] })
    } finally {
      app.unmount()
    }
  })
})

describe('mobile task detail due-date tone', () => {
  it('updates the summary and date picker when an overdue task becomes a terminal status', async () => {
    const task = reactive({ ...fixtures.task }) as Task
    fixtures.taskStore = {
      tasks: [task],
      taskByKeyCache: { [task.id]: task },
      fetchTaskByKey: vi.fn().mockResolvedValue(task)
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(MobileTaskDetailView, { taskId: task.id })
    app.mount(host)
    await vi.waitFor(() => expect(host.querySelector('.mobile-task-fact-due')).not.toBeNull())

    expect(host.querySelector('.mobile-task-fact-due')?.classList.contains('is-danger')).toBe(true)
    host.querySelector<HTMLButtonElement>('.mobile-task-facts')!.click()
    await nextTick()
    expect(document.querySelector('.mobile-date-control')?.classList.contains('is-danger')).toBe(true)

    task.status = 'done'
    await nextTick()
    expect(host.querySelector('.mobile-task-fact-due')?.classList.contains('is-neutral')).toBe(true)
    expect(document.querySelector('.mobile-date-control')?.classList.contains('is-neutral')).toBe(true)
    app.unmount()
  })
})

describe('archived task details', () => {
  it('retains the real project and assignees while hiding every write affordance', async () => {
    fixtures.archivedAt = '2026-12-13T02:00:00Z'
    const task = reactive({ ...fixtures.task }) as Task
    fixtures.taskStore = {
      tasks: [], taskByKeyCache: { [task.id]: task }, fetchTaskByKey: vi.fn().mockResolvedValue(task)
    }
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(MobileTaskDetailView, { taskId: task.id })
    app.mount(host)
    try {
      await vi.waitFor(() => expect(host.textContent).toContain('已归档 · 只读'))
      expect(host.textContent).toContain('Team')
      expect(host.textContent).toContain('Alice')
      expect(host.querySelector<HTMLButtonElement>('.mobile-task-facts')?.disabled).toBe(true)
      expect(host.querySelector('input[type=file], .mobile-comment-composer, .mobile-detail-edit-button, [aria-label="收藏任务"], [aria-label="更多操作"]')).toBeNull()
    } finally {
      app.unmount()
    }
  })
})
