import { createApp, nextTick, reactive } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import MobileCreateTaskView from './MobileCreateTaskView.vue'

const fixtures = vi.hoisted(() => ({
  createTask: vi.fn(),
  assigneeStore: {} as Record<string, unknown>,
  options: [{ key: 'user:1', name: 'Alice' }, { key: 'user:2', name: 'Bob' }]
}))

vi.mock('../../store/authStore', () => ({ useAuthStore: () => ({ currentUser: { id: 1 } }) }))
vi.mock('../../store/projectStore', () => ({ useProjectStore: () => ({ activeProjectId: 7, activeProjects: [{ id: 7, name: 'Background', kind: 'STANDARD' }, { id: 1, kind: 'STANDARD', name: 'Team' }] }) }))
vi.mock('../../store/taskStore', () => ({ useTaskStore: () => ({ createTask: fixtures.createTask }) }))
vi.mock('../../store/assigneeStore', () => ({ useAssigneeStore: () => fixtures.assigneeStore }))

describe('mobile task creation assignees', () => {
  it('initializes the default owner when options arrive and submits the added owner', async () => {
    const optionsByProject = reactive<Record<number, typeof fixtures.options>>({})
    fixtures.assigneeStore = {
      optionsByProject,
      fetchProjectAssignees: async () => { optionsByProject[1] = fixtures.options }
    }
    fixtures.createTask.mockResolvedValue({ id: 'ENG-1', title: 'Plan', assignees: fixtures.options })
    const onDirty = vi.fn()
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(MobileCreateTaskView, { projectId: 1, onDirty })
    app.mount(host)
    try {
      await vi.waitFor(() => expect(host.querySelector('summary')?.textContent).toContain('Alice'))
      expect(onDirty.mock.calls).toEqual([[false]])

      const field = host.querySelector<HTMLDetailsElement>('.mobile-assignee-field')!
      field.open = true
      const bob = [...field.querySelectorAll('label')].find((item) => item.textContent?.includes('Bob'))!
      bob.querySelector<HTMLInputElement>('input')!.click()
      const titleInput = host.querySelector<HTMLTextAreaElement>('#mobile-task-title')!
      titleInput.value = 'Plan'
      titleInput.dispatchEvent(new Event('input', { bubbles: true }))
      await nextTick()

      host.querySelector<HTMLButtonElement>('.mobile-nav-save')!.click()
      expect(fixtures.createTask).toHaveBeenCalledWith(expect.objectContaining({
        projectId: 1, title: 'Plan', assigneeKeys: ['user:1', 'user:2']
      }))
    } finally {
      app.unmount()
      host.remove()
    }
  })
})
