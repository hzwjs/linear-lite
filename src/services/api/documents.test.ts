import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from './index'
import { documentApi, parseDocumentAttachmentFileName } from './documents'

vi.mock('./index', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  unwrap: (res: { data: { data: unknown } }) => res.data.data
}))

describe('document attachment download', () => {
  beforeEach(() => {
    vi.mocked(api.get).mockReset()
    vi.mocked(api.post).mockReset()
    vi.mocked(api.delete).mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('decodes the UTF-8 filename field emitted by the document attachment endpoint', () => {
    expect(parseDocumentAttachmentFileName(
      "attachment; filename=ignored.txt; filename*=UTF-8''%E8%BF%81%E7%A7%BB%E6%B8%85%E5%8D%95.pdf"
    )).toBe('迁移清单.pdf')
  })

  it('requests a blob with the authenticated api client and downloads it with the response filename', async () => {
    const blob = new Blob(['document'])
    vi.mocked(api.get).mockResolvedValue({
      data: blob,
      headers: { 'content-disposition': "attachment; filename*=UTF-8''guide.pdf" }
    } as any)
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:document')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    await documentApi.downloadAttachment(12, 34)

    expect(api.get).toHaveBeenCalledWith('/project-documents/12/attachments/34/download', {
      responseType: 'blob'
    })
    expect(createObjectURL).toHaveBeenCalledWith(blob)
    expect(click).toHaveBeenCalledOnce()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:document')
  })

  it('deletes an attachment through the current document resource', async () => {
    vi.mocked(api.delete).mockResolvedValue({} as any)

    await expect(documentApi.deleteAttachment(12, 34)).resolves.toBeUndefined()

    expect(api.delete).toHaveBeenCalledWith('/project-documents/12/attachments/34')
  })

  it('passes image import and clone cancellation to the HTTP client without serializing it into the body', async () => {
    const attachment = { id: 34, documentId: 12, contentType: 'image/png' }
    const signal = new AbortController().signal
    vi.mocked(api.post).mockResolvedValue({ data: { data: attachment } } as any)

    await expect(documentApi.cloneAttachment(12, 34, signal)).resolves.toEqual(attachment)
    expect(api.post).toHaveBeenCalledWith('/project-documents/12/attachments/34/clone', undefined, { signal })
    await expect(documentApi.importImage(12, 'https://image.example/a.png', signal)).resolves.toEqual(attachment)
    expect(api.post).toHaveBeenCalledWith('/project-documents/12/image-imports',
      { url: 'https://image.example/a.png' }, { signal, timeout: 120000 })
  })

  it('fails before creating a download when Content-Disposition has no UTF-8 filename', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: new Blob(['document']),
      headers: { 'content-disposition': 'attachment; filename="guide.pdf"' }
    } as any)
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')

    await expect(documentApi.downloadAttachment(12, 34)).rejects.toThrow('missing a UTF-8 filename')
    expect(createObjectURL).not.toHaveBeenCalled()
  })

  it('uses the document favorite resource for add and remove operations', async () => {
    const favorited = { id: 12, favorited: true }
    vi.mocked(api.post).mockResolvedValue({ data: { data: favorited } } as any)
    vi.mocked(api.delete).mockResolvedValue({ data: { data: { ...favorited, favorited: false } } } as any)

    await expect(documentApi.addFavorite(12)).resolves.toEqual(favorited)
    await expect(documentApi.removeFavorite(12)).resolves.toMatchObject({ favorited: false })
    expect(api.post).toHaveBeenCalledWith('/project-documents/12/favorite')
    expect(api.delete).toHaveBeenCalledWith('/project-documents/12/favorite')
  })

  it('searches documents through the current project endpoint', async () => {
    const results = [{ contentType: 'document', resourceId: '12', projectId: 7, title: 'Guide', excerpt: 'Matched text' }]
    vi.mocked(api.get).mockResolvedValue({ data: { data: results } } as any)

    await expect(documentApi.search(7, 'matched')).resolves.toEqual(results)
    expect(api.get).toHaveBeenCalledWith('/projects/7/documents/search', {
      params: { query: 'matched' },
      timeout: 10000
    })
  })

  it('uses a single lightweight endpoint for both project trees and paged recent documents', async () => {
    const page = { items: [{ id: 1, projectId: 7 }], total: 1 }
    vi.mocked(api.get).mockResolvedValue({ data: { data: page } } as any)
    await expect(documentApi.listTree(7)).resolves.toEqual(page.items)
    expect(api.get).toHaveBeenCalledWith('/documents', { params: { projectIds: '7', view: 'tree' } })
    await expect(documentApi.index({ view: 'recent', projectIds: [7, 9], page: 2, pageSize: 50 })).resolves.toEqual(page)
    expect(api.get).toHaveBeenLastCalledWith('/documents', { params: { projectIds: '7,9', view: 'recent', page: 2, pageSize: 50 } })
    await expect(documentApi.index({ view: 'tree', projectIds: [] })).resolves.toEqual({ items: [], total: 0 })
    expect(api.get).toHaveBeenCalledTimes(2)
  })

  it('keeps move preview and commit separate and sends the real destination to both', async () => {
    const destination = { targetProjectId: 9, targetParentDocumentId: null }
    const result = { ...destination, sourceProjectId: 7, documentId: 41, documentIds: [41, 42] }
    vi.mocked(api.post).mockResolvedValue({ data: { data: result } } as any)
    await expect(documentApi.previewMoveProject(41, destination)).resolves.toEqual(result)
    expect(api.post).toHaveBeenCalledWith('/project-documents/41/move-project/preview', destination)
    await expect(documentApi.moveProject(41, destination)).resolves.toEqual(result)
    expect(api.post).toHaveBeenLastCalledWith('/project-documents/41/move-project', destination, { timeout: 120000 })
  })

  it('loads global document favorites through the fixed favorites endpoint', async () => {
    const favorites = [{ id: 12, projectId: 7, title: 'Guide', favorited: true }]
    vi.mocked(api.get).mockResolvedValue({ data: { data: favorites } } as any)

    await expect(documentApi.listFavorites()).resolves.toEqual(favorites)
    expect(api.get).toHaveBeenCalledWith('/project-documents/favorites')
  })
})
