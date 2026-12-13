import { createApp, defineComponent, h, watch, type App } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { YSyncConfig } from 'y-codemirror.next'
import { ySyncPluginKey } from 'y-prosemirror'
import { createPinia } from 'pinia'
import { useDocumentTabsStore } from '../store/documentTabsStore'
import { useProjectStore } from '../store/projectStore'
import { attachSessionCounterTracking, acknowledgeCounters, useDocumentCollaboration } from './useDocumentCollaboration'

const { mockProviders, MockProvider, retrySockets, MockSocket } = vi.hoisted(() => {
  const mockProviders: MockProvider[] = []
  const retrySockets: MockSocket[] = []
  class MockSocket {
    connect = vi.fn()
    destroy = vi.fn()
    constructor(public config: { url: string; autoConnect: boolean }) { retrySockets.push(this) }
  }
  class MockProvider {
    awareness = { setLocalStateField: vi.fn(), getStates: () => new Map() }
    on = vi.fn()
    destroy = vi.fn()
    attach = vi.fn()
    detach = vi.fn()
    onClose = vi.fn()
    sendToken = vi.fn().mockResolvedValue(undefined)
    setConfiguration = vi.fn((configuration: Record<string, any>) => { this.config = { ...this.config, ...configuration } })
    config: Record<string, any>

    constructor(config: Record<string, any>) {
      this.config = config
      mockProviders.push(this)
    }
  }
  return { mockProviders, MockProvider, retrySockets, MockSocket }
})

const resetSharedSocketMock = vi.hoisted(() => vi.fn())
vi.mock('@hocuspocus/provider', () => ({
  HocuspocusProvider: MockProvider,
  HocuspocusProviderWebsocket: MockSocket,
}))
vi.mock('./sharedCollaborationSocket', () => ({
  acquireSharedCollaborationSocket: vi.fn(() => ({ socket: {}, release: vi.fn() })),
  resetSharedCollaborationSocket: resetSharedSocketMock,
}))
vi.mock('../services/api/documentCollaboration', () => ({
  documentCollaborationApi: { createSession: vi.fn(), refreshSession: vi.fn() },
}))
vi.mock('../store/authStore', async () => {
  const { reactive } = await import('vue')
  const auth = reactive({ currentUser: { id: 7, username: 'Ada' } as { id: number; username: string } | null })
  return { useAuthStore: () => ({ ...auth, get currentUser() { return auth.currentUser }, set currentUser(value) { auth.currentUser = value }, getConsistentAccessToken: () => auth.currentUser ? 'token' : null }) }
})

import { documentCollaborationApi } from '../services/api/documentCollaboration'
import { useAuthStore } from '../store/authStore'
import { decodeBase64ToUint8Array, documentDraftId, listDocumentDrafts } from '../utils/documentDraftStorage'
const draftKey = "linear-lite.doc-draft.v3:7:19:" + documentDraftId

const makeSession = (epoch: string) => ({
  documentId: 19,
  epoch,
  roomName: `doc:19:epoch:${epoch}`,
  websocketUrl: 'ws://collab.test/collaboration',
  roomToken: `token-${epoch}`,
  user: { id: 7, name: 'Ada', color: '#123456' },
  sessionId: `session-${epoch}`,
  expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  version: Number(epoch),
  commitSeq: Number(epoch),
  contentFormat: 'BLOCKNOTE' as const,
  stateBase64: btoa(String.fromCharCode(...Y.encodeStateAsUpdate(new Y.Doc()))),
})

let app: App | null = null
let state: ReturnType<typeof useDocumentCollaboration> | null = null

beforeEach(() => {
  vi.clearAllMocks()
  useAuthStore().currentUser = { id: 7, username: 'Ada' }
  mockProviders.splice(0)
  retrySockets.splice(0)
  app = null
  state = null
})

afterEach(() => {
  app?.unmount()
  app = null
  vi.useRealTimers()
})

describe('document collaboration transaction tracking', () => {
  it('does not mark a selection-only editor transaction as an edit', () => {
    const doc = new Y.Doc()
    const tracked: Array<[string, number]> = []
    const updates: Uint8Array[] = []
    doc.on('update', update => updates.push(update))
    const detach = attachSessionCounterTracking(doc, () => ({ sessionId: 'session-1' }), () => true,
      (id, count) => tracked.push([id, count]))

    doc.transact(() => {}, ySyncPluginKey)

    expect(tracked).toEqual([])
    expect(updates).toHaveLength(0)
    expect(doc.getMap('session-counters').size).toBe(0)
    detach()
    doc.destroy()
  })

  it('tracks local body changes without counting setup changes', () => {
    const doc = new Y.Doc()
    let session: { sessionId: string } | null = null
    const tracked: Array<[string, number]> = []
    const updates: Uint8Array[] = []
    doc.on('update', update => updates.push(update))
    const detach = attachSessionCounterTracking(doc, () => session, () => true, (id, count) => tracked.push([id, count]))

    const fragment = doc.getXmlFragment('document-store')
    doc.transact(() => fragment.insert(0, [new Y.XmlElement('paragraph')]), ySyncPluginKey)
    expect(updates).toHaveLength(1)
    expect(doc.getMap('session-counters').size).toBe(0)

    session = { sessionId: 'session-1' }
    doc.transact(() => (fragment.get(0) as Y.XmlElement).setAttribute('id', 'edited'), ySyncPluginKey)
    const syncOrigin = new YSyncConfig(doc.getText('html'), {} as any)
    doc.transact(() => doc.getText('html').insert(0, '<p>HTML</p>'), syncOrigin)

    expect(updates).toHaveLength(5)
    expect((fragment.get(0) as Y.XmlElement).getAttribute('id')).toBe('edited')
    expect(doc.getText('html').toString()).toBe('<p>HTML</p>')
    expect(doc.getMap<number>('session-counters').get('session-1')).toBe(2)
    expect(tracked).toEqual([['session-1', 1], ['session-1', 2]])
    detach()
    doc.destroy()
  })

  it('clears pending edits only through the saved counters acknowledgement', () => {
    const pending = new Map([['session-a', 3], ['session-b', 4]])
    expect(acknowledgeCounters(pending, { 'session-a': 2, 'session-b': 4 })).toEqual(new Map([['session-a', 3]]))
    expect(pending).toEqual(new Map([['session-a', 3], ['session-b', 4]]))
  })
})

describe('document collaboration epoch lifecycle', () => {
  it('detaches the old provider and counter listener, and resumes only after fresh authorization', async () => {
    localStorage.clear()
    const pinia = createPinia()
    const projects = useProjectStore(pinia)
    projects.projects = [{ id: 1, name: 'Project', identifier: 'P', kind: 'STANDARD', creatorId: 7, createdAt: '' }]
    projects.loaded = true
    const tabs = useDocumentTabsStore(pinia)
    tabs.openTab({ id: 19, projectId: 1, title: 'Draft', contentFormat: 'BLOCKNOTE' })
    const tab = { projectId: 1, capture: vi.fn(), resume: vi.fn() }
    const mount = () => {
      app = createApp(defineComponent({ setup() {
        state = useDocumentCollaboration(19, 'BLOCKNOTE', { tab })
        return () => h('div')
      } })).use(pinia)
      app.mount(document.createElement('div'))
      return state!
    }
    const first = mount()
    await first.start(Promise.resolve(makeSession('1')))
    const original = first.ydoc.value
    const observer = new Awareness(new Y.Doc())
    const announce = (source: Awareness) =>
      applyAwarenessUpdate(observer, encodeAwarenessUpdate(source, [source.clientID]), null)
    const firstPresence = new Awareness(original)
    firstPresence.setLocalState({ name: 'Ada' })
    announce(firstPresence)
    firstPresence.setLocalState(null)
    announce(firstPresence)
    firstPresence.destroy()
    app!.unmount()
    expect(mockProviders[0]!.destroy).toHaveBeenCalledOnce()
    expect(original.isDestroyed).toBe(false)
    const second = mount()
    expect(second.ydoc.value).not.toBe(original)
    await second.start(Promise.resolve({ ...makeSession('1'), sessionId: 'new-session' }))
    expect(second.ydoc.value).toBe(original)
    expect(mockProviders[1]!.config.document).toBe(original)
    const resumed = mockProviders[1]!.config.awareness as Awareness
    expect(resumed.clientID).toBe(original.clientID)
    resumed.setLocalState({ name: 'Ada' })
    announce(resumed)
    expect(observer.getStates().get(resumed.clientID)).toEqual({ name: 'Ada' })
    observer.doc.destroy()
    original.transact(() => original.getXmlFragment('document-store').insert(0, [new Y.XmlElement('paragraph')]), ySyncPluginKey)
    expect([...original.getMap('session-counters')]).toEqual([['new-session', 1]])
    app!.unmount()
    expect(resumed.doc.isDestroyed).toBe(true)
    const denied = mount()
    await denied.start(Promise.reject({ isAxiosError: true, response: { status: 403 } }))
    expect(original.isDestroyed).toBe(true)
    expect(denied.authFailed.value).toBe(true)
    expect(mockProviders).toHaveLength(2)
    expect(localStorage.getItem(draftKey)).not.toBeNull()
  })

  it('retries a silent first room join on a fresh transport without recreating the session or draft', async () => {
    localStorage.clear()
    vi.useFakeTimers()
    const initial = makeSession('1')
    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'BLOCKNOTE'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    await state!.start(Promise.resolve(initial))

    const firstProvider = mockProviders[0]!
    firstProvider.config.onOpen()
    const body = state!.ydoc.value
    body.transact(() => body.getXmlFragment('document-store').insert(0, [new Y.XmlElement('paragraph')]), ySyncPluginKey)

    await vi.advanceTimersByTimeAsync(8_000)

    expect(firstProvider.detach).toHaveBeenCalledOnce()
    expect(firstProvider.attach).toHaveBeenCalledTimes(2)
    expect(mockProviders).toHaveLength(1)
    expect(retrySockets).toHaveLength(1)
    expect(retrySockets[0]!.config.url).toBe(initial.websocketUrl)
    expect(firstProvider.config.websocketProvider).toBe(retrySockets[0])
    expect(retrySockets[0]!.connect).toHaveBeenCalledOnce()
    expect(firstProvider.config.document).toBe(body)
    expect(state!.session.value?.sessionId).toBe(initial.sessionId)
    expect(documentCollaborationApi.createSession).not.toHaveBeenCalled()
    expect(body.getMap<number>('session-counters').get(initial.sessionId)).toBe(1)

    firstProvider.config.onSynced()
    await vi.advanceTimersByTimeAsync(8_000)
    expect(state!.saveState.value).toBe('saving')
    expect(retrySockets).toHaveLength(1)
    firstProvider.config.onStateless({ payload: JSON.stringify({
      event: 'saved', epoch: initial.epoch, counters: { [initial.sessionId]: 1 }, version: 2, commitSeq: 2,
    }) })
    expect(state!.saveState.value).toBe('saved')
    expect(localStorage.getItem(draftKey)).toBeNull()
    app.unmount()
    app = null
    expect(retrySockets[0]!.destroy).toHaveBeenCalledOnce()
  })

  it('shows the reconnect state after the replacement room join also stalls', async () => {
    vi.useFakeTimers()
    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'BLOCKNOTE'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    await state!.start(Promise.resolve(makeSession('1')))

    await vi.advanceTimersByTimeAsync(16_000)

    expect(state!.connectionState.value).toBe('offline')
    expect(retrySockets).toHaveLength(1)
    mockProviders[0]!.config.onOpen()
    expect(state!.connectionState.value).toBe('offline')
    mockProviders[0]!.config.onSynced()
    expect(state!.connectionState.value).toBe('connected')
  })

  it('shows an isolated HTML checkpoint before live room sync', async () => {
    const checkpoint = new Y.Doc()
    checkpoint.getText('html').insert(0, '<p>preview</p>')
    const initial = {
      ...makeSession('1'),
      contentFormat: 'HTML' as const,
      stateBase64: btoa(String.fromCharCode(...Y.encodeStateAsUpdate(checkpoint))),
    }
    checkpoint.destroy()
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'HTML')
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start(Promise.resolve(initial))

    const preview = state!.previewDoc.value!
    expect(preview).not.toBe(state!.ydoc.value)
    expect(preview.getText('html').toString()).toBe('<p>preview</p>')
    expect(state!.ydoc.value.getText('html').toString()).toBe('<p>preview</p>')
    expect(state!.hasSynced.value).toBe(false)
    expect(documentCollaborationApi.createSession).not.toHaveBeenCalled()
    expect(mockProviders[0]?.attach).toHaveBeenCalledOnce()

    preview.getText('html').insert(0, 'isolated ')
    expect(state!.ydoc.value.getText('html').toString()).toBe('<p>preview</p>')
    mockProviders[0]!.config.onSynced()
    state!.retirePreview()
    expect(preview.isDestroyed).toBe(true)
    expect(state!.hasSynced.value).toBe(true)
    mockProviders[0]!.config.onDisconnect()
    expect(state!.hasSynced.value).toBe(true)
    mockProviders[0]!.config.onAuthenticationFailed()
    expect(state!.authFailed.value).toBe(true)
  })

  it('caches pre-sync BlockNote edits and keeps the same document until the server acknowledges them', async () => {
    localStorage.clear()
    const initial = makeSession('1')
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'BLOCKNOTE')
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start(Promise.resolve(initial))

    const body = state!.ydoc.value
    const provider = mockProviders[0]!
    const block = new Y.XmlElement('paragraph')
    block.setAttribute('id', 'pre-sync-edit')
    body.transact(() => body.getXmlFragment('document-store').insert(0, [block]), ySyncPluginKey)

    expect(documentCollaborationApi.createSession).not.toHaveBeenCalled()
    expect(state!.hasSynced.value).toBe(false)
    expect(provider.config.document).toBe(body)
    expect(state!.isLocallyCached.value).toBe(true)
    const cached = JSON.parse(localStorage.getItem(draftKey)!)
    expect(cached.ydocEpoch).toBe(initial.epoch)
    const recovered = new Y.Doc()
    Y.applyUpdate(recovered, decodeBase64ToUint8Array(cached.ydocUpdate))
    expect((recovered.getXmlFragment('document-store').get(0) as Y.XmlElement).getAttribute('id')).toBe('pre-sync-edit')
    recovered.destroy()

    provider.config.onSynced()
    expect(state!.ydoc.value).toBe(body)
    expect(state!.saveState.value).toBe('saving')
    const acknowledge = (counters: Record<string, number>) => provider.config.onStateless({
      payload: JSON.stringify({ event: 'saved', epoch: initial.epoch, counters, version: 2, commitSeq: 2 }),
    })
    acknowledge({})
    expect(localStorage.getItem(draftKey)).not.toBeNull()
    acknowledge({ [initial.sessionId]: 1 })
    expect(state!.saveState.value).toBe('saved')
    expect(localStorage.getItem(draftKey)).toBeNull()
  })

  it('keeps pending input in memory and warns before closing when local storage rejects it', async () => {
    localStorage.clear()
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'BLOCKNOTE')
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start(Promise.resolve(makeSession('1')))
    const body = state!.ydoc.value
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Draft storage full', 'QuotaExceededError')
    })
    try {
      body.transact(() => body.getXmlFragment('document-store').insert(0, [new Y.XmlElement('paragraph')]), ySyncPluginKey)
      expect(state!.draftCacheFailed.value).toBe(true)
      expect(state!.cachePendingBody()).toBe(false)
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      await state!.reconnect()
      expect(state!.ydoc.value).toBe(body)
      expect(body.getXmlFragment('document-store').length).toBe(1)
    } finally {
      setItem.mockRestore()
    }
    expect(state!.cachePendingBody()).toBe(true)
    expect(localStorage.getItem(draftKey)).not.toBeNull()
  })

  it('retains a draft from a previous epoch when the document is reopened', async () => {
    localStorage.clear()
    const draftDoc = new Y.Doc()
    draftDoc.getXmlFragment('document-store').insert(0, [new Y.XmlElement('paragraph')])
    const draft = {
      documentId: 19, format: 'BLOCKNOTE', titleDirty: false, ydocEpoch: '1',
      ydocUpdate: btoa(String.fromCharCode(...Y.encodeStateAsUpdate(draftDoc))),
      serverVersion: 1, savedAt: Date.now(),
    }
    draftDoc.destroy()
    localStorage.setItem(draftKey, JSON.stringify(draft))
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'BLOCKNOTE')
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start(Promise.resolve(makeSession('2')))

    expect(state!.ydoc.value.getXmlFragment('document-store').length).toBe(0)
    expect(localStorage.getItem(draftKey)).toBeNull()
    expect(listDocumentDrafts(7, 19).map(entry => entry.draft)).toEqual([draft])
  })

  it('discards the old Y.Doc and requests a new session after epochChanged', async () => {
    vi.mocked(documentCollaborationApi.createSession)
      .mockResolvedValueOnce(makeSession('1'))
      .mockResolvedValueOnce(makeSession('2'))
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'BLOCKNOTE')
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start()

    const oldDoc = state!.ydoc.value
    const oldProvider = mockProviders[0]!
    oldProvider.config.onStateless({ payload: JSON.stringify({ event: 'epochChanged', epoch: '2' }) })
    expect(state!.epochChanged.value).toBe(true)

    await state!.restartForEpoch()

    expect(oldProvider.destroy).toHaveBeenCalledOnce()
    expect(oldDoc.isDestroyed).toBe(true)
    expect(state!.ydoc.value).not.toBe(oldDoc)
    expect(documentCollaborationApi.createSession).toHaveBeenCalledTimes(2)
    expect(mockProviders).toHaveLength(2)
    expect(mockProviders[1]?.config.name).toBe('doc:19:epoch:2')
    expect(state!.epochChanged.value).toBe(false)
  })

  it.each(['onAuthenticationFailed', 'onClose'])('recovers from an obsolete room %s and retains its unsaved draft', async (event) => {
    localStorage.clear()
    const first = makeSession('1')
    const second = makeSession('2')
    vi.mocked(documentCollaborationApi.createSession).mockReset()
      .mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    vi.mocked(documentCollaborationApi.refreshSession).mockReset().mockResolvedValue({
      sessionId: first.sessionId, epoch: second.epoch, roomToken: second.roomToken, expiresAt: second.expiresAt,
    })
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'BLOCKNOTE')
        watch(state.epochChanged, changed => { if (changed) void state!.restartForEpoch() })
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start()
    const oldProvider = mockProviders[0]!
    oldProvider.config.onSynced()
    state!.ydoc.value.transact(() => {
      const paragraph = new Y.XmlElement('paragraph')
      paragraph.setAttribute('id', 'unsaved-old-room')
      state!.ydoc.value.getXmlFragment('document-store').insert(0, [paragraph])
    }, ySyncPluginKey)
    oldProvider.config[event]()
    oldProvider.config[event]()

    await vi.waitFor(() => expect(mockProviders).toHaveLength(2))
    expect(documentCollaborationApi.refreshSession).toHaveBeenCalledTimes(1)
    expect(state!.session.value?.epoch).toBe('2')
    expect(state!.ydoc.value.getXmlFragment('document-store').length).toBe(0)
    const storedKeys = Object.keys(localStorage).filter(key => key.startsWith('linear-lite.doc-draft.v3:7:19:'))
    expect(storedKeys).toHaveLength(1)
    const savedDraft = JSON.parse(localStorage.getItem(storedKeys[0]!)!)
    expect(savedDraft.ydocEpoch).toBe('1')
    const savedDoc = new Y.Doc()
    Y.applyUpdate(savedDoc, Uint8Array.from(atob(savedDraft.ydocUpdate), char => char.charCodeAt(0)))
    expect((savedDoc.getXmlFragment('document-store').get(0) as Y.XmlElement).getAttribute('id')).toBe('unsaved-old-room')
    savedDoc.destroy()
    mockProviders[1]!.config.onSynced()
    expect(state!.connectionState.value).toBe('connected')
    expect(state!.restoreDraft(savedDraft)).toBe('epoch-mismatch')
  })

  it.each(['onAuthenticationFailed', 'onClose'])('keeps the current room on %s when its epoch is unchanged', async (event) => {
    const first = makeSession('1')
    vi.mocked(documentCollaborationApi.createSession).mockReset().mockResolvedValue(first)
    vi.mocked(documentCollaborationApi.refreshSession).mockReset().mockResolvedValue({
      sessionId: first.sessionId, epoch: first.epoch, roomToken: first.roomToken, expiresAt: first.expiresAt,
    })
    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'BLOCKNOTE'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    await state!.start()
    mockProviders[0]!.config[event]()
    await vi.waitFor(() => expect(documentCollaborationApi.refreshSession).toHaveBeenCalledOnce())
    await Promise.resolve()
    expect(state!.authFailed.value).toBe(event === 'onAuthenticationFailed')
    expect(state!.epochChanged.value).toBe(false)
    expect(mockProviders).toHaveLength(1)
  })

  it.each(['onAuthenticationFailed', 'onClose'])('ignores a stale %s check after the room syncs', async (event) => {
    const first = makeSession('1')
    vi.mocked(documentCollaborationApi.createSession).mockReset().mockResolvedValue(first)
    let resolve!: (value: { sessionId: string; epoch: string; roomToken: string; expiresAt: string }) => void
    vi.mocked(documentCollaborationApi.refreshSession).mockReset().mockReturnValue(new Promise(done => { resolve = done }))
    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'BLOCKNOTE'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    await state!.start()
    mockProviders[0]!.config[event]()
    mockProviders[0]!.config.onSynced()
    resolve({ sessionId: first.sessionId, epoch: '2', roomToken: 'stale', expiresAt: first.expiresAt })
    await vi.waitFor(() => expect(state!.connectionState.value).toBe('connected'))
    await Promise.resolve()
    expect(state!.epochChanged.value).toBe(false)
    expect(state!.authFailed.value).toBe(false)
    expect(mockProviders).toHaveLength(1)
  })

  it('shows saved state only after a session counter acknowledgement', async () => {
    vi.mocked(documentCollaborationApi.createSession).mockResolvedValue(makeSession('1'))
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'BLOCKNOTE')
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start()
    const provider = mockProviders[0]!
    provider.config.onSynced()
    state!.ydoc.value.transact(() => state!.ydoc.value.getXmlFragment('document-store')
      .insert(0, [new Y.XmlElement('paragraph')]), ySyncPluginKey)

    expect(state!.saveState.value).toBe('saving')
    provider.config.onStateless({ payload: JSON.stringify({
      event: 'saved', epoch: '1', counters: { 'session-1': 1 }, version: 5, commitSeq: 9,
    }) })
    expect(state!.saveState.value).toBe('saved')
    expect(state!.serverVersion.value).toBe(5)
    expect(state!.commitSeq.value).toBe(9)
  })
})

describe('document collaboration session renewal', () => {
  it('refreshes the same session identity and sends the renewed token to the provider', async () => {
    vi.useFakeTimers()
    const initial = { ...makeSession('1'), expiresAt: new Date(Date.now() + 61_000).toISOString() }
    const renewed = { sessionId: initial.sessionId, epoch: initial.epoch, roomToken: 'renewed-token',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString() }
    vi.mocked(documentCollaborationApi.createSession).mockResolvedValue(initial)
    vi.mocked(documentCollaborationApi.refreshSession).mockResolvedValue(renewed)
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'BLOCKNOTE')
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start()

    const provider = mockProviders[0]!
    await vi.advanceTimersByTimeAsync(1_000)

    expect(documentCollaborationApi.refreshSession).toHaveBeenCalledWith(19, initial.sessionId)
    expect(renewed.sessionId).toBe(initial.sessionId)
    expect(provider.setConfiguration).not.toHaveBeenCalled()
    expect(provider.sendToken).toHaveBeenCalledOnce()
    await expect(provider.config.token()).resolves.toBe(renewed.roomToken)
    expect(mockProviders).toHaveLength(1)
  })

  it('ignores a renewal response from the previous room after an epoch restart', async () => {
    vi.useFakeTimers()
    const first = { ...makeSession('1'), expiresAt: new Date(Date.now() + 61_000).toISOString() }
    const second = makeSession('2')
    vi.mocked(documentCollaborationApi.createSession)
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second)
    let resolveRenewal!: (value: { sessionId: string; epoch: string; roomToken: string; expiresAt: string }) => void
    vi.mocked(documentCollaborationApi.refreshSession).mockImplementationOnce(() => new Promise((resolve) => {
      resolveRenewal = resolve
    }))
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'BLOCKNOTE')
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start()

    await vi.advanceTimersByTimeAsync(1_000)
    expect(documentCollaborationApi.refreshSession).toHaveBeenCalledWith(19, first.sessionId)
    mockProviders[0]!.config.onStateless({ payload: JSON.stringify({ event: 'epochChanged', epoch: '2' }) })
    await state!.restartForEpoch()

    resolveRenewal({ sessionId: first.sessionId, epoch: first.epoch, roomToken: 'stale-token', expiresAt: first.expiresAt })
    await Promise.resolve()
    await Promise.resolve()

    expect(state!.session.value?.sessionId).toBe(second.sessionId)
    expect(state!.session.value?.roomToken).toBe(second.roomToken)
    expect(mockProviders[0]!.sendToken).not.toHaveBeenCalled()
    expect(mockProviders[1]!.sendToken).not.toHaveBeenCalled()
    mockProviders[1]!.config.onSynced()
    expect(vi.getTimerCount()).toBe(1)
  })

  it('restores local draft updates when starting a session', async () => {
    localStorage.clear()
    const draftDoc = new Y.Doc()
    const frag = draftDoc.getXmlFragment('document-store')
    draftDoc.transact(() => {
      const el = new Y.XmlElement('paragraph')
      el.setAttribute('id', 'local-draft-block')
      frag.insert(0, [el])
    })
    const update = Y.encodeStateAsUpdate(draftDoc)
    const updateBase64 = btoa(String.fromCharCode(...update))

    localStorage.setItem(
      draftKey,
      JSON.stringify({
        documentId: 19,
        format: 'BLOCKNOTE',
        title: 'Draft',
        ydocUpdate: updateBase64,
        ydocEpoch: "1",
        serverVersion: 1,
        savedAt: Date.now(),
        titleDirty: true,
      })
    )

    vi.mocked(documentCollaborationApi.createSession).mockResolvedValue(makeSession('1'))
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'BLOCKNOTE')
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start()

    expect(state!.draftRestored.value).toBe(true)
    expect(state!.isLocallyCached.value).toBe(true)
    const stored = state!.ydoc.value.getXmlFragment('document-store')
    expect(stored.length).toBeGreaterThan(0)
    expect((stored.get(0) as Y.XmlElement).getAttribute('id')).toBe('local-draft-block')
    const provider = mockProviders[0]!
    provider.config.onStateless({ payload: JSON.stringify({ event: 'saved', epoch: '1', counters: {}, version: 2, commitSeq: 2 }) })
    expect(localStorage.getItem(draftKey)).not.toBeNull()
    provider.config.onStateless({ payload: JSON.stringify({ event: 'saved', epoch: '1', counters: { 'session-1': 1 }, version: 3, commitSeq: 3 }) })
    expect(JSON.parse(localStorage.getItem(draftKey)!).ydocUpdate).toBeUndefined()
  })

  it('falls back to local draft when collaboration session fetch fails offline', async () => {
    localStorage.clear()
    const draftDoc = new Y.Doc()
    const frag = draftDoc.getXmlFragment('document-store')
    draftDoc.transact(() => {
      const el = new Y.XmlElement('paragraph')
      el.setAttribute('id', 'offline-only-block')
      frag.insert(0, [el])
    })
    const update = Y.encodeStateAsUpdate(draftDoc)
    const updateBase64 = btoa(String.fromCharCode(...update))

    localStorage.setItem(
      draftKey,
      JSON.stringify({
        documentId: 19,
        format: 'BLOCKNOTE',
        title: 'Draft',
        ydocUpdate: updateBase64,
        ydocEpoch: "1",
        serverVersion: 1,
        savedAt: Date.now(),
        titleDirty: true,
      })
    )

    vi.mocked(documentCollaborationApi.createSession).mockRejectedValue({ isAxiosError: true, code: 'ERR_NETWORK' })
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'BLOCKNOTE')
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start()

    expect(state!.draftRestored.value).toBe(true)
    expect(state!.connectionState.value).toBe('offline')
    expect(state!.hasSynced.value).toBe(true)
    const stored = state!.ydoc.value.getXmlFragment('document-store')
    expect(stored.length).toBeGreaterThan(0)
    expect((stored.get(0) as Y.XmlElement).getAttribute('id')).toBe('offline-only-block')
  })

  it('does not restore the draft when collaboration access is denied', async () => {
    localStorage.clear()
    const doc = new Y.Doc()
    doc.getText('html').insert(0, 'private draft')
    const update = btoa(String.fromCharCode(...Y.encodeStateAsUpdate(doc)))
    localStorage.setItem(draftKey, JSON.stringify({
      documentId: 19, format: 'BLOCKNOTE', title: 'Private', ydocUpdate: update, ydocEpoch: '1',
      serverVersion: 1, savedAt: Date.now(), titleDirty: true
    }))
    vi.mocked(documentCollaborationApi.createSession).mockRejectedValue({ isAxiosError: true, response: { status: 403 } })
    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'BLOCKNOTE'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    await state!.start()
    expect(state!.draftRestored.value).toBe(false)
    expect(state!.previewDoc.value).toBeNull()
    expect(state!.authFailed.value).toBe(true)
  })

  it('persists a pending body update before the page unloads', async () => {
    localStorage.clear()
    vi.useFakeTimers()
    vi.mocked(documentCollaborationApi.createSession).mockResolvedValue(makeSession('1'))
    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'BLOCKNOTE'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    await state!.start()
    mockProviders[0]!.config.onSynced()
    state!.ydoc.value.transact(() => state!.ydoc.value.getXmlFragment('document-store')
      .insert(0, [new Y.XmlElement('paragraph')]), ySyncPluginKey)
    expect(localStorage.getItem(draftKey)).toBeNull()
    window.dispatchEvent(new Event('beforeunload'))
    const draft = JSON.parse(localStorage.getItem(draftKey)!)
    expect(draft.ydocUpdate).toBeTypeOf('string')
    expect(draft.titleDirty).toBe(false)
  })

  it('requires matching epoch and preserves the selected source draft', async () => {
    localStorage.clear()
    vi.mocked(documentCollaborationApi.createSession).mockResolvedValue(makeSession('1'))
    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'BLOCKNOTE'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    await state!.start()
    mockProviders[0]!.config.onSynced()
    const doc = new Y.Doc()
    doc.getXmlFragment('document-store').insert(0, [new Y.XmlElement('paragraph')])
    const draft = { documentId: 19, format: 'BLOCKNOTE' as const, titleDirty: false,
      ydocUpdate: btoa(String.fromCharCode(...Y.encodeStateAsUpdate(doc))), ydocEpoch: '2', serverVersion: 1, savedAt: 1 }
    const sourceKey = 'linear-lite.doc-draft.v3:7:19:other-tab'
    localStorage.setItem(sourceKey, JSON.stringify(draft))
    expect(state!.restoreDraft(draft)).toBe('epoch-mismatch')
    expect(state!.ydoc.value.getXmlFragment('document-store').length).toBe(0)
    expect(state!.restoreDraft({ ...draft, ydocEpoch: '1' })).toBe('restored')
    expect(state!.ydoc.value.getXmlFragment('document-store').length).toBe(1)
    expect(localStorage.getItem(sourceKey)).not.toBeNull()
  })

  it('disposes the old session when the account changes during a pending request', async () => {
    let resolve!: (value: ReturnType<typeof makeSession>) => void
    vi.mocked(documentCollaborationApi.createSession).mockReturnValue(new Promise((done) => { resolve = done }))
    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'BLOCKNOTE'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    const pending = state!.start()
    useAuthStore().currentUser = { id: 8, username: 'Bea' }
    resolve(makeSession('1'))
    await pending
    expect(mockProviders).toHaveLength(0)
    expect(state!.previewDoc.value).toBeNull()
    expect(state!.authFailed.value).toBe(true)
  })

  it('reports connecting instead of saved while reconnecting before synced', async () => {
    localStorage.clear()
    vi.mocked(documentCollaborationApi.createSession).mockResolvedValue(makeSession('1'))
    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'BLOCKNOTE'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    await state!.start()
    expect(state!.saveState.value).toBe('connecting')
    mockProviders[0]!.config.onSynced()
    expect(state!.saveState.value).toBe('saved')
    mockProviders[0]!.config.onOpen()
    expect(state!.saveState.value).toBe('connecting')
    mockProviders[0]!.config.onSynced()
    expect(state!.saveState.value).toBe('saved')
  })

  it('automatically prunes redundant same-epoch orphan drafts after sync and deletes restored source drafts once saved', async () => {
    localStorage.clear()
    const base = new Y.Doc()
    base.getText('html').insert(0, '<p>synced</p>')
    const baseBase64 = btoa(String.fromCharCode(...Y.encodeStateAsUpdate(base)))
    const extra = new Y.Doc()
    extra.getText('html').insert(0, '<p>from-orphan</p>')
    const extraBase64 = btoa(String.fromCharCode(...Y.encodeStateAsUpdate(extra)))
    base.destroy()
    extra.destroy()

    const redundantKey = 'linear-lite.doc-draft.v3:7:19:redundant-tab'
    const sourceKey = 'linear-lite.doc-draft.v3:7:19:source-tab'
    localStorage.setItem(redundantKey, JSON.stringify({
      documentId: 19, format: 'HTML', titleDirty: false, ydocUpdate: baseBase64, ydocEpoch: '1', serverVersion: 1, savedAt: 1,
    }))
    const sourceDraft = {
      documentId: 19, format: 'HTML' as const, titleDirty: false, ydocUpdate: extraBase64, ydocEpoch: '1', serverVersion: 1, savedAt: 2,
    }
    localStorage.setItem(sourceKey, JSON.stringify(sourceDraft))

    const onDraftsChanged = vi.fn()
    vi.mocked(documentCollaborationApi.createSession).mockResolvedValue({
      ...makeSession('1'),
      contentFormat: 'HTML',
      stateBase64: baseBase64,
    })
    app = createApp(defineComponent({
      setup() {
        state = useDocumentCollaboration(19, 'HTML', { onDraftsChanged })
        return () => h('div')
      },
    }))
    app.mount(document.createElement('div'))
    await state!.start()
    mockProviders[0]!.config.onSynced()

    // 与当前服务端正文完全一致的冗余草稿被自动清理，含新内容的草稿保留。
    expect(localStorage.getItem(redundantKey)).toBeNull()
    expect(localStorage.getItem(sourceKey)).not.toBeNull()

    // 恢复源草稿并在收到 saved 确认后自动删除源草稿。
    expect(state!.restoreDraft(sourceDraft, { sourceDraftId: 'source-tab' })).toBe('restored')
    expect(localStorage.getItem(sourceKey)).not.toBeNull()
    mockProviders[0]!.config.onStateless({
      payload: JSON.stringify({ event: 'saved', epoch: '1', counters: { 'session-1': 1 }, version: 2, commitSeq: 2 }),
    })
    expect(localStorage.getItem(sourceKey)).toBeNull()
    expect(onDraftsChanged).toHaveBeenCalled()
  })

  it('supports cross-epoch HTML draft override when force is true', async () => {
    localStorage.clear()
    const oldDoc = new Y.Doc()
    oldDoc.getText('html').insert(0, '<p>Old Epoch HTML</p>')
    const oldBase64 = btoa(String.fromCharCode(...Y.encodeStateAsUpdate(oldDoc)))
    oldDoc.destroy()

    vi.mocked(documentCollaborationApi.createSession).mockResolvedValue({ ...makeSession('2'), contentFormat: 'HTML' })
    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'HTML'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    await state!.start()
    mockProviders[0]!.config.onSynced()

    const draft = {
      documentId: 19, format: 'HTML' as const, titleDirty: false, ydocUpdate: oldBase64, ydocEpoch: '1', serverVersion: 1, savedAt: 1,
    }
    expect(state!.restoreDraft(draft)).toBe('epoch-mismatch')
    expect(state!.restoreDraft(draft, { sourceDraftId: 'old-tab', force: true })).toBe('restored')
    expect(state!.ydoc.value.getText('html').toString()).toBe('<p>Old Epoch HTML</p>')
  })

  it('retries token renewal with exponential backoff instead of abandoning renewal on transient failure', async () => {
    vi.useFakeTimers()
    const initial = { ...makeSession('1'), expiresAt: new Date(Date.now() + 61_000).toISOString() }
    const renewed = { sessionId: initial.sessionId, epoch: '1', roomToken: 'token-recovered', expiresAt: new Date(Date.now() + 600_000).toISOString() }
    vi.mocked(documentCollaborationApi.createSession).mockResolvedValue(initial)
    vi.mocked(documentCollaborationApi.refreshSession)
      .mockRejectedValueOnce(new Error('temporary network outage'))
      .mockResolvedValueOnce(renewed)

    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'BLOCKNOTE'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    await state!.start()
    mockProviders[0]!.config.onSynced()

    await vi.advanceTimersByTimeAsync(1_100)
    expect(documentCollaborationApi.refreshSession).toHaveBeenCalledTimes(1)
    expect(state!.connectionState.value).toBe('offline')

    // 指数退避 5s 后自动重试成功，不断链。
    await vi.advanceTimersByTimeAsync(5_100)
    expect(documentCollaborationApi.refreshSession).toHaveBeenCalledTimes(2)
    expect(state!.session.value?.roomToken).toBe('token-recovered')
  })

  it('preserves unsaved edits and resets shared transport on explicit reconnect', async () => {
    localStorage.clear()
    const first = makeSession('1')
    const second = { ...makeSession('1'), sessionId: 'session-1-reconnected', roomToken: 'token-reconnected' }
    vi.mocked(documentCollaborationApi.createSession)
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second)

    app = createApp(defineComponent({ setup() { state = useDocumentCollaboration(19, 'BLOCKNOTE'); return () => h('div') } }))
    app.mount(document.createElement('div'))
    await state!.start()
    mockProviders[0]!.config.onSynced()

    state!.ydoc.value.transact(() => {
      const p = new Y.XmlElement('paragraph')
      p.setAttribute('id', 'survives-reconnect')
      state!.ydoc.value.getXmlFragment('document-store').insert(0, [p])
    }, ySyncPluginKey)
    mockProviders[0]!.config.onAuthenticationFailed()
    expect(state!.authFailed.value).toBe(true)

    await state!.reconnect({ resetTransport: true })
    expect(resetSharedSocketMock).toHaveBeenCalledWith(first.websocketUrl, first.user.id)
    expect(state!.authFailed.value).toBe(false)
    expect(mockProviders).toHaveLength(2)
    expect((state!.ydoc.value.getXmlFragment('document-store').get(0) as Y.XmlElement).getAttribute('id')).toBe('survives-reconnect')
  })
})
