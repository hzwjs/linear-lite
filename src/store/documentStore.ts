import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { documentApi, getDocumentConflict } from '../services/api/documents'
import { documentCollaborationApi } from '../services/api/documentCollaboration'
import { useDocumentFavoriteStore } from './documentFavoriteStore'
import { useProjectStore } from './projectStore'
import { useAuthStore } from './authStore'
import {
  clearDocumentDraft,
  documentDraftId,
  readDocumentDraft,
  saveDocumentDraft,
} from '../utils/documentDraftStorage'
import type { DocumentDraftEntry } from '../utils/documentDraftStorage'
import type {
  DocumentSaveState,
  ProjectDocument,
  ProjectDocumentTreeNode
} from '../types/document'

export const DOCUMENT_TREE_CACHE_TTL_MS = 30_000

type LoadTreeOptions = { force?: boolean }

function treeSnapshotsEqual(current: ProjectDocumentTreeNode[], incoming: ProjectDocumentTreeNode[]) {
  if (current.length !== incoming.length) return false
  return current.every((node, index) => {
    const next = incoming[index]
    return next != null && node.id === next.id && node.projectId === next.projectId &&
      node.parentDocumentId === next.parentDocumentId && node.contentFormat === next.contentFormat &&
      node.title === next.title && node.sortOrder === next.sortOrder && node.version === next.version &&
      node.favorited === next.favorited && node.updatedAt === next.updatedAt
  })
}

export const useDocumentStore = defineStore('documentStore', () => {
  const auth = useAuthStore()
  const projects = useProjectStore()
  const treeNodes = ref<ProjectDocumentTreeNode[]>([])
  const archivedTreeNodes = ref<ProjectDocumentTreeNode[]>([])
  const activeDocument = ref<ProjectDocument | null>(null)
  const saveState = ref<DocumentSaveState>('idle')
  const loadingTree = ref(false)
  const refreshingTree = ref(false)
  const treeSnapshotVersion = ref(0)
  const treeError = ref<string | null>(null)
  const loadingDocument = ref(false)
  const error = ref<string | null>(null)
  const conflictVersion = ref<number | null>(null)
  const favoritePendingIds = ref(new Set<number>())
  const hasRestoredDraft = ref(false)
  const restoredDraftTime = ref<number | null>(null)
  const restoredDraftId = ref<string | null>(null)
  const titleDraftCached = ref(false)
  const titleDraftCacheFailed = ref(false)

  const TITLE_AUTO_SAVE_DEBOUNCE_MS = 1500
  let editSequence = 0
  let acknowledgedTitle = ''
  let activeSavePromise: Promise<void> | null = null
  let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
  let commitRequested = false
  let treeLoadSequence = 0
  let visibleTreeLoadSequence = 0
  let documentLoadSequence = 0
  let accountSequence = 0
  let archiveSequence = 0
  let requestedTreeProjectId: number | null = null
  let documentOwnerId: number | null = null
  let loadedTreeProjectId: number | null = null
  let treeLoadedAt = 0
  const treeLoadPromises = new Map<number, Promise<ProjectDocumentTreeNode[]>>()
  const hasOwner = (ownerId: number | null) => ownerId != null &&
    auth.getConsistentAccessToken() != null && auth.currentUser?.id === ownerId

  function cancelAutoSave() {
    if (autoSaveTimer != null) {
      clearTimeout(autoSaveTimer)
      autoSaveTimer = null
    }
  }

  function scheduleAutoSave(delayMs = TITLE_AUTO_SAVE_DEBOUNCE_MS) {
    cancelAutoSave()
    autoSaveTimer = setTimeout(() => {
      autoSaveTimer = null
      if (saveState.value === 'dirty') void saveNow()
    }, delayMs)
  }

  watch(() => auth.currentUser?.id, () => {
    accountSequence += 1
    requestedTreeProjectId = null
    error.value = null
    treeError.value = null
    favoritePendingIds.value = new Set()
    documentLoadSequence += 1
    treeLoadSequence += 1
    visibleTreeLoadSequence += 1
    documentOwnerId = null
    activeSavePromise = null
    activeDocument.value = null
    treeNodes.value = []
    archivedTreeNodes.value = []
    loadedTreeProjectId = null
    treeLoadedAt = 0
    treeLoadPromises.clear()
    loadingDocument.value = false
    loadingTree.value = false
    refreshingTree.value = false
    resetEditorState()
  }, { flush: 'sync' })

  watch(() => projects.loaded && !projects.loadFailed ? projects.projects.map(p => p.id) : null, (ids) => {
    if (ids == null) return
    const allowed = new Set(ids)
    if ((activeDocument.value && !allowed.has(activeDocument.value.projectId)) ||
        (requestedTreeProjectId != null && !allowed.has(requestedTreeProjectId))) clear()
  }, { flush: 'sync' })

  function resetEditorState() {
    cancelAutoSave()
    editSequence = 0
    commitRequested = false
    saveState.value = 'idle'
    conflictVersion.value = null
    hasRestoredDraft.value = false
    restoredDraftTime.value = null
    restoredDraftId.value = null
    titleDraftCached.value = false
    titleDraftCacheFailed.value = false
  }

  function syncTreeNode(document: ProjectDocument) {
    // 全局标签可跨项目切换，旧请求不能把上个项目的节点插入当前目录。
    if (requestedTreeProjectId != null && document.projectId !== requestedTreeProjectId) return
    const index = treeNodes.value.findIndex((node) => node.id === document.id)
    const node: ProjectDocumentTreeNode = {
      id: document.id,
      contentFormat: document.contentFormat,
      projectId: document.projectId,
      parentDocumentId: document.parentDocumentId,
      title: document.title,
      sortOrder: document.sortOrder,
      version: document.version,
      favorited: document.favorited,
      updatedAt: document.updatedAt
    }
    if (index === -1) treeNodes.value = [...treeNodes.value, node]
    else treeNodes.value[index] = node
  }

  function createOptimisticTreeMove(
    documentId: number,
    parentDocumentId: number | null,
    previousSiblingId: number | null
  ) {
    const movedNode = treeNodes.value.find((node) => node.id === documentId)
    if (!movedNode) throw new Error(`Document ${documentId} is missing from the tree`)

    const sourceParentDocumentId = movedNode.parentDocumentId
    const movedSnapshot = { ...movedNode, parentDocumentId }
    const bySortOrder = (a: ProjectDocumentTreeNode, b: ProjectDocumentTreeNode) =>
      a.sortOrder - b.sortOrder || a.id - b.id
    const targetSiblings = treeNodes.value
      .filter((node) => node.id !== documentId && node.parentDocumentId === parentDocumentId)
      .sort(bySortOrder)
    const insertionIndex = previousSiblingId == null
      ? 0
      : targetSiblings.findIndex((node) => node.id === previousSiblingId) + 1
    if (previousSiblingId != null && insertionIndex === 0) {
      throw new Error(`Previous sibling ${previousSiblingId} is missing from the target parent`)
    }
    targetSiblings.splice(insertionIndex, 0, movedSnapshot)

    const reordered = new Map<number, ProjectDocumentTreeNode>()
    targetSiblings.forEach((node, index) => reordered.set(node.id, { ...node, sortOrder: index }))
    if (sourceParentDocumentId !== parentDocumentId) {
      treeNodes.value
        .filter((node) => node.id !== documentId && node.parentDocumentId === sourceParentDocumentId)
        .sort(bySortOrder)
        .forEach((node, index) => reordered.set(node.id, { ...node, sortOrder: index }))
    }
    return treeNodes.value.map((node) => reordered.get(node.id) ?? node)
  }

  function requestTreeSnapshot(projectId: number, force: boolean) {
    const pending = treeLoadPromises.get(projectId)
    if (pending && !force) return pending
    const request = documentApi.listTree(projectId).finally(() => {
      if (treeLoadPromises.get(projectId) === request) treeLoadPromises.delete(projectId)
    })
    treeLoadPromises.set(projectId, request)
    return request
  }

  function acceptTreeSnapshot(projectId: number, nodes: ProjectDocumentTreeNode[]) {
    const sameSnapshot = loadedTreeProjectId === projectId && treeSnapshotsEqual(treeNodes.value, nodes)
    loadedTreeProjectId = projectId
    treeLoadedAt = Date.now()
    if (sameSnapshot) return
    treeNodes.value = nodes
    // 版本仅随有变化的服务端快照递增，便于诊断树的真实更新次数。
    treeSnapshotVersion.value += 1
  }

  async function loadTree(projectId: number, options: LoadTreeOptions = {}) {
    if (requestedTreeProjectId !== projectId) {
      requestedTreeProjectId = projectId
      archiveSequence++
      archivedTreeNodes.value = []
    }
    const visibleSequence = ++visibleTreeLoadSequence
    const sequence = ++treeLoadSequence
    const hasCurrentSnapshot = loadedTreeProjectId === projectId
    if (!options.force && hasCurrentSnapshot && Date.now() - treeLoadedAt < DOCUMENT_TREE_CACHE_TTL_MS) {
      loadingTree.value = false
      refreshingTree.value = false
      treeError.value = null
      return
    }

    loadingTree.value = !hasCurrentSnapshot
    refreshingTree.value = hasCurrentSnapshot
    if (!hasCurrentSnapshot) treeError.value = null
    try {
      const nodes = await requestTreeSnapshot(projectId, options.force === true)
      if (sequence === treeLoadSequence) {
        acceptTreeSnapshot(projectId, nodes)
        treeError.value = null
      }
    } catch (cause) {
      if (visibleSequence === visibleTreeLoadSequence && !hasCurrentSnapshot) {
        treeError.value = cause instanceof Error ? cause.message : String(cause)
      }
      throw cause
    } finally {
      if (visibleSequence === visibleTreeLoadSequence) {
        loadingTree.value = false
        refreshingTree.value = false
      }
    }
  }

  async function loadArchive(projectId: number) {
    const ownerSequence = accountSequence
    const version = ++archiveSequence
    archivedTreeNodes.value = []
    const archive = await documentApi.listArchive(projectId)
    if (ownerSequence === accountSequence && version === archiveSequence) archivedTreeNodes.value = archive
  }

  async function loadDocument(
    documentId: number,
    created?: { document: ProjectDocument; ownerId: number },
    options: { includeContent?: boolean; projectId?: number; restoreTitle?: boolean } = {}
  ) {
    const sequence = ++documentLoadSequence
    const ownerId = auth.getConsistentAccessToken() != null ? auth.currentUser?.id ?? null : null
    const ownerSequence = accountSequence
    documentOwnerId = null
    // 路由已切换时立即撤下旧正文，禁止在新请求期间显示另一文档的数据。
    activeDocument.value = null
    resetEditorState()
    loadingDocument.value = true
    error.value = null
    try {
      if (ownerId == null) throw new Error('Document account is unavailable')
      if (created != null && (created.document.id !== documentId || created.ownerId !== ownerId)) {
        throw new Error('Created document does not belong to the current route and account')
      }
      const document = created == null
        ? await documentApi.get(documentId, { includeContent: options.includeContent === true })
        : created.document
      if (ownerSequence !== accountSequence || !hasOwner(ownerId)) throw new Error('Document account changed')
      if (sequence !== documentLoadSequence) return document
      if (projects.loaded && !projects.projects.some(project => project.id === document.projectId)) {
        throw new Error('Document project is unavailable')
      }
      if (options.projectId != null && document.projectId !== options.projectId) return document
      documentOwnerId = ownerId
      activeDocument.value = document
      acknowledgedTitle = document.title
      resetEditorState()
      // 标签切换时保留本窗口尚未成功提交的标题，服务端标题发生冲突时不自动覆盖。
      const draft = readDocumentDraft(ownerId, documentId, documentDraftId)
      if (options.restoreTitle !== false && !projects.isArchived(document.projectId) && draft?.titleDirty && draft.title != null &&
          draft.format === document.contentFormat && draft.title !== document.title) {
        activeDocument.value = { ...document, title: draft.title }
        titleDraftCached.value = true
        if (draft.serverVersion !== document.version) {
          saveState.value = 'conflict'
          conflictVersion.value = document.version
        } else if (draft.title.trim()) saveState.value = 'dirty'
        else saveState.value = 'invalid'
      }
      syncTreeNode(activeDocument.value)
      useDocumentFavoriteStore().syncDocument(document)

      return activeDocument.value
    } catch (cause) {
      if (sequence === documentLoadSequence) {
        error.value = cause instanceof Error ? cause.message : String(cause)
      }
      throw cause
    } finally {
      if (sequence === documentLoadSequence) loadingDocument.value = false
    }
  }

  async function createDocument(projectId: number, parentDocumentId: number | null, title: string) {
    const { collaborationSession, ...document } = await documentApi.create(projectId, { parentDocumentId, title, contentFormat: 'BLOCKNOTE' })
    if (!hasOwner(collaborationSession.user.id)) throw new Error('Document account changed')
    syncTreeNode(document)
    return { document, collaborationSession }
  }

  function updateDraft(patch: { title?: string }) {
    const document = activeDocument.value
    if (!document || projects.isArchived(document.projectId) || saveState.value === 'conflict') return
    const titleChanged = patch.title !== undefined && patch.title !== document.title
    if (!titleChanged) return
    const nextDocument = { ...document, title: patch.title! }
    activeDocument.value = nextDocument
    editSequence += 1
    if (nextDocument.title.trim().length === 0) {
      // 空标题在前端拦截，避免提交必填校验错误。
      cancelAutoSave()
      saveState.value = 'invalid'
      error.value = null
    } else {
      saveState.value = 'dirty'
      scheduleAutoSave()
    }
    const ownerId = documentOwnerId
    if (!hasOwner(ownerId) || ownerId == null) return
    const draft = readDocumentDraft(ownerId, document.id, documentDraftId)
    const cached = saveDocumentDraft(ownerId, documentDraftId, {
      ...draft,
      documentId: document.id,
      format: document.contentFormat,
      title: nextDocument.title,
      titleDirty: true,
      ydocUpdate: draft?.ydocUpdate,
      serverVersion: document.version,
      savedAt: Date.now(),
    })
    titleDraftCached.value = cached
    titleDraftCacheFailed.value = !cached
  }

  function restoreDraftTitle(entry: DocumentDraftEntry, ownerId: number): boolean {
    const document = activeDocument.value
    if (!document || documentOwnerId !== ownerId || !hasOwner(ownerId) || saveState.value === 'conflict') return false
    const source = entry.draft
    if (source.documentId !== document.id || source.format !== document.contentFormat) return false
    if (source.titleDirty && source.title == null) return false
    if (source.titleDirty && source.title !== document.title) {
      updateDraft({ title: source.title })
      if (saveState.value === 'dirty') scheduleAutoSave(50)
    }
    restoredDraftId.value = entry.draftId
    restoredDraftTime.value = source.savedAt
    hasRestoredDraft.value = source.titleDirty
    return true
  }

  async function performSave(): Promise<void> {
    const document = activeDocument.value
    if (!document || projects.isArchived(document.projectId) || saveState.value === 'conflict' || saveState.value === 'invalid' ||
      saveState.value === 'idle' || saveState.value === 'saved') return
    const submittedId = document.id
    const ownerId = documentOwnerId
    if (!hasOwner(ownerId)) return
    const ownerSequence = accountSequence
    const submittedSequence = editSequence
    const expectedTitle = acknowledgedTitle
    const submittedTitle = document.title
    saveState.value = 'saving'
    try {
      const saved = await documentCollaborationApi.updateTitle(submittedId, expectedTitle, submittedTitle)
      const current = activeDocument.value
      if (current?.id !== submittedId || ownerSequence !== accountSequence || !hasOwner(ownerId)) return
      acknowledgedTitle = saved.title
      const changedDuringRequest = editSequence !== submittedSequence
      activeDocument.value = changedDuringRequest
        ? { ...current, title: current.title, version: saved.version, updatedAt: saved.updatedAt, lastEditorId: saved.lastEditorId }
        : { ...current, ...saved }
      syncTreeNode(activeDocument.value)
      useDocumentFavoriteStore().syncDocument(activeDocument.value)
      if (changedDuringRequest && activeDocument.value.title.trim().length === 0) {
        saveState.value = 'invalid'
      } else {
        saveState.value = changedDuringRequest ? 'dirty' : 'saved'
      }
      if (saveState.value === 'saved' && ownerId != null) {
        const draft = readDocumentDraft(ownerId, submittedId, documentDraftId)
        if (draft) {
          if (!draft.ydocUpdate) {
            clearDocumentDraft(ownerId, submittedId, documentDraftId)
          } else {
            saveDocumentDraft(ownerId, documentDraftId, {
              ...draft,
              title: undefined,
              titleDirty: false,
              serverVersion: saved.version,
            })
          }
        }
        const sourceId = restoredDraftId.value
        if (sourceId && sourceId !== documentDraftId) {
          const sourceDraft = readDocumentDraft(ownerId, submittedId, sourceId)
          if (sourceDraft) {
            if (!sourceDraft.ydocUpdate) {
              clearDocumentDraft(ownerId, submittedId, sourceId)
            } else if (sourceDraft.titleDirty) {
              saveDocumentDraft(ownerId, sourceId, {
                ...sourceDraft,
                title: undefined,
                titleDirty: false,
                serverVersion: saved.version,
              })
            }
          }
          restoredDraftId.value = null
        }
        titleDraftCached.value = false
        titleDraftCacheFailed.value = false
      }
    } catch (cause) {
      if (activeDocument.value?.id !== submittedId || ownerSequence !== accountSequence || !hasOwner(ownerId)) return
      if (cause != null && typeof cause === 'object' && 'response' in cause &&
        (cause as { response?: { status?: unknown } }).response?.status === 409) {
        const conflict = getDocumentConflict(cause)
        conflictVersion.value = conflict === null ? null : conflict.currentVersion
        saveState.value = 'conflict'
      } else {
        error.value = cause instanceof Error ? cause.message : String(cause)
        saveState.value = 'failed'
      }
    }
  }

  // 标题支持停顿防抖自动保存，失焦、回车或切换文档时立即取消防抖并提交。
  function saveNow(): Promise<void> {
    cancelAutoSave()
    commitRequested = true
    if (activeSavePromise) return activeSavePromise
    const current = drainSaveRequests(accountSequence).finally(() => {
      if (activeSavePromise === current) activeSavePromise = null
    })
    activeSavePromise = current
    return current
  }

  async function drainSaveRequests(ownerSequence: number) {
    while (commitRequested && ownerSequence === accountSequence) {
      commitRequested = false
      await performSave()
      if (ownerSequence !== accountSequence) return
      if (saveState.value !== 'dirty') {
        commitRequested = false
        return
      }
    }
  }

  async function flushSaves() {
    if (saveState.value !== 'dirty' && saveState.value !== 'saving' && saveState.value !== 'failed') return
    await saveNow()
  }

  async function reloadAfterConflict() {
    const documentId = activeDocument.value?.id
    if (documentId == null) return
    await loadDocument(documentId, undefined, { restoreTitle: false })
  }

  async function moveDocument(
    projectId: number,
    documentId: number,
    parentDocumentId: number | null,
    previousSiblingId: number | null
  ) {
    const previousTree = treeNodes.value
    // 放下瞬间先更新本地排序，消除网络往返期间的视觉停顿。
    const optimisticTree = createOptimisticTreeMove(documentId, parentDocumentId, previousSiblingId)
    treeNodes.value = optimisticTree
    try {
      await documentApi.move(documentId, { parentDocumentId, previousSiblingId })
    } catch (cause) {
      if (treeNodes.value === optimisticTree) treeNodes.value = previousTree
      throw cause
    }
    try {
      // 放下后在后台获取权威快照；请求期间保留当前树，快照返回时再完整替换。
      await loadTree(projectId, { force: true })
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause)
      throw cause
    }
  }

  async function archiveDocument(documentId: number) {
    const ownerSequence = accountSequence
    const tree = treeNodes.value
    await documentApi.archive(documentId)
    if (ownerSequence !== accountSequence) return new Set<number>()
    const archivedIds = new Set<number>([documentId])
    let changed = true
    while (changed) {
      changed = false
      for (const node of tree) {
        if (node.parentDocumentId != null && archivedIds.has(node.parentDocumentId) && !archivedIds.has(node.id)) {
          archivedIds.add(node.id)
          changed = true
        }
      }
    }
    treeNodes.value = treeNodes.value.filter((node) => !archivedIds.has(node.id))
    if (activeDocument.value && archivedIds.has(activeDocument.value.id)) {
      activeDocument.value = null
      resetEditorState()
    }
    // 归档仅撤下可见数据。恢复文档后仍允许本人找回未同步草稿。
    const favorites = useDocumentFavoriteStore()
    archivedIds.forEach(id => favorites.removeDocument(id))
    return archivedIds
  }

  function discardDraft(documentId: number) {
    cancelAutoSave()
    if (hasOwner(documentOwnerId) && documentOwnerId != null) {
      const draft = readDocumentDraft(documentOwnerId, documentId, documentDraftId)
      if (draft?.ydocUpdate) saveDocumentDraft(documentOwnerId, documentDraftId, { ...draft, title: undefined, titleDirty: false })
      else clearDocumentDraft(documentOwnerId, documentId, documentDraftId)
    }
    hasRestoredDraft.value = false
    restoredDraftTime.value = null
    restoredDraftId.value = null
    titleDraftCached.value = false
    titleDraftCacheFailed.value = false
    if (activeDocument.value?.id === documentId) {
      activeDocument.value = { ...activeDocument.value, title: acknowledgedTitle }
      saveState.value = 'saved'
    }
  }

  function dismissDraftBanner() {
    hasRestoredDraft.value = false
  }

  async function restoreDocument(documentId: number, projectId: number) {
    await documentApi.restore(documentId)
    await Promise.all([loadTree(projectId, { force: true }), loadArchive(projectId)])
  }

  async function toggleFavorite(document: Pick<ProjectDocumentTreeNode, 'id' | 'favorited'>) {
    const ownerSequence = accountSequence
    const documentId = document.id
    if (favoritePendingIds.value.has(documentId)) return
    favoritePendingIds.value = new Set(favoritePendingIds.value).add(documentId)
    try {
      const updated = document.favorited
        ? await documentApi.removeFavorite(documentId)
        : await documentApi.addFavorite(documentId)
      if (ownerSequence !== accountSequence || (projects.loaded && !projects.projects.some(p => p.id === updated.projectId))) return
      syncTreeNode(updated)
      if (activeDocument.value?.id === documentId) activeDocument.value = updated
      useDocumentFavoriteStore().syncDocument(updated)
      return updated
    } finally {
      const next = new Set(favoritePendingIds.value)
      next.delete(documentId)
      favoritePendingIds.value = next
    }
  }

  async function restoreRevision(revisionId: number) {
    const document = activeDocument.value
    if (!document) return
    const sequence = documentLoadSequence
    const restored = await documentApi.restoreRevision(document.id, revisionId, document.version)
    if (sequence !== documentLoadSequence || activeDocument.value?.id !== document.id) return
    activeDocument.value = restored
    conflictVersion.value = null
    saveState.value = 'saved'
    syncTreeNode(restored)
    useDocumentFavoriteStore().syncDocument(restored)
  }

  function clear() {
    cancelAutoSave()
    archiveSequence++
    requestedTreeProjectId = null
    documentOwnerId = null
    loadingDocument.value = false
    treeLoadSequence += 1
    visibleTreeLoadSequence += 1
    documentLoadSequence += 1
    loadedTreeProjectId = null
    treeLoadedAt = 0
    treeLoadPromises.clear()
    resetEditorState()
    treeNodes.value = []
    archivedTreeNodes.value = []
    treeError.value = null
    loadingTree.value = false
    refreshingTree.value = false
    activeDocument.value = null
    error.value = null
    hasRestoredDraft.value = false
    restoredDraftTime.value = null
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      if (activeDocument.value && (saveState.value === 'dirty' || saveState.value === 'failed')) {
        void saveNow()
      }
    })
  }

  return {
    treeNodes,
    archivedTreeNodes,
    activeDocument,
    saveState,
    loadingTree,
    refreshingTree,
    treeSnapshotVersion,
    treeError,
    loadingDocument,
    error,
    conflictVersion,
    favoritePendingIds,
    hasRestoredDraft,
    restoredDraftTime,
    restoredDraftId,
    loadTree,
    loadArchive,
    loadDocument,
    createDocument,
    updateDraft,
    restoreDraftTitle,
    titleDraftCached,
    titleDraftCacheFailed,
    discardDraft,
    dismissDraftBanner,
    saveNow,
    flushSaves,
    reloadAfterConflict,
    moveDocument,
    archiveDocument,
    restoreDocument,
    toggleFavorite,
    restoreRevision,
    clear
  }
})
