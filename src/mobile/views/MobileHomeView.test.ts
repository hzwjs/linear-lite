import { createApp, nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import MobileHomeView from './MobileHomeView.vue'

vi.mock('../../store/authStore', () => ({
  useAuthStore: () => ({ currentUser: { id: 1, username: '用户' } })
}))
vi.mock('../../store/projectStore', () => ({
  useProjectStore: () => ({ activeProjectId: 1, projects: [{ id: 1, name: '项目' }] })
}))
vi.mock('../../store/taskStore', () => ({
  useTaskStore: () => ({
    isLoading: false,
    error: '',
    tasks: [{ id: 'PROJ-1', title: '项目任务', status: 'todo', priority: 'medium', assignees: [{ key: 'user:2', name: '同事' }, { key: 'user:1', name: '用户' }] }]
  })
}))

describe('mobile task search', () => {
  afterEach(() => { document.body.innerHTML = '' })

  it('clears the search text when the empty-state action is used', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(MobileHomeView, { focusSearchToken: 0 })
    app.mount(host)
    const search = host.querySelector<HTMLInputElement>('input[type="search"]')!
    search.value = '不存在的任务'
    search.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    expect(host.textContent).toContain('没有符合条件的任务')
    host.querySelector<HTMLButtonElement>('.mobile-empty-state button')!.click()
    await nextTick()

    expect(search.value).toBe('')
    expect(host.textContent).toContain('项目任务')
    app.unmount()
  })
})
