import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import type { AssigneeOption, Task } from '../types/domain'
import { useAssigneeStore } from '../store/assigneeStore'
import TaskRowAssigneePicker from './TaskRowAssigneePicker.vue'

async function mountPicker(task: Task, assignees: AssigneeOption[], saveAssigneeKeys = vi.fn(async (_keys: string[]) => {})) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const pinia = createPinia()
  setActivePinia(pinia)
  useAssigneeStore().optionsByProject = { 1: assignees }
  const currentTask = ref(task)
  const app = createApp(defineComponent({
    setup: () => () => h(TaskRowAssigneePicker, { task: currentTask.value, saveAssigneeKeys })
  }))
  app.use(i18n)
  app.use(pinia)
  app.mount(host)
  await nextTick()
  return {
    host,
    currentTask,
    unmount() {
      app.unmount()
      host.remove()
    }
  }
}

describe('TaskRowAssigneePicker', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    vi.clearAllMocks()
    i18n.global.locale.value = 'en'
  })

  it('selected avatar trigger uses Chinese initials from getInitials()', async () => {
    const task: Task = {
      id: 'ENG-2',
      title: 't',
      status: 'todo',
      priority: 'low',
      createdAt: 0,
      updatedAt: 0,
      projectId: 1,
      assignees: [{ key: 'user:101', name: '黄志文' }]
    }
    const assignees: AssigneeOption[] = [{ key: 'user:101', name: '黄志文', principalType: 'human' }]
    const view = await mountPicker(task, assignees)
    try {
      const avatar = view.host.querySelector('.assignee-trigger .assignee-avatar') as HTMLElement
      expect(avatar).toBeTruthy()
      expect(avatar.textContent?.trim()).toBe('志文')
    } finally {
      view.unmount()
    }
  })

  it('keeps successive row selections while earlier saves return', async () => {
    const task: Task = {
      id: 'ENG-2', title: 't', status: 'todo', priority: 'low', createdAt: 0, updatedAt: 0,
      projectId: 1, assignees: []
    }
    const directory: AssigneeOption[] = [
      { key: 'user:101', name: '黄志文' }, { key: 'external:2', name: '李明', principalType: 'external' }
    ]
    const finish: (() => void)[] = []
    const saveAssigneeKeys = vi.fn((_keys: string[]) => new Promise<void>((resolve) => finish.push(resolve)))
    const view = await mountPicker(task, directory, saveAssigneeKeys)
    try {
      const trigger = view.host.querySelector<HTMLButtonElement>('.assignee-trigger')!
      trigger.click()
      await nextTick()
      const options = [...document.querySelectorAll<HTMLButtonElement>('.assignee-option')]
      options[1]!.click()
      await nextTick()
      options[2]!.click()
      await nextTick()
      expect(saveAssigneeKeys.mock.calls).toEqual([[['user:101']], [['user:101', 'external:2']]])

      view.currentTask.value = { ...task, assignees: [directory[0]!] }
      finish[0]!()
      await nextTick()
      expect(trigger.title).toBe('黄志文, 李明')

      view.currentTask.value = { ...task, assignees: directory }
      finish[1]!()
      await nextTick()
      expect(trigger.title).toBe('黄志文, 李明')
    } finally {
      view.unmount()
    }
  })

})
