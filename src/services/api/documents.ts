import { isAxiosError } from 'axios'
import { api, toApiError, unwrap } from './index'
import type { ApiResponse } from './types'
import type { DocumentCollaborationSession } from './documentCollaboration'
import type {
  DocumentContentFormat,
  ProjectDocument,
  ProjectDocumentAttachment,
  ProjectDocumentRevision,
  ProjectDocumentRevisionSummary,
  ProjectDocumentTreeNode
} from '../../types/document'
import type { ProjectContentSearchResult } from '../../types/search'
import { uploadDocumentAttachment, type DocumentUploadOptions } from './documentAttachmentUpload'

export type CreatedProjectDocument = ProjectDocument & { collaborationSession: DocumentCollaborationSession }

const UTF8_FILENAME_PATTERN = /(?:^|;)\s*filename\*=UTF-8''([^;]+)(?:;|$)/i

export function parseDocumentAttachmentFileName(contentDisposition: string | undefined): string {
  const encodedFileName = contentDisposition?.match(UTF8_FILENAME_PATTERN)?.[1]
  if (encodedFileName == null) {
    throw new Error('Document attachment response is missing a UTF-8 filename')
  }

  let fileName: string
  try {
    fileName = decodeURIComponent(encodedFileName)
  } catch {
    throw new Error('Document attachment response contains an invalid UTF-8 filename')
  }
  if (fileName.trim().length === 0) {
    throw new Error('Document attachment response contains an empty filename')
  }
  return fileName
}

export interface DocumentIndexQuery {
  view: 'tree' | 'recent'
  projectIds?: number[]
  parentDocumentId?: number
  page?: number
  pageSize?: number
}

export interface DocumentIndexPage {
  items: ProjectDocumentTreeNode[]
  total: number
}

export interface DocumentMoveDestination {
  targetProjectId: number
  targetParentDocumentId: number | null
}

export interface DocumentMoveResult extends DocumentMoveDestination {
  documentId: number
  sourceProjectId: number
  documentIds: number[]
  descendantCount: number
  attachmentCount: number
  revisionCount: number
}

export interface DocumentConflict {
  currentVersion: number
}

export interface MarkdownImageResource { path: string; file: File }

async function requestDocumentAttachment(documentId: number, attachmentId: number) {
  const response = await api.get<Blob>(
    `/project-documents/${documentId}/attachments/${attachmentId}/download`,
    { responseType: 'blob' }
  )
  const blob = response.data instanceof Blob
    ? response.data
    : new Blob([response.data], { type: response.headers['content-type'] })
  return { blob, contentDisposition: response.headers['content-disposition'] as string | undefined }
}

export function getDocumentConflict(error: unknown): DocumentConflict | null {
  if (!isAxiosError(error) || error.response?.status !== 409) return null
  const body = error.response.data as { data?: { currentVersion?: unknown } } | undefined
  const currentVersion = body?.data?.currentVersion
  return typeof currentVersion === 'number' ? { currentVersion } : null
}

export const documentApi = {
  uploadAttachment(documentId: number, file: File, options?: DocumentUploadOptions): Promise<ProjectDocumentAttachment> {
    return uploadDocumentAttachment(documentId, file, options)
  },

  /** 把其它文档的图片附件复制到当前文档，保证正文图片身份与文档归属一致。 */
  cloneAttachment(documentId: number, attachmentId: number, signal?: AbortSignal): Promise<ProjectDocumentAttachment> {
    return api
      .post<ApiResponse<ProjectDocumentAttachment>>(
        `/project-documents/${documentId}/attachments/${attachmentId}/clone`, undefined, { signal }
      )
      .then(unwrap)
  },

  importImage(documentId: number, url: string, signal: AbortSignal): Promise<ProjectDocumentAttachment> {
    return api.post<ApiResponse<ProjectDocumentAttachment>>(
      `/project-documents/${documentId}/image-imports`, { url }, { signal, timeout: 120000 }
    ).then(unwrap)
  },

  search(projectId: number, query: string): Promise<ProjectContentSearchResult[]> {
    return api
      .get<ApiResponse<ProjectContentSearchResult[]>>(`/projects/${projectId}/documents/search`, {
        params: { query },
        timeout: 10000
      })
      .then(unwrap)
  },

  index(query: DocumentIndexQuery): Promise<DocumentIndexPage> {
    const { projectIds, ...params } = query
    if (projectIds?.length === 0) return Promise.resolve({ items: [], total: 0 })
    return api.get<ApiResponse<DocumentIndexPage>>('/documents', {
      params: projectIds ? { ...params, projectIds: projectIds.join(',') } : params
    }).then(unwrap)
  },

  async listTree(projectId: number): Promise<ProjectDocumentTreeNode[]> {
    const { items } = await documentApi.index({ view: 'tree', projectIds: [projectId] })
    return items
  },

  previewMoveProject(documentId: number, body: DocumentMoveDestination): Promise<DocumentMoveResult> {
    return api.post<ApiResponse<DocumentMoveResult>>(
      `/project-documents/${documentId}/move-project/preview`, body
    ).then(unwrap)
  },

  moveProject(documentId: number, body: DocumentMoveDestination): Promise<DocumentMoveResult> {
    return api.post<ApiResponse<DocumentMoveResult>>(
      `/project-documents/${documentId}/move-project`, body, { timeout: 120000 }
    ).then(unwrap)
  },

  listFavorites(): Promise<ProjectDocumentTreeNode[]> {
    return api
      .get<ApiResponse<ProjectDocumentTreeNode[]>>('/project-documents/favorites')
      .then(unwrap)
  },

  listArchive(projectId: number): Promise<ProjectDocumentTreeNode[]> {
    return api
      .get<ApiResponse<ProjectDocumentTreeNode[]>>(`/projects/${projectId}/documents/archive`)
      .then(unwrap)
  },

  create(projectId: number, body: { parentDocumentId: number | null; title: string; contentFormat: DocumentContentFormat; content?: string }): Promise<CreatedProjectDocument> {
    return api
      .post<ApiResponse<CreatedProjectDocument>>(`/projects/${projectId}/documents`, body)
      .then(unwrap)
  },

  inspectMarkdown(projectId: number, file: File): Promise<{ imagePaths: string[] }> {
    const body = new FormData()
    body.append('file', file)
    return api.post<ApiResponse<{ imagePaths: string[] }>>(`/projects/${projectId}/documents/import-markdown/inspect`, body,
      { timeout: 120000, headers: { 'Content-Type': undefined } }).then(unwrap)
      .catch((cause) => { throw toApiError(cause) })
  },

  importMarkdown(projectId: number, parentDocumentId: number | null, file: File, images: MarkdownImageResource[]): Promise<ProjectDocument> {
    const body = new FormData()
    body.append('file', file)
    body.append('imagePaths', new Blob([JSON.stringify(images.map((image) => image.path))], { type: 'application/json' }))
    images.forEach((image) => body.append('images', image.file))
    if (parentDocumentId != null) body.append('parentDocumentId', String(parentDocumentId))
    return api.post<ApiResponse<ProjectDocument>>(`/projects/${projectId}/documents/import-markdown`, body,
      { timeout: 120000, headers: { 'Content-Type': undefined } }).then(unwrap)
      .catch((cause) => { throw toApiError(cause) })
  },

  get(documentId: number, options?: { includeContent?: boolean }): Promise<ProjectDocument> {
    const params = options?.includeContent === false ? { includeContent: false } : undefined
    return api.get<ApiResponse<ProjectDocument>>(`/project-documents/${documentId}`, { params }).then(unwrap)
  },

  renderHtml(projectId: number, content: string): Promise<string> {
    return api.post<string>(`/projects/${projectId}/documents/html-preview`, { content }, { responseType: 'text' })
      .then((response) => response.data)
  },

  async deleteAttachment(documentId: number, attachmentId: number): Promise<void> {
    await api.delete(`/project-documents/${documentId}/attachments/${attachmentId}`)
  },

  async downloadAttachment(documentId: number, attachmentId: number): Promise<void> {
    const response = await requestDocumentAttachment(documentId, attachmentId)
    // 服务端以 filename* 输出 UTF-8 文件名；缺失时必须中止，避免静默生成错误文件名。
    const fileName = parseDocumentAttachmentFileName(response.contentDisposition)
    const objectUrl = URL.createObjectURL(response.blob)
    const link = window.document.createElement('a')
    link.href = objectUrl
    link.download = fileName
    window.document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(objectUrl)
  },

  update(
    documentId: number,
    body: { expectedVersion: number; title: string; content: string; contentFormat: DocumentContentFormat }
  ): Promise<ProjectDocument> {
    return api
      .put<ApiResponse<ProjectDocument>>(`/project-documents/${documentId}`, body)
      .then(unwrap)
  },

  move(
    documentId: number,
    body: { parentDocumentId: number | null; previousSiblingId: number | null }
  ): Promise<void> {
    return api
      .put<ApiResponse<null>>(`/project-documents/${documentId}/position`, body)
      .then((res) => { unwrap(res) })
  },

  archive(documentId: number): Promise<void> {
    return api
      .post<ApiResponse<null>>(`/project-documents/${documentId}/archive`)
      .then((res) => { unwrap(res) })
  },

  restore(documentId: number): Promise<void> {
    return api
      .post<ApiResponse<null>>(`/project-documents/${documentId}/restore`)
      .then((res) => { unwrap(res) })
  },

  addFavorite(documentId: number): Promise<ProjectDocument> {
    return api
      .post<ApiResponse<ProjectDocument>>(`/project-documents/${documentId}/favorite`)
      .then(unwrap)
  },

  removeFavorite(documentId: number): Promise<ProjectDocument> {
    return api
      .delete<ApiResponse<ProjectDocument>>(`/project-documents/${documentId}/favorite`)
      .then(unwrap)
  },

  listRevisions(documentId: number): Promise<ProjectDocumentRevisionSummary[]> {
    return api
      .get<ApiResponse<ProjectDocumentRevisionSummary[]>>(`/project-documents/${documentId}/revisions`)
      .then(unwrap)
  },

  getRevision(documentId: number, revisionId: number): Promise<ProjectDocumentRevision> {
    return api
      .get<ApiResponse<ProjectDocumentRevision>>(`/project-documents/${documentId}/revisions/${revisionId}`)
      .then(unwrap)
  },

  restoreRevision(documentId: number, revisionId: number, expectedVersion: number): Promise<ProjectDocument> {
    return api
      .post<ApiResponse<ProjectDocument>>(
        `/project-documents/${documentId}/revisions/${revisionId}/restore`,
        { expectedVersion }
      )
      .then(unwrap)
  }
}
