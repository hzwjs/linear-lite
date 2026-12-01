import { createPinia, disposePinia } from 'pinia'
import { createApp, type App as VueApp } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.vue'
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
