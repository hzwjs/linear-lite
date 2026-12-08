import { createApp, nextTick, reactive } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Task } from '../../types/domain'
import MobileTaskDetailView from './MobileTaskDetailView.vue'

const fixtures = vi.hoisted(() => ({
  task: {
    id: 'PROJ-1',
    title: '项目任务',
    status: 'todo',
    priority: 'medium',
    dueDate: new Date(2020, 0, 1, 12).getTime(),
    createdAt: 0,
    updatedAt: 0
  },
  taskStore: {} as Record<string, unknown>
}))

vi.mock('../../store/taskStore', () => ({ useTaskStore: () => fixtures.taskStore }))
vi.mock('../../store/projectStore', () => ({
  useProjectStore: () => ({ activeProjectId: null, projects: [] })
}))
vi.mock('../../store/favoriteStore', () => ({
  useFavoriteStore: () => ({ isFavorite: () => false })
}))
vi.mock('../../store/assigneeStore', () => ({
  useAssigneeStore: () => ({ optionsByProject: {} })
}))
vi.mock('../../services/api/taskComments', () => ({
  taskCommentsApi: { list: vi.fn().mockResolvedValue([]) }
}))
vi.mock('../../services/api/attachments', () => ({
  attachmentsApi: { list: vi.fn().mockResolvedValue([]) }
}))

afterEach(() => {
  document.body.innerHTML = ''
})

describe('mobile task detail due-date tone', () => {
  it('updates the summary and date picker when an overdue task becomes a terminal status', async () => {
    const task = reactive({ ...fixtures.task }) as Task
    fixtures.taskStore = {
      tasks: [task],
      taskByKeyCache: {},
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
