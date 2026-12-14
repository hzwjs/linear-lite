import { createPinia, disposePinia } from 'pinia'
import { nextTick, createApp, type App as VueApp } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
import { documentApi } from './services/api/documents'

vi.mock('./components/IssueComposer.vue', () => ({
  __esModule: true,
  default: {
    props: ['projectId'],
    template: '<button data-composer @click="$emit(\'created\', \'TEST-1\', projectId); $emit(\'close\')">{{ projectId }}</button>'
  }
}))
import { i18n } from './i18n'
import { JWT_STORAGE_KEY, USER_STORAGE_KEY } from './services/api/constants'
import { useDocumentFavoriteStore } from './store/documentFavoriteStore'
import { useFavoriteStore } from './store/favoriteStore'
import { useProjectStore } from './store/projectStore'

vi.mock('./services/api/notifications', () => ({ notificationsApi: { unreadCount: vi.fn(async () => 0) } }))

const closeStream = vi.fn()
const streams: EventSource[] = []
let app: VueApp
let pinia: ReturnType<typeof createPinia>

async function mountShell(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/personal/tasks/:taskId?', component: { template: '<main />' } },
      { path: '/personal/documents/:documentId', name: 'personal-documents', component: { template: '<article />' } },
      { path: '/projects/:projectId/tasks/:taskId?', name: 'project-tasks', component: { template: '<main />' } },
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/projects/:projectId/documents/:documentId', name: 'project-document-detail', component: { template: '<article data-document />' } },
    ],
  })
  await router.push(path)
  await router.isReady()
  pinia = createPinia()
  const projects = vi.spyOn(useProjectStore(pinia), 'fetchProjects').mockImplementation(() => new Promise(() => {}))
  const tasks = vi.spyOn(useFavoriteStore(pinia), 'fetchFavorites').mockResolvedValue([])
  const documents = vi.spyOn(useDocumentFavoriteStore(pinia), 'fetchFavorites').mockResolvedValue([])
  const host = document.createElement('div')
  app = createApp(App).use(pinia).use(router).use(i18n)
  app.mount(host)
  return { router, projects, tasks, documents, host }
}

describe('desktop document shell', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem(JWT_STORAGE_KEY, 'header.' + btoa(JSON.stringify({ sub: '1' })) + '.signature')
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify({ id: 1, username: 'Tester' }))
    streams.length = 0
    closeStream.mockClear()
    vi.stubGlobal('EventSource', class {
      close = closeStream
      addEventListener() {}
      constructor() { streams.push(this as unknown as EventSource) }
    })
  })
  afterEach(() => {
    app.unmount()
    disposePinia(pinia)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('uses the team for sidebar and C on its board, keeping document capture private', async () => {
    const { router, host } = await mountShell('/projects/37/tasks')
    const store = useProjectStore(pinia)
    const project = { creatorId: 1, createdAt: '' }
    store.projects = [
      { ...project, id: 37, name: 'Team', identifier: 'T', kind: 'STANDARD' },
      { ...project, id: 9, name: 'Personal', identifier: 'P', kind: 'PERSONAL' }
    ]
    await nextTick()
    const buttons = host.querySelectorAll<HTMLButtonElement>('.sidebar-nav__section--search button')
    buttons[1]!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-composer]')?.textContent).toBe('37'))
    host.querySelector<HTMLButtonElement>('[data-composer]')!.click()
    await nextTick()
    expect(host.querySelector('.capture-toast a')?.getAttribute('href')).toBe('/projects/37/tasks/TEST-1')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c' }))
    await nextTick()
    expect(host.querySelector('[data-composer]')?.textContent).toBe('37')
    host.querySelector<HTMLButtonElement>('[data-composer]')!.click()
    await nextTick()
    expect(store.activeProjectId).toBe(37)
    expect(router.currentRoute.value.path).toBe('/projects/37/tasks')
    const create = vi.spyOn(documentApi, 'create').mockResolvedValue({ id: 47 } as Awaited<ReturnType<typeof documentApi.create>>)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', shiftKey: true }))
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/personal/documents/47'))
    expect(create).toHaveBeenCalledWith(9, expect.objectContaining({ parentDocumentId: null, contentFormat: 'BLOCKNOTE' }))
    expect(store.activeProjectId).toBe(9)
  })

  it('never substitutes the active team when personal space is missing', async () => {
    const { host } = await mountShell('/projects/37/tasks')
    const create = vi.spyOn(documentApi, 'create')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', shiftKey: true }))
    await nextTick()
    expect(host.querySelector('.capture-toast')?.textContent).toContain(i18n.global.t('sidebar.personalMissing'))
    host.querySelector<HTMLButtonElement>('.capture-toast button')!.click()
    await nextTick()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c' }))
    await nextTick()
    expect(host.querySelector('.capture-toast')?.textContent).toContain(i18n.global.t('issueComposer.unavailable'))
    expect(create).not.toHaveBeenCalled()
    expect(host.querySelector('[data-composer]')).toBeNull()
    expect(host.querySelectorAll('.sidebar-nav__section--search button:disabled')).toHaveLength(4)
  })

  it('mounts the document while its project label loads, without requesting hidden sidebar data', async () => {
    const { projects, tasks, documents, host } = await mountShell('/projects/37/documents/1407?documentView=directory')
    expect(host.querySelector('[data-document]')).not.toBeNull()
    expect(projects).toHaveBeenCalledTimes(1)
    expect(tasks).not.toHaveBeenCalled()
    expect(documents).not.toHaveBeenCalled()
    expect(streams).toHaveLength(0)
  })

  it('subscribes only while the sidebar is present, including query-only route changes', async () => {
    const { router, tasks, documents, projects } = await mountShell('/projects/37/documents/1407')
    expect(streams).toHaveLength(1)
    expect(projects).toHaveBeenCalledTimes(1)
    expect(tasks).toHaveBeenCalledTimes(1)
    expect(documents).toHaveBeenCalledTimes(1)
    await router.push('/projects/37/documents/1407?documentView=article')
    expect(closeStream).toHaveBeenCalledTimes(1)
    await router.push('/projects/37/documents/1407')
    expect(streams).toHaveLength(2)
    expect(tasks).toHaveBeenCalledTimes(2)
    expect(documents).toHaveBeenCalledTimes(2)
  })
})
