import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import { useTaskStore } from '../store/taskStore'
import { useProjectStore } from '../store/projectStore'
import { useViewModeStore } from '../store/viewModeStore'
import BoardView from './BoardView.vue'

vi.mock('./BoardViewContent.vue', () => ({
  __esModule: true,
  default: { template: '<div class="board-view-content-stub" />' }
}))
vi.mock('../services/api/project', () => ({
  projectApi: { listAssignees: vi.fn().mockResolvedValue([]), listMembers: vi.fn().mockResolvedValue([]) }
}))

let cleanup: (() => void) | undefined

async function flush() {
  for (let index = 0; index < 8; index++) {
    await Promise.resolve()
    await nextTick()
  }
  await new Promise((resolve) => setTimeout(resolve, 0))
}

async function mountBoard(path = '/') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const projectStore = useProjectStore()
  const newTask = vi.fn()
  if (path.startsWith('/tasks')) {
    const base = { pinned: false, creatorId: 1, createdAt: '2026-01-01', archivedAt: null }
    projectStore.projects = [
      { ...base, id: 1, name: 'Personal', identifier: 'PER', kind: 'PERSONAL' },
      { ...base, id: 7, name: '研发', identifier: 'ENG', kind: 'STANDARD' },
      { ...base, id: 8, name: '存档', identifier: 'OLD', kind: 'STANDARD', archivedAt: '2026-01-02' }
    ]
  } else {
    projectStore.setActiveProject(7)
  }
  const taskStore = useTaskStore()
  taskStore.fetchTasks = vi.fn().mockResolvedValue(undefined)
  const viewStore = useViewModeStore()
  viewStore.setView('list')
  viewStore.setScope('active')

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/tasks', name: 'global-tasks', component: { template: '<div />' } }
    ]
  })
  await router.push(path)
  await router.isReady()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(BoardView)
  app.use(pinia).use(i18n).use(router)
  app.provide('newTask', newTask)
  app.mount(host)
  cleanup = () => { app.unmount(); host.remove() }
  await flush()
  return { host, taskStore, viewStore, projectStore, router, newTask }
}

function openDisplay(host: HTMLElement) {
  host.querySelector<HTMLButtonElement>('.toolbar-options button[aria-label="显示"]')!.click()
}

describe('BoardView display controls', () => {
  beforeEach(() => {
    localStorage.clear()
    i18n.global.locale.value = 'zh-CN'
  })

  afterEach(() => {
    cleanup?.()
    cleanup = undefined
    document.body.innerHTML = ''
    vi.clearAllMocks()
  })

  it('uses the same create action on a project board and in the global view', async () => {
    const { host, newTask } = await mountBoard()
    host.querySelector<HTMLButtonElement>('.btn-create')!.click()
    expect(newTask).toHaveBeenCalledExactlyOnceWith()
  })

  it('opens in mine, keeps the project filter in the URL and uses the shared create action', async () => {
    const { host, taskStore, viewStore, projectStore, router, newTask } = await mountBoard('/tasks')
    const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('.scope-tab'))
    expect(tabs.map(tab => tab.textContent?.trim())).toEqual(['我的任务', '全部任务'])
    expect(tabs[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(taskStore.globalScope).toBe('mine')
    expect(viewStore.viewConfig.scope).toBe('all')
    host.querySelector<HTMLButtonElement>('.command-btn-filter')!.click()
    await flush()
    const project = [...host.querySelectorAll<HTMLButtonElement>('.filter-menu-item')]
      .find(item => item.textContent?.trim() === '项目')!
    project.focus()
    project.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await flush()
    const panel = document.querySelector('[data-filter-submenu]')!
    expect(panel.textContent).not.toContain('存档')
    const option = [...panel.querySelectorAll('button')].find(item => item.textContent?.trim() === '研发')!
    option.click()
    await flush()
    expect(taskStore.globalProjectIds).toEqual([7])
    expect(router.currentRoute.value.query).toEqual({ projectIds: '7' })
    tabs[1]!.click()
    await flush()
    expect(taskStore.globalScope).toBe('all')
    expect(router.currentRoute.value.query).toEqual({ scope: 'all', projectIds: '7' })
    expect(host.querySelector('.filter-condition-value')?.textContent).toBe('研发')
    host.querySelector<HTMLButtonElement>('.btn-create')!.click()
    expect(newTask).toHaveBeenCalledTimes(1)
    expect(projectStore.activeProjectId).toBeNull()
    host.querySelector<HTMLButtonElement>('.filter-condition-remove')!.click()
    await flush()
    expect(router.currentRoute.value.query).toEqual({ scope: 'all' })
    expect(taskStore.globalProjectIds).toEqual([])
  })

  it('keeps status grouping available and applies it to the list preference', async () => {
    const { host, viewStore } = await mountBoard()
    openDisplay(host)
    await nextTick()

    const groupSelect = host.querySelector<HTMLButtonElement>('.popover-display .custom-select-trigger')!
    groupSelect.click()
    await nextTick()
    const listboxId = groupSelect.getAttribute('aria-controls')!
    const listbox = document.getElementById(listboxId)!
    const statusOption = [...listbox.querySelectorAll<HTMLButtonElement>('[role="option"]')]
      .find((option) => option.textContent?.trim() === '状态')
    expect(statusOption).toBeTruthy()
    statusOption!.click()
    await nextTick()

    expect(viewStore.viewConfig.listGroupBy).toBe('status')
  })

  it('does not show a duplicate status field in the task display checkboxes', async () => {
    const { host } = await mountBoard()
    openDisplay(host)
    await nextTick()

    const fieldLabels = [...host.querySelectorAll<HTMLElement>('.popover-display-options .popover-display-option')]
      .map((label) => label.textContent?.trim())
    expect(fieldLabels).not.toContain('状态')
  })

  it('selects a filter from the keyboard and unwinds layers before restoring the trigger', async () => {
    const { host, taskStore } = await mountBoard()
    const filter = host.querySelector<HTMLButtonElement>('.command-btn-filter')!
    filter.click()
    await flush()
    const status = Array.from(host.querySelectorAll<HTMLButtonElement>('.filter-menu-item'))
      .find((item) => item.textContent?.trim() === '状态')!
    status.focus()
    status.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await flush()
    const panel = document.querySelector('[data-filter-submenu]')!
    expect(panel.contains(document.activeElement)).toBe(true)
    const todo = Array.from(panel.querySelectorAll('button'))
      .find((item) => item.textContent?.trim() === '待处理')!
    todo.click()
    await nextTick()
    expect(taskStore.filterStatusList).toEqual(['todo'])
    expect(filter.querySelector('.filter-active-badge')?.textContent?.trim()).toBe('1')
    expect(todo.getAttribute('aria-pressed')).toBe('true')
    todo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await nextTick()
    expect(document.querySelector('[data-filter-submenu]')).toBeNull()
    expect(document.activeElement).toBe(status)
    status.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flush()
    expect(host.querySelector('.popover-filter')).toBeNull()
    expect(document.activeElement).toBe(filter)
  })

  it('keeps all scope tabs flat without refetching tasks', async () => {
    const { host, taskStore, viewStore } = await mountBoard()
    expect(taskStore.fetchTasks).toHaveBeenCalledTimes(1)
    vi.mocked(taskStore.fetchTasks).mockClear()

    const scopeTabs = [...host.querySelectorAll<HTMLButtonElement>('.scope-tab')]
    for (const label of ['全部任务', '待规划', '进行中']) {
      scopeTabs.find((tab) => tab.textContent?.trim() === label)!.click()
      await nextTick()
      expect(viewStore.effectiveViewConfig.groupBy).toBe('none')
    }

    expect(taskStore.fetchTasks).not.toHaveBeenCalled()
  })

  it('filters by a status count and clears only status without changing scope or refetching', async () => {
    const { host, taskStore, viewStore } = await mountBoard()
    taskStore.tasks = ['todo', 'in_progress', 'in_review'].map((status, index) => ({
      id: `ENG-${index}`, title: 'Release', projectId: 7, status: status as 'todo' | 'in_progress' | 'in_review',
      priority: 'high', assignees: [{ key: 'external:1', name: 'Sam' }], labels: [{ id: 1, name: 'Product' }],
      createdAt: index, updatedAt: index
    }))
    taskStore.searchQuery = 'Release'
    taskStore.filterPriorityList = ['high']
    taskStore.filterAssigneeList = ['external:1']
    taskStore.filterLabelIds = [1]
    vi.mocked(taskStore.fetchTasks).mockClear()
    await nextTick()
    const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('.status-navigation button')]
      .find((item) => item.textContent?.includes(text))!
    expect(button('全部状态').textContent).toContain('3')
    button('审核中').click()
    await nextTick()
    expect(taskStore.filterStatusList).toEqual(['in_review'])
    expect(button('审核中').getAttribute('aria-pressed')).toBe('true')
    expect(button('待处理').textContent).toContain('1')
    button('全部状态').click()
    await nextTick()
    expect(taskStore.filterStatusList).toEqual([])
    expect(taskStore.searchQuery).toBe('Release')
    expect(taskStore.filterPriorityList).toEqual(['high'])
    expect(taskStore.filterAssigneeList).toEqual(['external:1'])
    expect(taskStore.filterLabelIds).toEqual([1])
    expect(viewStore.viewConfig.scope).toBe('active')
    expect(viewStore.effectiveViewConfig.groupBy).toBe('none')
    expect(taskStore.fetchTasks).not.toHaveBeenCalled()
  })

  it('reflects existing multi-status filters and keeps backlog scope after clearing status', async () => {
    const { host, taskStore, viewStore } = await mountBoard()
    taskStore.filterStatusList = ['todo', 'in_review']
    await nextTick()
    expect(host.querySelectorAll('.status-navigation [aria-pressed="true"]')).toHaveLength(2)
    viewStore.setScope('backlog')
    taskStore.filterStatusList = ['backlog']
    await nextTick()
    host.querySelector<HTMLButtonElement>('.status-navigation-total')!.click()
    await nextTick()
    expect(viewStore.viewConfig.scope).toBe('backlog')
    expect(taskStore.filterStatusList).toEqual([])
    expect(host.querySelectorAll('.status-navigation button')).toHaveLength(2)
    expect(host.querySelector('.status-navigation')).not.toBeNull()
    expect(host.querySelector('.board-view-content-stub .status-navigation')).toBeNull()
  })
})
