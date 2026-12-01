// @vitest-environment node

import { createRenderer } from 'vue'
import { expect, it, vi } from 'vitest'
import { CollaborationNode } from '../../collaboration-server/src/server'
import { encodeDocument } from '../../collaboration-server/src/document-codec'
import { documentCollaborationApi } from '../services/api/documentCollaboration'
import { destroySharedCollaborationSocket } from './sharedCollaborationSocket'
import { useDocumentCollaboration } from './useDocumentCollaboration'

vi.mock('../store/authStore', () => ({
  useAuthStore: () => ({
    currentUser: { id: 7 },
    getConsistentAccessToken: () => 'test-token',
  }),
}))
vi.mock('../services/api/documentCollaboration', () => ({
  documentCollaborationApi: { createSession: vi.fn(), refreshSession: vi.fn() },
}))

const renderer = createRenderer<object, object>({
  patchProp() {},
  insert() {},
  remove() {},
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  setText() {},
  setElementText() {},
  parentNode: () => null,
  nextSibling: () => null,
})

it('joins a reopened room while the previous authorization is pending and renews on the same socket', async () => {
  const node = new CollaborationNode({
    host: '127.0.0.1',
    port: 0,
    javaBaseUrl: 'http://127.0.0.1:8080',
    internalKey: 'test-internal-key',
    blocknoteMaxBytes: 1024,
    htmlMaxBytes: 1024,
    requestTimeoutMs: 1000,
    persistenceDebounceMs: 10,
    idleRoomTtlMs: 0,
  })
  const documentId = 19
  const epoch = 'epoch'
  const contentFormat = 'HTML'
  const user = { id: 7, name: 'Editor', color: '#123456' }
  const stateBase64 = Buffer.from(encodeDocument(contentFormat, '')).toString('base64')
  const tokens: string[] = []
  let finishFirstAuthorization!: () => void
  const firstAuthorization = new Promise<void>((resolve) => { finishFirstAuthorization = resolve })
  node.java.authorize = async (token) => {
    tokens.push(token)
    if (token === 'first-session') await firstAuthorization
    return {
      documentId, epoch, contentFormat, stateBase64, commitSeq: 1, version: 1, projectId: 2, archived: false,
      userId: user.id, userName: user.name, color: user.color,
      sessionId: token === 'renewed-token' ? 'second-session' : token,
    }
  }

  await node.listen()
  vi.stubGlobal('window', new EventTarget())
  const websocketUrl = 'ws://127.0.0.1:' + node.httpServer.address.port
  function open(sessionId: string, expiresInMs: number) {
    let collaboration!: ReturnType<typeof useDocumentCollaboration>
    const app = renderer.createApp({
      setup() {
        collaboration = useDocumentCollaboration(documentId, contentFormat)
        return () => null
      },
    })
    app.mount({})
    const expiresAt = new Date(Date.now() + expiresInMs).toISOString()
    const started = collaboration.start(Promise.resolve({
      documentId, epoch, contentFormat, stateBase64, commitSeq: 1, version: 1,
      roomName: 'doc:19:epoch:epoch', websocketUrl, user, sessionId, roomToken: sessionId, expiresAt,
    }))
    return { app, collaboration, started }
  }

  vi.mocked(documentCollaborationApi.refreshSession).mockResolvedValue({
    sessionId: 'second-session', epoch, roomToken: 'renewed-token',
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  })
  let current = open('first-session', 600_000)
  try {
    await current.started
    await vi.waitFor(() => expect(tokens).toEqual(['first-session']))
    const sharedSocket = current.collaboration.provider.value!.configuration.websocketProvider
    current.app.unmount()

    current = open('second-session', 62_000)
    await current.started
    await vi.waitFor(() => expect(tokens).toEqual(['first-session', 'second-session']), { timeout: 1500 })
    await vi.waitFor(() => expect(current.collaboration.connectionState.value).toBe('connected'))
    expect(current.collaboration.provider.value!.configuration.websocketProvider).toBe(sharedSocket)

    finishFirstAuthorization()
    await vi.waitFor(() => expect(tokens).toEqual(['first-session', 'second-session', 'renewed-token']), { timeout: 3000 })
    expect(current.collaboration.provider.value!.configuration.websocketProvider).toBe(sharedSocket)
    expect(current.collaboration.connectionState.value).toBe('connected')
  } finally {
    finishFirstAuthorization()
    current.app.unmount()
    destroySharedCollaborationSocket()
    await node.destroy()
    vi.unstubAllGlobals()
  }
}, 10_000)
