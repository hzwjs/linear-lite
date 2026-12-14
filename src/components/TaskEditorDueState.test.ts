import { createApp, defineComponent, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '../i18n'
import TaskEditor from './TaskEditor.vue'
import type { Task } from '../types/domain'
import { projectApi } from '../services/api/project'
import { userApi } from '../services/api/user'
import { activityApi } from '../services/api/activity'
import { attachmentsApi } from '../services/api/attachments'
import { taskCommentsApi } from '../services/api/taskComments'
import { taskApi } from '../services/api/task'
import { useIssuePanelStore } from '../store/issuePanelStore'
import { useProjectStore } from '../store/projectStore'
import { useAuthStore } from '../store/authStore'
import { useTaskStore } from '../store/taskStore'

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: vi.fn()
  })
}))

vi.mock('./TiptapEditor.vue', () => ({
  default: defineComponent({
    name: 'TiptapEditorStub',
    emits: ['ready', 'blur', 'upload-state-change'],
    mounted() {
      this.$emit('ready')
      this.$emit('upload-state-change', { hasPending: false, hasFailed: false })
    },
    template: '<div tabindex="0" data-testid="tiptap-editor-stub"></div>'
  })
}))

vi.mock('./BlockNoteEditorWrapper.vue', () => ({
  default: defineComponent({
    name: 'BlockNoteEditorStub',
    props: {
      modelValue: { type: String, default: '' },
      placeholder: { type: String, default: '' }
    },
    emits: ['ready', 'blur', 'focus', 'upload-state-change', 'update:modelValue'],
    mounted() {
      this.$emit('ready')
      this.$emit('upload-state-change', { hasPending: false, hasFailed: false })
    },
    template:
      "<textarea data-testid=\"blocknote-editor-stub\" :placeholder=\"placeholder\" :value=\"modelValue\" @focus=\"$emit('focus')\" @blur=\"$emit('blur')\" @input=\"$emit('update:modelValue', $event.target.value)\" />"
  })
}))

vi.mock('./ui/CustomSelect.vue', () => ({
  default: defineComponent({
    name: 'CustomSelectStub',
    props: {
      ariaLabel: { type: String, default: '' },
      modelValue: { type: [String, Number], default: '' },
      options: { type: Array, default: () => [] }
    },
    emits: ['update:modelValue'],
    template: `
      <select
        class="custom-select-stub"
        :value="modelValue"
        :aria-label="ariaLabel"
        @change="$emit('update:modelValue', $event.target.value)"
      >
        <option v-for="option in options" :key="option.value" :value="option.value">
          {{ option.label }}
        </option>
      </select>
    `
  })
}))

vi.mock('./ui/CustomDatePicker.vue', () => ({
  default: defineComponent({
    name: 'CustomDatePickerStub',
    props: {
      ariaLabel: { type: String, default: '' },
      triggerClass: { type: String, default: '' }
    },
    template: '<button type="button" :class="[\'custom-date-picker-stub\', triggerClass]">{{ ariaLabel }}</button>'
  })
}))

vi.mock('./TaskLabelCombobox.vue', () => ({
  default: defineComponent({
    name: 'TaskLabelComboboxStub',
    template: '<div class="task-label-combobox-stub"></div>'
  })
}))

vi.mock('./TaskRowStatusPicker.vue', () => ({
  default: defineComponent({
    name: 'TaskRowStatusPickerStub',
    template: '<div class="task-row-status-picker-stub"></div>'
  })
}))

vi.mock('../services/api/project', () => ({
  projectApi: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    invite: vi.fn(),
    listLabels: vi.fn(),
    listMembers: vi.fn(),
    listAssignees: vi.fn(),
    deleteLabel: vi.fn().mockResolvedValue(undefined)
  }
}))

vi.mock('../services/api/user', () => ({
  userApi: {
    list: vi.fn()
  }
}))

vi.mock('../services/api/activity', () => ({
  activityApi: {
    list: vi.fn()
  }
}))

vi.mock('../services/api/attachments', () => ({
  attachmentsApi: {
    list: vi.fn(),
    upload: vi.fn(),
    download: vi.fn(),
    delete: vi.fn()
  }
}))

vi.mock('../services/api/taskComments', () => ({
  taskCommentsApi: {
    list: vi.fn(),
    create: vi.fn(),
    delete: vi.fn()
  }
}))

vi.mock('../services/api/task', () => ({
  taskApi: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    listFavorites: vi.fn(),
    addFavorite: vi.fn(),
    removeFavorite: vi.fn()
  }
}))

function flushPromises() {
  return Promise.resolve()
}

function localDate(year: number, month: number, day: number): Date {
  return new Date(year, month - 1, day, 12, 0, 0, 0)
}

function createTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'ENG-1',
    numericId: 1,
    title: 'Task',
    status: 'todo',
    priority: 'medium',
    assignees: [],
    projectId: 10,
    projectKind: 'STANDARD',
    projectName: '研发',
    createdAt: 1,
    updatedAt: 1,
    labels: [],
    ...overrides
  }
}

async function mountEditor(task: Task) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const pinia = createPinia()
  setActivePinia(pinia)
  const issuePanelStore = useIssuePanelStore()
  useTaskStore().tasks = [task]
  issuePanelStore.openWorkspace(task.id, '全部任务')
  const navigate = vi.fn()
  const move = vi.fn()
  const app = createApp(TaskEditor, {
    onNavigate: navigate,
    onMove: move,
    mode: 'edit',
    task
  })
  app.use(pinia)
  app.use(i18n)
  app.mount(container)
  await nextTick()
  await flushPromises()
  return {
    container, navigate, move,
    unmount: () => {
      app.unmount()
      container.remove()
    }
  }
}

describe('TaskEditor due state', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 3, 10, 12, 0, 0))
    vi.clearAllMocks()
    vi.mocked(userApi.list).mockResolvedValue([])
    vi.mocked(activityApi.list).mockResolvedValue([])
    vi.mocked(attachmentsApi.list).mockResolvedValue([])
    vi.mocked(taskCommentsApi.list).mockResolvedValue([])
    vi.mocked(taskApi.list).mockResolvedValue([])
    vi.mocked(projectApi.listMembers).mockResolvedValue([])
    vi.mocked(projectApi.listAssignees).mockResolvedValue([])
    vi.mocked(projectApi.listLabels).mockResolvedValue([])
    vi.mocked(taskApi.update).mockResolvedValue({ task: createTask(), autoCompletedAncestors: [] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('navigates to the real parent without exposing personal identifiers or listing the parent', async () => {
    const view = await mountEditor(createTask({
      id: 'PER123456789ABCD-11', projectKind: 'PERSONAL', projectName: '个人空间', parentId: '17', parentTaskKey: 'PER123456789ABCD-7'
    }))
    try {
      const breadcrumb = view.container.querySelector('.editor-breadcrumb')!
      expect(breadcrumb.textContent).toContain('#11')
      expect(breadcrumb.textContent).not.toContain('PER123456789ABCD')
      const parent = breadcrumb.querySelectorAll<HTMLButtonElement>('.editor-breadcrumb-link')[1]!
      expect(parent.textContent?.trim()).toBe('#7')
      parent.click()
      expect(view.navigate).toHaveBeenCalledWith('PER123456789ABCD-7')
    } finally {
      view.unmount()
    }
  })

  it('offers personal task owners a visible action to file their task in a project', async () => {
    const view = await mountEditor(createTask({ projectKind: 'PERSONAL', projectId: 20 }))
    try {
      const base = { pinned: false, creatorId: 8, createdAt: '2026-01-01', archivedAt: null }
      useProjectStore().projects = [
        { ...base, kind: 'PERSONAL', name: '个人空间', identifier: 'PER', id: 20 },
        { ...base, kind: 'STANDARD', name: '研发', identifier: 'ENG', id: 10 }
      ]
      useAuthStore().currentUser = { id: 8, username: 'owner' }
      await nextTick()
      const button = view.container.querySelector<HTMLButtonElement>('button[aria-label="归入项目"]')!
      expect(button.textContent).toContain('归入项目')
      button.click()
      expect(view.move).toHaveBeenCalledTimes(1)
    } finally {
      view.unmount()
    }
  })

  it('limits moves to the project owner and locks archived tasks', async () => {
    const view = await mountEditor(createTask())
    try {
      const projects = useProjectStore()
      const auth = useAuthStore()
      const base = { pinned: false, createdAt: '2026-01-01', archivedAt: null }
      projects.projects = [
        { ...base, kind: 'STANDARD', name: '研发', creatorId: 8, identifier: 'ENG', id: 10 },
        { ...base, kind: 'PERSONAL', name: '个人空间', creatorId: 8, identifier: 'PER', id: 20 }
      ]
      auth.currentUser = { id: 9, username: 'member' }
      const button = () => view.container.querySelector<HTMLButtonElement>('button[aria-label="移动任务"]')
      await nextTick()
      expect(button()).toBeNull()
      auth.currentUser = { id: 8, username: 'owner' }
      await nextTick()
      button()!.click()
      expect(view.move).toHaveBeenCalledTimes(1)
      projects.projects[0]!.archivedAt = '2026-01-02'
      await nextTick()
      expect(button()).toBeNull()
      expect(view.container.querySelector('.task-title-field textarea')?.hasAttribute('readonly')).toBe(true)
    } finally {
      view.unmount()
    }
  })

  it('shows project in the breadcrumb and groups sidebar properties, dates and labels', async () => {
    const view = await mountEditor(
      createTask({
        dueDate: localDate(2026, 4, 12).getTime(),
        completedAt: localDate(2026, 4, 9).getTime(),
        labels: [{ id: 1, name: '运维任务' }]
      })
    )

    try {
      const groupTitles = [...view.container.querySelectorAll('.prop-group-title')].map(
        (node) => node.textContent?.trim()
      )
      expect(groupTitles).toEqual(['属性', '时间', '标签'])
      expect(view.container.querySelector('.editor-breadcrumb-link')?.textContent).toBe('研发')
      expect(view.container.querySelector('.editor-breadcrumb-current')?.textContent).toBe('ENG-1')
      expect(view.container.querySelector('.prop-group--completed')).not.toBeNull()
      expect(view.container.querySelector('.prop-action-trigger')).toBeNull()
      expect(view.container.querySelector('.issue-source')?.textContent).toContain('全部任务')
    } finally {
      view.unmount()
    }
  })

  it('refreshes due date tone after midnight when time advances', async () => {
    vi.setSystemTime(new Date(2026, 3, 10, 23, 59, 0))
    const view = await mountEditor(createTask({ dueDate: localDate(2026, 4, 11).getTime() }))

    try {
      expect(view.container.textContent).not.toContain('还有 1 天')
      expect(view.container.querySelector('.prop-trigger--due-today')).toBeNull()

      vi.setSystemTime(new Date(2026, 3, 11, 0, 1, 0))
      vi.advanceTimersByTime(60_000)
      await nextTick()

      expect(view.container.textContent).not.toContain('今天截止')
      expect(view.container.querySelector('.prop-trigger--due-today')).not.toBeNull()
    } finally {
      view.unmount()
    }
  })

  it('marks today due dates without helper text', async () => {
    const view = await mountEditor(createTask({ dueDate: localDate(2026, 4, 10).getTime() }))

    try {
      expect(view.container.textContent).not.toContain('今天截止')
      expect(view.container.querySelector('.prop-trigger--due-today')).not.toBeNull()
    } finally {
      view.unmount()
    }
  })

  it('marks overdue dates without helper text', async () => {
    const view = await mountEditor(createTask({ dueDate: localDate(2026, 4, 7).getTime() }))

    try {
      expect(view.container.textContent).not.toContain('已逾期 3 天')
      expect(view.container.querySelector('.prop-trigger--due-overdue')).not.toBeNull()
    } finally {
      view.unmount()
    }
  })

  it.each(['done', 'canceled', 'duplicate'] as const)('does not mark the due date for %s tasks', async (status) => {
    const view = await mountEditor(
      createTask({
        status,
        completedAt: localDate(2026, 4, 10).getTime(),
        dueDate: localDate(2026, 4, 7).getTime()
      })
    )

    try {
      expect(view.container.querySelector('.prop-trigger--due-today')).toBeNull()
      expect(view.container.querySelector('.prop-trigger--due-overdue')).toBeNull()
    } finally {
      view.unmount()
    }
  })

  it('uses the shared status glyph in status-change activity', async () => {
    vi.mocked(activityApi.list).mockResolvedValue([{
      id: 1,
      actionType: 'changed',
      fieldName: 'status',
      oldValue: 'todo',
      newValue: 'done',
      actorName: '测试用户',
      createdAt: Date.now()
    }])
    const view = await mountEditor(createTask())

    try {
      await nextTick()
      expect(view.container.querySelector('.activity-event-icon .task-status-icon--done')).not.toBeNull()
    } finally {
      view.unmount()
    }
  })

  it('sets progress to 100% when status changes to done', async () => {
    const view = await mountEditor(createTask({ progressPercent: 0 }))

    try {
      const statusSelect = view.container.querySelector<HTMLSelectElement>('#task-status-sidebar')
      const progressInput = view.container.querySelector<HTMLInputElement>('#task-progress-sidebar')
      expect(statusSelect).not.toBeNull()
      expect(progressInput?.value).toBe('0')

      statusSelect!.value = 'done'
      statusSelect!.dispatchEvent(new Event('change', { bubbles: true }))
      await nextTick()

      expect(progressInput?.value).toBe('100')
    } finally {
      view.unmount()
    }
  })
})
