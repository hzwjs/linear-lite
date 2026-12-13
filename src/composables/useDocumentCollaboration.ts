import { computed, onBeforeUnmount, readonly, ref, shallowReadonly, shallowRef, watch } from 'vue'
import { isAxiosError } from 'axios'
import * as Y from 'yjs'
import { Awareness } from 'y-protocols/awareness'
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider'
import { YSyncConfig } from 'y-codemirror.next'
import { ySyncPluginKey } from 'y-prosemirror'
import { documentCollaborationApi, type DocumentCollaborationRenewal, type DocumentCollaborationSession } from '../services/api/documentCollaboration'
import { acquireSharedCollaborationSocket, resetSharedCollaborationSocket } from './sharedCollaborationSocket'
import { useAuthStore } from '../store/authStore'
import { useDocumentTabsStore } from '../store/documentTabsStore'
import type { DocumentEditingState } from '../utils/documentTabEditing'
import {
  clearDocumentDraft,
  createDocumentDraftId,
  decodeBase64ToUint8Array,
  documentDraftId,
  encodeUint8ArrayToBase64,
  listDocumentDrafts,
  readDocumentDraft,
  saveDocumentDraft,
  type DocumentLocalDraft,
} from '../utils/documentDraftStorage'

export type CollaborationConnectionState = 'connecting' | 'connected' | 'offline' | 'error'
export type CollaborationSaveState = 'connecting' | 'saved' | 'saving' | 'offline'

const ROOM_JOIN_TIMEOUT_MS = 8_000

export interface DocumentCollaborationOptions {
  tab?: {
    projectId: number
    capture: () => DocumentEditingState | undefined
    resume: (editing: DocumentEditingState | undefined) => void
  }
  /** 可选纯内容投影获取器（BlockNote 编辑器 JSON），用于支持跨 epoch 草稿恢复。 */
  getContentSnapshot?: () => string | undefined
  /** 草稿列表因自动清理或源草稿落盘删除而变化时触发。 */
  onDraftsChanged?: () => void
}

export interface RestoreDraftOptions {
  sourceDraftId?: string
  /** 经用户确认覆盖当前未保存修改，或跨 epoch 应用纯内容快照。 */
  force?: boolean
  /** BlockNote 跨 epoch 应用内容快照回调。 */
  applyCrossEpochContent?: (snapshot: string) => boolean
}

interface SavedEvent {
  event: 'saved'
  epoch: string
  counters: Record<string, number>
  version: number
  commitSeq: number
}

interface EpochChangedEvent {
  event: 'epochChanged'
  epoch: string
}

type CollaborationEvent = SavedEvent | EpochChangedEvent

export function isDocumentBodyTransaction(transaction: Y.Transaction): boolean {
  return transaction.origin === ySyncPluginKey || transaction.origin instanceof YSyncConfig ||
    transaction.origin instanceof Y.UndoManager
}

export function acknowledgeCounters(
  pendingCounters: ReadonlyMap<string, number>,
  acknowledgedCounters: Record<string, number>,
): Map<string, number> {
  const pending = new Map(pendingCounters)
  for (const [sessionId, count] of pending) {
    if ((acknowledgedCounters[sessionId] ?? 0) >= count) pending.delete(sessionId)
  }
  return pending
}

export function attachSessionCounterTracking(
  doc: Y.Doc,
  getSession: () => Pick<DocumentCollaborationSession, 'sessionId'> | null,
  canTrack: () => boolean,
  onCounter: (sessionId: string, counter: number) => void,
): () => void {
  const afterTransaction = (transaction: Y.Transaction) => {
    const current = getSession()
    if (!transaction.local || !isDocumentBodyTransaction(transaction) || current == null || !canTrack()) return
    // y-prosemirror opens transactions for selection updates. Count only transactions that changed the body.
    const body = doc.getXmlFragment('document-store')
    const html = doc.getText('html')
    if (![...transaction.changedParentTypes.keys()].some(type => Object.is(type, body) || Object.is(type, html))) return
    const counters = doc.getMap<number>('session-counters')
    const next = (counters.get(current.sessionId) ?? 0) + 1
    counters.set(current.sessionId, next)
    onCounter(current.sessionId, next)
  }
  doc.on('afterTransaction', afterTransaction)
  return () => doc.off('afterTransaction', afterTransaction)
}

export function isEpochChanged(currentEpoch: string, eventEpoch: string): boolean {
  return currentEpoch !== eventEpoch
}

function parseEvent(payload: string): CollaborationEvent | null {
  try {
    const event = JSON.parse(payload) as Partial<CollaborationEvent>
    if (event.event === 'saved' && typeof event.epoch === 'string' &&
      event.counters != null && typeof event.counters === 'object') return event as SavedEvent
    if (event.event === 'epochChanged' && typeof event.epoch === 'string') return event as EpochChangedEvent
  } catch {
    // Ignore stateless messages owned by other collaboration features.
  }
  return null
}

function decodeState(stateBase64: string): Uint8Array {
  const binary = atob(stateBase64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function useDocumentCollaboration(
  documentId: number,
  contentFormat: 'BLOCKNOTE' | 'HTML',
  options: DocumentCollaborationOptions = {},
) {
  const auth = useAuthStore()
  const tabs = options.tab ? useDocumentTabsStore() : null
  const ownerId = auth.currentUser?.id ?? null
  const hasOwner = () => ownerId != null && auth.getConsistentAccessToken() != null && auth.currentUser?.id === ownerId
  const ydoc = shallowRef(new Y.Doc())
  const previewDoc = shallowRef<Y.Doc | null>(null)
  const session = shallowRef<DocumentCollaborationSession | null>(null)
  const provider = shallowRef<HocuspocusProvider | null>(null)
  const connectionState = ref<CollaborationConnectionState>('connecting')
  const hasSynced = ref(false)
  const authFailed = ref(false)
  const savedCounter = ref(0)
  const localCounter = ref(0)
  const serverVersion = ref(0)
  const commitSeq = ref(0)
  const pendingCounters = ref(new Map<string, number>())
  const epochChanged = ref(false)
  const collaborators = ref<Array<{ id: number; name: string; color: string }>>([])
  const draftRestored = ref(false)
  const isLocallyCached = ref(false)
  const draftCacheFailed = ref(false)
  const hasUnsavedBody = computed(() => pendingCounters.value.size > 0 || draftRestored.value)
  const saveState = computed<CollaborationSaveState>(() => {
    if (connectionState.value === 'offline' || connectionState.value === 'error') return 'offline'
    if (connectionState.value === 'connecting' || !hasSynced.value) return 'connecting'
    return pendingCounters.value.size > 0 ? 'saving' : 'saved'
  })
  let disposed = false
  let joinTimer: ReturnType<typeof setTimeout> | null = null
  let renewTimer: ReturnType<typeof setTimeout> | null = null
  let draftSaveTimer: ReturnType<typeof setTimeout> | null = null
  let sessionPromise: Promise<DocumentCollaborationSession> | null = null
  let refreshPromise: { sessionId: string; promise: Promise<DocumentCollaborationRenewal> } | null = null
  let releaseSocket: (() => void) | null = null
  let presenceDoc: Y.Doc | undefined
  let generation = 0
  const restoredSourceDraftIds = new Set<string>()

  function captureContentSnapshot(): string | undefined {
    try {
      if (contentFormat === 'HTML') return ydoc.value.getText('html').toString()
      return options.getContentSnapshot?.()
    } catch {
      return undefined
    }
  }

  function extractHtmlFromDraft(draft: DocumentLocalDraft): string | null {
    if (typeof draft.contentSnapshot === 'string') return draft.contentSnapshot
    if (!draft.ydocUpdate) return null
    const doc = new Y.Doc()
    try {
      Y.applyUpdate(doc, decodeBase64ToUint8Array(draft.ydocUpdate))
      return doc.getText('html').toString()
    } catch {
      return null
    } finally {
      doc.destroy()
    }
  }

  function readDocBodyFingerprint(doc: Y.Doc): string {
    return contentFormat === 'HTML'
      ? doc.getText('html').toString()
      : doc.getXmlFragment('document-store').toJSON()
  }

  /** 同步成功后，自动清理同 epoch 且已与当前服务端内容完全一致的冗余草稿，彻底避免孤儿草稿堆积。 */
  function pruneRedundantDrafts() {
    const current = session.value
    if (disposed || !hasOwner() || ownerId == null || current == null || !hasSynced.value || pendingCounters.value.size > 0) return
    const candidates = listDocumentDrafts(ownerId, documentId)
    if (candidates.length === 0) return
    const currentState = Y.encodeStateAsUpdate(ydoc.value)
    const currentFingerprint = readDocBodyFingerprint(ydoc.value)
    let changed = false
    for (const entry of candidates) {
      if (entry.draftId === documentDraftId) continue
      if (entry.draft.format !== contentFormat || entry.draft.titleDirty) continue
      if (!entry.draft.ydocUpdate) {
        clearDocumentDraft(ownerId, documentId, entry.draftId)
        changed = true
        continue
      }
      if (entry.draft.ydocEpoch !== current.epoch) continue
      const probe = new Y.Doc()
      try {
        Y.applyUpdate(probe, currentState)
        Y.applyUpdate(probe, decodeBase64ToUint8Array(entry.draft.ydocUpdate))
        if (readDocBodyFingerprint(probe) === currentFingerprint) {
          clearDocumentDraft(ownerId, documentId, entry.draftId)
          changed = true
        }
      } catch {
        // 忽略损坏草稿，留待用户手动删除。
      } finally {
        probe.destroy()
      }
    }
    if (changed) options.onDraftsChanged?.()
  }

  function clearRestoredSourceDrafts(serverVer: number) {
    if (!hasOwner() || ownerId == null || restoredSourceDraftIds.size === 0) return
    let changed = false
    for (const sourceId of restoredSourceDraftIds) {
      if (sourceId === documentDraftId) continue
      const source = readDocumentDraft(ownerId, documentId, sourceId)
      if (!source) continue
      if (!source.titleDirty) {
        clearDocumentDraft(ownerId, documentId, sourceId)
      } else {
        saveDocumentDraft(ownerId, sourceId, {
          ...source,
          ydocUpdate: undefined,
          ydocEpoch: undefined,
          contentSnapshot: undefined,
          serverVersion: serverVer,
          savedAt: Date.now(),
        })
      }
      changed = true
    }
    restoredSourceDraftIds.clear()
    if (changed) options.onDraftsChanged?.()
  }

  function flushLocalDraft(forceWrite = false) {
    if (!forceWrite && draftSaveTimer == null) return
    if (draftSaveTimer != null) {
      clearTimeout(draftSaveTimer)
      draftSaveTimer = null
    }
    if (disposed || !hasOwner() || ownerId == null) return
    try {
      const existing = readDocumentDraft(ownerId, documentId, documentDraftId)
      const epoch = session.value?.epoch ?? existing?.ydocEpoch
      if (!epoch) return
      const updateBase64 = encodeUint8ArrayToBase64(Y.encodeStateAsUpdate(ydoc.value))
      const contentSnapshot = captureContentSnapshot()
      const cached = saveDocumentDraft(ownerId, documentDraftId, {
        documentId,
        format: contentFormat,
        title: existing?.title,
        titleDirty: existing?.titleDirty === true,
        ydocUpdate: updateBase64,
        ydocEpoch: epoch,
        contentSnapshot,
        serverVersion: serverVersion.value,
        savedAt: Date.now(),
      })
      isLocallyCached.value = cached
      draftCacheFailed.value = !cached
    } catch {
      draftCacheFailed.value = true
    }
  }

  function cachePendingBody(): boolean {
    if (!hasUnsavedBody.value || isLocallyCached.value) return true
    flushLocalDraft(true)
    return isLocallyCached.value
  }

  function retainDraft(draft: DocumentLocalDraft): boolean {
    if (ownerId == null || !hasOwner()) return false
    try {
      if (saveDocumentDraft(ownerId, createDocumentDraftId(), draft)) {
        clearDocumentDraft(ownerId, documentId, documentDraftId)
        return true
      }
    } catch {
      // 保留原草稿，直到独立的草稿槽写入成功。
    }
    draftCacheFailed.value = true
    return false
  }

  function scheduleLocalDraftSave() {
    if (draftSaveTimer != null) clearTimeout(draftSaveTimer)
    isLocallyCached.value = false
    draftSaveTimer = setTimeout(flushLocalDraft, 400)
  }

  function trackLocalEdits(doc: Y.Doc) {
    return attachSessionCounterTracking(doc, () => session.value, () => !epochChanged.value && doc === ydoc.value, (sessionId, next) => {
      localCounter.value = next
      const pending = new Map(pendingCounters.value)
      pending.set(sessionId, next)
      pendingCounters.value = pending
      if (contentFormat === 'BLOCKNOTE' && connectionState.value !== 'connected') {
        // 房间未同步时，正文写入本地草稿后才算保留。
        flushLocalDraft(true)
      } else {
        scheduleLocalDraftSave()
      }
    })
  }
  let stopTracking = trackLocalEdits(ydoc.value)

  function replaceDoc(doc: Y.Doc) {
    const previous = ydoc.value
    stopTracking()
    ydoc.value = doc
    stopTracking = trackLocalEdits(doc)
    return previous
  }

  function setAwareness(providerValue: HocuspocusProvider, current: DocumentCollaborationSession) {
    providerValue.awareness?.setLocalStateField('user', current.user)
    const updateCollaborators = () => {
      const seen = new Map<number, { id: number; name: string; color: string }>()
      for (const state of providerValue.awareness?.getStates().values() ?? []) {
        const user = state.user as { id?: unknown; name?: unknown; color?: unknown } | undefined
        if (typeof user?.id === 'number' && typeof user.name === 'string' && typeof user.color === 'string') {
          seen.set(user.id, { id: user.id, name: user.name, color: user.color })
        }
      }
      collaborators.value = [...seen.values()]
    }
    providerValue.on('awarenessUpdate', updateCollaborators)
    updateCollaborators()
  }

  async function getSession() {
    if (sessionPromise != null) return sessionPromise
    sessionPromise = documentCollaborationApi.createSession(documentId).finally(() => { sessionPromise = null })
    return sessionPromise
  }

  async function refreshSession(sessionId: string) {
    if (refreshPromise?.sessionId === sessionId) return refreshPromise.promise
    const promise = documentCollaborationApi.refreshSession(documentId, sessionId).then((renewed) => {
      if (renewed.sessionId !== sessionId) throw new Error('Collaboration refresh changed the session identity')
      return renewed
    }).catch((cause) => {
      // 排空旧房间后，续期可能先于 WebSocket 的 epochChanged 到达。
      if (!disposed && session.value?.sessionId === sessionId && isAxiosError(cause)) {
        const status = cause.response?.status
        if (status === 401 || status === 403 || status === 404) {
          authFailed.value = true
          connectionState.value = 'error'
        } else if (status === 409) {
          epochChanged.value = true
          connectionState.value = 'offline'
        }
      }
      throw cause
    }).finally(() => {
      if (refreshPromise?.promise === promise) refreshPromise = null
    })
    refreshPromise = { sessionId, promise }
    return promise
  }

  function scheduleTokenRenewal(
    current: DocumentCollaborationSession,
    activeProvider: HocuspocusProvider,
    retryAttempt = 0,
    delayOverrideMs?: number,
  ) {
    if (renewTimer != null) clearTimeout(renewTimer)
    const untilRenewal = delayOverrideMs ?? Math.max(Date.parse(current.expiresAt) - Date.now() - 60_000, 1000)
    const isCurrent = () => !disposed && !epochChanged.value && provider.value === activeProvider &&
      session.value?.sessionId === current.sessionId && session.value.epoch === current.epoch
    renewTimer = setTimeout(async () => {
      if (!isCurrent()) return
      try {
        const renewed = await refreshSession(current.sessionId)
        if (!isCurrent()) return
        if (renewed.epoch !== current.epoch) {
          epochChanged.value = true
          connectionState.value = 'offline'
          return
        }
        session.value = { ...current, roomToken: renewed.roomToken, expiresAt: renewed.expiresAt }
        // Provider 的 token 回调读取当前会话，续期时只需在原连接上发送令牌。
        await activeProvider.sendToken()
        if (!isCurrent()) return
        scheduleTokenRenewal(session.value, activeProvider)
      } catch (cause) {
        if (!isCurrent()) return
        const status = isAxiosError(cause) ? cause.response?.status : undefined
        if (status === 401 || status === 403) {
          authFailed.value = true
          connectionState.value = 'error'
          return
        }
        if (status === 404 || status === 409) {
          epochChanged.value = true
          connectionState.value = 'offline'
          return
        }
        // 网络抖动或服务暂不可用：按指数退避持续重试，绝不放弃续期导致 15 分钟后静默死掉。
        connectionState.value = 'offline'
        const backoffMs = Math.min(5_000 * (2 ** retryAttempt), 30_000)
        scheduleTokenRenewal(session.value ?? current, activeProvider, retryAttempt + 1, backoffMs)
      }
    }, untilRenewal)
  }

  function clearJoinTimer() {
    if (joinTimer != null) clearTimeout(joinTimer)
    joinTimer = null
  }

  function destroyProvider() {
    clearJoinTimer()
    if (renewTimer != null) clearTimeout(renewTimer)
    renewTimer = null
    const previous = provider.value
    provider.value = null
    previous?.destroy()
    presenceDoc?.destroy()
    presenceDoc = undefined
    releaseSocket?.()
    releaseSocket = null
  }

  function createProvider(current: DocumentCollaborationSession) {
    if (disposed || epochChanged.value) return
    let activeProvider: HocuspocusProvider
    let epochCheckAttempt = 0
    let joinRetried = false
    let joinTimedOut = false
    const isCurrent = () => !disposed && !epochChanged.value && provider.value === activeProvider &&
      session.value?.sessionId === current.sessionId && session.value.epoch === current.epoch
    const checkRoomEpoch = () => {
      const attempt = ++epochCheckAttempt
      // 房间可能在连接前被历史版本恢复替换，核对 epoch 后沿用草稿保护流程。
      void refreshSession(current.sessionId).then((renewed) => {
        if (!isCurrent() || attempt !== epochCheckAttempt || connectionState.value === 'connected') return
        if (renewed.epoch !== current.epoch) {
          epochChanged.value = true
          connectionState.value = 'offline'
        }
      }).catch(() => {
        // 保留连接状态，等待网络恢复或用户处理。
      })
    }
    const resolveToken = async () => {
      const activeSession = session.value ?? current
      if (Date.parse(activeSession.expiresAt) > Date.now() + 60_000) return activeSession.roomToken
      const renewed = await refreshSession(activeSession.sessionId)
      if (!isCurrent()) throw new Error('Collaboration room changed during token renewal')
      if (renewed.epoch !== activeSession.epoch) {
        epochChanged.value = true
        connectionState.value = 'offline'
        return renewed.roomToken
      }
      session.value = { ...activeSession, roomToken: renewed.roomToken, expiresAt: renewed.expiresAt }
      return renewed.roomToken
    }
    const lease = acquireSharedCollaborationSocket(current.websocketUrl, current.user.id)
    releaseSocket = lease.release
    activeProvider = new HocuspocusProvider({
      websocketProvider: lease.socket,
      name: current.roomName,
      // 同一文档重开时，旧会话的鉴权或关闭消息可能滞留在共享连接上。
      sessionAwareness: true,
      document: ydoc.value,
      awareness: presenceDoc ? new Awareness(presenceDoc) : undefined,
      token: resolveToken,
      onStatus: ({ status }) => {
        if (!isCurrent()) return
        if (status !== 'connected' && !joinTimedOut) connectionState.value = 'connecting'
      },
      onSynced: () => {
        if (isCurrent()) {
          clearJoinTimer()
          joinTimedOut = false
          epochCheckAttempt += 1
          connectionState.value = 'connected'
          authFailed.value = false
          hasSynced.value = true
          pruneRedundantDrafts()
        }
      },
      onDisconnect: () => {
        if (isCurrent()) connectionState.value = 'offline'
      },
      onStateless: ({ payload }) => {
        if (!isCurrent()) return
        const event = parseEvent(payload)
        if (event == null) return
        if (event.event === 'epochChanged') {
          if (event.epoch === current.epoch) return
          epochChanged.value = true
          connectionState.value = 'offline'
          return
        }
        if (event.epoch !== current.epoch) return
        const acknowledged = event.counters[current.sessionId] ?? 0
        savedCounter.value = Math.max(savedCounter.value, acknowledged)
        pendingCounters.value = acknowledgeCounters(pendingCounters.value, event.counters)
        serverVersion.value = event.version
        commitSeq.value = event.commitSeq
        if (pendingCounters.value.size === 0) {
          if (draftSaveTimer != null) clearTimeout(draftSaveTimer)
          draftSaveTimer = null
          if (!hasOwner() || ownerId == null) return
          const draft = readDocumentDraft(ownerId, documentId, documentDraftId)
          if (draft) {
            if (!draft.titleDirty) {
              clearDocumentDraft(ownerId, documentId, documentDraftId)
              isLocallyCached.value = false
            } else {
              saveDocumentDraft(ownerId, documentDraftId, {
                ...draft,
                ydocUpdate: undefined,
                ydocEpoch: undefined,
                contentSnapshot: undefined,
                serverVersion: event.version,
                savedAt: Date.now(),
              })
            }
            draftRestored.value = false
            draftCacheFailed.value = false
          }
          clearRestoredSourceDrafts(event.version)
          pruneRedundantDrafts()
        }
      },
      onAuthenticationFailed: () => {
        if (!isCurrent()) return
        clearJoinTimer()
        connectionState.value = 'error'
        authFailed.value = true
        checkRoomEpoch()
      },
      onOpen: () => {
        if (!isCurrent() || joinTimedOut) return
        connectionState.value = 'connecting'
      },
      onClose: () => {
        if (!isCurrent()) return
        connectionState.value = 'offline'
        checkRoomEpoch()
      }
    })
    provider.value = activeProvider
    activeProvider.attach()
    setAwareness(activeProvider, current)
    scheduleTokenRenewal(current, activeProvider)
    const handleJoinTimeout = () => {
      joinTimer = null
      if (!isCurrent()) return
      if (joinRetried) {
        joinTimedOut = true
        connectionState.value = 'offline'
        return
      }
      joinRetried = true
      // 仅迁移当前房间，保留 Y.Doc、会话与编辑器的 Awareness 实例。
      try {
        activeProvider.detach()
        releaseSocket?.()
        const socket = new HocuspocusProviderWebsocket({ url: current.websocketUrl, autoConnect: false })
        releaseSocket = () => socket.destroy()
        activeProvider.onClose()
        activeProvider.setConfiguration({ websocketProvider: socket })
        activeProvider.attach()
        connectionState.value = 'connecting'
        joinTimer = setTimeout(handleJoinTimeout, ROOM_JOIN_TIMEOUT_MS)
        void socket.connect()
      } catch {
        destroyProvider()
        connectionState.value = 'offline'
      }
    }
    joinTimer = setTimeout(handleJoinTimeout, ROOM_JOIN_TIMEOUT_MS)
  }

  async function start(initialSession?: Promise<DocumentCollaborationSession>) {
    const currentGeneration = ++generation
    try {
      if (!hasOwner()) throw new Error('Collaboration account is unavailable')
      const current = await (initialSession ?? getSession())
      if (disposed || currentGeneration !== generation || !hasOwner()) return
      if (current.documentId !== documentId || current.contentFormat !== contentFormat || current.user.id !== ownerId) {
        throw new Error('Collaboration checkpoint does not match the document')
      }
      const draft = ownerId == null ? null : readDocumentDraft(ownerId, documentId, documentDraftId)
      if (draft?.ydocUpdate && draft.ydocEpoch !== current.epoch) {
        if (!retainDraft(draft)) {
          connectionState.value = 'error'
          return
        }
        options.onDraftsChanged?.()
      }

      const state = decodeState(current.stateBase64)
      // 先取得当前账号的新会话，再合并同一归属、同一 epoch 的本地编辑状态。
      if (options.tab && tabs) {
        const previous = tabs.takeEditor(documentId, options.tab.projectId, current.epoch)
        if (previous) {
          // 新连接的在线时钟从零起步。使用本次挂载的临时 Doc 承载在线状态，避免旧时钟压住新光标。
          presenceDoc = replaceDoc(previous.doc)
          previous.doc.clientID = presenceDoc.clientID
        }
        options.tab.resume(previous?.editing)
      }
      const preview = contentFormat === 'HTML' ? new Y.Doc() : null
      if (preview != null) Y.applyUpdate(preview, state)
      Y.applyUpdate(ydoc.value, state)

      // Restore local draft update if available
      if (draft?.ydocUpdate && draft.format === contentFormat && draft.ydocEpoch === current.epoch) {
        try {
          const draftBytes = decodeBase64ToUint8Array(draft.ydocUpdate)
          if (preview != null) Y.applyUpdate(preview, draftBytes)
          Y.applyUpdate(ydoc.value, draftBytes)
          // 恢复内容必须取得本会话的服务端保存确认，才能清除本地正文草稿。
          const counters = ydoc.value.getMap<number>('session-counters')
          const counter = (counters.get(current.sessionId) ?? 0) + 1
          counters.set(current.sessionId, counter)
          localCounter.value = counter
          pendingCounters.value = new Map(pendingCounters.value).set(current.sessionId, counter)
          draftRestored.value = true
          isLocallyCached.value = true
        } catch {
          /* ignore corrupted draft bytes */
        }
      }

      previewDoc.value?.destroy()
      previewDoc.value = preview
      commitSeq.value = current.commitSeq
      session.value = current
      serverVersion.value = current.version
      createProvider(current)
    } catch (cause) {
      if (currentGeneration === generation && !disposed) {
        // 只有网络错误允许读取本账号草稿；鉴权和服务端错误保留错误状态。
        const isNetworkError = isAxiosError(cause) && cause.response == null && cause.code !== 'ERR_CANCELED'
        const draft = isNetworkError && hasOwner() && ownerId != null ? readDocumentDraft(ownerId, documentId, documentDraftId) : null
        if (draft?.ydocUpdate && draft.format === contentFormat) {
          try {
            const draftBytes = decodeBase64ToUint8Array(draft.ydocUpdate)
            const preview = new Y.Doc()
            Y.applyUpdate(preview, draftBytes)
            Y.applyUpdate(ydoc.value, draftBytes)
            previewDoc.value?.destroy()
            previewDoc.value = preview
            hasSynced.value = true
            draftRestored.value = true
            isLocallyCached.value = true
          } catch {
            /* ignore */
          }
        }
        destroyProvider()
        connectionState.value = draft?.ydocUpdate ? 'offline' : 'error'
        if (isAxiosError(cause) && [401, 403, 404, 409].includes(cause.response?.status ?? 0)) {
          tabs?.forgetEditor(documentId)
          authFailed.value = true
        }
      }
    }
  }

  function retirePreview() {
    previewDoc.value?.destroy()
    previewDoc.value = null
  }

  function restoreDraft(
    draft: DocumentLocalDraft,
    restoreOptions: RestoreDraftOptions = {},
  ): 'restored' | 'epoch-mismatch' | 'busy' | 'invalid' {
    if (!hasOwner() || ownerId == null || draft.documentId !== documentId || draft.format !== contentFormat) return 'invalid'
    if (!restoreOptions.force) {
      if (pendingCounters.value.size > 0 || draftRestored.value) return 'busy'
      const currentDraft = readDocumentDraft(ownerId, documentId, documentDraftId)
      if (currentDraft?.titleDirty || currentDraft?.ydocUpdate) return 'busy'
    }
    if (!draft.ydocUpdate) return 'restored'
    const current = session.value
    const recordSource = () => {
      if (restoreOptions.sourceDraftId && restoreOptions.sourceDraftId !== documentDraftId) {
        restoredSourceDraftIds.add(restoreOptions.sourceDraftId)
      }
    }

    // 离线/未完成首次同步时，经用户确认覆盖（force）允许直接应用到本地编辑器并缓存，待连接恢复后自动推送。
    if (current == null || !hasSynced.value || epochChanged.value) {
      if (!restoreOptions.force || epochChanged.value) return 'invalid'
      try {
        const bytes = decodeBase64ToUint8Array(draft.ydocUpdate)
        const check = new Y.Doc()
        try { Y.applyUpdate(check, bytes) } finally { check.destroy() }
        if (!saveDocumentDraft(ownerId, documentDraftId, { ...draft, savedAt: Date.now() })) {
          draftCacheFailed.value = true
          return 'invalid'
        }
        Y.applyUpdate(ydoc.value, bytes)
        if (previewDoc.value) Y.applyUpdate(previewDoc.value, bytes)
        draftRestored.value = true
        isLocallyCached.value = true
        recordSource()
        return 'restored'
      } catch {
        return 'invalid'
      }
    }

    // 跨 epoch 草稿：默认返回 epoch-mismatch 以便预览确认；确认覆盖（force）时将纯内容快照写入当前新 epoch。
    if (draft.ydocEpoch !== current.epoch) {
      if (!restoreOptions.force) return 'epoch-mismatch'
      try {
        if (contentFormat === 'HTML') {
          const html = extractHtmlFromDraft(draft)
          if (html == null) return 'invalid'
          ydoc.value.transact(() => {
            const text = ydoc.value.getText('html')
            text.delete(0, text.length)
            if (html.length > 0) text.insert(0, html)
          })
        } else {
          if (!draft.contentSnapshot || !restoreOptions.applyCrossEpochContent) return 'epoch-mismatch'
          if (!restoreOptions.applyCrossEpochContent(draft.contentSnapshot)) return 'invalid'
        }
        const counters = ydoc.value.getMap<number>('session-counters')
        const counter = (counters.get(current.sessionId) ?? 0) + 1
        counters.set(current.sessionId, counter)
        localCounter.value = counter
        pendingCounters.value = new Map(pendingCounters.value).set(current.sessionId, counter)
        const nextUpdateBase64 = encodeUint8ArrayToBase64(Y.encodeStateAsUpdate(ydoc.value))
        const existing = readDocumentDraft(ownerId, documentId, documentDraftId)
        if (!saveDocumentDraft(ownerId, documentDraftId, {
          documentId,
          format: contentFormat,
          title: draft.titleDirty ? draft.title : existing?.title,
          titleDirty: draft.titleDirty || existing?.titleDirty === true,
          ydocUpdate: nextUpdateBase64,
          ydocEpoch: current.epoch,
          contentSnapshot: captureContentSnapshot(),
          serverVersion: serverVersion.value,
          savedAt: Date.now(),
        })) {
          draftCacheFailed.value = true
          return 'invalid'
        }
        draftRestored.value = true
        isLocallyCached.value = true
        recordSource()
        return 'restored'
      } catch {
        return 'invalid'
      }
    }

    try {
      const bytes = decodeBase64ToUint8Array(draft.ydocUpdate)
      const check = new Y.Doc()
      try { Y.applyUpdate(check, bytes) } finally { check.destroy() }
      if (!saveDocumentDraft(ownerId, documentDraftId, { ...draft, savedAt: Date.now() })) {
        draftCacheFailed.value = true
        return 'invalid'
      }
      Y.applyUpdate(ydoc.value, bytes)
      const counters = ydoc.value.getMap<number>('session-counters')
      const counter = (counters.get(current.sessionId) ?? 0) + 1
      counters.set(current.sessionId, counter)
      localCounter.value = counter
      pendingCounters.value = new Map(pendingCounters.value).set(current.sessionId, counter)
      draftRestored.value = true
      isLocallyCached.value = true
      recordSource()
      return 'restored'
    } catch {
      return 'invalid'
    }
  }

  async function restartForEpoch() {
    if (disposed) return
    if (!cachePendingBody()) return
    if (hasOwner() && ownerId != null) {
      const draft = readDocumentDraft(ownerId, documentId, documentDraftId)
      // 留存旧版本草稿，避免新版本的编辑覆盖尚未同步的正文。
      if (draft?.ydocUpdate && !retainDraft(draft)) return
    }
    generation += 1
    destroyProvider()
    retirePreview()
    replaceDoc(new Y.Doc()).destroy()
    session.value = null
    localCounter.value = 0
    savedCounter.value = 0
    pendingCounters.value = new Map()
    draftRestored.value = false
    isLocallyCached.value = false
    hasSynced.value = false
    authFailed.value = false
    epochChanged.value = false
    connectionState.value = 'connecting'
    await start()
  }

  /** 主动重建协作会话与底层 WebSocket 传输，保留本地未同步修改并在重连后自动合并推送。 */
  async function reconnect(reconnectOptions: { resetTransport?: boolean } = {}) {
    if (disposed || !hasOwner()) return
    if (!cachePendingBody()) return
    const previousSession = session.value
    generation += 1
    destroyProvider()
    if (reconnectOptions.resetTransport !== false && previousSession != null) {
      resetSharedCollaborationSocket(previousSession.websocketUrl, previousSession.user.id)
    }
    retirePreview()
    replaceDoc(new Y.Doc()).destroy()
    session.value = null
    localCounter.value = 0
    savedCounter.value = 0
    pendingCounters.value = new Map()
    draftRestored.value = false
    hasSynced.value = false
    authFailed.value = false
    epochChanged.value = false
    connectionState.value = 'connecting'
    await start()
  }

  function handleResumeCheck() {
    if (disposed || !hasOwner()) return
    const current = session.value
    if (connectionState.value === 'error' || authFailed.value || (current == null && connectionState.value === 'offline')) {
      void reconnect({ resetTransport: true })
      return
    }
    if (current != null && provider.value != null) {
      const remainingMs = Date.parse(current.expiresAt) - Date.now()
      if (remainingMs < 120_000 || connectionState.value === 'offline') {
        void refreshSession(current.sessionId).then(async (renewed) => {
          if (disposed || session.value?.sessionId !== current.sessionId) return
          if (renewed.epoch !== current.epoch) {
            epochChanged.value = true
            connectionState.value = 'offline'
            return
          }
          session.value = { ...current, roomToken: renewed.roomToken, expiresAt: renewed.expiresAt }
          await provider.value?.sendToken()
        }).catch(() => {
          // 交由既有指数退避续期定时器或手动重连兜底。
        })
      }
    }
  }

  function handleVisibilityChange() {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      handleResumeCheck()
    }
  }

  function handleBeforeUnload(event: BeforeUnloadEvent) {
    if (cachePendingBody()) return
    event.preventDefault()
    event.returnValue = ' '
  }

  function discardDraft() {
    if (draftSaveTimer != null) clearTimeout(draftSaveTimer)
    draftSaveTimer = null
    if (hasOwner() && ownerId != null) clearDocumentDraft(ownerId, documentId, documentDraftId)
    restoredSourceDraftIds.clear()
    pendingCounters.value = new Map()
    draftRestored.value = false
    isLocallyCached.value = false
    draftCacheFailed.value = false
    void restartForEpoch()
  }

  function dispose() {
    if (disposed) return
    flushLocalDraft()
    disposed = true
    generation += 1
    if (draftSaveTimer != null) clearTimeout(draftSaveTimer)
    draftSaveTimer = null
    destroyProvider()
    retirePreview()
    stopTracking()
    const current = session.value
    if (options.tab && tabs && current && !authFailed.value && !epochChanged.value && hasOwner() &&
        tabs.suspendEditor(documentId, {
          projectId: options.tab.projectId, epoch: current.epoch, doc: ydoc.value, editing: options.tab.capture(),
        })) return
    ydoc.value.destroy()
  }

  window.addEventListener('beforeunload', handleBeforeUnload)
  window.addEventListener('online', handleResumeCheck)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', handleVisibilityChange)

  watch(() => auth.currentUser?.id, () => {
    if (!hasOwner()) {
      dispose()
      hasSynced.value = false
      authFailed.value = true
      connectionState.value = 'error'
    }
  }, { flush: 'sync' })

  onBeforeUnmount(() => {
    window.removeEventListener('beforeunload', handleBeforeUnload)
    window.removeEventListener('online', handleResumeCheck)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', handleVisibilityChange)
    dispose()
  })
  return {
    ydoc: shallowReadonly(ydoc),
    previewDoc: shallowReadonly(previewDoc),
    session: readonly(session),
    provider: shallowReadonly(provider),
    connectionState: readonly(connectionState),
    hasSynced: readonly(hasSynced),
    authFailed: readonly(authFailed),
    saveState,
    serverVersion: readonly(serverVersion),
    commitSeq: readonly(commitSeq),
    epochChanged: readonly(epochChanged),
    collaborators: readonly(collaborators),
    draftRestored: readonly(draftRestored),
    isLocallyCached: readonly(isLocallyCached),
    draftCacheFailed: readonly(draftCacheFailed),
    hasUnsavedBody,
    cachePendingBody,
    restoreDraft,
    discardDraft,
    start,
    reconnect,
    retirePreview,
    restartForEpoch,
    dispose
  }
}
