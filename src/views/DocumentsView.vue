<script setup lang="ts">
import { ArchiveRestore, Check, Code2, ExternalLink, FilePlus2, ImagePlus, Inbox, Loader2, Plus, Search, TriangleAlert, Upload, X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { htmlDocumentPath } from '../utils/htmlDocument'
import DocumentEditor from '../components/documents/DocumentEditor.vue'
import DocumentHistoryPanel from '../components/documents/DocumentHistoryPanel.vue'
import DocumentSearchResults from '../components/documents/DocumentSearchResults.vue'
import DocumentTabs from '../components/documents/DocumentTabs.vue'
import DocumentTree from '../components/documents/DocumentTree.vue'
import { documentApi } from '../services/api/documents'
import { documentCollaborationApi, type DocumentCollaborationSession } from '../services/api/documentCollaboration'
import { warmKnownCollaborationSocket, warmSharedCollaborationSocket } from '../composables/sharedCollaborationSocket'
import { projectApi } from '../services/api/project'
import { useDocumentStore } from '../store/documentStore'
import { useDocumentTabsStore } from '../store/documentTabsStore'
import { useProjectStore } from '../store/projectStore'
import { useAuthStore } from '../store/authStore'
import { documentDraftId, listDocumentDrafts, type DocumentLocalDraft } from '../utils/documentDraftStorage'
import type { ProjectContentSearchResult } from '../types/search'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const store = useDocumentStore()
const bodyEditor = ref<InstanceType<typeof DocumentEditor> | null>(null)
const headerActionsTarget = ref<HTMLElement | null>(null)
const projectStore = useProjectStore()
const authStore = useAuthStore()
const tabsStore = useDocumentTabsStore()
const currentProjectTabs = computed(() => tabsStore.getTabs(projectId.value))
const dirtyDocumentIds = computed<number[]>(() => {
  const result: number[] = []
  const userId = authStore.currentUser?.id
  const activeId = documentId.value

  if (
    activeId != null &&
    (store.saveState === 'dirty' ||
      store.saveState === 'saving' ||
      store.saveState === 'failed' ||
      store.titleDraftCached)
  ) {
    result.push(activeId)
  }

  if (userId != null) {
    for (const tab of currentProjectTabs.value) {
      if (result.includes(tab.id)) continue
      const drafts = listDocumentDrafts(userId, tab.id)
      if (drafts.length > 0) {
        result.push(tab.id)
      }
    }
  }
  return result
})
const draftCandidates = ref<Array<{ draftId: string; draft: DocumentLocalDraft }>>([])
function refreshDraftCandidates() {
  const owner = authStore.currentUser?.id
  const active = store.activeDocument
  draftCandidates.value = owner && active && authStore.getConsistentAccessToken()
    ? listDocumentDrafts(owner, active.id).filter(item => item.draftId !== documentDraftId)
    : []
}
watch(() => [store.activeDocument?.id, authStore.currentUser?.id], refreshDraftCandidates, { immediate: true })

const documentSearchQuery = ref('')
const documentSearchResults = ref<ProjectContentSearchResult[]>([])
const documentSearchLoading = ref(false)
const documentSearchError = ref(false)
const historyOpen = ref(false)
const archiveOpen = ref(false)
const creating = ref(false)
const moving = ref(false)
const markdownInput = ref<HTMLInputElement | null>(null)
const markdownImportParentId = ref<number | null>(null)
const imageInput = ref<HTMLInputElement | null>(null)
const imageDirectoryInput = ref<HTMLInputElement | null>(null)
const fileDragging = ref(false)
const fileDropParentId = ref<number | null>(null)
type MarkdownImport = {
  file: File
  projectId: number
  parentDocumentId: number | null
  state: 'importing' | 'resources' | 'imported' | 'failed'
  error: string | null
  images: Array<{ path: string; file: File | null }>
  candidates: File[]
}
let imagePickerTarget: { item: MarkdownImport; path: string | null } | null = null
const markdownImports = ref<MarkdownImport[]>([])
const importWorkspaceError = ref(false)
const importing = ref(false)
const visibleMarkdownImports = computed(() => markdownImports.value.filter((item) => item.projectId === projectId.value))
const fileDropTitle = computed(() => store.treeNodes.find((node) => node.id === fileDropParentId.value)?.title)
let workspaceDisposed = false
const members = ref<Array<{ id: number; label: string }>>([])
let workspaceLoadSequence = 0
let createdDocument: Awaited<ReturnType<typeof store.createDocument>> | null = null
const collaborationPrefetch = shallowRef<{ documentId: number; promise: Promise<DocumentCollaborationSession> } | null>(null)

function prefetchCollaboration(documentId: number | null) {
  if (documentId == null) {
    collaborationPrefetch.value = null
    return
  }
  warmKnownCollaborationSocket(authStore.currentUser?.id)
  const promise = documentCollaborationApi.createSession(documentId)
  void promise
    .then((session) => {
      if (session?.websocketUrl && session?.user?.id != null) {
        warmSharedCollaborationSocket(session.websocketUrl, session.user.id)
      }
    })
    .catch(() => undefined)
  collaborationPrefetch.value = { documentId, promise }
}
let documentSearchSequence = 0
let documentSearchTimer: ReturnType<typeof setTimeout> | null = null
const DOCUMENT_SEARCH_DEBOUNCE_MS = 250

function refreshAfterTabFocus() {
  void store.loadTree(projectId.value).catch(() => undefined)
  refreshDraftCandidates()
}
onMounted(() => window.addEventListener('focus', refreshAfterTabFocus))
onBeforeUnmount(() => window.removeEventListener('focus', refreshAfterTabFocus))

const projectId = computed(() => Number(route.params.projectId))
const documentId = computed(() => {
  const raw = route.params.documentId
  if (typeof raw !== 'string') return null
  const id = Number(raw)
  return Number.isInteger(id) ? id : null
})
const activeProject = computed(() => projectStore.projects.find((project) => project.id === projectId.value) ?? null)
const hasDocumentSearch = computed(() => documentSearchQuery.value.trim().length > 0)
const isArticleTab = computed(() => route.query.documentView === 'article')
const showWorkspaceHeader = computed(() =>
  (!isArticleTab.value && currentProjectTabs.value.length > 0) ||
  (!archiveOpen.value && !historyOpen.value && store.activeDocument?.contentFormat === 'BLOCKNOTE')
)

function cancelDocumentSearch() {
  documentSearchSequence += 1
  if (documentSearchTimer) clearTimeout(documentSearchTimer)
  documentSearchTimer = null
  documentSearchLoading.value = false
}

function clearDocumentSearch() {
  cancelDocumentSearch()
  documentSearchQuery.value = ''
  documentSearchResults.value = []
  documentSearchError.value = false
}

async function runDocumentSearch(query: string) {
  const sequence = ++documentSearchSequence
  const requestedProjectId = projectId.value
  documentSearchLoading.value = true
  documentSearchError.value = false
  try {
    const results = await documentApi.search(requestedProjectId, query)
    // 只允许当前项目、当前关键词的最后一次请求提交结果，避免慢请求覆盖新输入。
    if (sequence === documentSearchSequence && requestedProjectId === projectId.value) {
      documentSearchResults.value = results
    }
  } catch {
    if (sequence === documentSearchSequence) documentSearchError.value = true
  } finally {
    if (sequence === documentSearchSequence) documentSearchLoading.value = false
  }
}

function scheduleDocumentSearch(value: string) {
  cancelDocumentSearch()
  documentSearchResults.value = []
  documentSearchError.value = false
  const query = value.trim()
  if (!query) return
  documentSearchLoading.value = true
  documentSearchTimer = setTimeout(() => {
    documentSearchTimer = null
    void runDocumentSearch(query)
  }, DOCUMENT_SEARCH_DEBOUNCE_MS)
}

watch(documentSearchQuery, scheduleDocumentSearch)

function documentRoute(id: number) {
  const path = `/projects/${projectId.value}/documents/${id}`
  return route.query.documentView === 'directory' ? `${path}?documentView=directory` : path
}

function firstRootDocumentId(): number | null {
  const roots = store.treeNodes.filter((node) => node.parentDocumentId == null)
  roots.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
  return roots[0]?.id ?? null
}

async function loadWorkspace() {
  const sequence = ++workspaceLoadSequence
  const id = projectId.value
  const requestedDocumentId = documentId.value
  if (!Number.isInteger(id)) {
    await router.replace('/')
    return
  }
  projectStore.setActiveProject(id)
  historyOpen.value = false
  archiveOpen.value = false
  prefetchCollaboration(requestedDocumentId)
  // 路由已明确文档 ID 时立即加载正文，禁止被树或成员接口串行阻塞。
  const routedDocumentPromise = requestedDocumentId == null
    ? Promise.resolve(null)
    : store.loadDocument(requestedDocumentId)
  const [, memberList, routedDocument] = await Promise.all([
    store.loadTree(id),
    projectApi.listMembers(id),
    routedDocumentPromise
  ])
  if (sequence !== workspaceLoadSequence) return
  members.value = memberList.map((member) => ({ id: member.id, label: member.username }))
  if (requestedDocumentId == null) {
    const existingTabs = tabsStore.getTabs(id)
    if (existingTabs.length > 0) {
      store.activeDocument = null
      await router.replace(documentRoute(existingTabs[0]!.id))
      return
    }
    const firstId = firstRootDocumentId()
    store.activeDocument = null
    if (firstId != null) await router.replace(documentRoute(firstId))
    return
  }
  if (routedDocument != null && routedDocument.projectId !== id) {
    await router.replace(`/projects/${id}/documents`)
    return
  }
  if (routedDocument != null) {
    tabsStore.openTab({
      id: routedDocument.id,
      projectId: routedDocument.projectId,
      title: routedDocument.title,
      contentFormat: routedDocument.contentFormat
    })
  }
}

async function loadDocumentRoute(created: typeof createdDocument) {
  const sequence = ++workspaceLoadSequence
  const id = projectId.value
  const requestedDocumentId = documentId.value
  if (created != null) {
    const { document, collaborationSession } = created
    collaborationPrefetch.value = { documentId: document.id, promise: Promise.resolve(collaborationSession) }
    await store.loadDocument(document.id, { document, ownerId: collaborationSession.user.id })
    return
  }
  prefetchCollaboration(requestedDocumentId)
  if (requestedDocumentId == null) {
    const existingTabs = tabsStore.getTabs(id)
    if (existingTabs.length > 0) {
      store.activeDocument = null
      await router.replace(documentRoute(existingTabs[0]!.id))
      return
    }
    const firstId = firstRootDocumentId()
    store.activeDocument = null
    if (firstId != null) await router.replace(documentRoute(firstId))
    return
  }
  const document = await store.loadDocument(requestedDocumentId)
  if (sequence !== workspaceLoadSequence) return
  if (document.projectId !== id) {
    await router.replace(`/projects/${id}/documents`)
    return
  }
  tabsStore.openTab({
    id: document.id,
    projectId: document.projectId,
    title: document.title,
    contentFormat: document.contentFormat
  })
}

watch(
  () => [route.params.projectId, route.params.documentId] as const,
  async (next, previous) => {
    const created = createdDocument
    const nextDocument = created?.document.id === documentId.value && created?.document.projectId === projectId.value
      ? created
      : null
    if (nextDocument != null) createdDocument = null
    if (previous) await store.flushSaves()
    // 保存旧标题期间，用户可能已经切换到另一条路由。
    if (next[0] !== route.params.projectId || next[1] !== route.params.documentId) return
    try {
      // 项目切换才重载树和成员；项目内文档跳转只加载目标正文。
      if (!previous || next[0] !== previous[0]) await loadWorkspace()
      else if (next[1] !== previous[1]) await loadDocumentRoute(nextDocument)
    } catch {
      // 页面保留各请求自己的明确错误态，用户可原地重试。
    }
  },
  { immediate: true }
)

watch(projectId, () => {
  clearDocumentSearch()
  fileDragging.value = false
  fileDropParentId.value = null
})

function isFileDrag(event: DragEvent) {
  return event.dataTransfer?.types.includes('Files') === true
}

function onFileDragOver(event: DragEvent) {
  if (!isFileDrag(event)) return
  // 文件导入与树节点移动分流，阻止浏览器打开本地文件和节点移动事件。
  event.preventDefault()
  event.stopPropagation()
  const blocked = importing.value || moving.value || creating.value || store.loadingTree || store.treeError != null
  if (event.dataTransfer) event.dataTransfer.dropEffect = blocked ? 'none' : 'copy'
  fileDragging.value = !blocked
  const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-document-drop-id]') : null
  fileDropParentId.value = row == null ? null : Number(row.dataset.documentDropId)
}

function onFileDragLeave(event: DragEvent) {
  const region = event.currentTarget as HTMLElement
  if (event.relatedTarget instanceof Node && region.contains(event.relatedTarget)) return
  fileDragging.value = false
  fileDropParentId.value = null
}

function onFileDrop(event: DragEvent) {
  if (!isFileDrag(event)) return
  event.preventDefault()
  event.stopPropagation()
  const parentId = fileDropParentId.value
  const accepted = fileDragging.value
  fileDragging.value = false
  fileDropParentId.value = null
  if (accepted) void importMarkdownFiles(Array.from(event.dataTransfer!.files), parentId)
}

function onMarkdownSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  const parentDocumentId = markdownImportParentId.value
  markdownImportParentId.value = null
  input.value = ''
  void importMarkdownFiles(files, parentDocumentId)
}

function openMarkdownPicker(parentDocumentId: number | null) {
  if (importing.value || creating.value || moving.value || store.loadingTree || store.treeError != null) return
  markdownImportParentId.value = parentDocumentId
  markdownInput.value?.click()
}

async function importMarkdownItem(item: MarkdownImport): Promise<number | null> {
  item.state = 'importing'
  item.error = null
  try {
    if (!/\.md$/i.test(item.file.name)) throw new Error(t('documents.markdown.fileType'))
    if (item.file.size > 5 * 1024 * 1024) throw new Error(t('documents.markdown.fileSize'))
    const preview = await documentApi.inspectMarkdown(item.projectId, item.file)
    item.images = preview.imagePaths.map((path) => ({ path, file: item.images.find((image) => image.path === path)?.file ?? null }))
    matchMarkdownImages(item, item.candidates, false)
    if (item.images.some((image) => image.file == null)) {
      item.state = 'resources'
      return null
    }
    const images = item.images.map((image) => ({ path: image.path, file: image.file! }))
    const document = await documentApi.importMarkdown(item.projectId, item.parentDocumentId, item.file, images)
    item.state = 'imported'
    return document.id
  } catch (cause) {
    item.state = 'failed'
    item.error = cause instanceof Error ? cause.message : t('documents.markdown.failed')
    return null
  }
}

function matchMarkdownImages(item: MarkdownImport, files: File[], directory: boolean) {
  for (const image of item.images) {
    if (image.file != null) continue
    const matches = files.filter((file) => {
      // 目录选择携带顶层目录名；其余路径以用户所选目录为 Markdown 资源根目录。
      if (directory && (typeof file.webkitRelativePath !== 'string' || !file.webkitRelativePath.includes('/'))) return false
      const path = directory ? file.webkitRelativePath.slice(file.webkitRelativePath.indexOf('/') + 1) : file.name
      return path === image.path
    })
    if (matches.length === 1) image.file = matches[0]!
  }
}

function chooseMarkdownImages(item: MarkdownImport, path: string | null, directory = false) {
  imagePickerTarget = { item, path }
  if (directory) imageDirectoryInput.value?.click()
  else if (imageInput.value) {
    imageInput.value.multiple = path == null
    imageInput.value.click()
  }
}

function onMarkdownImagesSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  const target = imagePickerTarget
  imagePickerTarget = null
  if (target == null || files.length === 0) return
  if (target.path != null) {
    const resource = target.item.images.find((image) => image.path === target.path)
    if (resource && files.length === 1) resource.file = files[0]!
  } else {
    matchMarkdownImages(target.item, files, input.hasAttribute('webkitdirectory'))
  }
  target.item.state = 'resources'
  target.item.error = null
}

async function finishMarkdownImport(requestedProjectId: number, documentIdToOpen: number | null) {
  if (workspaceDisposed || projectId.value !== requestedProjectId || documentIdToOpen == null) return
  clearDocumentSearch()
  try {
    await store.loadTree(requestedProjectId, { force: true })
    if (workspaceDisposed || projectId.value !== requestedProjectId) return
    await store.flushSaves()
    await router.push(documentRoute(documentIdToOpen))
  } catch {
    // 文档创建成功后不重传文件；目录刷新失败提供独立重试入口。
    importWorkspaceError.value = true
  }
}

async function importMarkdownFiles(files: File[], parentDocumentId: number | null) {
  if (importing.value || creating.value || moving.value || files.length === 0) return
  importing.value = true
  const requestedProjectId = projectId.value
  importWorkspaceError.value = false
  const candidates = files.filter((file) => /\.(png|jpe?g|gif)$/i.test(file.name))
  markdownImports.value = files.filter((file) => !candidates.includes(file)).map((file) => ({
    file, parentDocumentId, projectId: requestedProjectId, state: 'importing', error: null, images: [], candidates
  }))
  let lastDocumentId: number | null = null
  // 按文件隔离结果，重试使用失败项保留的文件与目录。
  for (const item of markdownImports.value) {
    const importedId = await importMarkdownItem(item)
    if (importedId != null) lastDocumentId = importedId
  }
  try {
    await finishMarkdownImport(requestedProjectId, lastDocumentId)
  } finally {
    importing.value = false
  }
}

async function retryMarkdownImport(item: MarkdownImport) {
  if (importing.value || creating.value || moving.value) return
  importing.value = true
  importWorkspaceError.value = false
  try {
    await finishMarkdownImport(item.projectId, await importMarkdownItem(item))
  } finally {
    importing.value = false
  }
}

async function openDocument(id: number) {
  const node = store.treeNodes.find((item) => item.id === id)
  if (node?.contentFormat === 'HTML') {
    window.open(htmlDocumentPath(projectId.value, id), '_blank', 'noopener,noreferrer')
    return
  }
  if (node) {
    tabsStore.openTab({
      id: node.id,
      projectId: node.projectId,
      title: node.title,
      contentFormat: node.contentFormat
    })
  }
  if (id === documentId.value) return
  await store.flushSaves()
  await router.push(documentRoute(id))
}

function openDocumentSearchResult(result: ProjectContentSearchResult) {
  const id = Number(result.resourceId)
  if (!Number.isInteger(id)) return
  if (result.contentFormat === 'HTML') {
    window.open(htmlDocumentPath(result.projectId, id), '_blank', 'noopener,noreferrer')
    return
  }
  void openDocument(id)
}

async function onSelectTab(targetId: number) {
  if (targetId === documentId.value) return
  await store.flushSaves()
  await router.push(documentRoute(targetId))
}

async function onCloseTab(tabId: number) {
  if (documentId.value === tabId && bodyEditor.value?.cachePendingBody() === false) return
  const nextId = tabsStore.closeTab(projectId.value, tabId)
  if (documentId.value === tabId) {
    await store.flushSaves()
    if (nextId != null) {
      await router.push(documentRoute(nextId))
    } else {
      store.activeDocument = null
      await router.push(`/projects/${projectId.value}/documents`)
    }
  }
}

function onCloseOtherTabs(tabId: number) {
  const activeTab = currentProjectTabs.value.find(t => t.id === documentId.value)
  if (activeTab && !activeTab.pinned && activeTab.id !== tabId && bodyEditor.value?.cachePendingBody() === false) return
  tabsStore.closeOtherTabs(projectId.value, tabId)
  if (documentId.value !== tabId) {
    const isCurrentStillOpen = currentProjectTabs.value.some((t) => t.id === documentId.value)
    if (!isCurrentStillOpen) {
      void onSelectTab(tabId)
    }
  }
}

async function onCloseToRightTabs(tabId: number) {
  const projectTabs = currentProjectTabs.value
  const index = projectTabs.findIndex((t) => t.id === tabId)
  if (index === -1) return
  const closedTabs = projectTabs.slice(index + 1).filter((t) => !t.pinned)
  const isActiveInClosed = closedTabs.some((t) => t.id === documentId.value)
  if (isActiveInClosed && bodyEditor.value?.cachePendingBody() === false) return

  tabsStore.closeTabsToRight(projectId.value, tabId)
  if (isActiveInClosed) {
    await store.flushSaves()
    await router.push(documentRoute(tabId))
  }
}

function onTogglePinTab(tabId: number) {
  tabsStore.togglePinTab(projectId.value, tabId)
}

function onReorderTabs(sourceId: number, targetId: number, place: 'before' | 'after') {
  tabsStore.moveTab(projectId.value, sourceId, targetId, place)
}

async function onCloseAllTabs() {
  const activeTab = currentProjectTabs.value.find(t => t.id === documentId.value)
  if (activeTab && !activeTab.pinned && bodyEditor.value?.cachePendingBody() === false) return
  const remainingId = tabsStore.closeAllTabs(projectId.value)
  await store.flushSaves()
  if (remainingId != null) {
    const isCurrentStillOpen = currentProjectTabs.value.some((t) => t.id === documentId.value)
    if (!isCurrentStillOpen) {
      await router.push(documentRoute(remainingId))
    }
  } else {
    store.activeDocument = null
    await router.push(`/projects/${projectId.value}/documents`)
  }
}

function onDocumentTabsKeydown(event: KeyboardEvent) {
  // Alt + W: 关闭当前激活标签页
  if (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    (event.key === 'w' || event.key === 'W')
  ) {
    event.preventDefault()
    if (documentId.value != null) {
      void onCloseTab(documentId.value)
    }
    return
  }
  // Alt + Left / Alt + Right: 轮转切换相邻标签页
  if (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
  ) {
    const tabs = currentProjectTabs.value
    if (tabs.length <= 1 || documentId.value == null) return
    const currentIndex = tabs.findIndex((t) => t.id === documentId.value)
    if (currentIndex === -1) return
    event.preventDefault()
    const offset = event.key === 'ArrowLeft' ? -1 : 1
    const nextIndex = (currentIndex + offset + tabs.length) % tabs.length
    const nextTab = tabs[nextIndex]
    if (nextTab && nextTab.id !== documentId.value) {
      void onSelectTab(nextTab.id)
    }
  }
}

onMounted(() => window.addEventListener('keydown', onDocumentTabsKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onDocumentTabsKeydown))

watch(
  () => store.activeDocument?.title,
  (newTitle) => {
    const active = store.activeDocument
    if (active && newTitle != null) {
      tabsStore.updateTabTitle(projectId.value, active.id, newTitle)
    }
  }
)

watch(
  () => store.treeNodes,
  (nodes) => {
    if (nodes.length > 0) {
      tabsStore.syncTabsWithTree(projectId.value, nodes)
    }
  },
  { deep: true }
)

async function createDocument(parentDocumentId: number | null) {
  if (creating.value || importing.value || bodyEditor.value?.cachePendingBody() === false) return
  creating.value = true
  try {
    const id = projectId.value
    const created = await store.createDocument(id, parentDocumentId, t('documents.untitled'))
    if (workspaceDisposed || projectId.value !== id) return
    const { document, collaborationSession } = created
    warmSharedCollaborationSocket(collaborationSession.websocketUrl, collaborationSession.user.id)
    createdDocument = created
    tabsStore.openTab({
      id: document.id,
      projectId: document.projectId,
      title: document.title,
      contentFormat: document.contentFormat
    })
    await router.push(documentRoute(document.id))
  } finally {
    // 路由守卫取消导航时，不把这次创建的会话留给下一次打开。
    createdDocument = null
    creating.value = false
  }
}

async function moveDocument(payload: { documentId: number; parentDocumentId: number | null; previousSiblingId: number | null }) {
  if (moving.value || importing.value) return
  moving.value = true
  try {
    await store.moveDocument(projectId.value, payload.documentId, payload.parentDocumentId, payload.previousSiblingId)
  } finally {
    moving.value = false
  }
}

async function archiveDocument(id: number) {
  const node = store.treeNodes.find((candidate) => candidate.id === id)
  if (!node || !window.confirm(t('documents.archiveConfirm', { title: node.title }))) return
  const wasActive = store.activeDocument?.id === id
  if (wasActive && bodyEditor.value?.cachePendingBody() === false) return
  const nextTabId = tabsStore.closeTab(projectId.value, id)
  await store.archiveDocument(id)
  if (wasActive) {
    historyOpen.value = false
    await store.flushSaves()
    if (nextTabId != null) {
      await router.push(documentRoute(nextTabId))
    } else {
      store.activeDocument = null
      await router.replace(`/projects/${projectId.value}/documents`)
    }
  }
}

async function openArchive() {
  if (bodyEditor.value?.cachePendingBody() === false) return
  archiveOpen.value = true
  await store.loadArchive(projectId.value)
}

async function openHistory() {
  await store.flushSaves()
  if (bodyEditor.value?.cachePendingBody() === false) return
  historyOpen.value = true
}

async function restoreArchived(id: number) {
  await store.restoreDocument(id, projectId.value)
  archiveOpen.value = false
  await router.push(documentRoute(id))
}

async function retryWorkspace() {
  await loadWorkspace()
}

onBeforeRouteUpdate((to, from) => {
  if (
    (to.params.projectId !== from.params.projectId || to.params.documentId !== from.params.documentId) &&
    bodyEditor.value?.cachePendingBody() === false
  ) return false
})
onBeforeRouteLeave(async () => {
  await store.flushSaves()
  if (bodyEditor.value?.cachePendingBody() === false) return false
})

onBeforeUnmount(() => {
  workspaceDisposed = true
  workspaceLoadSequence += 1
  cancelDocumentSearch()
  historyOpen.value = false
})
</script>

<template>
  <div class="documents-view">
    <div class="documents-view__workspace">
      <aside v-if="!isArticleTab" class="documents-sidebar" :aria-label="t('documents.title')">
        <header>
          <div>
            <span class="documents-sidebar__project" :title="activeProject?.name">{{ activeProject?.name }}</span>
            <h1>{{ t('documents.title') }}</h1>
          </div>
          <a class="documents-sidebar__new" :href="`/projects/${projectId}/documents/html/new`" target="_blank" rel="noopener noreferrer" :aria-label="t('documents.html.new')" :title="t('documents.html.new')"><Code2 aria-hidden="true" /> HTML</a>
          <button type="button" class="documents-sidebar__new" :disabled="importing || creating || moving || store.loadingTree || !!store.treeError"
            :aria-label="t('documents.markdown.import')" :title="t('documents.markdown.requirements')" @click="openMarkdownPicker(null)">
            <Loader2 v-if="importing" class="spin" aria-hidden="true" /><Upload v-else aria-hidden="true" /> MD
          </button>
          <input ref="markdownInput" type="file" accept=".md,.png,.jpg,.jpeg,.gif" multiple hidden @change="onMarkdownSelected" />
          <input ref="imageInput" data-markdown-images type="file" accept="image/png,image/jpeg,image/gif" multiple hidden @change="onMarkdownImagesSelected" />
          <input ref="imageDirectoryInput" data-markdown-image-directory type="file" webkitdirectory multiple hidden @change="onMarkdownImagesSelected" />
          <button
            type="button"
            class="documents-sidebar__new"
            :disabled="creating || importing"
            :title="t('documents.newRoot')"
            :aria-label="t('documents.newRoot')"
            @click="createDocument(null)"
          >
            <Loader2 v-if="creating" class="spin" aria-hidden="true" />
            <Plus v-else aria-hidden="true" />
          </button>
        </header>

        <div class="documents-sidebar__tray">
        <label class="documents-sidebar__search">
          <span class="sr-only">{{ t('documents.searchLabel') }}</span>
          <Search aria-hidden="true" />
          <input
            v-model="documentSearchQuery"
            type="search"
            autocomplete="off"
            :placeholder="t('documents.searchPlaceholder')"
            :aria-label="t('documents.searchLabel')"
          />
          <button v-if="documentSearchQuery" type="button" :aria-label="t('documents.clearSearch')" @click="clearDocumentSearch">
            <X aria-hidden="true" />
          </button>
        </label>

        <p class="documents-sidebar__import-hint" :class="{ 'documents-sidebar__import-hint--drop': fileDragging }" role="status">
          {{ fileDragging ? fileDropParentId == null ? t('documents.markdown.dropRoot') : t('documents.markdown.dropChild', { title: fileDropTitle }) : t('documents.markdown.hint') }}
        </p>
        <div v-if="visibleMarkdownImports.length" class="documents-sidebar__imports" aria-live="polite" :aria-label="t('documents.markdown.results')">
          <ul>
            <li v-for="(item, index) in visibleMarkdownImports" :key="index" class="documents-sidebar__import-item">
              <div class="documents-sidebar__import-summary">
              <Loader2 v-if="item.state === 'importing'" class="spin" aria-hidden="true" />
              <Check v-else-if="item.state === 'imported'" aria-hidden="true" />
              <ImagePlus v-else-if="item.state === 'resources'" aria-hidden="true" />
              <TriangleAlert v-else class="documents-sidebar__import-error" aria-hidden="true" />
              <div>
                <span class="documents-sidebar__import-name">{{ item.file.name }}</span>
                <span :class="{ 'documents-sidebar__import-error': item.state === 'failed' }">{{ item.error ?? t(`documents.markdown.${item.state}`) }}</span>
              </div>
              <button v-if="item.state === 'failed'" type="button" :disabled="importing || creating || moving" :aria-label="t('documents.markdown.retryFile', { name: item.file.name })" @click="retryMarkdownImport(item)">{{ t('common.retry') }}</button>
              </div>
              <div v-if="item.state === 'resources' || item.state === 'failed' && item.images.length > 0" class="documents-sidebar__image-resources">
                <p>{{ t('documents.markdown.resourceHint') }}</p>
                <ul>
                  <li v-for="image in item.images" :key="image.path">
                    <Check v-if="image.file" aria-hidden="true" />
                    <span :title="image.path">{{ image.path }}</span>
                    <button type="button" :disabled="importing" :aria-label="t('documents.markdown.chooseImage') + ': ' + image.path" @click="chooseMarkdownImages(item, image.path)">{{ image.file ? t('documents.markdown.replaceImage') : t('documents.markdown.chooseImage') }}</button>
                  </li>
                </ul>
                <div class="documents-sidebar__image-actions">
                  <button type="button" :disabled="importing" @click="chooseMarkdownImages(item, null)">{{ t('documents.markdown.chooseImages') }}</button>
                  <button type="button" :disabled="importing" @click="chooseMarkdownImages(item, null, true)">{{ t('documents.markdown.chooseDirectory') }}</button>
                  <button type="button" :disabled="importing || item.images.some((image) => image.file == null)" @click="retryMarkdownImport(item)">{{ t('documents.markdown.continueImport') }}</button>
                </div>
              </div>
            </li>
          </ul>
          <p v-if="importWorkspaceError" role="alert">{{ t('documents.markdown.refreshFailed') }} <button type="button" @click="store.loadTree(projectId).then(() => { importWorkspaceError = false }).catch(() => undefined)">{{ t('common.retry') }}</button></p>
        </div>

        <div class="documents-sidebar__tree-scroll" :class="{ 'documents-sidebar__tree-scroll--file-drop': fileDragging && fileDropParentId == null }"
          @dragover.capture="onFileDragOver" @dragleave="onFileDragLeave" @drop.capture="onFileDrop">
          <DocumentSearchResults
            v-if="hasDocumentSearch"
            :query="documentSearchQuery"
            :results="documentSearchResults"
            :tree-nodes="store.treeNodes"
            :loading="documentSearchLoading"
            :error="documentSearchError"
            @select="openDocumentSearchResult"
            @retry="runDocumentSearch(documentSearchQuery.trim())"
          />
          <div v-if="!hasDocumentSearch && store.loadingTree" class="documents-sidebar__state">
            <Loader2 class="spin" aria-hidden="true" />{{ t('documents.loadingTree') }}
          </div>
          <div v-else-if="!hasDocumentSearch && store.treeError" class="documents-sidebar__state" role="alert">
            <span>{{ t('documents.loadFailed') }}</span>
            <button type="button" @click="retryWorkspace">{{ t('common.retry') }}</button>
          </div>
          <div v-else-if="!hasDocumentSearch && store.treeNodes.length === 0" class="documents-sidebar__empty">
            <FilePlus2 aria-hidden="true" />
            <p>{{ t('documents.emptyTree') }}</p>
            <button type="button" :disabled="creating || importing" @click="createDocument(null)">{{ t('documents.createFirst') }}</button>
          </div>
          <DocumentTree
            v-else-if="!hasDocumentSearch"
            :key="store.treeSnapshotVersion"
            :project-id="projectId"
            :nodes="store.treeNodes"
            :active-id="documentId"
            :moving="moving || importing"
            :file-drop-parent-id="fileDragging ? fileDropParentId : null"
            @select="openDocument"
            @create-child="createDocument"
            @import-markdown="openMarkdownPicker"
            @archive="archiveDocument"
            @toggle-favorite="store.toggleFavorite"
            @move="moveDocument"
          />
        </div>

        <footer>
          <button type="button" :class="{ active: archiveOpen }" @click="openArchive">
            <Inbox aria-hidden="true" />{{ t('documents.archived') }}
          </button>
        </footer>
        </div>
      </aside>

      <main class="documents-content">
        <header
          v-if="showWorkspaceHeader"
          class="documents-content__header"
          :class="{ 'documents-content__header--article': isArticleTab }"
        >
          <DocumentTabs
            v-if="!isArticleTab"
            :tabs="currentProjectTabs"
            :active-id="documentId"
            :dirty-ids="dirtyDocumentIds"
            @select="onSelectTab"
            @close="onCloseTab"
            @close-others="onCloseOtherTabs"
            @close-to-right="onCloseToRightTabs"
            @close-all="onCloseAllTabs"
            @toggle-pin="onTogglePinTab"
            @reorder="onReorderTabs"
          />
          <div v-else class="documents-content__header-spacer" />
          <div ref="headerActionsTarget" class="documents-content__header-actions" />
        </header>

        <div class="documents-content__body">
          <div v-if="store.loadingDocument" class="documents-content__state">
            <Loader2 class="spin" aria-hidden="true" />{{ t('documents.loadingDocument') }}
          </div>
          <div v-else-if="store.error && !store.activeDocument" class="documents-content__state" role="alert">
            <TriangleAlert aria-hidden="true" />
            <span>{{ t('documents.loadFailed') }}</span>
            <button type="button" @click="retryWorkspace">{{ t('common.retry') }}</button>
          </div>
          <div v-else-if="archiveOpen" class="documents-archive">
            <header>
              <div><h2>{{ t('documents.archived') }}</h2><p>{{ t('documents.archivedDescription') }}</p></div>
              <button type="button" :aria-label="t('common.close')" @click="archiveOpen = false"><X aria-hidden="true" /></button>
            </header>
            <ul v-if="store.archivedTreeNodes.length > 0">
              <li v-for="node in store.archivedTreeNodes" :key="node.id">
                <span>{{ node.title }}</span>
                <button type="button" @click="restoreArchived(node.id)">
                  <ArchiveRestore aria-hidden="true" />{{ t('documents.restore') }}
                </button>
              </li>
            </ul>
            <div v-else class="documents-content__state">{{ t('documents.noArchived') }}</div>
          </div>
          <DocumentHistoryPanel
            v-else-if="store.activeDocument && historyOpen"
            :open="historyOpen"
            :document="store.activeDocument"
            @close="historyOpen = false"
            @restored="historyOpen = false"
          />
          <div v-else-if="store.activeDocument?.contentFormat === 'HTML'" class="documents-content__state">
            <a class="documents-content__open" :href="htmlDocumentPath(projectId, store.activeDocument.id)" target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" />{{ t('documents.html.open') }}
            </a>
          </div>
          <DocumentEditor
            v-else-if="store.activeDocument?.contentFormat === 'BLOCKNOTE'"
            ref="bodyEditor"
            :key="store.activeDocument.id"
            :header-actions-target="headerActionsTarget"
            :document="store.activeDocument"
            :initial-session="collaborationPrefetch?.documentId === store.activeDocument.id ? collaborationPrefetch.promise : undefined"
            :tree-nodes="store.treeNodes"
            :save-state="store.saveState"
            :conflict-version="store.conflictVersion"
            :has-restored-draft="store.hasRestoredDraft"
            :restored-draft-time="store.restoredDraftTime"
            :title-draft-cached="store.titleDraftCached"
            :title-draft-cache-failed="store.titleDraftCacheFailed"
            :draft-candidates="draftCandidates"
            :draft-owner-id="authStore.currentUser?.id"
            :mention-members="members"
            :mention-documents="store.treeNodes.map((node) => ({ id: node.id, title: node.title, projectId: node.projectId }))"
            :favorite-pending="store.favoritePendingIds.has(store.activeDocument.id)"
            @update-title="store.updateDraft({ title: $event })"
            @commit-title="store.saveNow"
            @discard-draft="store.discardDraft(store.activeDocument.id)"
            @dismiss-draft-banner="store.dismissDraftBanner"
            @restore-draft-title="store.restoreDraftTitle"
            @drafts-changed="refreshDraftCandidates"
            @archive="archiveDocument(store.activeDocument.id)"
            @history="openHistory"
            @reload="store.reloadAfterConflict"
            @retry="store.saveNow"
            @toggle-favorite="store.toggleFavorite(store.activeDocument)"
          />
          <div v-else class="documents-content__state">
            <FilePlus2 aria-hidden="true" />
            <span>{{ t('documents.selectDocument') }}</span>
          </div>
        </div>

      </main>
    </div>
  </div>
</template>

<style scoped>
.documents-view { display: flex; min-height: 0; flex: 1; flex-direction: column; overflow: hidden; background: var(--color-bg-base); }
.documents-view__workspace { display: flex; min-height: 0; flex: 1; gap: 14px; padding: 0 18px 18px 14px; }
.documents-sidebar {
  display: flex;
  width: 268px;
  min-width: 240px;
  flex: none;
  flex-direction: column;
  border-right: none;
  background: transparent;
}
.documents-sidebar > header {
  display: flex;
  min-height: 50px;
  height: 50px;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 10px 4px 6px 4px;
}
.documents-sidebar > header > div { min-width: 0; flex: 1; display: flex; align-items: baseline; gap: 6px; }
.documents-sidebar__project { display: inline-block; overflow: hidden; color: var(--color-text-muted); font-size: var(--font-size-caption); text-overflow: ellipsis; white-space: nowrap; }
.documents-sidebar h1 { margin: 0; font-size: 14px; font-weight: var(--font-weight-semibold); color: var(--color-text-primary); }
.documents-sidebar__tray {
  display: flex;
  flex: 1;
  min-height: 0;
  margin-top: 6px;
  flex-direction: column;
  padding-top: 12px;
  background: var(--color-bg-tray);
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-tray);
  overflow: hidden;
}
.documents-sidebar__new { display: inline-flex; align-items: center; justify-content: center; border-radius: var(--radius-sm); gap: 4px; color: var(--color-text-secondary); text-decoration: none; font-size: var(--font-size-xs); padding: 5px 7px; transition: background var(--transition-fast), color var(--transition-fast); }
.documents-sidebar__new:hover { background: var(--color-bg-hover); color: var(--color-text-primary); }
.documents-sidebar__new svg { width: 15px; height: 15px; }
.documents-sidebar__search {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  margin: 0 10px 8px;
  min-height: 34px;
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-md);
  background: var(--color-bg-hover);
  box-shadow: var(--shadow-subtle);
  transition: background var(--transition-fast), border-color var(--transition-fast), box-shadow var(--transition-fast);
}
.documents-sidebar__search:focus-within { background: var(--color-bg-elevated); border-color: var(--color-border); box-shadow: var(--shadow-pill); }
.documents-sidebar__search > svg,
.documents-sidebar__search button svg { width: 14px; height: 14px; }
.documents-sidebar__search > svg { margin-left: 8px; color: var(--color-text-muted); }
.documents-sidebar__search input { width: 100%; }
/* 保留统一的自定义清除按钮，避免浏览器原生控件重复显示。 */
.documents-sidebar__search input::-webkit-search-cancel-button { display: none; }
.documents-sidebar__search button { display: inline-flex; align-items: center; justify-content: center; padding: 0 7px; }
.documents-sidebar__tree-scroll { min-height: 0; flex: 1; padding: 0 6px; overflow: auto; }
.documents-sidebar__tree-scroll--file-drop { background: var(--color-accent-muted); outline: 1px dashed var(--color-accent); outline-offset: -1px; }
.documents-sidebar__import-hint { margin: 0 12px 8px; color: var(--color-text-muted); font-size: var(--font-size-xs); }
.documents-sidebar__import-hint--drop { color: var(--color-accent); }
.documents-sidebar__imports { --import-results-max-height: 320px; max-height: var(--import-results-max-height); margin: 0 12px 8px; overflow-y: auto; color: var(--color-text-secondary); font-size: var(--font-size-xs); }
.documents-sidebar__imports ul { margin: 0; padding: 0; list-style: none; }
.documents-sidebar__import-item { padding: 6px 0; }
.documents-sidebar__import-summary { display: flex; align-items: start; gap: 6px; }
.documents-sidebar__imports svg { width: 14px; height: 14px; flex: none; }
.documents-sidebar__import-summary > div { display: flex; min-width: 0; flex: 1; flex-direction: column; overflow-wrap: anywhere; }
.documents-sidebar__image-resources { padding: 6px; border: 1px solid var(--color-border-subtle); border-radius: var(--radius-sm); margin-top: 6px; }
.documents-sidebar__image-resources li { display: flex; align-items: center; gap: 6px; padding: 4px 0; }
.documents-sidebar__image-resources li span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.documents-sidebar__image-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.documents-sidebar__image-actions button { border: 1px solid var(--color-border); border-radius: var(--radius-sm); }
.documents-sidebar__imports button:disabled { color: var(--color-text-muted); cursor: not-allowed; }
.documents-sidebar__import-name { color: var(--color-text-primary); }
.documents-sidebar__imports button { padding: 0 4px; color: var(--color-accent); }
.documents-sidebar__imports p { margin: 6px 0; }
.documents-sidebar__import-error { color: var(--color-danger); }
.documents-sidebar__state,
.documents-sidebar__empty { display: flex; min-height: 160px; flex-direction: column; align-items: center; justify-content: center; gap: 9px; padding: 20px; color: var(--color-text-muted); text-align: center; }
.documents-sidebar__state button,
.documents-sidebar__empty button { border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-bg-base); }
.documents-sidebar__empty > svg { width: 24px; height: 24px; }
.documents-sidebar__empty p { margin: 0; }
.documents-sidebar footer { padding: 8px 10px 10px; border-top: 1px solid var(--color-border-subtle); }
.documents-sidebar footer button { display: flex; width: 100%; align-items: center; justify-content: flex-start; gap: 8px; padding: 6px 10px; border: 1px solid transparent; border-radius: 10px; color: var(--color-text-secondary); transition: background var(--transition-fast), color var(--transition-fast), box-shadow var(--transition-fast); }
.documents-sidebar footer button:hover { background: var(--color-bg-hover); color: var(--color-text-primary); }
.documents-sidebar footer button.active { background: var(--color-bg-elevated); border-color: var(--color-border-specular); box-shadow: var(--shadow-pill); color: var(--color-text-primary); font-weight: var(--font-weight-semibold); }
.documents-sidebar footer svg { width: 14px; height: 14px; }
.documents-content { display: flex; min-width: 0; min-height: 0; flex: 1; flex-direction: column; }
.documents-content__header {
  position: relative;
  z-index: 10;
  display: flex;
  height: 50px;
  min-height: 50px;
  width: 100%;
  flex: none;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0 4px;
  background: transparent;
}
.documents-content__header::after {
  display: none;
}
.documents-content__header--article { background: transparent; }
.documents-content__header--article::after { display: none; }
.documents-content__header-spacer { flex: 1; min-width: 0; }
.documents-content__header-actions {
  position: relative;
  z-index: 1;
  display: flex;
  flex: none;
  align-items: center;
  padding: 0 4px 0 8px;
}
.documents-content__header-actions:empty { display: none; }
@media print {
  .documents-content__header { display: none !important; }
}
.documents-content__body {
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  margin-top: 6px;
  position: relative;
  overflow: hidden;
  background: var(--color-bg-elevated);
  border: 1px solid var(--color-border-specular);
  border-radius: var(--radius-tray);
  box-shadow: var(--shadow-card);
}
.documents-content__state { display: flex; min-height: 240px; flex: 1; align-items: center; justify-content: center; gap: 8px; color: var(--color-text-muted); }
.documents-content__state svg { width: 18px; height: 18px; }
.documents-content__open { display: inline-flex; align-items: center; gap: 8px; padding: 7px 10px; border-radius: var(--radius-sm); color: var(--color-accent-text); text-decoration: none; font-weight: var(--font-weight-medium); }
.documents-content__open:hover { background: var(--color-bg-hover); }
.documents-archive { width: min(100%, 860px); margin: 0 auto; padding: 48px 56px; overflow-y: auto; }
.documents-archive > header { display: flex; align-items: start; justify-content: space-between; border-bottom: 1px solid var(--color-border); }
.documents-archive h2 { margin: 0; font-size: 28px; }
.documents-archive header p { margin: 8px 0 24px; color: var(--color-text-secondary); }
.documents-archive header button { display: inline-flex; align-items: center; justify-content: center; border-radius: var(--radius-sm); }
.documents-archive header svg { width: 16px; height: 16px; }
.documents-archive ul { margin: 0; padding: 12px 0; list-style: none; }
.documents-archive li { display: flex; min-height: 44px; align-items: center; justify-content: space-between; gap: 16px; border-bottom: 1px solid var(--color-border-subtle); }
.documents-archive li button { display: flex; align-items: center; gap: 6px; border-radius: var(--radius-sm); color: var(--color-text-secondary); }
.documents-archive li button:hover { background: var(--color-bg-hover); color: var(--color-text-primary); }
.documents-archive li svg { width: 14px; height: 14px; }
.documents-view button:focus-visible,
.documents-view a:focus-visible { outline: 2px solid var(--color-focus-ring); outline-offset: 1px; }
.spin { animation: documents-spin 800ms linear infinite; }
@keyframes documents-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }
</style>
