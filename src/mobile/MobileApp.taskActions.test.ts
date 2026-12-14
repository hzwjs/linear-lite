import { createApp, nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MobileApp from './MobileApp.vue'

const fixtures = vi.hoisted(() => ({
  projects: [{ id: 1, name: '项目', identifier: 'PROJ', kind: 'STANDARD', archivedAt: null }],
  task: { id: 'PROJ-1', projectId: 1, title: '项目任务', status: 'todo', priority: 'medium', assignees: [{ key: 'user:2', name: '同事' }, { key: 'user:1', name: '用户' }] },
  toggleFavorite: vi.fn(),
  isFavorite: vi.fn(() => false)
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ path: '/', name: 'home', params: {} }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() })
}))
vi.mock('../store/authStore', () => ({
  useAuthStore: () => ({ isLoggedIn: false, currentUser: { id: 1, username: '用户' } })
}))
vi.mock('../store/projectStore', () => ({
  useProjectStore: () => ({ loaded: true, resetSession: vi.fn(), isArchived: () => false, setActiveProject: vi.fn(), activeProjectId: 1, projects: fixtures.projects, activeProjects: fixtures.projects })
}))
vi.mock('../store/taskStore', () => ({
  useTaskStore: () => ({ fetchTasks: vi.fn(), isLoading: false, error: '', tasks: [fixtures.task] })
}))
vi.mock('../store/favoriteStore', () => ({
  useFavoriteStore: () => ({ isFavorite: fixtures.isFavorite, toggleFavorite: fixtures.toggleFavorite })
}))
vi.mock('../store/notificationStore', () => ({
  useNotificationStore: () => ({ unreadCount: 0 })
}))

describe('mobile task actions', () => {
  afterEach(() => {
    vi.resetAllMocks()
    document.body.innerHTML = ''
  })

  it('keeps the action available after a failure and closes after a successful retry', async () => {
    fixtures.toggleFavorite.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(fixtures.task)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(MobileApp)
    app.component('router-view', { template: '<div />' })
    app.mount(host)
    await nextTick()

    host.querySelector<HTMLButtonElement>('.mobile-task-row-more')!.click()
    await nextTick()
    const action = document.querySelector<HTMLButtonElement>('.mobile-task-action')!
    expect(action.textContent).toContain('收藏任务')
    action.click()
    await Promise.resolve()
    await nextTick()
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('收藏状态更新失败')

    action.click()
    await Promise.resolve()
    await nextTick()
    expect(fixtures.toggleFavorite).toHaveBeenCalledTimes(2)
    expect(fixtures.toggleFavorite).toHaveBeenCalledWith(fixtures.task)
    await vi.waitFor(() => expect(document.querySelector('.mobile-task-action')).toBeNull())
    app.unmount()
  })
})
