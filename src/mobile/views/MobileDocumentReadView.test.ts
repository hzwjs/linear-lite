import { createApp, nextTick } from 'vue'
import { createPinia, disposePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import { i18n } from '../../i18n'
import { useProjectStore } from '../../store/projectStore'
import { documentApi } from '../../services/api/documents'
import MobileDocumentReadView from './MobileDocumentReadView.vue'
import source from './MobileDocumentReadView.vue?raw'

vi.mock('../../components/StructuredDocumentEditor.vue', () => ({
  default: { props: ['modelValue'], template: '<p>{{ modelValue }}</p>' }
}))
vi.mock('../../components/documents/HtmlDocumentPreview.vue', () => ({ default: { template: '<p />' } }))

describe('MobileDocumentReadView', () => {
  it('resolves global detail ownership, disables archived changes and removes revoked content', async () => {
    const pinia = createPinia()
    const projects = useProjectStore(pinia)
    projects.projects = [{
      id: 7, creatorId: 1, createdAt: '', name: 'Team', identifier: 'TEAM',
      kind: 'STANDARD', archivedAt: null, pinned: true
    }]
    const get = vi.spyOn(documentApi, 'get').mockResolvedValue({
      id: 3, projectId: 7, content: '已授权内容', title: 'Record', imageAssets: [], version: 1,
      contentFormat: 'BLOCKNOTE', parentDocumentId: null, sortOrder: 0, creatorId: 1,
      lastEditorId: 1, archivedAt: null, updatedAt: '', createdAt: '', favorited: false
    })
    const host = document.createElement('div')
    const app = createApp(MobileDocumentReadView, { projectId: null, documentId: 3 }).use(pinia).use(i18n)
    app.mount(host)
    try {
      await vi.waitFor(() => expect(host.textContent).toContain('已授权内容'))
      expect(host.textContent).toContain('Team')
      expect(host.querySelector('.mobile-document-favorite')).not.toBeNull()
      projects.projects[0]!.archivedAt = '2026-12-13T03:00:00Z'
      await nextTick()
      expect(host.querySelector('.mobile-document-favorite')).toBeNull()
      expect(host.textContent).toContain('已授权内容')
      projects.projects = []
      await nextTick()
      expect(host.textContent).not.toContain('已授权内容')
      expect(host.querySelector('[role="alert"]')).not.toBeNull()
    } finally {
      app.unmount()
      disposePinia(pinia)
      get.mockRestore()
    }
  })

  it('loads one fixed document and rejects a mismatched project context', () => {
    expect(source).toContain('documentApi.get(expectedDocumentId)')
    expect(source).toContain('loaded.projectId !== expectedProjectId')
    expect(source).toContain('requestId !== loadSequence')
    expect(source).not.toMatch(/documentApi\.(update|move|archive|restore)/)
    expect(source).toContain('documentApi.addFavorite(current.id)')
    expect(source).toContain('documentApi.removeFavorite(current.id)')
  })

  it('renders content with the shared editor in read-only mode', () => {
    expect(source).toMatch(/<StructuredDocumentEditor[^>]*:model-value="document\.content"[^>]*readonly/s)
    expect(source).toContain(`:aria-label="t('documents.mobile.back')"`)
    expect(source).toContain('role="status"')
    expect(source).toContain('role="alert"')
  })
})
