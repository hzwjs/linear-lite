import { createPinia } from 'pinia'
import { createApp, nextTick, type App } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../i18n'
import { documentApi } from '../services/api/documents'
import { documentCollaborationApi } from '../services/api/documentCollaboration'
import { useAuthStore } from '../store/authStore'
import { useProjectStore } from '../store/projectStore'
import { useDocumentStore } from '../store/documentStore'
import { useDocumentTabsStore } from '../store/documentTabsStore'
import type { ProjectDocument } from '../types/document'
import DocumentsView from './DocumentsView.vue'

vi.mock('../components/documents/DocumentEditor.vue', () => ({ default: {
  props: ['document', 'verifyAccess'],
  methods: { cachePendingBody: () => true },
  template: '<article class="test-editor">{{ document.title }}<button @click="$emit(\'history\')">History</button><button class="verify" @click="verifyAccess(document.id)">Verify</button></article>'
} }))
vi.mock('../components/StructuredDocumentEditor.vue', () => ({ __esModule: true, default: {
  props: { modelValue: String, readonly: Boolean }, template: '<section v-if="readonly" class="test-read-only">{{ modelValue }}</section>'
} }))
vi.mock('../components/documents/DocumentHistoryPanel.vue', () => ({ default: { template: '<section class="test-history" />' } }))
vi.mock('../services/api/project', () => ({ projectApi: { listMembers: vi.fn(async () => []) } }))
vi.mock('../services/api/documentCollaboration', () => ({ documentCollaborationApi: { createSession: vi.fn(async () => ({})) } }))
vi.mock('../services/api/documents', () => ({ documentApi: {
  listTree: vi.fn(), get: vi.fn(), index: vi.fn(), listArchive: vi.fn(async () => []), listFavorites: vi.fn(async () => []),
  previewMoveProject: vi.fn(), moveProject: vi.fn()
} }))

function doc(id: number, projectId: number, title: string): ProjectDocument {
  return {
    id, projectId, title, parentDocumentId: null, contentFormat: 'BLOCKNOTE', sortOrder: id, version: 1,
    favorited: false, imageAssets: [], archivedAt: null, creatorId: 3, lastEditorId: 3,
    updatedAt: '2026-12-13T13:00:00+08:00', createdAt: '2026-12-13T12:00:00+08:00', content: title + ' content'
  }
}
let records: ProjectDocument[]
let app: App
const host = document.createElement('div')
const dialogPrototype = HTMLDialogElement.prototype
const originalShow = dialogPrototype.showModal
const originalClose = dialogPrototype.close

async function mount(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/documents/:documentId?', name: 'global-documents', component: DocumentsView },
    { path: '/personal/documents/:documentId?', name: 'personal-documents', component: DocumentsView },
    { path: '/projects/:projectId/documents/:documentId?', name: 'project-documents', component: DocumentsView }
  ] })
  await router.push(path)
  await router.isReady()
  const pinia = createPinia()
  const auth = useAuthStore(pinia)
  auth.currentUser = { id: 3, username: 'Owner' }
  vi.spyOn(auth, 'getConsistentAccessToken').mockReturnValue('token')
  const projects = useProjectStore(pinia)
  projects.projects = [7, 9, 17].map(id => ({
    id, kind: id === 9 ? 'PERSONAL' : 'STANDARD', name: 'Team ' + id, identifier: 'P' + id, creatorId: 3,
    pinned: false, archivedAt: id === 17 ? '2026-12-13' : null, createdAt: ''
  }))
  projects.loaded = true
  document.body.append(host)
  app = createApp({ template: '<RouterView />' }).use(pinia).use(router).use(i18n)
  app.mount(host)
  await nextTick()
  return { auth, projects, router, store: useDocumentStore(pinia), tabs: useDocumentTabsStore(pinia) }
}

describe('document workspace', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    dialogPrototype.showModal = function () { this.open = true }
    dialogPrototype.close = function () { this.open = false }
    records = [doc(1, 9, 'Private notes'), doc(2, 7, 'Team notes'), doc(3, 9, 'Personal draft'), doc(4, 17, 'Archived')]
    vi.mocked(documentApi.index).mockImplementation(async () => ({ items: records.slice(0, 3), total: 3 }))
    vi.mocked(documentApi.get).mockImplementation(async id => ({ ...records.find(d => d.id === id)! }))
    vi.mocked(documentApi.listTree).mockImplementation(async project => records.filter(d => d.projectId === project))
  })
  afterEach(() => {
    app.unmount()
    host.remove()
    dialogPrototype.showModal = originalShow
    dialogPrototype.close = originalClose
    vi.restoreAllMocks()
  })

  it('loads a paged recent index and lazily expands separate personal and team roots', async () => {
    const { router, projects } = await mount('/documents')
    await vi.waitFor(() => expect(host.querySelectorAll('.workspace-index__row')).toHaveLength(3))
    expect(documentApi.index).toHaveBeenCalledWith({ view: 'recent', page: 1, pageSize: 40 })
    expect(documentApi.get).not.toHaveBeenCalled()
    expect(documentApi.listTree).not.toHaveBeenCalled()
    host.querySelectorAll<HTMLButtonElement>('.workspace-index__modes button')[1]!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-document-tree-id="1"]')).not.toBeNull())
    const rows = host.querySelectorAll<HTMLButtonElement>('.workspace-index__project')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.textContent).toContain(i18n.global.t('sidebar.private'))
    expect(documentApi.listTree).toHaveBeenCalledExactlyOnceWith(9)
    rows[1]!.click()
    await vi.waitFor(() => expect(host.querySelector('[data-document-tree-id="2"]')).not.toBeNull())
    host.querySelector<HTMLButtonElement>('[data-document-tree-id="2"]')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/documents/2'))
    expect(projects.activeProjectId).toBeNull()
    expect(host.querySelector('.test-editor')?.textContent).toContain('Team notes')
  })

  it('switches tabs using actual ownership and restores a local invalid title on return', async () => {
    const { router, store, tabs } = await mount('/personal/documents/1')
    await vi.waitFor(() => expect(tabs.tabs).toHaveLength(1))
    store.updateDraft({ title: '' })
    await router.push('/projects/7/documents/2')
    await vi.waitFor(() => expect(tabs.tabs.map(tab => tab.projectId)).toEqual([9, 7]))
    host.querySelector<HTMLElement>('.document-tab')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/personal/documents/1'))
    expect(store.saveState).toBe('invalid')
    expect(store.activeDocument?.title).toBe('')
  })

  it('resets archive and history panels when a new private document opens in the same space', async () => {
    const { router } = await mount('/personal/documents/1')
    await vi.waitFor(() => expect(host.querySelector('.test-editor')).not.toBeNull())
    host.querySelector<HTMLButtonElement>('.documents-sidebar footer button')!.click()
    await nextTick()
    expect(host.querySelector('.documents-archive')).not.toBeNull()
    await router.push('/personal/documents/3')
    await vi.waitFor(() => expect(host.querySelector('.test-editor')?.textContent).toContain('Personal draft'))
    host.querySelector<HTMLButtonElement>('.test-editor button')!.click()
    await vi.waitFor(() => expect(host.querySelector('.test-history')).not.toBeNull())
    await router.push('/personal/documents/1')
    await vi.waitFor(() => expect(host.querySelector('.test-editor')?.textContent).toContain('Private notes'))
    expect(host.querySelector('.test-history')).toBeNull()
  })

  it('never joins a collaboration room or exposes mutation controls on archived projects', async () => {
    await mount('/projects/17/documents/4')
    await vi.waitFor(() => expect(host.querySelector('.test-read-only')?.textContent).toBe('Archived content'))
    expect(documentApi.get).toHaveBeenCalledWith(4, { includeContent: true })
    expect(documentCollaborationApi.createSession).not.toHaveBeenCalled()
    expect(host.querySelector('.documents-sidebar__new, .document-tree-row__menu-trigger, .move-project-action')).toBeNull()
  })

  it('drops revoked documents from tabs, memory and the visible editor', async () => {
    const { store, projects, tabs } = await mount('/documents/2')
    await vi.waitFor(() => expect(host.querySelector('.test-editor')).not.toBeNull())
    projects.projects = projects.projects.filter(p => p.id !== 7)
    await vi.waitFor(() => expect(host.querySelector('.test-editor')).toBeNull())
    expect(tabs.tabs).toEqual([])
    expect(store.activeDocument).toBeNull()
    expect(host.textContent).not.toContain('Team notes')
  })

  it('removes inaccessible content on collaboration denial while a move dialog is open', async () => {
    const { store, tabs } = await mount('/documents/2')
    await vi.waitFor(() => expect(host.querySelector('.test-editor')).not.toBeNull())
    host.querySelector<HTMLButtonElement>('.move-project-action')!.click()
    await nextTick()
    expect(document.querySelector('dialog')).not.toBeNull()
    vi.mocked(documentApi.get).mockRejectedValueOnce({ isAxiosError: true, response: { status: 403 } })
    records = records.filter(row => row.id !== 2)
    host.querySelector<HTMLButtonElement>('.verify')!.click()
    await vi.waitFor(() => expect(host.querySelector('.test-editor')).toBeNull())
    expect(tabs.tabs).toEqual([])
    expect(store.activeDocument).toBeNull()
    expect(document.querySelector('dialog')).toBeNull()
    expect(host.textContent).not.toContain('Team notes')
  })

  it('previews the target parent and only moves after confirmation, then reloads by stable id', async () => {
    const { store, router, tabs } = await mount('/personal/documents/1')
    const result = {
      documentId: 1, sourceProjectId: 9, targetProjectId: 7, targetParentDocumentId: null,
      documentIds: [1, 3], descendantCount: 1, attachmentCount: 2, revisionCount: 6
    }
    vi.mocked(documentApi.previewMoveProject).mockImplementation(async (_, body) => ({ ...result, ...body }))
    vi.mocked(documentApi.moveProject).mockImplementation(async (_, body) => {
      records = records.map(row => result.documentIds.includes(row.id) ? { ...row, projectId: 7 } : row)
      return { ...result, ...body }
    })
    await vi.waitFor(() => expect(host.querySelector('.move-project-action')).not.toBeNull())
    tabs.openTab(records[2]!)
    host.querySelector<HTMLButtonElement>('.move-project-action')!.click()
    await nextTick()
    const choose = (index: number) => {
      const select = document.querySelectorAll<HTMLSelectElement>('dialog select')[index]!
      select.selectedIndex = 1
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }
    choose(0)
    await vi.waitFor(() => expect(documentApi.previewMoveProject).toHaveBeenCalledTimes(1))
    choose(1)
    const destination = { targetProjectId: 7, targetParentDocumentId: 2 }
    await vi.waitFor(() => expect(documentApi.previewMoveProject).toHaveBeenLastCalledWith(1, destination))
    expect(documentApi.moveProject).not.toHaveBeenCalled()
    document.querySelector<HTMLButtonElement>('dialog .confirm')!.click()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/projects/7/documents/1'))
    expect(documentApi.moveProject).toHaveBeenCalledExactlyOnceWith(1, destination)
    expect(store.activeDocument?.projectId).toBe(7)
    expect(tabs.tabs.map(tab => tab.projectId)).toEqual([7, 7])
  })
})
