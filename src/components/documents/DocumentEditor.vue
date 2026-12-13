<script setup lang="ts">
import { Archive, Check, Clock3, Copy, Download, FileDown, HardDrive, Loader2, MoreHorizontal, RefreshCw, Star, Trash2, TriangleAlert } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { EditorView } from '@tiptap/pm/view'
import { captureDocumentEditing, restoreDocumentEditing, type DocumentEditingState } from '../../utils/documentTabEditing'
import StructuredDocumentEditor from '../StructuredDocumentEditor.vue'
import DocumentMinimap from './DocumentMinimap.vue'
import { documentApi } from '../../services/api/documents'
import type { DocumentSaveState, ProjectDocument, ProjectDocumentTreeNode } from '../../types/document'
import { formatRelativeTime } from '../../utils/beijingTime'
import { getAvatarColorByUsername, getInitials } from '../../utils/avatar'
import { startDocumentPdfExport } from '../../utils/documentPdfExport'
import { useDocumentCollaboration } from '../../composables/useDocumentCollaboration'
import type { DocumentCollaborationSession } from '../../services/api/documentCollaboration'
import * as Y from 'yjs'
import {
  clearAllDocumentDrafts,
  clearDocumentDraft,
  decodeBase64ToUint8Array,
  documentDraftId,
  type DocumentLocalDraft,
} from '../../utils/documentDraftStorage'

const DOCUMENT_ATTACHMENT_PATH = /^\/api\/project-documents\/(\d+)\/attachments\/(\d+)\/download$/

const props = withDefaults(defineProps<{
  document: ProjectDocument
  treeNodes: ProjectDocumentTreeNode[]
  saveState: DocumentSaveState
  conflictVersion: number | null
  mentionMembers: Array<{ id: number; label: string }>
  mentionDocuments: Array<{ id: number; title: string; projectId: number }>
  headerActionsTarget?: HTMLElement | null
  favoritePending?: boolean
  initialSession?: Promise<DocumentCollaborationSession>
  hasRestoredDraft?: boolean
  restoredDraftTime?: number | null
  titleDraftCached?: boolean
  titleDraftCacheFailed?: boolean
  draftCandidates?: Array<{ draftId: string; draft: DocumentLocalDraft }>
  draftOwnerId?: number | null
  verifyAccess?: (id: number) => Promise<boolean>
}>(), {
  headerActionsTarget: null,
  favoritePending: false,
  hasRestoredDraft: false,
  restoredDraftTime: null,
  titleDraftCached: false,
  titleDraftCacheFailed: false,
  draftCandidates: () => []
})

const emit = defineEmits<{
  updateTitle: [title: string]
  commitTitle: []
  archive: []
  history: []
  reload: []
  retry: []
  toggleFavorite: []
  discardDraft: []
  dismissDraftBanner: []
  restoreDraftTitle: [entry: { draftId: string; draft: DocumentLocalDraft }, ownerId: number]
  draftsChanged: []
}>()

const { t } = useI18n()
const bodyEditorRef = ref<InstanceType<typeof StructuredDocumentEditor> | null>(null)
const draftPreviewEditorRef = ref<InstanceType<typeof StructuredDocumentEditor> | null>(null)
let activeView: EditorView | undefined
let suspendedEditing: DocumentEditingState | undefined
function onViewReady(view: EditorView) {
  activeView = view
  if (!suspendedEditing) return
  restoreDocumentEditing(view, suspendedEditing)
  if (documentPageRef.value) documentPageRef.value.scrollTop = suspendedEditing.scrollTop
  suspendedEditing = undefined
}

const collaborationState = useDocumentCollaboration(props.document.id, 'BLOCKNOTE', {
  tab: {
    projectId: props.document.projectId,
    capture: () => activeView && !activeView.isDestroyed
      ? captureDocumentEditing(activeView, documentPageRef.value?.scrollTop ?? 0)
      : suspendedEditing,
    resume: editing => { suspendedEditing = editing },
  },
  getContentSnapshot: () => bodyEditorRef.value?.getSerializedContent(),
  onDraftsChanged: () => emit('draftsChanged'),
})
defineExpose({ cachePendingBody: collaborationState.cachePendingBody, hasUnsavedBody: collaborationState.hasUnsavedBody })
const draftSelectionError = ref('')
const selectedDraftPreview = shallowRef<Y.Doc | null>(null)
const selectedDraftTitle = ref('')
const selectedCrossEpochEntry = ref<{ draftId: string; draft: DocumentLocalDraft } | null>(null)
const reconnecting = ref(false)

function clearDraftPreview() {
  selectedDraftPreview.value?.destroy()
  selectedDraftPreview.value = null
  selectedDraftTitle.value = ''
  selectedCrossEpochEntry.value = null
}

function selectDraft(entry: { draftId: string; draft: DocumentLocalDraft }) {
  const { draft } = entry
  draftSelectionError.value = ''
  const hasCurrentChanges = (props.saveState !== 'saved' && props.saveState !== 'idle') ||
    collaborationState.hasUnsavedBody.value
  let force = false
  if (hasCurrentChanges) {
    if (!window.confirm(t('documents.draftOverwriteConfirm'))) return
    force = true
  }
  const result = collaborationState.restoreDraft(draft, {
    sourceDraftId: entry.draftId,
    force,
  })
  if (result === 'epoch-mismatch') {
    try {
      const preview = new Y.Doc()
      Y.applyUpdate(preview, decodeBase64ToUint8Array(draft.ydocUpdate!))
      clearDraftPreview()
      selectedDraftPreview.value = preview
      selectedDraftTitle.value = draft.title ?? ''
      selectedCrossEpochEntry.value = entry
      draftSelectionError.value = t('documents.draftEpochMismatch')
    } catch { draftSelectionError.value = t('documents.draftRestoreFailed') }
  } else if (result === 'restored') {
    clearDraftPreview()
    if (draft.titleDirty && props.draftOwnerId != null) emit('restoreDraftTitle', entry, props.draftOwnerId)
    emit('draftsChanged')
  } else {
    draftSelectionError.value = t(result === 'busy' ? 'documents.draftResolveCurrent' : 'documents.draftRestoreFailed')
  }
}

function applyCrossEpochDraft() {
  const entry = selectedCrossEpochEntry.value
  if (!entry) return
  if (!window.confirm(t('documents.draftCrossEpochConfirm'))) return
  draftSelectionError.value = ''
  const snapshot = entry.draft.contentSnapshot ?? draftPreviewEditorRef.value?.getSerializedContent()
  if (!snapshot) {
    draftSelectionError.value = t('documents.draftRestoreFailed')
    return
  }
  const result = collaborationState.restoreDraft(
    { ...entry.draft, contentSnapshot: snapshot },
    {
      sourceDraftId: entry.draftId,
      force: true,
      applyCrossEpochContent: (json) => bodyEditorRef.value?.replaceSerializedContent(json) ?? false,
    },
  )
  if (result === 'restored') {
    clearDraftPreview()
    if (entry.draft.titleDirty && props.draftOwnerId != null) emit('restoreDraftTitle', entry, props.draftOwnerId)
    emit('draftsChanged')
  } else {
    draftSelectionError.value = t('documents.draftRestoreFailed')
  }
}

function deleteDraft(entry: { draftId: string; draft: DocumentLocalDraft }) {
  if (props.draftOwnerId == null) return
  clearDocumentDraft(props.draftOwnerId, props.document.id, entry.draftId)
  if (selectedCrossEpochEntry.value?.draftId === entry.draftId) clearDraftPreview()
  draftSelectionError.value = ''
  emit('draftsChanged')
}

function clearAllDrafts() {
  if (props.draftOwnerId == null) return
  if (!window.confirm(t('documents.clearAllDraftsConfirm'))) return
  clearAllDocumentDrafts(props.draftOwnerId, props.document.id, { excludeDraftId: documentDraftId })
  clearDraftPreview()
  draftSelectionError.value = ''
  emit('draftsChanged')
}

async function handleReconnect() {
  if (reconnecting.value) return
  reconnecting.value = true
  try {
    await collaborationState.reconnect?.({ resetTransport: true })
  } finally {
    reconnecting.value = false
  }
}

function reloadDocument() {
  if (collaborationState.cachePendingBody()) emit('reload')
}

const collaborationStatusKey = computed(() => {
  if (collaborationState.authFailed.value || collaborationState.connectionState.value === 'error') return 'connectionLost'
  if (!collaborationState.hasSynced.value) {
    return collaborationState.connectionState.value === 'connecting' ? 'connecting' : 'connectionLost'
  }
  return collaborationState.saveState.value
})
const collaborationDisconnected = computed(() =>
  collaborationState.authFailed.value ||
  collaborationState.connectionState.value === 'error' ||
  (!collaborationState.hasSynced.value && collaborationState.connectionState.value === 'offline')
)
const unifiedStatus = computed<{ icon: 'loader' | 'alert' | 'check'; label: string }>(() => {
  if (props.saveState === 'conflict') return { icon: 'alert', label: t('documents.saveState.conflict') }
  if (collaborationDisconnected.value) return { icon: 'alert', label: t('documents.collaboration.connectionLost') }
  if (props.saveState === 'invalid') return { icon: 'alert', label: t('documents.saveState.invalid') }
  if (props.saveState === 'failed') return { icon: 'alert', label: t('documents.saveState.failed') }
  if (collaborationStatusKey.value === 'offline') return { icon: 'alert', label: t('documents.collaboration.offline') }
  if (reconnecting.value) return { icon: 'loader', label: t('documents.collaboration.reconnecting') }
  if (collaborationStatusKey.value === 'connecting') return { icon: 'loader', label: t('documents.collaboration.connecting') }
  if (props.saveState === 'saving' || props.saveState === 'dirty' || collaborationStatusKey.value === 'saving') {
    return { icon: 'loader', label: t('documents.collaboration.saving') }
  }
  return { icon: 'check', label: t('documents.collaboration.saved') }
})
const isQuietSaved = computed(() => unifiedStatus.value.icon === 'check')
const previewOptions = computed(() => {
  const preview = collaborationState.previewDoc.value
  if (!preview) return null
  return { fragment: preview.getXmlFragment('document-store'), user: { name: '', color: 'transparent' } }
})
const collaborationPresence = computed(() => {
  const awareness = collaborationState.provider.value?.awareness
  return awareness == null ? undefined : { awareness }
})
const collaborationOptions = computed(() => {
  const current = collaborationState.session.value
  if (!current) return null
  return {
    fragment: collaborationState.ydoc.value.getXmlFragment('document-store'),
    provider: collaborationPresence.value,
    user: current.user,
    onViewReady,
  }
})
const showDraftBanner = ref(true)
watch(() => props.hasRestoredDraft, (val) => {
  if (val) showDraftBanner.value = true
})
const isLocallyCached = computed(() => {
  const titlePending = props.saveState === 'dirty' || props.saveState === 'saving' || props.saveState === 'failed'
  const bodyPending = collaborationState.hasUnsavedBody.value
  return (titlePending || bodyPending) && (!titlePending || props.titleDraftCached) &&
    (!bodyPending || collaborationState.isLocallyCached.value)
})
const restoredTimeAgo = computed(() => {
  if (!props.restoredDraftTime) return t('documents.updatedTime.justNow')
  return formatRelativeTime(new Date(props.restoredDraftTime).toISOString(), t, 'documents.updatedTime', relativeTimeClock.value)
})

function handleDiscardDraft() {
  showDraftBanner.value = false
  collaborationState.discardDraft?.()
  emit('discardDraft')
}

function handleDismissDraft() {
  showDraftBanner.value = false
  emit('dismissDraftBanner')
}

const copied = ref(false)
const exportingPdf = ref(false)
const moreOpen = ref(false)
const moreMenuRef = ref<HTMLElement | null>(null)
const documentPageRef = ref<HTMLElement | null>(null)
const documentBodyRef = ref<HTMLElement | null>(null)
const documentEditorSurfaceRef = ref<HTMLElement | null>(null)
const attachmentDownloadError = ref('')
const attachmentDownloadPending = reactive(new Set<number>())
const attachmentDeletePending = reactive(new Set<number>())
const activeAttachmentHref = ref('')
const attachmentOverlays = ref<Array<{
  key: string
  href: string
  attachmentId: number
  name: string
  style: Record<string, string>
}>>([])
const relativeTimeClock = ref(Date.now())
let attachmentOverlayObserver: MutationObserver | null = null
let attachmentResizeObserver: ResizeObserver | null = null
const observedAttachmentAnchors = new Set<HTMLAnchorElement>()
let relativeTimeTimer: ReturnType<typeof setInterval> | null = null
let restorePdfExportState: (() => void) | null = null

function matchDocumentAttachmentPath(value: string | null): RegExpMatchArray | null {
  try {
    const url = new URL(value ?? '', window.location.href)
    if (url.origin !== window.location.origin || url.search !== '' || url.hash !== '') return null
    return url.pathname.match(DOCUMENT_ATTACHMENT_PATH)
  } catch {
    return null
  }
}

function matchDocumentAttachmentEvent(event: MouseEvent): RegExpMatchArray | null {
  if (!(event.target instanceof Element)) return null
  const anchor = event.target.closest<HTMLAnchorElement>('a[href]')
  return anchor == null ? null : matchDocumentAttachmentPath(anchor.getAttribute('href'))
}

function onMoreMenuOutsideClick(event: MouseEvent) {
  const menu = moreMenuRef.value
  if (menu == null || menu.contains(event.target as Node)) return
  moreOpen.value = false
}

// BlockNote 管理正文 DOM；附件操作放在兄弟 overlay，避免干扰文本编辑。
function syncAttachmentOverlays() {
  const body = documentBodyRef.value
  const surface = documentEditorSurfaceRef.value
  if (body == null || surface == null) return
  const bodyRect = body.getBoundingClientRect()
  const overlays: typeof attachmentOverlays.value = []
  const anchors = new Set<HTMLAnchorElement>()

  for (const [index, anchor] of [...surface.querySelectorAll<HTMLAnchorElement>('a[href]')].entries()) {
    const href = anchor.getAttribute('href')
    const match = matchDocumentAttachmentPath(href)
    if (match == null || Number(match[1]) !== props.document.id) continue
    anchors.add(anchor)
    if (!observedAttachmentAnchors.has(anchor) && attachmentResizeObserver != null) {
      attachmentResizeObserver.observe(anchor)
      observedAttachmentAnchors.add(anchor)
    }
    const rect = anchor.getBoundingClientRect()
    overlays.push({
      key: `${href}-${index}`,
      href: href ?? '',
      attachmentId: Number(match[2]),
      name: anchor.textContent?.trim() ?? '',
      style: {
        top: `${rect.top - bodyRect.top + rect.height / 2}px`,
        left: `${rect.right - bodyRect.left}px`
      }
    })
  }

  for (const anchor of observedAttachmentAnchors) {
    if (anchors.has(anchor)) continue
    attachmentResizeObserver?.unobserve(anchor)
    observedAttachmentAnchors.delete(anchor)
  }

  attachmentOverlays.value = overlays
}

onMounted(async () => {
  void collaborationState.start(props.initialSession)
  window.document.addEventListener('click', onMoreMenuOutsideClick, true)
  // 页面停留期间按分钟刷新相对时间，避免“最近更新”文案逐渐失真。
  relativeTimeTimer = window.setInterval(() => { relativeTimeClock.value = Date.now() }, 60_000)
  await nextTick()
  const surface = documentEditorSurfaceRef.value
  if (surface == null) return
  // BlockNote 会在父组件 mounted 后继续异步构建块节点，监听新增后再同步删除控件位置。
  attachmentOverlayObserver = new MutationObserver(() => {
    syncAttachmentOverlays()
  })
  attachmentOverlayObserver.observe(surface, { childList: true, subtree: true })
  // 页面缩放与窗口变宽会改变附件位置，布局变化时更新操作区。
  attachmentResizeObserver = new ResizeObserver(syncAttachmentOverlays)
  attachmentResizeObserver.observe(surface)
  syncAttachmentOverlays()
})
watch([collaborationState.epochChanged, collaborationState.authFailed], async ([changed, denied]) => {
  if (!changed && !denied) return
  if (props.verifyAccess && !(await props.verifyAccess(props.document.id))) return
  if (changed) {
    await collaborationState.restartForEpoch()
    emit('draftsChanged')
  }
})
watch(
  () => [props.document.id, props.document.content] as const,
  ([documentId], previous) => {
    if (previous != null && previous[0] !== documentId) {
      attachmentOverlays.value = []
    }
    syncAttachmentOverlays()
  },
  { flush: 'post' }
)
onBeforeUnmount(() => {
  selectedDraftPreview.value?.destroy()
  if (relativeTimeTimer != null) clearInterval(relativeTimeTimer)
  window.document.removeEventListener('click', onMoreMenuOutsideClick, true)
  restorePdfExportState?.()
  attachmentOverlayObserver?.disconnect()
  attachmentOverlayObserver = null
  attachmentResizeObserver?.disconnect()
  attachmentResizeObserver = null
  observedAttachmentAnchors.clear()
  attachmentOverlays.value = []
})

const breadcrumbs = computed(() => {
  const byId = new Map(props.treeNodes.map((node) => [node.id, node]))
  const path: ProjectDocumentTreeNode[] = []
  let current: ProjectDocumentTreeNode | undefined = byId.get(props.document.id)
  while (current) {
    path.unshift(current)
    current = current.parentDocumentId == null ? undefined : byId.get(current.parentDocumentId)
  }
  return path
})
const ancestorBreadcrumbs = computed(() => breadcrumbs.value.slice(0, -1))

watch(() => props.saveState, (next, prev) => {
  if (next === 'saved' && prev !== 'saved') emit('draftsChanged')
})
const lastEditor = computed(() => props.mentionMembers.find((member) => member.id === props.document.lastEditorId))

function relativeUpdatedTime(updatedAt: string) {
  return formatRelativeTime(updatedAt, t, 'documents.updatedTime', relativeTimeClock.value)
}

const updatedMetadata = computed(() => {
  if (lastEditor.value == null) return null
  // 更新人只按文档的 lastEditorId 关联项目成员，保持唯一字段链路。
  return t('documents.updatedBy', {
    name: lastEditor.value.label,
    time: relativeUpdatedTime(props.document.updatedAt)
  })
})

function focusNewDocument() {
  const state = window.history.state
  if (state?.focusBody !== props.document.id) return
  window.history.replaceState({ ...state, focusBody: null }, '')
  bodyEditorRef.value?.focus()
}

function handleTitleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.isComposing) return
  // 标题是单行输入框；回车后把光标交给正文，保持文档编辑的连续键盘流。
  event.preventDefault()
  bodyEditorRef.value?.focus()
}

async function copyDraft() {
  const content = bodyEditorRef.value?.getSerializedContent() ?? '[]'
  await navigator.clipboard.writeText(`${props.document.title}\n\n${content}`)
  copied.value = true
  window.setTimeout(() => { copied.value = false }, 1800)
}

function exportPdf() {
  if (exportingPdf.value) return
  exportingPdf.value = true
  // 通过打印态隐藏工作区 chrome，并把当前文档标题作为 PDF 默认文件名。
  restorePdfExportState = startDocumentPdfExport(
    props.document.title.trim() || t('documents.untitled'),
    () => {
      exportingPdf.value = false
      restorePdfExportState = null
    }
  )
}

function handleDocumentBodyMouseDown(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest('.document-attachment-action') != null) {
    event.stopPropagation()
    return
  }
  if (matchDocumentAttachmentEvent(event) == null) return
  // ProseMirror 会在 mousedown 后注册 document mouseup，并在 click 前通过 window.open 打开链接。
  event.stopPropagation()
}

async function handleDocumentAttachmentDelete(href: string, attachmentId: number) {
  const match = matchDocumentAttachmentPath(href)
  if (match == null) return
  const documentId = Number(match[1])
  if (props.saveState === 'conflict' || documentId !== props.document.id ||
    attachmentDeletePending.has(attachmentId) || attachmentDownloadPending.has(attachmentId)) return

  attachmentDownloadError.value = ''
  attachmentDeletePending.add(attachmentId)
  try {
    await documentApi.deleteAttachment(documentId, attachmentId)
    bodyEditorRef.value?.removeAttachmentLink(href)
  } catch {
    attachmentDownloadError.value = t('attachments.deleteFailed')
  } finally {
    attachmentDeletePending.delete(attachmentId)
  }
}

function handleAttachmentInteraction(event: Event) {
  if (!(event.target instanceof Element)) return
  const group = event.target.closest<HTMLElement>('.document-attachment-actions')
  const anchor = event.target.closest<HTMLAnchorElement>('a[href]')
  activeAttachmentHref.value = group != null
    ? group.dataset.attachmentHref ?? ''
    : anchor != null && matchDocumentAttachmentPath(anchor.getAttribute('href')) != null
      ? anchor.getAttribute('href') ?? ''
      : ''
}

async function handleDocumentBodyClick(event: MouseEvent) {
  // 操作按钮用自己的 click 处理函数；正文捕获阶段不接管按钮。
  if (event.target instanceof Element && event.target.closest('.document-attachment-action') != null) return
  const match = matchDocumentAttachmentEvent(event)
  if (match == null) return

  // 只接管附件路由，并阻止 Tiptap 的链接处理器再次通过 window.open 打开未鉴权地址。
  event.preventDefault()
  event.stopPropagation()
  await handleDocumentAttachmentDownload(Number(match[1]), Number(match[2]))
}

async function handleDocumentAttachmentDownload(documentId: number, attachmentId: number) {
  if (documentId !== props.document.id) {
    attachmentDownloadError.value = t('documents.attachmentDocumentMismatch')
    return
  }
  if (attachmentDownloadPending.has(attachmentId) || attachmentDeletePending.has(attachmentId)) return

  attachmentDownloadError.value = ''
  attachmentDownloadPending.add(attachmentId)
  try {
    await documentApi.downloadAttachment(documentId, attachmentId)
  } catch {
    attachmentDownloadError.value = t('attachments.downloadFailed')
  } finally {
    attachmentDownloadPending.delete(attachmentId)
  }
}

</script>

<template>
  <article class="document-editor" :aria-label="document.title">
    <header v-show="!headerActionsTarget" class="document-editor__toolbar">
      <Teleport :to="headerActionsTarget || 'body'" :disabled="!headerActionsTarget">
        <div class="document-editor__actions">
          <span
            class="document-editor__save-state"
            :class="{
              'document-editor__save-state--quiet': isQuietSaved,
              'document-editor__save-state--alert': unifiedStatus.icon === 'alert'
            }"
            :title="unifiedStatus.label"
            role="status"
            aria-live="polite"
          >
            <Loader2 v-if="unifiedStatus.icon === 'loader'" class="spin" aria-hidden="true" />
            <TriangleAlert v-else-if="unifiedStatus.icon === 'alert'" aria-hidden="true" />
            <Check v-else aria-hidden="true" />
            <span :class="{ 'sr-only': isQuietSaved }">{{ unifiedStatus.label }}</span>
          </span>
          <span v-if="isLocallyCached" class="document-editor__save-state document-editor__save-state--cached" :title="t('documents.locallyCachedTooltip')" role="status">
            <HardDrive aria-hidden="true" />
            {{ t('documents.locallyCached') }}
          </span>
          <span v-if="titleDraftCacheFailed || collaborationState.draftCacheFailed.value" class="document-editor__save-state document-editor__save-state--alert" role="alert">
            <TriangleAlert aria-hidden="true" />{{ t('documents.localDraftSaveFailed') }}
          </span>
          <div class="document-editor__collaborators" :aria-label="t('documents.collaboration.people')">
            <span v-for="person in collaborationState.collaborators.value" :key="person.id" :title="person.name" :style="getAvatarColorByUsername(person.name)">
              {{ getInitials(person.name) }}
            </span>
          </div>
          <button
            type="button"
            class="document-editor__favorite"
            :class="{ 'document-editor__favorite--active': document.favorited }"
            :disabled="favoritePending"
            :title="document.favorited ? t('documents.removeFavorite') : t('documents.addFavorite')"
            :aria-label="document.favorited ? t('documents.removeFavorite') : t('documents.addFavorite')"
            :aria-pressed="document.favorited"
            @click="emit('toggleFavorite')"
          >
            <Loader2 v-if="favoritePending" class="spin" aria-hidden="true" />
            <Star v-else aria-hidden="true" />
          </button>
          <div ref="moreMenuRef" class="document-editor__more">
            <button
              type="button"
              class="document-editor__more-trigger"
              :title="t('documents.moreActions')"
              :aria-label="t('documents.moreActions')"
              :aria-expanded="moreOpen"
              aria-haspopup="menu"
              @click.stop="moreOpen = !moreOpen"
              @keydown.esc.stop="moreOpen = false"
            >
              <MoreHorizontal aria-hidden="true" />
            </button>
            <div v-if="moreOpen" class="document-editor__more-menu" role="menu" @keydown.esc.stop="moreOpen = false">
              <button type="button" role="menuitem" :title="t('documents.exportPdf')" :disabled="exportingPdf" @click="moreOpen = false; exportPdf()">
                <Loader2 v-if="exportingPdf" class="spin" aria-hidden="true" />
                <FileDown v-else aria-hidden="true" /><span>{{ exportingPdf ? t('documents.exportingPdf') : t('documents.exportPdf') }}</span>
              </button>
              <button type="button" role="menuitem" @click="moreOpen = false; emit('history')">
                <Clock3 aria-hidden="true" /><span>{{ t('documents.history') }}</span>
              </button>
              <button type="button" role="menuitem" @click="moreOpen = false; emit('archive')">
                <Archive aria-hidden="true" /><span>{{ t('documents.archive') }}</span>
              </button>
            </div>
          </div>
        </div>
      </Teleport>
    </header>

    <details v-if="draftCandidates.length" class="document-editor__conflict document-editor__drafts-panel">
      <summary class="document-editor__drafts-summary">
        <span>{{ t('documents.availableDrafts', { count: draftCandidates.length }) }}</span>
        <button v-if="draftCandidates.length > 1" type="button" class="document-editor__draft-clear-all" @click.stop.prevent="clearAllDrafts">
          {{ t('documents.clearAllDrafts') }}
        </button>
      </summary>
      <div v-for="item in draftCandidates" :key="item.draftId" class="document-editor__draft-item">
        <span>{{ new Date(item.draft.savedAt).toLocaleString() }} · {{ item.draft.title || document.title }}</span>
        <div class="document-editor__draft-item-actions">
          <button type="button" @click="selectDraft(item)">{{ t('documents.restoreDraft') }}</button>
          <button type="button" class="document-editor__draft-delete-btn" @click="deleteDraft(item)">
            <Trash2 aria-hidden="true" />{{ t('documents.deleteDraft') }}
          </button>
        </div>
      </div>
      <p v-if="draftSelectionError" role="alert">{{ draftSelectionError }}</p>
      <div v-if="selectedDraftPreview" class="document-editor__draft-preview">
        <div class="document-editor__draft-preview-bar">
          <strong>{{ selectedDraftTitle || document.title }}</strong>
          <button v-if="selectedCrossEpochEntry" type="button" class="document-editor__draft-apply-btn" @click="applyCrossEpochDraft">
            {{ t('documents.draftApplyCrossEpoch') }}
          </button>
        </div>
        <StructuredDocumentEditor
          ref="draftPreviewEditorRef"
          :document-id="document.id"
          :image-assets="document.imageAssets"
          model-value=""
          readonly
          :collaboration="{ fragment: selectedDraftPreview.getXmlFragment('document-store'), user: { name: '', color: 'transparent' } }"
          :placeholder="t('documents.bodyPlaceholder')"
        />
      </div>
    </details>
    <div v-if="collaborationDisconnected" class="document-editor__conflict document-editor__collaboration-alert" role="alert">
      <TriangleAlert aria-hidden="true" />
      <div>
        <strong>{{ t('documents.collaboration.disconnectedTitle') }}</strong>
        <p>{{ t('documents.collaboration.disconnectedDescription') }}</p>
      </div>
      <button type="button" :disabled="reconnecting" @click="handleReconnect">
        <Loader2 v-if="reconnecting" class="spin" aria-hidden="true" />
        <RefreshCw v-else aria-hidden="true" />
        {{ t(reconnecting ? 'documents.collaboration.reconnecting' : 'documents.collaboration.reconnect') }}
      </button>
      <button type="button" @click="reloadDocument">
        <RefreshCw aria-hidden="true" />{{ t('documents.reloadServerVersion') }}
      </button>
    </div>
    <div v-if="hasRestoredDraft && showDraftBanner" class="document-editor__conflict document-editor__draft-banner" role="status">
      <Clock3 aria-hidden="true" />
      <div>
        <strong>{{ t('documents.draftRestoredTitle') }}</strong>
        <p>{{ t('documents.draftRestoredDescription', { time: restoredTimeAgo }) }}</p>
      </div>
      <button type="button" @click="handleDiscardDraft">
        <Trash2 aria-hidden="true" />{{ t('documents.discardDraft') }}
      </button>
      <button type="button" class="document-editor__draft-keep-btn" @click="handleDismissDraft">
        <Check aria-hidden="true" />{{ t('documents.keepDraft') }}
      </button>
    </div>

    <div v-if="saveState === 'conflict'" class="document-editor__conflict" role="alert">
      <TriangleAlert aria-hidden="true" />
      <div>
        <strong>{{ t('documents.conflictTitle') }}</strong>
        <p>{{ t('documents.conflictDescription', { version: conflictVersion }) }}</p>
      </div>
      <button type="button" @click="copyDraft">
        <Copy aria-hidden="true" />{{ copied ? t('documents.copied') : t('documents.copyDraft') }}
      </button>
      <button type="button" @click="reloadDocument">
        <RefreshCw aria-hidden="true" />{{ t('documents.reloadServerVersion') }}
      </button>
    </div>
    <div v-else-if="saveState === 'failed'" class="document-editor__conflict" role="alert">
      <TriangleAlert aria-hidden="true" />
      <div><strong>{{ t('documents.saveFailedTitle') }}</strong><p>{{ t('documents.saveFailedDescription') }}</p></div>
      <span />
      <button type="button" @click="emit('retry')"><RefreshCw aria-hidden="true" />{{ t('common.retry') }}</button>
    </div>
    <div v-else-if="saveState === 'invalid'" class="document-editor__conflict" role="alert">
      <TriangleAlert aria-hidden="true" />
      <div><strong>{{ t('documents.titleRequired') }}</strong><p>{{ t('documents.titleRequiredDescription') }}</p></div>
      <span />
    </div>

    <DocumentMinimap :scroll-element="documentPageRef" :controls="`document-scroll-${document.id}`" />
    <div :id="`document-scroll-${document.id}`" ref="documentPageRef" class="document-editor__page">
      <div class="document-editor__heading">
        <nav v-if="ancestorBreadcrumbs.length > 0" class="document-editor__breadcrumbs" :aria-label="t('documents.breadcrumbLabel')">
          <span v-for="item in ancestorBreadcrumbs" :key="item.id">
            <span :title="item.title">{{ item.title }}</span>
            <span aria-hidden="true">/</span>
          </span>
        </nav>
        <label class="sr-only" :for="`document-title-${document.id}`">{{ t('documents.documentTitle') }}</label>
        <input
          :id="`document-title-${document.id}`"
          class="document-editor__title"
          type="text"
          maxlength="256"
          required
          :aria-invalid="saveState === 'invalid'"
          :value="document.title"
          :readonly="saveState === 'conflict'"
          @input="emit('updateTitle', ($event.target as HTMLInputElement).value)"
          @keydown="handleTitleKeydown"
          @blur="emit('commitTitle')"
        />
        <h1 class="document-editor__print-title">{{ document.title }}</h1>
        <p v-if="updatedMetadata" class="document-editor__updated">{{ updatedMetadata }}</p>
      </div>
      <div
        ref="documentBodyRef"
        class="document-editor__body"
        @mousedown.capture="handleDocumentBodyMouseDown"
        @click.capture="handleDocumentBodyClick"
        @pointerover="handleAttachmentInteraction"
        @pointerleave="activeAttachmentHref = ''"
        @focusin="handleAttachmentInteraction"
        @focusout="activeAttachmentHref = ''"
      >
        <div ref="documentEditorSurfaceRef" class="document-editor__surface">
          <StructuredDocumentEditor
            v-if="collaborationOptions"
            ref="bodyEditorRef"
            @ready="focusNewDocument"
            :key="collaborationState.ydoc.value.clientID"
            :document-id="document.id"
            :image-assets="document.imageAssets"
            paste-file-as-link
            :file-upload-failed-text="$t('documents.attachmentUploadFailed')"
            model-value=""
            :readonly="saveState === 'conflict' || collaborationState.authFailed.value || collaborationState.epochChanged.value"
            :collaboration="collaborationOptions"
            :placeholder="t('documents.bodyPlaceholder')"
            :mention-members="mentionMembers"
            :mention-documents="mentionDocuments"
          />
          <StructuredDocumentEditor
            v-else-if="previewOptions"
            :key="collaborationState.previewDoc.value?.clientID"
            :document-id="document.id"
            :image-assets="document.imageAssets"
            model-value=""
            readonly
            :collaboration="previewOptions"
            :placeholder="t('documents.bodyPlaceholder')"
          />
          <div v-else class="document-editor__collaboration-loading" role="status">
            {{ t(`documents.collaboration.${collaborationStatusKey}`) }}
          </div>
        </div>
        <div v-if="attachmentOverlays.length > 0" class="document-attachment-overlay">
          <div
            v-for="item in attachmentOverlays"
            :key="item.key"
            class="document-attachment-actions"
            :class="{ 'is-active': activeAttachmentHref === item.href || attachmentDownloadPending.has(item.attachmentId) || attachmentDeletePending.has(item.attachmentId) }"
            :style="item.style"
            :data-attachment-href="item.href"
            role="group"
            :aria-label="item.name"
          >
            <button
              type="button"
              class="document-attachment-action document-attachment-download"
              :disabled="attachmentDownloadPending.has(item.attachmentId) || attachmentDeletePending.has(item.attachmentId)"
              :aria-busy="attachmentDownloadPending.has(item.attachmentId)"
              :aria-label="t('documents.downloadAttachment')"
              :title="t('documents.downloadAttachment')"
              @click.stop.prevent="handleDocumentAttachmentDownload(document.id, item.attachmentId)"
            ><Loader2 v-if="attachmentDownloadPending.has(item.attachmentId)" class="document-attachment-action__spinner" aria-hidden="true" /><Download v-else aria-hidden="true" /></button>
            <button
              v-if="saveState !== 'conflict'"
              type="button"
              class="document-attachment-action document-attachment-delete"
              :disabled="attachmentDeletePending.has(item.attachmentId) || attachmentDownloadPending.has(item.attachmentId)"
              :aria-busy="attachmentDeletePending.has(item.attachmentId)"
              :aria-label="t('documents.deleteAttachment')"
              :title="t('documents.deleteAttachment')"
              @click.stop.prevent="handleDocumentAttachmentDelete(item.href, item.attachmentId)"
            ><Loader2 v-if="attachmentDeletePending.has(item.attachmentId)" class="document-attachment-action__spinner" aria-hidden="true" /><Trash2 v-else aria-hidden="true" /></button>
          </div>
        </div>
      </div>
      <p v-if="attachmentDownloadError" class="document-editor__attachment-error" role="alert">
        <TriangleAlert aria-hidden="true" />{{ attachmentDownloadError }}
      </p>
    </div>
  </article>
</template>

<style scoped>
.document-editor {
  --document-page-horizontal-inset: max(clamp(40px, 6vw, 96px), calc((100cqw - 1100px) / 2));
  container: document-editor / inline-size;
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  background: transparent;
}

.document-editor__toolbar {
  display: flex;
  height: 40px;
  min-height: 40px;
  flex: none;
  align-items: center;
  justify-content: flex-end;
  padding: 0 12px;
}

.document-editor__breadcrumbs {
  display: flex;
  flex-wrap: wrap;
  min-width: 0;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  color: var(--color-text-muted);
  font-size: 12px;
  line-height: 1.4;
}

.document-editor__breadcrumbs > span {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}

.document-editor__breadcrumbs span span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.document-editor__actions,
.document-editor__actions > button,
.document-editor__save-state {
  display: flex;
  align-items: center;
}

.document-editor__actions { flex: none; gap: 4px; }
.document-editor__actions > button { gap: 6px; border-radius: var(--radius-sm); color: var(--color-text-secondary); }
.document-editor__actions > button:hover { background: var(--color-bg-hover); color: var(--color-text-primary); }
.document-editor__favorite { display: inline-flex; flex: 0 0 28px; align-items: center; justify-content: center; width: 28px; height: 28px; min-width: 28px; min-height: 28px; padding: 0; border-radius: var(--radius-sm); color: var(--color-text-muted); transition: color var(--transition-fast), background var(--transition-fast); }
.document-editor__favorite:hover { background: var(--color-bg-hover); color: var(--color-text-secondary); }
.document-editor__favorite--active { color: var(--color-status-in-review-fill); }
.document-editor__favorite--active:hover { color: var(--color-status-in-review-ink); }
.document-editor__favorite--active svg { fill: currentColor; }
.document-editor__actions > button:focus-visible,
.document-editor__favorite:focus-visible { outline: 2px solid var(--color-focus-ring); outline-offset: 1px; }
.document-editor__actions > button svg,
.document-editor__save-state svg { width: 14px; height: 14px; }
.document-editor__favorite svg { width: 15px; height: 15px; }
.document-editor__save-state { gap: 5px; padding: 0 6px; color: var(--color-text-muted); font-size: var(--font-size-caption); }
.document-editor__save-state--quiet { padding: 0 4px; opacity: 0.55; transition: opacity var(--transition-fast); }
.document-editor__save-state--quiet:hover { opacity: 0.9; }
.document-editor__save-state--alert { color: var(--color-danger); }
.document-editor__collaborators { display: flex; align-items: center; padding-inline: 2px; }
.document-editor__collaborators span { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; margin-left: -4px; border: 1px solid var(--color-avatar-border); border-radius: 50%; box-shadow: var(--shadow-subtle); color: var(--color-avatar-text); background: var(--color-avatar-bg); font-size: 10px; font-weight: var(--font-weight-medium); letter-spacing: -0.02em; line-height: 1; }
.document-editor__collaboration-loading { min-height: 120px; color: var(--color-text-secondary); }

.document-editor__more { position: relative; }
.document-editor__more-trigger { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0 !important; border-radius: var(--radius-sm); color: var(--color-text-secondary); }
.document-editor__more-trigger:hover { background: var(--color-bg-hover); color: var(--color-text-primary); }
.document-editor__more-trigger:focus-visible { outline: 2px solid var(--color-focus-ring); outline-offset: 1px; }
.document-editor__more-trigger svg { width: 16px; height: 16px; }
.document-editor__more-menu { position: absolute; z-index: 20; top: calc(100% + 4px); right: 0; width: 156px; padding: 5px; border: 1px solid var(--color-border-specular); border-radius: var(--radius-md); background: var(--color-bg-elevated); box-shadow: var(--shadow-popover); }
.document-editor__more-menu button { display: flex; width: 100%; align-items: center; gap: 8px; padding: 7px 8px; border-radius: var(--radius-sm); color: var(--color-text-secondary); text-align: left; }
.document-editor__more-menu button:hover { background: var(--color-bg-hover); color: var(--color-text-primary); }
.document-editor__more-menu button:focus-visible { outline: 2px solid var(--color-focus-ring); outline-offset: -2px; }
.document-editor__more-menu svg { width: 14px; height: 14px; flex: none; }

.document-editor__conflict {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--color-accent-muted-border);
  background: var(--color-accent-muted);
  color: var(--color-text-primary);
}

.document-editor__conflict > svg { width: 18px; height: 18px; color: var(--color-status-warning); }
.document-editor__conflict p { margin: 2px 0 0; color: var(--color-text-secondary); font-size: var(--font-size-caption); }
.document-editor__conflict button { display: flex; align-items: center; gap: 6px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-bg-base); }
.document-editor__conflict button svg { width: 14px; height: 14px; }
.document-editor__save-state--cached { color: var(--color-accent); }
.document-editor__draft-banner { border-bottom: 1px solid var(--color-accent-muted-border); background: var(--color-accent-subtle); }
.document-editor__draft-banner > svg { color: var(--color-accent-text); }
.document-editor__draft-keep-btn { background: var(--color-accent) !important; color: var(--color-text-on-accent) !important; border-color: var(--color-accent) !important; padding: 4px 10px; }
.document-editor__draft-keep-btn:hover { opacity: 0.9; }
.document-editor__drafts-panel { display: block; }
.document-editor__drafts-summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; cursor: pointer; font-weight: var(--font-weight-medium); }
.document-editor__draft-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--color-border-subtle); font-size: var(--font-size-caption); }
.document-editor__draft-item-actions { display: inline-flex; align-items: center; gap: 8px; flex: none; }
.document-editor__draft-preview { margin-top: 10px; padding: 10px; border: 1px solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-bg-base); }
.document-editor__draft-preview-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
.document-editor__draft-apply-btn { background: var(--color-accent) !important; color: var(--color-text-on-accent) !important; border-color: var(--color-accent) !important; padding: 4px 10px; }

.document-editor__page {
  /* 阅读区域居中，滚动容器保留整页宽度供导航和编辑操作使用。 */
  width: 100%;
  min-height: 0;
  flex: 1;
  margin: 0;
  padding: 40px var(--document-page-horizontal-inset) 120px;
  overflow-y: auto;
}
.document-editor__page :deep(a) {
  color: var(--color-status-in-progress-ink);
  text-decoration-color: color-mix(in srgb, currentColor 42%, transparent);
  text-underline-offset: 3px;
}

.document-editor__title {
  width: 100%;
  min-height: 52px;
  padding: 0;
  color: var(--color-text-primary);
  font-size: 36px;
  font-weight: var(--font-weight-semibold);
  letter-spacing: -0.035em;
  line-height: 1.2;
}

.document-editor__title:focus-visible { outline: none; }
.document-editor__title[readonly] { color: var(--color-text-secondary); }
.document-editor__print-title { display: none; }

.document-editor__heading { margin-bottom: 20px; }

.document-editor__updated {
  margin: 8px 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-body);
  line-height: 1.5;
}

.document-editor__body {
  --attachment-action-size: 32px;
  --attachment-action-gap: 4px;
  --attachment-action-inset: 8px;
  --attachment-icon-size: 16px;
  position: relative;
}
.document-editor__surface { position: relative; }
.document-editor__body :deep(.tableWrapper) { max-width: 100%; overflow-x: auto; }
.document-attachment-overlay {
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
}

/* BlockNote owns the editable DOM; attachment styling stays CSS-only inside it. */
.document-editor__body :deep(a[href^="/api/project-documents/"][href*="/attachments/"][href$="/download"]) {
  position: relative;
  display: block;
  min-height: 56px;
  margin: 5px 0;
  padding: 17px calc(var(--attachment-action-size) * 2 + var(--attachment-action-gap) + var(--attachment-action-inset) * 2) 17px 46px;
  overflow: hidden;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background: var(--color-bg-subtle);
  color: var(--color-text-primary) !important;
  font-weight: var(--font-weight-medium);
  line-height: 20px;
  text-decoration: none !important;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.document-editor__body :deep(a[href^="/api/project-documents/"][href*="/attachments/"][href$="/download"]::before) {
  position: absolute;
  top: 50%;
  width: 18px;
  height: 18px;
  background: currentColor;
  content: '';
  transform: translateY(-50%);
  -webkit-mask-position: center;
  mask-position: center;
  -webkit-mask-repeat: no-repeat;
  mask-repeat: no-repeat;
  -webkit-mask-size: contain;
  mask-size: contain;
}

.document-editor__body :deep(a[href^="/api/project-documents/"][href*="/attachments/"][href$="/download"]::before) {
  left: 15px;
  color: var(--color-text-muted);
  -webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/%3E%3Cpath d='M14 2v6h6'/%3E%3C/svg%3E");
  mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'/%3E%3Cpath d='M14 2v6h6'/%3E%3C/svg%3E");
}

.document-editor__body :deep(a[href^="/api/project-documents/"][href*="/attachments/"][href$="/download"]:hover) {
  border-color: var(--color-border);
  background: var(--color-bg-hover);
}

.document-editor__body :deep(a[href^="/api/project-documents/"][href*="/attachments/"][href$="/download"]:focus-visible) {
  outline: 2px solid var(--color-border-strong);
  outline-offset: 2px;
}

.document-attachment-image-status {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1;
  pointer-events: none;
  user-select: none;
}

.document-attachment-image-status--loading {
  background: var(--color-bg-subtle);
}

.document-attachment-image-status--error {
  border: 1px solid color-mix(in srgb, var(--color-danger) 28%, var(--color-border-subtle));
  background: color-mix(in srgb, var(--color-danger) 6%, var(--color-bg-base));
}

.document-attachment-image-status__icon {
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  /* 加载反馈使用中性色，避免在阅读界面引入突兀的蓝色强调。 */
  border: 2px solid color-mix(in srgb, var(--color-text-muted) 22%, transparent);
  border-top-color: var(--color-text-secondary);
  border-radius: 50%;
  animation: document-attachment-image-spin 0.8s linear infinite;
}

.document-attachment-actions {
  position: absolute;
  display: flex;
  gap: var(--attachment-action-gap);
  transform: translate(calc(-100% - var(--attachment-action-inset)), -50%);
  pointer-events: none;
}

.document-attachment-action {
  display: grid;
  place-items: center;
  flex: none;
  width: var(--attachment-action-size);
  height: var(--attachment-action-size);
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  pointer-events: auto;
  transition: color 120ms ease, background-color 120ms ease, opacity 120ms ease;
}
.document-attachment-action svg { width: var(--attachment-icon-size); height: var(--attachment-icon-size); }
.document-attachment-download:hover { color: var(--color-accent); background: var(--color-bg-hover); }
.document-attachment-delete { opacity: 0; pointer-events: none; }
.document-attachment-actions.is-active .document-attachment-delete,
.document-attachment-actions:focus-within .document-attachment-delete,
.document-attachment-actions:hover .document-attachment-delete { opacity: 1; pointer-events: auto; }
.document-attachment-delete:hover { color: var(--color-danger); background: color-mix(in srgb, var(--color-danger) 8%, var(--color-bg-base)); }
.document-attachment-action:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
.document-attachment-action:disabled { cursor: wait; opacity: 0.55; }
.document-attachment-action__spinner { animation: document-attachment-image-spin 0.8s linear infinite; }

@media (hover: none), (pointer: coarse) {
  .document-editor__body { --attachment-action-size: 44px; }
  .document-attachment-delete { opacity: 1; pointer-events: auto; }
}

.document-editor__attachment-error {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 12px 0 0;
  color: var(--color-danger);
  font-size: var(--font-size-caption);
}

.document-editor__attachment-error svg { width: 14px; height: 14px; }

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}

.spin { animation: document-spin 800ms linear infinite; }
@keyframes document-spin { to { transform: rotate(360deg); } }
@keyframes document-attachment-image-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .spin { animation: none; }
  .document-attachment-image-status__icon,
  .document-attachment-action__spinner { animation: none; }
  .document-attachment-action { transition: none; }
  .document-editor__body :deep(a[href^="/api/project-documents/"][href*="/attachments/"][href$="/download"]) { transition: none; }
}

@media print {
  .document-editor { display: block; min-height: auto; background: #fff; }
  .document-editor__toolbar,
  .document-editor__breadcrumbs,
  .document-editor__conflict,
  .document-editor__attachment-error,
  .document-attachment-overlay,
  .document-editor__title,
  :deep(.document-minimap) { display: none !important; }
  .document-editor__page { display: block; min-height: auto; padding: 0; overflow: visible; }
  .document-editor__print-title { display: block; margin: 0 0 8mm; color: #0d0d0d; font-size: 28px; font-weight: 600; line-height: 1.2; }
  .document-editor__heading { margin-bottom: 8mm; }
  /* PDF 导出只输出文档内容，不导出“更新人 已更新 X前”这类编辑元信息 */
  .document-editor__updated { display: none !important; }
  .document-editor__body :deep(.bn-editor) { min-height: auto !important; padding: 0 !important; font-size: 11pt; line-height: 1.6; }
  /* BlockNote renders the editor hint as a generated ::after node; it is UI chrome, not document content. */
  .document-editor__body :deep(.bn-block-content)::after { content: none !important; display: none !important; }
  .document-editor__body :deep(.bn-image-preview-button),
  .document-editor__body :deep(.document-attachment-delete),
  .document-editor__body :deep(.document-attachment-image-status) { display: none !important; }
}
</style>
