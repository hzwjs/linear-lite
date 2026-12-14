import { createPinia, disposePinia } from 'pinia'
import { createApp, nextTick, type App } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import { documentApi } from '../services/api/documents'
import { projectApi } from '../services/api/project'
import { taskApi } from '../services/api/task'
import { useProjectStore } from '../store/projectStore'
import type { Project, Task } from '../types/domain'
import MobileApp from './MobileApp.vue'

vi.mock('../store/authStore', () => ({
  useAuthStore: () => ({ isLoggedIn: true, jwtToken: 'token', currentUser: { id: 1, username: '小林' } })
}))
vi.mock('../store/notificationStore', () => ({
  useNotificationStore: () => ({
    subscribe: () => () => {},
    fetchList: vi.fn(),
    unreadCount: 0,
    items: [{ id: 1, projectId: 4, taskKey: 'PER0000000000001-6', type: 'mention', readAt: '2026-12-13T01:00:00Z', createdAt: '2026-12-12T03:00:00Z' }]
  })
}))
vi.mock('./views/MobileTaskDetailView.vue', () => ({ __esModule: true, default: { template: '<main />' } }))
vi.mock('./views/MobileDocumentReadView.vue', () => ({ __esModule: true, default: { template: '<main />' } }))

const team: Project = { kind: 'STANDARD', id: 9, creatorId: 1, name: '产品', identifier: 'APP', archivedAt: null, pinned: true, createdAt: '' }
const personal: Project = { ...team, id: 4, kind: 'PERSONAL', name: '个人空间', identifier: 'PER0000000000001', pinned: false }
const archive: Project = { ...team, id: 11, name: '旧项目', identifier: 'OLD', archivedAt: '2026-12-13T00:00:00Z', pinned: false }
const mine: Task = {
  id: personal.identifier + '-6', title: '个人记录', status: 'todo', priority: 'medium',
  assignees: [], projectId: 4, projectName: personal.name, projectKind: 'PERSONAL', createdAt: 0, updatedAt: 0
}
const child: Task = {
  ...mine, id: 'APP-2', parentId: '21', parentTaskKey: 'APP-1', title: '团队子任务', projectId: 9,
  projectName: team.name, projectKind: 'STANDARD', assignees: [{ key: 'user:1', name: '小林' }]
}
const doc = {
  id: 17, title: '记录', projectId: 4, contentFormat: 'BLOCKNOTE' as const, sortOrder: 1, version: 1, favorited: false,
  parentDocumentId: null, updatedAt: '2026-12-13T00:00:00Z'
}

let app: App
let host: HTMLElement
let pinia: ReturnType<typeof createPinia>
async function mount(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      ['/tasks', 'global-tasks'], ['/projects/:projectId/tasks', 'project-tasks'],
      ['/personal/tasks/:taskId?', 'personal-tasks'], ['/projects/:projectId/tasks/:taskId', 'task-detail'],
      ['/documents/:documentId?', 'global-documents'], ['/projects/:projectId/documents/:documentId?', 'project-documents']
    ].map(([path, name]) => ({ path: path!, name, component: { template: '<main />' } }))
  })
  await router.push(path)
  await router.isReady()
  pinia = createPinia()
  app = createApp(MobileApp).use(pinia).use(router).use(i18n)
  host = document.createElement('div')
  document.body.appendChild(host)
  app.mount(host)
  await vi.waitFor(() => expect(useProjectStore(pinia).loaded).toBe(true))
  return router
}

function click(selector: string) {
  const button = document.querySelector<HTMLButtonElement>(selector)
  expect(button, selector).toBeTruthy()
  button!.click()
}

beforeEach(() => {
  sessionStorage.clear()
  vi.spyOn(projectApi, 'list').mockResolvedValue([team, archive, personal])
  vi.spyOn(projectApi, 'listAssignees').mockResolvedValue([])
  vi.spyOn(taskApi, 'listFavorites').mockResolvedValue([])
  vi.spyOn(taskApi, 'list').mockResolvedValue([mine, child])
})
afterEach(() => {
  app.unmount()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  disposePinia(pinia)
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  window.history.replaceState({}, '')
})

describe('mobile workspaces', () => {
  it('shows the server mine result, including unassigned personal work and a child without its parent', async () => {
    const router = await mount('/tasks')
    expect(taskApi.list).toHaveBeenCalledWith({ scope: 'mine', projectIds: [], topLevelOnly: false })
    expect(host.textContent).toContain('我的任务')
    expect(host.textContent).toContain('个人记录')
    expect(host.textContent).toContain('个人 · 仅自己')
    expect(host.textContent).toContain('#6')
    expect(host.textContent).not.toContain(personal.identifier)
    expect(host.textContent).toContain('团队子任务')
    expect(host.textContent).toContain('产品')
    click('[aria-label="查看父任务 APP-1"]')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/projects/9/tasks/APP-1'))
  })

  it('selects all, filters by active project, and keeps a global quick task private on failure and retry', async () => {
    vi.mocked(taskApi.list).mockResolvedValue([child])
    const create = vi.spyOn(taskApi, 'create')
      .mockRejectedValueOnce(new Error('稍后重试'))
      .mockResolvedValueOnce({ task: mine, autoCompletedAncestors: [] })
    const router = await mount('/tasks')
    click('.mobile-project-switch')
    await nextTick()
    click('.mobile-project-list button:nth-child(2)')
    await vi.waitFor(() => expect(router.currentRoute.value.query.scope).toBe('all'))
    click('.mobile-filter-summary')
    await nextTick()
    expect(document.querySelector('.mobile-sheet')?.textContent).not.toContain('旧项目')
    click('.mobile-choice-list button')
    await vi.waitFor(() => expect(taskApi.list).toHaveBeenLastCalledWith({ scope: 'all', projectIds: [9], topLevelOnly: false }))
    click('.mobile-sheet-header button')
    await nextTick()
    click('.mobile-create-tab')
    await vi.waitFor(() => expect(host.querySelector('.mobile-destination option:checked')?.textContent).toContain('个人 · 仅自己'))
    expect(projectApi.listAssignees).toHaveBeenCalledWith(4)
    const title = host.querySelector<HTMLTextAreaElement>('#mobile-task-title')!
    title.value = mine.title
    title.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    click('.mobile-nav-save')
    await vi.waitFor(() => expect(host.querySelector('.mobile-form-error')?.textContent).toContain('稍后重试'))
    expect(title.value).toBe(mine.title)
    click('.mobile-nav-save')
    await vi.waitFor(() => expect(host.querySelector('.mobile-create-view')).toBeNull())
    expect(create).toHaveBeenCalledTimes(2)
    expect(create.mock.calls.map(([body]) => body.projectId)).toEqual([4, 4])
    expect(router.currentRoute.value.query.projectIds).toBe('9')
    expect(host.textContent).not.toContain(mine.title)
    click('.mobile-created button')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/personal/tasks/' + mine.id))
  })

  it('shares successful choices between the two project buttons and opens the created task in its selected space', async () => {
    const router = await mount('/projects/9/tasks')
    const create = vi.spyOn(taskApi, 'create').mockResolvedValue({ task: mine, autoCompletedAncestors: [] })
    click('.mobile-create-tab')
    await vi.waitFor(() => expect(host.querySelector<HTMLSelectElement>('.mobile-destination')?.value).toBe('9'))
    const select = host.querySelector<HTMLSelectElement>('.mobile-destination')!
    expect([...select.options].map(o => o.value)).toEqual(['9', '4'])
    const title = host.querySelector<HTMLTextAreaElement>('#mobile-task-title')!
    title.value = mine.title
    title.dispatchEvent(new Event('input', { bubbles: true }))
    select.value = '4'
    select.dispatchEvent(new Event('change'))
    await nextTick()
    expect(projectApi.listAssignees).toHaveBeenCalledWith(4)
    click('.mobile-nav-save')
    await vi.waitFor(() => expect(host.querySelector('.mobile-create-view')).toBeNull())
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ projectId: 4, title: mine.title }))
    expect(router.currentRoute.value.path).toBe('/projects/9/tasks')
    expect(host.querySelector('.mobile-created')).not.toBeNull()
    click('.mobile-icon-button[aria-label="新建任务"]')
    await vi.waitFor(() => expect(host.querySelector<HTMLSelectElement>('.mobile-destination')?.value).toBe('4'))
    const nextTitle = host.querySelector<HTMLTextAreaElement>('#mobile-task-title')!
    nextTitle.value = '个人记录二'
    nextTitle.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    click('.mobile-nav-save')
    await vi.waitFor(() => expect(host.querySelector('.mobile-create-view')).toBeNull())
    click('.mobile-created button')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/personal/tasks/' + mine.id))
  })

  it('enables both project actions without requiring a personal space', async () => {
    vi.mocked(projectApi.list).mockResolvedValue([team])
    vi.mocked(taskApi.list).mockResolvedValue([child])
    await mount('/projects/9/tasks')
    expect(taskApi.list).toHaveBeenCalledWith({ scope: 'all', projectIds: [9], topLevelOnly: false })
    expect(host.querySelector<HTMLButtonElement>('.mobile-create-tab')?.disabled).toBe(false)
    click('.mobile-icon-button[aria-label="新建任务"]')
    await vi.waitFor(() => expect(host.querySelector('.mobile-destination option:checked')?.textContent).toContain('产品'))
    expect(projectApi.listAssignees).toHaveBeenCalledWith(9)
  })

  it('keeps archived tasks readable and never offers a local write or actions menu', async () => {
    vi.mocked(taskApi.list).mockResolvedValue([{ ...child, id: 'OLD-2', projectId: 11, projectName: '旧项目' }])
    await mount('/projects/11/tasks')
    expect(host.textContent).toContain('已归档 · 只读')
    expect(host.textContent).toContain('OLD-2')
    expect(host.querySelector('.mobile-task-row-more')).toBeNull()
    expect(host.querySelector('.mobile-icon-button[aria-label="新建任务"]')).toBeNull()
    expect(host.querySelector<HTMLButtonElement>('.mobile-create-tab')?.disabled).toBe(true)
  })

  it('never broadens an inaccessible project filter to all work', async () => {
    await mount('/tasks?scope=all&projectIds=404')
    expect(taskApi.list).not.toHaveBeenCalled()
    expect(host.textContent).toContain('无法访问此空间')
  })

  it('opens a notification in the actual personal space while another project is selected', async () => {
    vi.mocked(taskApi.list).mockResolvedValue([child])
    const router = await mount('/projects/9/tasks')
    click('.mobile-tabbar button:last-child')
    await nextTick()
    expect(host.textContent).not.toContain(personal.identifier)
    click('.mobile-notification-row')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/personal/tasks/' + mine.id))
  })

  it.each([
    { task: mine, target: team, action: '归入项目', key: 'APP-7', path: '/projects/9/tasks/APP-7' },
    { task: child, target: personal, action: '移动至其他空间', key: mine.id, path: '/personal/tasks/' + mine.id }
  ])('$action previews the change and opens the server-assigned key', async ({ task, target, action, key, path }) => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value(this: HTMLDialogElement) { this.open = true } })
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value(this: HTMLDialogElement) { this.open = false } })
    vi.mocked(taskApi.list).mockResolvedValue([task])
    const result = {
      sourceProjectId: task.projectId!, targetProjectId: target.id, descendantCount: 0, attachmentCount: 0, removedAssignees: [],
      tasks: [{ id: 31, oldTaskKey: task.id, newTaskKey: key, projectId: target.id }]
    }
    const preview = vi.spyOn(taskApi, 'previewMove').mockResolvedValue({
      ...result, tasks: [{ ...result.tasks[0]!, newTaskKey: target.identifier + '-5' }]
    })
    const move = vi.spyOn(taskApi, 'move').mockResolvedValue(result)
    const router = await mount('/tasks')
    click('.mobile-task-row-more')
    await nextTick()
    expect(document.querySelector('.mobile-task-action + .mobile-task-action')?.textContent).toContain(action)
    click('.mobile-task-action + .mobile-task-action')
    await vi.waitFor(() => expect(document.querySelector('dialog select')).not.toBeNull())
    const select = document.querySelector<HTMLSelectElement>('dialog select')!
    select.value = String(target.id)
    select.dispatchEvent(new Event('change'))
    await vi.waitFor(() => expect(document.querySelector<HTMLButtonElement>('dialog .confirm')?.disabled).toBe(false))
    expect(preview).toHaveBeenCalledWith(task.id, target.id)
    expect(move).not.toHaveBeenCalled()
    click('dialog .confirm')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(path))
    expect(move).toHaveBeenCalledExactlyOnceWith(task.id, target.id)
  })

  it('loads recent documents once, then expands only the requested trees and keeps equal titles separate', async () => {
    const index = vi.spyOn(documentApi, 'index').mockImplementation(async query => {
      const item = query.projectIds?.[0] === 9 ? { ...doc, id: 88, projectId: 9 } : doc
      return { items: [item], total: 1 }
    })
    const router = await mount('/documents')
    await vi.waitFor(() => expect(host.querySelector('.mobile-doc-open')).not.toBeNull())
    expect(index).toHaveBeenCalledTimes(1)
    expect(index).toHaveBeenCalledWith({ view: 'recent', page: 1, pageSize: 30 })
    expect(taskApi.list).not.toHaveBeenCalled()
    click('.mobile-segmented button:last-child')
    await vi.waitFor(() => expect(index).toHaveBeenLastCalledWith({ view: 'tree', projectIds: [4] }))
    await vi.waitFor(() => expect(host.querySelectorAll('.mobile-doc-link')).toHaveLength(1))
    expect(host.textContent).not.toContain('旧项目')
    click('article:last-child .mobile-task-group-header')
    await vi.waitFor(() => expect(host.querySelectorAll('.mobile-doc-link')).toHaveLength(2))
    expect(index).toHaveBeenLastCalledWith({ view: 'tree', projectIds: [9] })
    click('article:last-child .mobile-doc-link')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/documents/88'))
  })
})
